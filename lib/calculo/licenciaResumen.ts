/**
 * §7.11 — lo que el diálogo de licencia muestra, en una forma serializable (todo texto y números).
 *
 * El mismo resumen va al `snapshot` de la liquidación del salario vacacional (§4.14): lo que se
 * mostró al confirmar es lo que queda guardado. No importa nada del servidor, así que el cliente
 * puede usar sus tipos.
 */
import type Decimal from 'decimal.js'
import { aISO } from '@/lib/format/dates'
import { horasMensuales, type SalarioVacacionalCalculado, type PromedioAnual } from './licenciaValor'
import type { DesgloseDiasHabiles } from './licencias'
import type { Tramo } from './licenciaTramos'

/** Un tramo de la licencia, con el promedio de horas extras de su año de origen (§7.11). */
export type ResumenDeTramo = {
  anioOrigen: number
  dias: string
  /** Licencia adelantada: el año de origen todavía no cerró. */
  adelantado: boolean
  /** `horas_mensuales(A)` con BPS, para decir «promedio N h por mes». */
  horasMensuales: string
  horasMensualesSinBps: string
  /** Algún mes del año tenía encendido «horas extras en la licencia» cuando se hicieron las horas. */
  horasSinBpsIncluidas: boolean
}

export type ResumenDeRenglonVacacional = {
  /** La tabla del líquido: la formal si el tramo aporta, la informal si no (§7.11). */
  tabla: 'FORMAL' | 'INFORMAL'
  anioOrigen: number
  desde: string
  hasta: string
  dias: string
  valorHora: string
  jornalSalario: string
  jornalHorasExtras: string
  bruto: string
  descuentos: { concepto: string; porcentaje: string; importe: string }[]
  liquido: string
}

export type ResumenDeLicencia = {
  diasCorridos: number
  domingos: number
  feriados: number
  diasHabiles: string
  saldoAntes: string
  saldoDespues: string
  /** §4.15.3 — el período tiene menos de 10 días hábiles: se puede guardar igual. */
  fraccionamientoCorto: boolean
  /** §4.15.3 — empieza en domingo o en un día con 0 horas en el régimen: se puede guardar igual. */
  comienzaEnDescanso: boolean
  tramos: ResumenDeTramo[]
  /** Alguno de los años de origen incluye las horas extras sin BPS. */
  incluirHorasSinBps: boolean
  /** Los tramos que no generan salario vacacional: sin aporte y con el switch apagado (§7.11). */
  sinVacacional: { desde: string; hasta: string; dias: string }[]
  /** `null` si ningún tramo genera salario vacacional. */
  vacacional: {
    renglones: ResumenDeRenglonVacacional[]
    sinBps: { anioOrigen: number; desde: string; hasta: string; dias: string; jornal: string; importe: string }[]
    /** §7.11 — el 15 % del convenio de 2016, uno por tabla. Ya está sumado en los totales. */
    complementarios: { tabla: 'FORMAL' | 'INFORMAL'; base: string; porcentaje: string; importe: string }[]
    totalFormal: string
    totalInformal: string
  } | null
}

/** Mínimo de días hábiles de un período de licencia fraccionada (§4.15.3). */
export const MINIMO_DIAS_FRACCIONADA = 10

type Evaluada = {
  desglose: DesgloseDiasHabiles
  saldoAntes: Decimal
  saldoDespues: Decimal
  comienzaEnDescanso: boolean
  tramos: readonly Tramo[]
  promedios: readonly PromedioAnual[]
  /** Los tramos sin salario vacacional (§7.11). */
  sinVacacional: SalarioVacacionalCalculado['sinVacacional']
  /** `null` si ningún tramo genera salario vacacional. */
  vacacional: SalarioVacacionalCalculado | null
}

export function resumirLicencia(e: Evaluada): ResumenDeLicencia {
  const porAnio = new Map(e.promedios.map((p) => [p.anio, p]))
  return {
    diasCorridos: e.desglose.diasCorridos,
    domingos: e.desglose.domingos,
    feriados: e.desglose.feriados,
    diasHabiles: e.desglose.diasHabiles.toString(),
    saldoAntes: e.saldoAntes.toString(),
    saldoDespues: e.saldoDespues.toString(),
    fraccionamientoCorto: e.desglose.diasHabiles.lessThan(MINIMO_DIAS_FRACCIONADA),
    comienzaEnDescanso: e.comienzaEnDescanso,
    tramos: e.tramos.map((t) => {
      const p = porAnio.get(t.anioOrigen)
      return {
        anioOrigen: t.anioOrigen,
        dias: t.dias.toString(),
        adelantado: t.adelantado,
        horasMensuales: horasMensuales(p?.conBps ?? []).toString(),
        horasMensualesSinBps: horasMensuales(p?.sinBps ?? []).toString(),
        horasSinBpsIncluidas: p?.sinBpsIncluido ?? false,
      }
    }),
    incluirHorasSinBps: e.promedios.some((p) => p.sinBpsIncluido),
    sinVacacional: e.sinVacacional.map((t) => ({
      desde: aISO(t.desde),
      hasta: aISO(t.hasta),
      dias: t.dias.toString(),
    })),
    vacacional: e.vacacional && {
      renglones: e.vacacional.renglones.map((r) => ({
        tabla: r.tabla,
        anioOrigen: r.anioOrigen,
        desde: aISO(r.desde),
        hasta: aISO(r.hasta),
        dias: r.dias.toString(),
        valorHora: r.valorHora.toString(),
        jornalSalario: r.jornalSalario.toFixed(2),
        jornalHorasExtras: r.jornalHorasExtras.toFixed(2),
        bruto: r.bruto.toString(),
        descuentos: r.descuentos.map((d) => ({
          concepto: d.concepto,
          porcentaje: d.porcentaje.toString(),
          importe: d.importe.toString(),
        })),
        liquido: r.liquido.toString(),
      })),
      sinBps: e.vacacional.sinBps.map((r) => ({
        anioOrigen: r.anioOrigen,
        desde: aISO(r.desde),
        hasta: aISO(r.hasta),
        dias: r.dias.toString(),
        jornal: r.jornal.toFixed(2),
        importe: r.importe.toString(),
      })),
      complementarios: e.vacacional.complementarios.map((c) => ({
        tabla: c.tabla,
        base: c.base.toString(),
        porcentaje: c.porcentaje.toString(),
        importe: c.importe.toString(),
      })),
      totalFormal: e.vacacional.totalFormal.toString(),
      totalInformal: e.vacacional.totalInformal.toString(),
    },
  }
}
