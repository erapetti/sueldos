/**
 * §7.11 — valorización de los días de licencia: jornal con horas extras y salario vacacional.
 *
 * Código puro, y es **el** lugar donde se valoriza un día de licencia. Lo usan tres consumidores
 * con la misma matemática y distintos parámetros:
 *
 *  - el salario vacacional de la licencia que se registra (§7.11);
 *  - los renglones de horas extras de licencia de la liquidación mensual (§6.2 pasos 3.2 y 1.1);
 *  - la licencia no gozada y su salario vacacional en la liquidación de egreso (§7.13), que
 *    valoriza `remanente` de `licenciaTramos.ts` con el salario del mes de egreso.
 *
 * El flujo es siempre el mismo: tramos → días con año de origen (`repartirDiasEnTramos`) →
 * `agruparDias` (por año de origen y valor hora) → `jornalDe` → importe. Quien llama decide qué
 * salario y qué meses entran; acá no hay base de datos, sesión ni fechas de hoy.
 */
import Decimal from 'decimal.js'
import { aISO, aPeriodoISO, diasCorridos, sumarDias } from '@/lib/format/dates'
import { redondear2, redondearPesos } from '@/lib/format/money'
import { horasDelDia, hizoLaJornada } from './boletos'
import type { DiaDeBoletos } from './jornada'
import { motivoSinJornada } from './jornada'
import type { DiaDeTramo } from './licenciaTramos'
import type {
  ConceptoBpsResuelto,
  FaltaCalculo,
  FeriadoCalculo,
  HoraExtraCalculo,
  Libro,
  RegimenHoras,
} from './tipos'

// ── Días trabajados y promedio de horas extras de un año ─────────────────────

/**
 * §7.11 — `días_trabajados(A)` en `[desde, hasta]` (Decreto 550/989, art. 14):
 *
 *  - los días con horas en el régimen vigente que no son feriado no laborable, licencia ni falta
 *    por la jornada entera (es `hizoLaJornada` de §6.4, la misma pregunta que los boletos);
 *  - más los días fuera de régimen o feriados no laborables con algún renglón de horas extras,
 *    también de 0 horas (§4.5).
 *
 * El día de licencia no entra por la segunda vía: tiene régimen, no está «fuera» de él.
 */
export function diasTrabajadosEnRango(entrada: {
  desde: Date
  hasta: Date
  fechaIngreso: Date
  fechaEgreso: Date | null
  /** El régimen vigente del día (§5.2); `null` si no hay: se lo trata como sin horas. */
  regimenDe: (f: Date) => RegimenHoras | null
  feriados: readonly FeriadoCalculo[]
  diasLicencia: readonly Date[]
  faltas: readonly FaltaCalculo[]
  horasExtras: readonly Pick<HoraExtraCalculo, 'fecha'>[]
}): number {
  const noLaborables = new Set(entrada.feriados.filter((f) => f.noLaborable).map((f) => aISO(f.fecha)))
  const licencia = new Set(entrada.diasLicencia.map(aISO))
  const conHoras = new Set(entrada.horasExtras.map((h) => aISO(h.fecha)))
  const horasFaltadas = new Map<string, number>()
  for (const f of entrada.faltas) {
    const clave = aISO(f.fecha)
    horasFaltadas.set(clave, (horasFaltadas.get(clave) ?? 0) + f.horas.toNumber())
  }

  let total = 0
  const dias = diasCorridos(entrada.desde, entrada.hasta)
  for (let i = 0; i < dias; i += 1) {
    const f = sumarDias(entrada.desde, i)
    const clave = aISO(f)
    const regimen = entrada.regimenDe(f)
    const dia: DiaDeBoletos = {
      horasRegimen: regimen ? horasDelDia(regimen, f).toNumber() : 0,
      feriadoNoLaborable: noLaborables.has(clave),
      enLicencia: licencia.has(clave),
      dentroDelVinculo:
        f.getTime() >= entrada.fechaIngreso.getTime() &&
        (!entrada.fechaEgreso || f.getTime() <= entrada.fechaEgreso.getTime()),
    }
    if (hizoLaJornada(dia, horasFaltadas.get(clave) ?? 0)) {
      total += 1
      continue
    }
    const motivo = motivoSinJornada(dia)
    if ((motivo === 'SIN_REGIMEN' || motivo === 'FERIADO_NO_LABORABLE') && conHoras.has(clave)) {
      total += 1
    }
  }
  return total
}

