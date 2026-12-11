/**
 * Puente entre la base y el cálculo del aguinaldo (§7.7).
 *
 * El aguinaldo no vuelve a calcular los meses: lee las líneas y el snapshot de la **última
 * liquidación MENSUAL vigente** de cada mes del semestre —la que tiene el recálculo completo,
 * §7.6.1— y se las pasa al cálculo puro (`lib/calculo/aguinaldo`).
 *
 * `armarMesesDelAguinaldo` está separado de `armarContextoAguinaldo` porque es lo que va a
 * necesitar también la liquidación de egreso (§7.13): los meses del semestre en curso, hasta
 * `fecha_egreso`, sin tener que armar el resto del contexto de un aguinaldo de junio o diciembre.
 */
import 'server-only'
import { prisma } from '@/lib/db/prisma'
import { aDecimal, aDecimalOpcional } from '@/lib/db/mapeo'
import { resolverConceptosBps } from '@/lib/calculo/bps'
import {
  calcularAguinaldo,
  diasSinAsistencia,
  mesesDelSemestre,
  remuneracionDelMes,
  semestreDelAguinaldo,
  type EntradaAguinaldo,
  type MesDelAguinaldo,
  type ResultadoAguinaldo,
} from '@/lib/calculo/aguinaldo'
import { ErrorDatosFaltantes } from '@/lib/calculo/errores'
import { vigenteEn } from '@/lib/calculo/series'
import { aguinaldoIncluyeHorasSinBps, generaAguinaldoInformal } from '@/lib/calculo/switchesDeAporte'
import { CODIGOS } from '@/lib/calculo/tipos'
import { aISO, aPeriodoISO, formatearPeriodo, parseFechaISO, primerDiaDelMes } from '@/lib/format/dates'
import { previasDelPeriodo, type PreviasDelPeriodo } from './previas'

/** Lo poco que se le pide al snapshot de una mensual: JSON sin tipo, se lee a la defensiva. */
type SnapshotMensual = {
  entrada?: {
    aporteBps?: { aportaBps?: boolean } | null
    faltas?: { fecha?: string; causal?: string }[]
  }
}

/**
 * Los meses con vínculo del semestre, con su remuneración y sus faltas, tomados de la última
 * mensual confirmada de cada uno. Si algún mes no la tiene lanza `ErrorDatosFaltantes` (§6.8)
 * con **todos** los que faltan y el enlace para liquidarlos: no hay cálculo parcial.
 */
export async function armarMesesDelAguinaldo(entrada: {
  empleadoId: string
  semestre: { desde: Date; hasta: Date }
  fechaIngreso: Date
  fechaEgreso: Date | null
}): Promise<{ meses: MesDelAguinaldo[]; mesesConAguinaldoInformal: Date[] }> {
  const periodos = mesesDelSemestre(entrada.semestre, entrada.fechaIngreso, entrada.fechaEgreso)
  if (periodos.length === 0) return { meses: [], mesesConAguinaldoInformal: [] }

  /*
    §7.7 — `sin_aportes_genera_aguinaldo` es un valor de la serie del aporte: cada mes del semestre
    usa el que regía entonces, no el de hoy.
  */
  const aportes = await prisma.empleadoAporteBps.findMany({ where: { empleadoId: entrada.empleadoId } })
  const sinAporte = periodos.filter((p) => !vigenteEn(aportes, p))
  if (sinAporte.length > 0) {
    throw new ErrorDatosFaltantes(
      sinAporte.map((p) => ({
        codigo: 'APORTE_BPS' as const,
        mensaje: `No hay aporte a BPS vigente para ${formatearPeriodo(p)}`,
        destino: 'salario',
      })),
    )
  }

  const mensuales = await prisma.liquidacion.findMany({
    where: {
      empleadoId: entrada.empleadoId,
      tipo: 'MENSUAL',
      estado: 'CONFIRMADA',
      periodo: { in: periodos },
    },
    orderBy: { secuencia: 'asc' },
    include: { lineas: { orderBy: { orden: 'asc' } } },
  })

  // La última vigente de cada mes: la de mayor secuencia.
  const ultimaDeCadaMes = new Map<number, (typeof mensuales)[number]>()
  for (const l of mensuales) ultimaDeCadaMes.set(l.periodo.getTime(), l)

  const sinLiquidar = periodos.filter((p) => !ultimaDeCadaMes.has(p.getTime()))
  if (sinLiquidar.length > 0) {
    throw new ErrorDatosFaltantes(
      sinLiquidar.map((p) => ({
        codigo: 'LIQUIDACION_MENSUAL' as const,
        mensaje: `Falta confirmar la liquidación de ${formatearPeriodo(p)}, que integra el aguinaldo`,
        destino: `/empleados/${entrada.empleadoId}/liquidacion?periodo=${aPeriodoISO(p)}`,
      })),
    )
  }

  const mesesConAguinaldoInformal: Date[] = []
  const meses = periodos.map((periodo) => {
    const mensual = ultimaDeCadaMes.get(periodo.getTime())!
    const lineas = mensual.lineas.map((l) => ({
      tabla: l.tabla,
      codigo: l.codigo,
      importe: aDecimal(l.importe),
      signo: l.signo as -1 | 0 | 1,
    }))
    const snapshot = (mensual.snapshot ?? {}) as SnapshotMensual

    // Si aportaba lo dice el snapshot; sin él, la materia gravada solo existe cuando aporta.
    const aportaba =
      snapshot.entrada?.aporteBps?.aportaBps ??
      lineas.some((l) => l.codigo === CODIGOS.MATERIA_GRAVADA)

    const registro = vigenteEn(aportes, periodo)!
    const generaInformal = generaAguinaldoInformal(registro)
    const incluyeHorasSinBps = aguinaldoIncluyeHorasSinBps(registro)
    if (generaInformal || incluyeHorasSinBps) mesesConAguinaldoInformal.push(periodo)

    return {
      periodo,
      ...remuneracionDelMes(lineas, { aportaba, generaInformal, incluyeHorasSinBps }),
      // §7.7 — solo las faltas con y sin aviso le quitan la asistencia perfecta al mes.
      faltasQueQuitanAsistencia: diasSinAsistencia(snapshot.entrada?.faltas ?? []).map((d) =>
        parseFechaISO(d),
      ),
    }
  })
  return { meses, mesesConAguinaldoInformal }
}

