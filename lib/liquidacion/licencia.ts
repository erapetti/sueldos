/**
 * Puente entre la base y el cálculo puro de licencias (`lib/calculo/licencia*.ts`).
 *
 * Todo lo que necesita una licencia sale de acá, así que el diálogo (que muestra), la acción (que
 * guarda) y la liquidación mensual (que paga las horas extras de licencia) ven **el mismo
 * cálculo**. La liquidación de egreso (§7.13) arma el suyo con las mismas piezas: `cargarAsientos`,
 * `cargarSeries`, `armarPromedios` y `repartirConsumos` con `referencia = fecha_egreso`.
 */
import 'server-only'
import Decimal from 'decimal.js'
import { prisma } from '@/lib/db/prisma'
import { aDecimal, aDecimalOpcional, aRegimenHoras } from '@/lib/db/mapeo'
import { ErrorNegocio } from '@/lib/acciones/resultado'
import { resolverConceptosBps, type FilaBpsConcepto } from '@/lib/calculo/bps'
import { valorHoraCalculado } from '@/lib/calculo/liquidacion'
import { vigenteEn } from '@/lib/calculo/series'
import {
  generaVacacional,
  llevaComplementoSinBps,
  llevaComplementoVacacional,
  type SwitchesDeAporte,
} from '@/lib/calculo/switchesDeAporte'
import { horasDelDia } from '@/lib/calculo/boletos'
import {
  calcularDiasHabiles,
  diasDeLicenciaEnRango,
  diasHabilesDeLicencia,
  saldoDeDiasA,
  type AsientoLicencia,
  type DesgloseDiasHabiles,
} from '@/lib/calculo/licencias'
import {
  repartirConsumos,
  redondearTramos,
  repartirDiasEnTramos,
  type DiaDeTramo,
  type Tramo,
} from '@/lib/calculo/licenciaTramos'
import {
  agruparDias,
  calcularSalarioVacacional,
  diasTrabajadosEnRango,
  promedioAnual,
  type GrupoDeDias,
  type PromedioAnual,
  type SalarioVacacionalCalculado,
  type ValoresDelMes,
} from '@/lib/calculo/licenciaValor'
import type { RegimenHoras } from '@/lib/calculo/tipos'
import {
  esDomingo,
  fecha,
  formatearPeriodo,
  maxFecha,
  minFecha,
  primerDiaDelMes,
  sumarMeses,
  ultimoDiaDelMes,
} from '@/lib/format/dates'

// ── Lecturas ─────────────────────────────────────────────────────────────────

/** Los asientos guardados del libro de días, en el orden en que se registraron (§4.15.1). */
export async function cargarAsientos(empleadoId: string): Promise<AsientoLicencia[]> {
  const filas = await prisma.licenciaMovimiento.findMany({
    where: { empleadoId },
    orderBy: [{ fecha: 'asc' }, { creadoEn: 'asc' }],
  })
  return filas.map((m) => ({
    id: m.id,
    fecha: m.fecha,
    tipo: m.tipo,
    debe: aDecimal(m.debe),
    haber: aDecimal(m.haber),
    concepto: m.concepto,
    licenciaId: m.licenciaId,
  }))
}

type Series = {
  aportes: ({ fechaVigencia: Date; aportaBps: boolean; seguroSalud: string | null } & SwitchesDeAporte)[]
  /** Todas las filas de `bps_conceptos`: se resuelven mes a mes con `resolverConceptosBps`. */
  conceptosBps: FilaBpsConcepto[]
  salarios: { fechaVigencia: Date; salario: Decimal; horasSemanales: Decimal }[]
  valoresNegro: { fechaVigencia: Date; valor: Decimal }[]
  regimenes: { fechaVigencia: Date; regimen: RegimenHoras }[]
}