/** Horas extras promedio por día trabajado, por recargo (§7.11). */
export type PromedioAnual = {
  anio: number
  diasTrabajados: number
  conBps: { recargoPct: number; horasDiarias: Decimal }[]
  sinBps: { recargoPct: number; horasDiarias: Decimal }[]
}

function promediarPorRecargo(
  horas: readonly { recargoPct: number; horas: Decimal }[],
  diasTrabajados: number,
): { recargoPct: number; horasDiarias: Decimal }[] {
  if (diasTrabajados <= 0) return []
  const porRecargo = new Map<number, Decimal>()
  for (const h of horas) {
    porRecargo.set(h.recargoPct, (porRecargo.get(h.recargoPct) ?? new Decimal(0)).plus(h.horas))
  }
  return [...porRecargo.entries()]
    .filter(([, total]) => total.greaterThan(0))
    .map(([recargoPct, total]) => ({ recargoPct, horasDiarias: total.dividedBy(diasTrabajados) }))
    .sort((a, b) => a.recargoPct - b.recargoPct)
}

/**
 * §7.11 — `horas_diarias(A, r)` con y sin BPS: las horas extras del año divididas por los días
 * trabajados. Sin días trabajados no hay promedio y el jornal de horas extras vale 0.
 *
 * No entran las horas en feriados no laborables del §6.2 paso 3.1, que no son horas extras: las
 * cargadas al 0 % con BPS en un feriado no laborable, hasta las horas del régimen de ese día.
 * `horasExtras` debe venir ya recortada al rango del año.
 */
export function promedioAnual(entrada: {
  anio: number
  diasTrabajados: number
  horasExtras: readonly HoraExtraCalculo[]
  feriados: readonly FeriadoCalculo[]
  regimenDe: (f: Date) => RegimenHoras | null
}): PromedioAnual {
  const noLaborables = new Set(entrada.feriados.filter((f) => f.noLaborable).map((f) => aISO(f.fecha)))

  // El desglose del paso 3.1: por fecha de feriado, las horas al 0 % con BPS topeadas por el régimen.
  const alCeroEnFeriado = new Map<string, { fecha: Date; horas: Decimal }>()
  for (const h of entrada.horasExtras) {
    if (!h.conBps || h.recargoPct !== 0) continue
    const clave = aISO(h.fecha)
    if (!noLaborables.has(clave)) continue
    const previo = alCeroEnFeriado.get(clave)
    if (previo) previo.horas = previo.horas.plus(h.horas)
    else alCeroEnFeriado.set(clave, { fecha: h.fecha, horas: h.horas })
  }
  let enFeriados = new Decimal(0)
  for (const { fecha, horas } of alCeroEnFeriado.values()) {
    const regimen = entrada.regimenDe(fecha)
    enFeriados = enFeriados.plus(Decimal.min(horas, regimen ? horasDelDia(regimen, fecha) : 0))
  }

  const conBps = entrada.horasExtras
    .filter((h) => h.conBps)
    .map((h) => ({ recargoPct: h.recargoPct, horas: h.horas }))
  if (enFeriados.greaterThan(0)) conBps.push({ recargoPct: 0, horas: enFeriados.negated() })

  return {
    anio: entrada.anio,
    diasTrabajados: entrada.diasTrabajados,
    conBps: promediarPorRecargo(conBps, entrada.diasTrabajados),
    sinBps: promediarPorRecargo(
      entrada.horasExtras.filter((h) => !h.conBps).map((h) => ({ recargoPct: h.recargoPct, horas: h.horas })),
      entrada.diasTrabajados,
    ),
  }
}

/** `horas_mensuales(A) = Σ por recargo r horas_diarias(A, r) × 30`, para mostrarlo (§7.11). */
export function horasMensuales(promedios: readonly { horasDiarias: Decimal }[]): Decimal {
  return redondear2(promedios.reduce((acc, p) => acc.plus(p.horasDiarias), new Decimal(0)).times(30))
}

const valorConRecargo = (valorHora: Decimal, recargoPct: number) =>
  valorHora.times(new Decimal(1).plus(new Decimal(recargoPct).dividedBy(100)))

/** `jornal_horas_extras(A)`: `Σ por recargo r ( horas_diarias(A, r) × valor_hora × (1 + r / 100) )`. Sin redondear. */
export function jornalDeHorasExtras(
  promedios: readonly { recargoPct: number; horasDiarias: Decimal }[],
  valorHora: Decimal,
): Decimal {
  return promedios.reduce(
    (acc, p) => acc.plus(p.horasDiarias.times(valorConRecargo(valorHora, p.recargoPct))),
    new Decimal(0),
  )
}

