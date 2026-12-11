/**
 * §7.7 — aguinaldo (junio y diciembre).
 *
 * Código puro (§9). El aguinaldo **no recalcula los meses**: suma las líneas que ya quedaron
 * guardadas en la última liquidación MENSUAL vigente de cada mes del semestre, que tiene el
 * recálculo completo (§7.6.1).
 *
 * Está partido para que lo reuse la liquidación de egreso (§7.13), que paga el aguinaldo
 * proporcional del semestre en curso con la misma fórmula:
 *
 *  - `remuneracionDelMes` y `mesesDelSemestre` no saben de qué liquidación forman parte;
 *  - `lineasDeAguinaldo` devuelve **solo las líneas** —sin el total a pagar ni lo ya
 *    liquidado—, para que otra liquidación las componga con las suyas;
 *  - `calcularAguinaldo` es el aguinaldo como liquidación propia: líneas más cierre.
 *
 * El egreso llama a las mismas funciones con los meses recortados a `fecha_egreso`.
 */
import Decimal from 'decimal.js'
import { redondearPesos } from '@/lib/format/money'
import {
  aISO,
  formatearDiaMes,
  formatearPeriodo,
  mes,
  primerDiaDelMes,
  sumarMeses,
} from '@/lib/format/dates'
import { lineasDeDescuentosBps } from './bps'
import { cerrarTablas, type LineaSinOrden, type TotalesDeCierre } from './cierre'
import {
  CODIGOS,
  type ConceptoBpsResuelto,
  type LineaLiquidacion,
} from './tipos'

/** §7.7 — el aguinaldo se liquida en junio y en diciembre. */
export function esMesDeAguinaldo(periodo: Date): boolean {
  const m = mes(periodo)
  return m === 6 || m === 12
}

/**
 * §7.7 — semestre que integra la base:
 *   junio     = 1/dic del año anterior … 31/may
 *   diciembre = 1/jun … 30/nov
 */
export function semestreDelAguinaldo(periodo: Date): { desde: Date; hasta: Date } {
  const anio = periodo.getUTCFullYear()
  if (mes(periodo) === 6) {
    return {
      desde: new Date(Date.UTC(anio - 1, 11, 1)),
      hasta: new Date(Date.UTC(anio, 4, 31)),
    }
  }
  return {
    desde: new Date(Date.UTC(anio, 5, 1)),
    hasta: new Date(Date.UTC(anio, 10, 30)),
  }
}

/**
 * Los meses (primer día de cada uno) de un semestre en que la empleada tuvo vínculo: desde el
 * mes de `fechaIngreso` hasta el de `fechaEgreso`, si la hay. Un empleado que ingresó a mitad
 * de semestre, o egresó antes de que termine, cobra la parte que resulta de sus meses (§7.7).
 */
export function mesesDelSemestre(
  semestre: { desde: Date; hasta: Date },
  fechaIngreso: Date,
  fechaEgreso: Date | null,
): Date[] {
  const primero = primerDiaDelMes(fechaIngreso).getTime()
  const ultimo = fechaEgreso ? primerDiaDelMes(fechaEgreso).getTime() : Infinity
  const meses: Date[] = []
  for (
    let m = primerDiaDelMes(semestre.desde);
    m.getTime() <= semestre.hasta.getTime();
    m = sumarMeses(m, 1)
  ) {
    if (m.getTime() >= primero && m.getTime() <= ultimo) meses.push(m)
  }
  return meses
}

/** Lo mínimo de una línea guardada que hace falta para leer la remuneración de un mes. */
export type LineaDeMes = Pick<LineaLiquidacion, 'tabla' | 'codigo' | 'importe' | 'signo'>

/**
 * §7.7 — el sueldo de un mes sin faltas ni extras no es solo salario: la base del aguinaldo son
 * los pasos 1, 2, 3 y 3.1 de §6.2 y las horas extras de licencia (3.2), que también son
 * materia gravada. Divergencia deliberada del texto del SPECS, que no las nombra.
 */
const CODIGOS_DE_REMUNERACION: ReadonlySet<string> = new Set([
  CODIGOS.SALARIO_BASE,
  CODIGOS.FALTAS,
  CODIGOS.HORAS_EXTRAS_CON_BPS,
  CODIGOS.HORAS_EN_FERIADOS,
  CODIGOS.HORAS_EXTRAS_LICENCIA,
])

const CODIGOS_SIN_BPS: ReadonlySet<string> = new Set([
  CODIGOS.HORAS_EXTRAS_SIN_BPS,
  CODIGOS.HORAS_EXTRAS_SIN_BPS_LICENCIA,
])

const sumarConSigno = (lineas: readonly LineaDeMes[], codigos: ReadonlySet<string>) =>
  lineas
    .filter((l) => codigos.has(l.codigo))
    .reduce((acc, l) => acc.plus(l.importe.times(l.signo)), new Decimal(0))