/** Las series del empleado que valorizan un día de licencia (§5.2): sueldo, valor hora «en negro» y régimen. */
export async function cargarSeries(empleadoId: string): Promise<Series> {
  const [salarios, negros, regimenes, aportes, filasBps] = await Promise.all([
    prisma.empleadoSalario.findMany({ where: { empleadoId } }),
    prisma.empleadoValorHoraNegro.findMany({ where: { empleadoId } }),
    prisma.empleadoRegimen.findMany({ where: { empleadoId } }),
    prisma.empleadoAporteBps.findMany({ where: { empleadoId } }),
    prisma.bpsConcepto.findMany(),
  ])
  return {
    aportes: aportes.map((a) => ({
      fechaVigencia: a.fechaVigencia,
      aportaBps: a.aportaBps,
      seguroSalud: a.seguroSalud,
      licenciaIncluyeHorasExtrasSinBps: a.licenciaIncluyeHorasExtrasSinBps,
      sinAportesGeneraVacacional: a.sinAportesGeneraVacacional,
      sinAportesComplementoVacacional: a.sinAportesComplementoVacacional,
      sinAportesGeneraAguinaldo: a.sinAportesGeneraAguinaldo,
      aguinaldoIncluyeHorasExtrasSinBps: a.aguinaldoIncluyeHorasExtrasSinBps,
    })),
    conceptosBps: filasBps.map((f) => ({
      concepto: f.concepto,
      porcentaje: aDecimalOpcional(f.porcentaje),
      seguroSalud: f.seguroSalud,
      fechaVigencia: f.fechaVigencia,
    })),
    salarios: salarios.map((s) => ({
      fechaVigencia: s.fechaVigencia,
      salario: aDecimal(s.salario),
      horasSemanales: aDecimal(s.horasSemanales),
    })),
    valoresNegro: negros.map((v) => ({ fechaVigencia: v.fechaVigencia, valor: aDecimal(v.valor) })),
    regimenes: regimenes.map((r) => ({ fechaVigencia: r.fechaVigencia, regimen: aRegimenHoras(r) })),
  }
}

/** El sueldo vigente del mes de `f` (§5.2). Sin registro no se asume cero (§6.8). */
export function salarioDelMes(series: Series, f: Date) {
  const s = vigenteEn(series.salarios, f)
  if (!s) {
    throw new ErrorNegocio(
      `No hay salario vigente para ${formatearPeriodo(f)}: no se pueden valorizar los días de licencia.`,
    )
  }
  return s
}

/** El registro de la serie del aporte del mes de `f` (§5.2). Sin registro no se asume nada (§6.8). */
export function aporteDelMes(series: Series, f: Date) {
  const a = vigenteEn(series.aportes, f)
  if (!a) {
    throw new ErrorNegocio(
      `No hay aporte a BPS vigente para ${formatearPeriodo(f)}: no se puede determinar en qué tabla va la licencia.`,
    )
  }
  return a
}

/**
 * Los valores vigentes en cada día (§7.11): sueldo, valor hora, valor hora «en negro», conceptos
 * BPS y la configuración de pago —aporte, vacacional y complemento— del mes de esa fecha. Sin
 * aporte ese mes no hay conceptos que aplicar (§6.3); sin registro vigente, error (§6.8).
 */
export function valoresPorDia(series: Series): (f: Date) => ValoresDelMes {
  return (f) => {
    const salario = salarioDelMes(series, f)
    const negro = vigenteEn(series.valoresNegro, f)
    const aporte = aporteDelMes(series, f)
    return {
      salario: salario.salario,
      conceptosBps: aporte.aportaBps
        ? resolverConceptosBps(series.conceptosBps, f, aporte.seguroSalud)
        : [],
      valorHora: valorHoraCalculado(salario),
      valorHoraNegro: negro ? negro.valor : null,
      aportaBps: aporte.aportaBps,
      generaVacacional: generaVacacional(aporte),
      llevaComplemento: llevaComplementoVacacional(aporte),
      llevaComplementoSinBps: llevaComplementoSinBps(aporte),
    }
  }
}

/** El último día del último mes con liquidación mensual confirmada, o `null` si no hay ninguna (§7.11). */
export async function ultimoDiaLiquidado(empleadoId: string): Promise<Date | null> {
  const ultima = await prisma.liquidacion.findFirst({
    where: { empleadoId, tipo: 'MENSUAL', estado: 'CONFIRMADA' },
    orderBy: { periodo: 'desc' },
    select: { periodo: true },
  })
  return ultima ? ultimoDiaDelMes(ultima.periodo) : null
}

// ── Promedios de horas extras por año de origen ──────────────────────────────