export type ContextoAguinaldo = PreviasDelPeriodo & {
  entrada: EntradaAguinaldo
  /** Algún mes del semestre sumó la parte informal: queda en el snapshot (§4.14, caso 81). */
  sinAportesGeneraAguinaldo: boolean
  /** Los meses (`AAAA-MM-DD`) con el switch encendido cuando se calculó, para reimprimir igual. */
  mesesConAguinaldoInformal: string[]
}

/** El aguinaldo de `periodo` (1/6 o 1/12) con los datos de hoy. */
export async function armarContextoAguinaldo(
  empleadoId: string,
  periodo: Date,
): Promise<ContextoAguinaldo> {
  const desde = primerDiaDelMes(periodo)
  const vigenteAlPeriodo = { fechaVigencia: { lte: desde } }

  const [empleado, aporteBps, filasBps, previas] = await Promise.all([
    prisma.empleado.findUniqueOrThrow({ where: { id: empleadoId } }),
    prisma.empleadoAporteBps.findFirst({
      where: { empleadoId, ...vigenteAlPeriodo },
      orderBy: { fechaVigencia: 'desc' },
    }),
    prisma.bpsConcepto.findMany({ where: vigenteAlPeriodo }),
    previasDelPeriodo(empleadoId, desde, 'AGUINALDO'),
  ])

  // §6.8 — sin registro de aporte no se asume que no aporta: sería liquidarlo sin descuentos.
  if (!aporteBps) {
    throw new ErrorDatosFaltantes([
      {
        codigo: 'APORTE_BPS',
        mensaje: `No hay aporte a BPS vigente para ${formatearPeriodo(desde)}`,
        destino: 'salario',
      },
    ])
  }

  const { meses, mesesConAguinaldoInformal } = await armarMesesDelAguinaldo({
    empleadoId,
    semestre: semestreDelAguinaldo(desde),
    fechaIngreso: empleado.fechaIngreso,
    fechaEgreso: empleado.fechaEgreso,
  })

  return {
    ...previas,
    sinAportesGeneraAguinaldo: mesesConAguinaldoInformal.length > 0,
    mesesConAguinaldoInformal: mesesConAguinaldoInformal.map(aISO),
    entrada: {
      periodo: desde,
      meses,
      aportaBps: aporteBps.aportaBps,
      // §6.3 — sin aporte no se resuelve ningún concepto.
      conceptosBps: aporteBps.aportaBps
        ? resolverConceptosBps(
            filasBps.map((f) => ({
              concepto: f.concepto,
              porcentaje: aDecimalOpcional(f.porcentaje),
              seguroSalud: f.seguroSalud,
              fechaVigencia: f.fechaVigencia,
            })),
            desde,
            aporteBps.seguroSalud,
          )
        : [],
      totalYaLiquidadoFormal: previas.totalYaLiquidadoFormal,
      totalYaLiquidadoInformal: previas.totalYaLiquidadoInformal,
    },
  }
}

export type AguinaldoCalculado = {
  contexto: ContextoAguinaldo
  resultado: ResultadoAguinaldo
}

/** Calcula el aguinaldo completo. Propaga `ErrorDatosFaltantes` (§6.8) sin atraparlo. */
export async function calcularAguinaldoDelPeriodo(
  empleadoId: string,
  periodo: Date,
): Promise<AguinaldoCalculado> {
  const contexto = await armarContextoAguinaldo(empleadoId, periodo)
  return { contexto, resultado: calcularAguinaldo(contexto.entrada) }
}

/**
 * §7.7 — si las faltas que quitan la asistencia perfecta del mes ya no son las que quedaron en
 * la foto de su última mensual confirmada, que es de donde las lee el aguinaldo.
 *
 * Pasa cuando se cambia la causal de una falta que no descuenta —de enfermedad a con aviso,
 * por ejemplo—: el importe del mes no se mueve, así que no hay diferencia que liquidar, pero el
 * presentismo sí. Con esto la pantalla ofrece una complementaria de $ 0 que deja la foto nueva.
 * Sin mensual confirmada no hay foto que comparar.
 */
export async function asistenciaCambioDesdeLaLiquidada(
  empleadoId: string,
  periodo: Date,
  faltasDeHoy: readonly { fecha: Date; causal: string }[],
): Promise<boolean> {
  const ultima = await prisma.liquidacion.findFirst({
    where: { empleadoId, periodo, tipo: 'MENSUAL', estado: 'CONFIRMADA' },
    orderBy: { secuencia: 'desc' },
    select: { snapshot: true },
  })
  // Un snapshot sin faltas guardadas no dice nada de la asistencia: no hay qué comparar.
  const faltasDeLaFoto = ((ultima?.snapshot ?? {}) as SnapshotMensual).entrada?.faltas
  if (!faltasDeLaFoto) return false
  const antes = diasSinAsistencia(faltasDeLaFoto)
  const ahora = diasSinAsistencia(faltasDeHoy)
  return antes.join() !== ahora.join()
}