// ── Días con su valor hora ───────────────────────────────────────────────────

/**
 * Lo que cambia mes a mes y que valoriza un día de licencia (§4.3, §4.3.1, §4.11, §5.2): el sueldo,
 * el valor hora que sale de él, el valor hora «en negro» y los conceptos BPS de **ese** mes. Una
 * licencia que cruza un cambio —el aumento de julio o el de enero— tiene días con valores distintos.
 */
export type ValoresDelMes = {
  /** Sueldo mensual vigente: el jornal es `salario / 30`. */
  salario: Decimal
  conceptosBps: readonly ConceptoBpsResuelto[]
  valorHora: Decimal
  /** `null` si el empleado no tiene valor hora «en negro» cargado: no hay horas sin BPS que valorizar. */
  valorHoraNegro: Decimal | null
}

/**
 * Los días de una licencia que comparten año de origen y valores del mes, y por lo tanto jornal.
 * Una licencia que cruza un cambio de sueldo (§4.3) da dos grupos aunque sean del mismo año de origen.
 */
export type GrupoDeDias = {
  anioOrigen: number
  adelantado: boolean
  salario: Decimal
  conceptosBps: readonly ConceptoBpsResuelto[]
  valorHora: Decimal
  valorHoraNegro: Decimal | null
  /** Siempre un entero: cada día es de un solo año de origen. */
  dias: Decimal
  desde: Date
  hasta: Date
}

/**
 * Agrupa los días por año de origen y valores del mes (los vigentes **en cada día**, §7.11), del
 * más viejo al más nuevo. `valoresDe` resuelve las series del mes de esa fecha.
 */
export function agruparDias(
  dias: readonly DiaDeTramo[],
  valoresDe: (f: Date) => ValoresDelMes,
): GrupoDeDias[] {
  const grupos = new Map<string, GrupoDeDias>()
  for (const dia of dias) {
    const v = valoresDe(dia.fecha)
    const bps = v.conceptosBps.map((c) => `${c.concepto}:${c.porcentaje.toString()}`).join(',')
    const clave = [
      dia.anioOrigen,
      v.salario.toString(),
      v.valorHora.toString(),
      v.valorHoraNegro?.toString() ?? '',
      bps,
    ].join('|')
    const previo = grupos.get(clave)
    if (previo) {
      previo.dias = previo.dias.plus(1)
      if (dia.fecha.getTime() > previo.hasta.getTime()) previo.hasta = dia.fecha
      if (dia.fecha.getTime() < previo.desde.getTime()) previo.desde = dia.fecha
    } else {
      grupos.set(clave, {
        anioOrigen: dia.anioOrigen,
        adelantado: dia.adelantado,
        salario: v.salario,
        conceptosBps: v.conceptosBps,
        valorHora: v.valorHora,
        valorHoraNegro: v.valorHoraNegro,
        dias: new Decimal(1),
        desde: dia.fecha,
        hasta: dia.fecha,
      })
    }
  }
  return [...grupos.values()].sort(
    (a, b) => a.anioOrigen - b.anioOrigen || a.desde.getTime() - b.desde.getTime(),
  )
}

/** Los dos componentes de horas extras del jornal de un grupo, sin redondear (§7.11). */
export type JornalDeHorasExtras = {
  conBps: Decimal
  sinBps: Decimal
  /** `horas_mensuales(A)` de cada componente, para el rótulo. */
  horasMensualesConBps: Decimal
  horasMensualesSinBps: Decimal
}

/**
 * El jornal de horas extras de un grupo. `incluirSinBps` es `licencia_incluye_horas_extras_sin_bps`
 * del empleado (§4.2): apagado, la parte sin BPS vale 0. Sin promedio del año (nunca hubo horas
 * ni días) todo vale 0.
 */