/**
 * `horas_diarias(A, r)` de cada año de origen que se pide (§7.11).
 *
 * El año se cuenta entero dentro del vínculo. Si el año todavía no cerró —el tramo de una licencia
 * adelantada, `abiertos`— se corta en el fin del último mes con liquidación mensual confirmada
 * (`corte`); sin ese mes no hay días ni horas y el jornal de horas extras vale 0.
 */
export async function armarPromedios(entrada: {
  empleadoId: string
  fechaIngreso: Date
  fechaEgreso: Date | null
  anios: readonly number[]
  abiertos: ReadonlySet<number>
  corte: Date | null
  series: Series
}): Promise<Map<number, PromedioAnual>> {
  const rangos = [...new Set(entrada.anios)].map((a) => {
    const desde = maxFecha(fecha(a, 1, 1), entrada.fechaIngreso)
    let hasta = entrada.fechaEgreso ? minFecha(fecha(a, 12, 31), entrada.fechaEgreso) : fecha(a, 12, 31)
    if (entrada.abiertos.has(a)) hasta = entrada.corte ? minFecha(hasta, entrada.corte) : fecha(a, 1, 1)
    const vacio = hasta.getTime() < desde.getTime() || (entrada.abiertos.has(a) && !entrada.corte)
    return { anio: a, desde, hasta, vacio }
  })
  const resultado = new Map<number, PromedioAnual>()
  const utiles = rangos.filter((r) => !r.vacio)
  for (const r of rangos.filter((x) => x.vacio)) {
    resultado.set(r.anio, { anio: r.anio, diasTrabajados: 0, conBps: [], sinBps: [], sinBpsIncluido: false })
  }
  if (utiles.length === 0) return resultado

  const desde = utiles.reduce((m, r) => minFecha(m, r.desde), utiles[0]!.desde)
  const hasta = utiles.reduce((m, r) => maxFecha(m, r.hasta), utiles[0]!.hasta)
  const rango = { gte: desde, lte: hasta }
  const [horasExtras, faltas, licencias, feriados] = await Promise.all([
    prisma.horaExtra.findMany({ where: { empleadoId: entrada.empleadoId, fecha: rango } }),
    prisma.falta.findMany({ where: { empleadoId: entrada.empleadoId, fecha: rango } }),
    prisma.licencia.findMany({
      where: { empleadoId: entrada.empleadoId, fechaDesde: { lte: hasta }, fechaHasta: { gte: desde } },
    }),
    prisma.feriado.findMany({ where: { fecha: rango } }),
  ])

  const feriadosCalculo = feriados.map((f) => ({ fecha: f.fecha, noLaborable: f.noLaborable }))
  const regimenDe = (f: Date): RegimenHoras | null => vigenteEn(entrada.series.regimenes, f)?.regimen ?? null
  const enRango = <T extends { fecha: Date }>(filas: readonly T[], d: Date, h: Date) =>
    filas.filter((x) => x.fecha.getTime() >= d.getTime() && x.fecha.getTime() <= h.getTime())

  for (const r of utiles) {
    const extrasDelAnio = enRango(horasExtras, r.desde, r.hasta).map((h) => ({
      fecha: h.fecha,
      horas: aDecimal(h.horas),
      conBps: h.conBps,
      recargoPct: h.recargoPct,
    }))
    const diasTrabajados = diasTrabajadosEnRango({
      desde: r.desde,
      hasta: r.hasta,
      fechaIngreso: entrada.fechaIngreso,
      fechaEgreso: entrada.fechaEgreso,
      regimenDe,
      feriados: feriadosCalculo,
      // §4.15.2 — los días corridos de las licencias, recortados al año.
      diasLicencia: diasDeLicenciaEnRango(licencias, r.desde, r.hasta),
      faltas: enRango(faltas, r.desde, r.hasta).map((f) => ({
        fecha: f.fecha,
        horas: aDecimal(f.horas),
        causal: f.causal,
        descuenta: f.descuenta,
      })),
      horasExtras: extrasDelAnio,
    })
    /*
      §7.11 — «horas extras en la licencia» se evalúa **cuando se hicieron las horas**: una hora
      sin BPS de marzo cuenta si en marzo el switch estaba encendido, sin importar cuándo se toma
      la licencia. Los días trabajados se calculan con todas las horas: el switch no cambia el
      denominador.
    */
    const incluidoEn = new Map<number, boolean>()
    const incluyeMes = (f: Date) => {
      const mes = primerDiaDelMes(f).getTime()
      let v = incluidoEn.get(mes)
      if (v === undefined) {
        v = aporteDelMes(entrada.series, f).licenciaIncluyeHorasExtrasSinBps
        incluidoEn.set(mes, v)
      }
      return v
    }
    const horasDelPromedio = extrasDelAnio.filter((h) => h.conBps || incluyeMes(h.fecha))
    let sinBpsIncluido = false
    for (let m = primerDiaDelMes(r.desde); m.getTime() <= r.hasta.getTime(); m = sumarMeses(m, 1)) {
      if (vigenteEn(entrada.series.aportes, m)?.licenciaIncluyeHorasExtrasSinBps) {
        sinBpsIncluido = true
        break
      }
    }
    resultado.set(
      r.anio,
      promedioAnual({
        anio: r.anio,
        diasTrabajados,
        horasExtras: horasDelPromedio,
        feriados: feriadosCalculo,
        regimenDe,
        sinBpsIncluido,
      }),
    )
  }
  return resultado
}