/**
 * §7.7 — la remuneración de un mes, por tabla, leída de las líneas de su liquidación mensual:
 *
 *   formal   = si aportaba en el mes: salario base − faltas + horas extras con BPS; si no, 0
 *   informal = horas extras sin BPS, si el switch de horas del aguinaldo rige
 *              + si no aportaba y el aguinaldo informal está encendido:
 *                salario base − faltas + horas extras con BPS
 *
 * Sin aportes las líneas de salario van todas a la tabla informal, así que alcanza con sumar por
 * código: dónde caen ya lo decidió la liquidación del mes.
 */
export function remuneracionDelMes(
  lineas: readonly LineaDeMes[],
  opciones: { aportaba: boolean; generaInformal: boolean; incluyeHorasSinBps: boolean },
): { formal: Decimal; informal: Decimal } {
  const base = sumarConSigno(lineas, CODIGOS_DE_REMUNERACION)
  const sinBps = sumarConSigno(lineas, CODIGOS_SIN_BPS)
  return {
    formal: opciones.aportaba ? base : new Decimal(0),
    informal: (opciones.generaInformal && !opciones.aportaba ? base : new Decimal(0)).plus(
      opciones.incluyeHorasSinBps ? sinBps : 0,
    ),
  }
}

/**
 * §7.7 — los días (`AAAA-MM-DD`, ordenados y sin repetir) de las faltas que le quitan la
 * asistencia perfecta al mes: solo las `CON_AVISO` y `SIN_AVISO`. Enfermedad, maternidad,
 * recupera otro día y licencia no la quitan.
 *
 * Acepta las faltas del cálculo (`fecha` Date) y las del snapshot de una mensual (`fecha`
 * texto ISO): es lo que deja comparar las de hoy con las que quedaron en la foto, que es lo
 * que lee el aguinaldo.
 */
export function diasSinAsistencia(
  faltas: readonly { fecha?: Date | string | null; causal?: string | null }[],
): string[] {
  const dias = faltas
    .filter((f) => f.fecha && (f.causal === 'CON_AVISO' || f.causal === 'SIN_AVISO'))
    .map((f) => (typeof f.fecha === 'string' ? f.fecha.slice(0, 10) : aISO(f.fecha as Date)))
  return [...new Set(dias)].sort()
}

/** Un mes del semestre, con todo lo que el aguinaldo necesita saber de él. */
export type MesDelAguinaldo = {
  /** Primer día del mes. */
  periodo: Date
  formal: Decimal
  informal: Decimal
  /**
   * Fechas de las faltas `CON_AVISO` y `SIN_AVISO` del mes. Son las únicas que quitan la
   * asistencia perfecta: enfermedad, maternidad, recupera otro día y licencia no la quitan.
   */
  faltasQueQuitanAsistencia: Date[]
}

export type EntradaAguinaldo = {
  /** Primer día del mes del aguinaldo; en el egreso, el mes de egreso. */
  periodo: Date
  /** Los meses con vínculo del semestre, en orden (`mesesDelSemestre`). */
  meses: readonly MesDelAguinaldo[]
  /** Si aporta en `periodo`: de eso dependen los descuentos y la prima (§7.7). */
  aportaBps: boolean
  conceptosBps: readonly ConceptoBpsResuelto[]
  totalYaLiquidadoFormal: Decimal
  totalYaLiquidadoInformal: Decimal
}

export type LineasDeAguinaldo = {
  lineas: LineaSinOrden[]
  aguinaldoFormal: Decimal
  aguinaldoInformal: Decimal
  /** La prima por presentismo de la línea, ya redondeada. 0 si no corresponde. */
  prima: Decimal
  materiaGravada: Decimal
  totalDescuentosBps: Decimal
  mesesConVinculo: number
  mesesConAsistenciaPerfecta: number
  avisos: string[]
}

const DOCE = new Decimal(12)

/**
 * §7.7 — las líneas del aguinaldo, sin cierre: una por mes con su remuneración, el total del
 * semestre, «Aguinaldo (total del semestre / 12)» y, en la tabla formal si aporta, la prima por presentismo, la
 * materia gravada y los descuentos.
 *
 * La prima se calcula sobre el aguinaldo sin redondear (§6.7: el redondeo es de la línea):
 *
 *   prima = aguinaldo_formal / 4 × meses_con_asistencia_perfecta / meses_con_vínculo
 */