export function jornalDeHorasExtrasDelGrupo(
  grupo: Pick<GrupoDeDias, 'valorHora' | 'valorHoraNegro'>,
  promedio: PromedioAnual | undefined,
  incluirSinBps: boolean,
): JornalDeHorasExtras {
  const sinBpsPromedio = incluirSinBps && grupo.valorHoraNegro ? (promedio?.sinBps ?? []) : []
  const conBpsPromedio = promedio?.conBps ?? []
  return {
    conBps: jornalDeHorasExtras(conBpsPromedio, grupo.valorHora),
    sinBps: grupo.valorHoraNegro
      ? jornalDeHorasExtras(sinBpsPromedio, grupo.valorHoraNegro)
      : new Decimal(0),
    horasMensualesConBps: horasMensuales(conBpsPromedio),
    horasMensualesSinBps: horasMensuales(sinBpsPromedio),
  }
}

// ── Salario vacacional ───────────────────────────────────────────────────────

export type DescuentoDeVacacional = { concepto: string; porcentaje: Decimal; importe: Decimal }

/** Un renglón del salario vacacional: un grupo de días con su jornal y su líquido. */
export type RenglonDeVacacional = {
  anioOrigen: number
  adelantado: boolean
  desde: Date
  hasta: Date
  dias: Decimal
  valorHora: Decimal
  /** `salario_mensual / 30`. */
  jornalSalario: Decimal
  /** `jornal_horas_extras(A)` con BPS. */
  jornalHorasExtras: Decimal
  horasMensuales: Decimal
  /** `jornal(A) × días`, redondeado: la materia sobre la que se calculan los descuentos. */
  bruto: Decimal
  /** Una línea por concepto BPS, redondeada (§6.3). No se liquidan: explican el líquido. */
  descuentos: DescuentoDeVacacional[]
  /** `bruto − Σ descuentos` = `jornal_liquido(A) × días`. Es lo que se paga, en el libro formal. */
  liquido: Decimal
}

/** El salario vacacional por horas extras sin BPS de un año de origen: va a la tabla informal y no lleva descuentos. */
export type RenglonSinBps = {
  anioOrigen: number
  desde: Date
  hasta: Date
  dias: Decimal
  valorHoraNegro: Decimal
  jornal: Decimal
  horasMensuales: Decimal
  importe: Decimal
}

export type SalarioVacacionalCalculado = {
  /**
   * La tabla (y el libro) de los renglones con el líquido: la formal si aporta, la informal si no
   * aporta y el empleado cobra igual el vacacional (§7.11). Las horas sin BPS van siempre a la
   * informal, así que sin aportes todo cae en la misma tabla única.
   */
  tablaDeRenglones: Libro
  renglones: RenglonDeVacacional[]
  sinBps: RenglonSinBps[]
  totalFormal: Decimal
  totalInformal: Decimal
}

/**
 * §7.11 — `salario_vacacional = Σ por tramo ( jornal_liquido(A) × días del tramo )`, con
 *
 *   jornal(A)         = salario_mensual / 30 + jornal_horas_extras(A)
 *   jornal_liquido(A) = jornal(A) − descuentos_BPS(jornal(A))
 *
 * Los importes se redondean por renglón (§6.7): el bruto del grupo, y cada descuento sobre ese
 * bruto —no sobre el jornal diario, que acumularía el error de redondeo por cada día—. Las
 * horas extras sin BPS suman aparte, en la tabla informal y sin descuentos.
 *
 * El sueldo, el valor hora y los conceptos BPS son los de cada grupo, o sea los del mes de cada
 * día de la licencia. Los conceptos BPS **no se descuentan del pago**: sirven para llegar al
 * líquido, que es lo que se paga. Quien llama decide si corresponde salario vacacional (solo con
 * aportes): esta función no mira `aporta_bps`.
 */