// ── La licencia que se registra ──────────────────────────────────────────────

export type LicenciaEvaluada = {
  desglose: DesgloseDiasHabiles
  saldoAntes: Decimal
  saldoDespues: Decimal
  /** Los tramos de la licencia por año de origen (§4.15.5). */
  tramos: Tramo[]
  dias: DiaDeTramo[]
  grupos: GrupoDeDias[]
  /** El promedio de horas extras de cada año de origen que interviene. */
  promedios: PromedioAnual[]
  /** §4.15.3 — `fecha_desde` es domingo o un día con 0 horas en el régimen vigente. */
  comienzaEnDescanso: boolean
  /** Los tramos que no generan salario vacacional: sin aporte y con el switch apagado (§7.11). */
  sinVacacional: SalarioVacacionalCalculado['sinVacacional']
  /**
   * `null` si ningún tramo genera salario vacacional (§7.11): la licencia descuenta días y nada
   * más. Cada tramo decide con la configuración de pago vigente en su mes.
   */
  vacacional: SalarioVacacionalCalculado | null
}

/**
 * §7.11 — todo lo que dice el diálogo y lo que guarda la acción, calculado una sola vez a partir
 * de las fechas: días hábiles, saldo antes y después, tramos por año de origen y salario vacacional.
 * No escribe nada.
 */
export async function evaluarLicencia(
  empleadoId: string,
  fechaDesde: Date,
  fechaHasta: Date,
): Promise<LicenciaEvaluada> {
  const empleado = await prisma.empleado.findUniqueOrThrow({
    where: { id: empleadoId },
    select: { fechaIngreso: true, fechaEgreso: true },
  })

  const [feriados, asientos, series, corte] = await Promise.all([
    prisma.feriado.findMany({ where: { fecha: { gte: fechaDesde, lte: fechaHasta } } }),
    cargarAsientos(empleadoId),
    cargarSeries(empleadoId),
    ultimoDiaLiquidado(empleadoId),
  ])

  const desglose = calcularDiasHabiles(fechaDesde, fechaHasta, feriados)
  const diasHabiles = diasHabilesDeLicencia(fechaDesde, fechaHasta, feriados)

  const saldoAntes = saldoDeDiasA({
    fechaIngreso: empleado.fechaIngreso,
    fechaEgreso: empleado.fechaEgreso,
    fecha: fechaDesde,
    asientos,
  })

  const nueva: AsientoLicencia = {
    id: '__nueva__',
    fecha: fechaDesde,
    tipo: 'GOCE',
    debe: desglose.diasHabiles,
    haber: new Decimal(0),
    concepto: '',
    licenciaId: '__nueva__',
  }
  const consumo = repartirConsumos({
    fechaIngreso: empleado.fechaIngreso,
    fechaEgreso: empleado.fechaEgreso,
    referencia: fechaDesde,
    asientos: [...asientos, nueva],
  })
  const tramos = redondearTramos(consumo.tramosPorAsiento.get(nueva.id) ?? [])
  const dias = repartirDiasEnTramos(diasHabiles, tramos)

  const valoresDe = valoresPorDia(series)
  const grupos = agruparDias(dias, valoresDe)

  const promedios = await armarPromedios({
    empleadoId,
    fechaIngreso: empleado.fechaIngreso,
    fechaEgreso: empleado.fechaEgreso,
    anios: tramos.map((t) => t.anioOrigen),
    abiertos: new Set(tramos.filter((t) => t.adelantado).map((t) => t.anioOrigen)),
    corte,
    series,
  })

  // §7.11 — la tabla, el vacacional y el complemento se deciden por tramo (`valoresDe` ya los trae).
  const calculo = calcularSalarioVacacional({ grupos, promedios })
  const regimenAlComienzo = vigenteEn(series.regimenes, fechaDesde)?.regimen
  const sinHorasEseDia = regimenAlComienzo ? horasDelDia(regimenAlComienzo, fechaDesde).isZero() : false

  return {
    desglose,
    saldoAntes,
    saldoDespues: saldoAntes.minus(desglose.diasHabiles),
    tramos,
    dias,
    grupos,
    promedios: [...promedios.values()],
    comienzaEnDescanso: esDomingo(fechaDesde) || sinHorasEseDia,
    sinVacacional: calculo.sinVacacional,
    vacacional: calculo.renglones.length > 0 ? calculo : null,
  }
}

