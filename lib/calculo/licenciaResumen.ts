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
}

export type ResumenDeRenglonVacacional = {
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
  incluirHorasSinBps: boolean
  aportaBps: boolean
  /** El campo del empleado: con él encendido, quien no aporta cobra el vacacional en la tabla informal. */
  sinAportesGeneraVacacional: boolean
  /** `null` si no aporta en el mes de `fecha_desde` y el empleado no cobra vacacional sin aportes. */
  vacacional: {
    renglones: ResumenDeRenglonVacacional[]
    sinBps: { anioOrigen: number; desde: string; hasta: string; dias: string; jornal: string; importe: string }[]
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
  incluirHorasSinBps: boolean
  aportaBps: boolean
  sinAportesGeneraVacacional: boolean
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
      }
    }),
    incluirHorasSinBps: e.incluirHorasSinBps,
    aportaBps: e.aportaBps,
    sinAportesGeneraVacacional: e.sinAportesGeneraVacacional,
    vacacional: e.vacacional && {
      renglones: e.vacacional.renglones.map((r) => ({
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
      totalFormal: e.vacacional.totalFormal.toString(),
      totalInformal: e.vacacional.totalInformal.toString(),
    },
  }
}