export function calcularSalarioVacacional(entrada: {
  grupos: readonly GrupoDeDias[]
  /**
   * Aporta al BPS en el mes de `fecha_desde`. Si no aporta no hay conceptos que aplicar —aunque un
   * mes posterior de la licencia sí aporte— y todo va a la tabla informal (§7.11).
   */
  aportaBps: boolean
  promedios: ReadonlyMap<number, PromedioAnual>
  incluirHorasSinBps: boolean
}): SalarioVacacionalCalculado {
  const renglones: RenglonDeVacacional[] = []
  const sinBps: RenglonSinBps[] = []

  for (const g of entrada.grupos) {
    const he = jornalDeHorasExtrasDelGrupo(g, entrada.promedios.get(g.anioOrigen), entrada.incluirHorasSinBps)

    const jornalSalario = g.salario.dividedBy(30)
    const jornal = jornalSalario.plus(he.conBps)
    const bruto = redondearPesos(jornal.times(g.dias))
    const descuentos = (entrada.aportaBps ? g.conceptosBps : []).map((c) => ({
      concepto: c.concepto,
      porcentaje: c.porcentaje,
      importe: redondearPesos(bruto.times(c.porcentaje).dividedBy(100)),
    }))
    const totalDescuentos = descuentos.reduce((acc, d) => acc.plus(d.importe), new Decimal(0))
    renglones.push({
      anioOrigen: g.anioOrigen,
      adelantado: g.adelantado,
      desde: g.desde,
      hasta: g.hasta,
      dias: g.dias,
      valorHora: g.valorHora,
      jornalSalario,
      jornalHorasExtras: he.conBps,
      horasMensuales: he.horasMensualesConBps,
      bruto,
      descuentos,
      liquido: bruto.minus(totalDescuentos),
    })

    const importeSinBps = redondearPesos(he.sinBps.times(g.dias))
    if (g.valorHoraNegro && importeSinBps.greaterThan(0)) {
      sinBps.push({
        anioOrigen: g.anioOrigen,
        desde: g.desde,
        hasta: g.hasta,
        dias: g.dias,
        valorHoraNegro: g.valorHoraNegro,
        jornal: he.sinBps,
        horasMensuales: he.horasMensualesSinBps,
        importe: importeSinBps,
      })
    }
  }

  const totalRenglones = renglones.reduce((acc, r) => acc.plus(r.liquido), new Decimal(0))
  const totalSinBps = sinBps.reduce((acc, r) => acc.plus(r.importe), new Decimal(0))
  return {
    tablaDeRenglones: entrada.aportaBps ? 'FORMAL' : 'INFORMAL',
    renglones,
    sinBps,
    totalFormal: entrada.aportaBps ? totalRenglones : new Decimal(0),
    totalInformal: entrada.aportaBps ? totalSinBps : totalRenglones.plus(totalSinBps),
  }
}

// ── Horas extras de licencia en el sueldo (§6.2 pasos 3.2 y 1.1) ─────────────

export type RenglonDeHorasExtrasDeLicencia = {
  anioOrigen: number
  dias: Decimal
  valorHora: Decimal
  horasMensuales: Decimal
  /** `jornal_horas_extras(A)`, sin redondear. */
  jornal: Decimal
  /** `jornal × días`, redondeado a pesos. */
  importe: Decimal
}

/**
 * §6.2 pasos 3.2 y 1.1 — un renglón por año de origen (y valor hora) de los días de licencia que
 * caen en el mes: `jornal_horas_extras(año) × días`. Los de horas con BPS van a la tabla formal y
 * son materia gravada; los de horas sin BPS, a la informal, y solo si el empleado las incluye.
 * Un renglón en 0 no se emite.
 */
export function renglonesDeHorasExtrasDeLicencia(entrada: {
  grupos: readonly GrupoDeDias[]
  promedios: ReadonlyMap<number, PromedioAnual>
  incluirHorasSinBps: boolean
}): { conBps: RenglonDeHorasExtrasDeLicencia[]; sinBps: RenglonDeHorasExtrasDeLicencia[] } {
  const conBps: RenglonDeHorasExtrasDeLicencia[] = []
  const sinBps: RenglonDeHorasExtrasDeLicencia[] = []
  for (const g of entrada.grupos) {
    const he = jornalDeHorasExtrasDelGrupo(g, entrada.promedios.get(g.anioOrigen), entrada.incluirHorasSinBps)
    const conBpsImporte = redondearPesos(he.conBps.times(g.dias))
    if (conBpsImporte.greaterThan(0)) {
      conBps.push({
        anioOrigen: g.anioOrigen,
        dias: g.dias,
        valorHora: g.valorHora,
        horasMensuales: he.horasMensualesConBps,
        jornal: he.conBps,
        importe: conBpsImporte,
      })
    }
    const sinBpsImporte = redondearPesos(he.sinBps.times(g.dias))
    if (g.valorHoraNegro && sinBpsImporte.greaterThan(0)) {
      sinBps.push({
        anioOrigen: g.anioOrigen,
        dias: g.dias,
        valorHora: g.valorHoraNegro,
        horasMensuales: he.horasMensualesSinBps,
        jornal: he.sinBps,
        importe: sinBpsImporte,
      })
    }
  }
  return { conBps, sinBps }
}

/** Clave `AAAA-MM` de una fecha, para resolver las series por mes. */
export const claveDeMes = aPeriodoISO