// ── Las licencias que caen en un mes ─────────────────────────────────────────

export type HorasExtrasDeLicenciaDelMes = {
  /** Los días hábiles de licencia del mes, cada uno con su año de origen (§4.15.5). */
  dias: DiaDeTramo[]
  promedios: PromedioAnual[]
}

/**
 * §6.2 pasos 3.2 y 1.1 — lo que necesita la liquidación mensual para pagar las horas extras de
 * los días de licencia del mes. `null` si el mes no tiene licencia: es el caso común y no cuesta
 * ninguna consulta de más.
 */
export async function armarHorasExtrasDeLicencia(entrada: {
  empleadoId: string
  fechaIngreso: Date
  fechaEgreso: Date | null
  desde: Date
  hasta: Date
  /** Las licencias que se superponen con el mes, ya leídas por quien llama. */
  licencias: readonly { id: string; fechaDesde: Date; fechaHasta: Date }[]
}): Promise<HorasExtrasDeLicenciaDelMes | null> {
  if (entrada.licencias.length === 0) return null

  const desdeTotal = entrada.licencias.reduce((m, l) => minFecha(m, l.fechaDesde), entrada.licencias[0]!.fechaDesde)
  const hastaTotal = entrada.licencias.reduce((m, l) => maxFecha(m, l.fechaHasta), entrada.licencias[0]!.fechaHasta)
  const [asientos, series, feriados, corte] = await Promise.all([
    cargarAsientos(entrada.empleadoId),
    cargarSeries(entrada.empleadoId),
    prisma.feriado.findMany({ where: { fecha: { gte: desdeTotal, lte: hastaTotal } } }),
    ultimoDiaLiquidado(entrada.empleadoId),
  ])

  const consumo = repartirConsumos({
    fechaIngreso: entrada.fechaIngreso,
    fechaEgreso: entrada.fechaEgreso,
    referencia: entrada.hasta,
    asientos,
  })

  const dias: DiaDeTramo[] = []
  for (const licencia of entrada.licencias) {
    const asiento = asientos.find((a) => a.licenciaId === licencia.id)
    if (!asiento) continue
    const hab = diasHabilesDeLicencia(licencia.fechaDesde, licencia.fechaHasta, feriados)
    const delTramo = repartirDiasEnTramos(hab, consumo.tramosPorAsiento.get(asiento.id) ?? [])
    dias.push(
      ...delTramo.filter(
        (d) => d.fecha.getTime() >= entrada.desde.getTime() && d.fecha.getTime() <= entrada.hasta.getTime(),
      ),
    )
  }
  if (dias.length === 0) return null

  const promedios = await armarPromedios({
    empleadoId: entrada.empleadoId,
    fechaIngreso: entrada.fechaIngreso,
    fechaEgreso: entrada.fechaEgreso,
    anios: dias.map((d) => d.anioOrigen),
    abiertos: new Set(dias.filter((d) => d.adelantado).map((d) => d.anioOrigen)),
    corte,
    series,
  })

  return { dias, promedios: [...promedios.values()] }
}