export function lineasDeAguinaldo(
  entrada: Pick<EntradaAguinaldo, 'meses' | 'aportaBps' | 'conceptosBps'>,
): LineasDeAguinaldo {
  const { meses } = entrada
  const lineas: LineaSinOrden[] = []
  const avisos: string[] = []
  const cero = new Decimal(0)

  const sumaFormal = meses.reduce((acc, m) => acc.plus(m.formal), cero)
  const sumaInformal = meses.reduce((acc, m) => acc.plus(m.informal), cero)
  const aguinaldoFormalExacto = sumaFormal.dividedBy(DOCE)

  const aguinaldoFormal = redondearPesos(aguinaldoFormalExacto)
  const aguinaldoInformal = redondearPesos(sumaInformal.dividedBy(DOCE))

  /** Los renglones de una tabla: cada mes, el total del semestre y el aguinaldo. */
  const renglones = (tabla: 'FORMAL' | 'INFORMAL', suma: Decimal, aguinaldo: Decimal) => {
    for (const m of meses) {
      lineas.push({
        tabla,
        codigo: CODIGOS.AGUINALDO_MES,
        descripcion: `Remuneración de ${formatearPeriodo(m.periodo)}`,
        cantidad: null,
        valorUnitario: null,
        importe: tabla === 'FORMAL' ? m.formal : m.informal,
        signo: 0,
      })
    }
    lineas.push({
      tabla,
      codigo: CODIGOS.AGUINALDO_SEMESTRE,
      descripcion: 'Total del semestre',
      cantidad: null,
      valorUnitario: null,
      importe: suma,
      signo: 0,
    })
    lineas.push({
      tabla,
      codigo: CODIGOS.AGUINALDO,
      descripcion: 'Aguinaldo (total del semestre / 12)',
      cantidad: null,
      valorUnitario: suma,
      importe: aguinaldo,
      signo: 1,
    })
  }

  let prima = cero
  let materiaGravada = cero
  let totalDescuentosBps = cero
  const mesesConVinculo = meses.length
  const sinAsistencia = meses.filter((m) => m.faltasQueQuitanAsistencia.length > 0)
  const mesesConAsistenciaPerfecta = mesesConVinculo - sinAsistencia.length

  if (sumaFormal.greaterThan(0)) {
    renglones('FORMAL', sumaFormal, aguinaldoFormal)

    // La prima es solo de la parte formal, y de quien aporta en el mes del aguinaldo (§7.7).
    if (entrada.aportaBps && mesesConVinculo > 0) {
      prima = redondearPesos(
        aguinaldoFormalExacto
          .dividedBy(4)
          .times(mesesConAsistenciaPerfecta)
          .dividedBy(mesesConVinculo),
      )
      lineas.push({
        tabla: 'FORMAL',
        codigo: CODIGOS.PRIMA_PRESENTISMO,
        descripcion: `Prima por presentismo (${mesesConAsistenciaPerfecta} de ${mesesConVinculo} meses)`,
        cantidad: null,
        valorUnitario: aguinaldoFormalExacto,
        importe: prima,
        signo: 1,
      })
      for (const m of sinAsistencia) {
        const fechas = m.faltasQueQuitanAsistencia.map((f) => formatearDiaMes(f)).join(', ')
        avisos.push(`Sin asistencia perfecta en ${formatearPeriodo(m.periodo)}: faltó el ${fechas}.`)
      }
    }

    // §6.3 — con aportes la materia gravada lleva los descuentos de cada concepto.
    if (entrada.aportaBps) {
      materiaGravada = aguinaldoFormal.plus(prima)
      lineas.push({
        tabla: 'FORMAL',
        codigo: CODIGOS.MATERIA_GRAVADA,
        descripcion: 'Materia gravada',
        cantidad: null,
        valorUnitario: null,
        importe: materiaGravada,
        signo: 0,
      })
      const descuentos = lineasDeDescuentosBps(materiaGravada, entrada.conceptosBps, 'FORMAL')
      lineas.push(...descuentos.lineas)
      totalDescuentosBps = descuentos.total
    }
  }

  // La parte informal no lleva descuentos ni prima (§7.7).
  if (sumaInformal.greaterThan(0)) renglones('INFORMAL', sumaInformal, aguinaldoInformal)

  if (lineas.length === 0) {
    avisos.push('No hay aguinaldo para liquidar: el semestre no tiene remuneraciones que lo generen.')
  }

  return {
    lineas,
    aguinaldoFormal,
    aguinaldoInformal,
    prima,
    materiaGravada,
    totalDescuentosBps,
    mesesConVinculo,
    mesesConAsistenciaPerfecta,
    avisos,
  }
}

export type ResultadoAguinaldo = TotalesDeCierre &
  Omit<LineasDeAguinaldo, 'lineas'> & {
    periodo: Date
    lineas: LineaLiquidacion[]
  }

/** §7.7 — el aguinaldo como liquidación propia: sus líneas y el cierre de cada libro. */
export function calcularAguinaldo(entrada: EntradaAguinaldo): ResultadoAguinaldo {
  const { lineas: sinCierre, ...resto } = lineasDeAguinaldo(entrada)
  const { lineas, totales } = cerrarTablas(sinCierre, {
    formal: entrada.totalYaLiquidadoFormal,
    informal: entrada.totalYaLiquidadoInformal,
  })
  return { periodo: entrada.periodo, lineas, ...resto, ...totales }
}
