/**
 * §4.2.3 — estado derivado del empleado.
 *
 * No se persiste: se calcula a la fecha de hoy. La versión de producción lo resuelve en la
 * misma consulta que lista los empleados (§11); esta función es la definición de referencia
 * y la que se testea.
 */
import { anio, dia, fecha, mismoPeriodo, primerDiaDelMes, sumarMeses } from '@/lib/format/dates'

export type EstadoEmpleado = 'FALTA_PAGAR' | 'FALTA_LIQUIDACION' | 'BAJA' | 'ACTIVO'

export type EntradaEstado = {
  hoy: Date
  fechaIngreso: Date
  fechaEgreso: Date | null
  /** Períodos (primer día del mes) con liquidación MENSUAL confirmada y no anulada. */
  periodosMensualesConfirmados: readonly Date[]
  /** Períodos (primer día del mes) con liquidación AGUINALDO confirmada y no anulada (§7.7). */
  periodosAguinaldoConfirmados: readonly Date[]
  /**
   * §7.7 — si el último aguinaldo vencido tiene algo que liquidar: la empleada aporta en el mes del
   * aguinaldo o tiene encendido `sin_aportes_genera_aguinaldo`. Sin eso el semestre no genera
   * aguinaldo, no hay nada que confirmar y el estado reclamaría para siempre un aguinaldo imposible.
   */
  aguinaldoGeneraImporte: boolean
  /**
   * §4.2.3 — existe alguna liquidación confirmada, de cualquier período y tipo, sin ningún
   * movimiento de cuenta corriente de tipo PAGO vinculado.
   */
  hayLiquidacionImpaga: boolean
}

/**
 * El umbral del §4.2.3 a partir del cual se espera tener liquidado el mes en curso.
 *
 * Es también el día desde el que se habilita el botón de confirmar la liquidación del mes
 * (`sePuedeConfirmar`, en `lib/calculo/periodos.ts`). Un solo número para las dos cosas: el
 * día en que la empleada empieza a figurar «Falta liquidación» es el día en que se puede
 * liquidar.
 */
export const DIA_UMBRAL_LIQUIDACION = 23

/**
 * §7.7 — el día de junio y de diciembre a partir del cual un aguinaldo sin confirmar hace que la
 * empleada figure «Falta liquidación». Es un criterio de la aplicación, más temprano que los plazos
 * legales —30/06 y, en diciembre, dentro de los 10 días anteriores al 24/12—, para que el aviso
 * llegue antes del vencimiento.
 */
export const DIA_AVISO_AGUINALDO = 15

/**
 * El período (1/6 o 1/12) del último aguinaldo cuyo aviso ya corrió a `hoy`: el de diciembre
 * desde el 15/12, el de junio desde el 15/06, y hasta el 15/06 el de diciembre del año anterior.
 * Sigue siendo ese hasta que llega el aviso del siguiente, así que un aguinaldo sin confirmar no
 * deja de reclamarse el 1° de enero.
 */
export function ultimoAguinaldoVencido(hoy: Date): Date {
  const a = anio(hoy)
  if (hoy.getTime() >= fecha(a, 12, DIA_AVISO_AGUINALDO).getTime()) return fecha(a, 12, 1)
  if (hoy.getTime() >= fecha(a, 6, DIA_AVISO_AGUINALDO).getTime()) return fecha(a, 6, 1)
  return fecha(a - 1, 12, 1)
}

/**
 * §7.7 — el aguinaldo `periodo` le corresponde a quien tuvo vínculo en su mes **y** empezó antes: un
 * empleado que ingresó en diciembre no tiene meses de junio a noviembre, y el que egresó antes de
 * junio cobra su aguinaldo en la liquidación final (§7.13).
 */
function leCorrespondeAguinaldo(periodo: Date, fechaIngreso: Date, fechaEgreso: Date | null): boolean {
  const p = periodo.getTime()
  if (primerDiaDelMes(fechaIngreso).getTime() >= p) return false
  if (fechaEgreso && primerDiaDelMes(fechaEgreso).getTime() < p) return false
  return true
}

/**
 * Un período cuenta solo si el empleado tuvo vínculo vigente en ese mes:
 * `>= mes de fechaIngreso` y `<= mes de fechaEgreso` si existe.
 */
function tuvoVinculoEn(periodo: Date, fechaIngreso: Date, fechaEgreso: Date | null): boolean {
  const p = primerDiaDelMes(periodo).getTime()
  if (p < primerDiaDelMes(fechaIngreso).getTime()) return false
  if (fechaEgreso && p > primerDiaDelMes(fechaEgreso).getTime()) return false
  return true
}

function hayConfirmadaDe(periodos: readonly Date[], periodo: Date): boolean {
  return periodos.some((p) => mismoPeriodo(p, periodo))
}

export function faltaLiquidacion(entrada: EntradaEstado): boolean {
  const { hoy, fechaIngreso, fechaEgreso, periodosMensualesConfirmados } = entrada

  const m0 = primerDiaDelMes(hoy)
  const m1 = sumarMeses(m0, -1)

  const faltaM0 =
    dia(hoy) >= DIA_UMBRAL_LIQUIDACION &&
    tuvoVinculoEn(m0, fechaIngreso, fechaEgreso) &&
    !hayConfirmadaDe(periodosMensualesConfirmados, m0)

  const faltaM1 =
    tuvoVinculoEn(m1, fechaIngreso, fechaEgreso) &&
    !hayConfirmadaDe(periodosMensualesConfirmados, m1)

  // §7.7 — el aguinaldo vencido sin confirmar, siempre que tenga algo que liquidar.
  const aguinaldo = ultimoAguinaldoVencido(hoy)
  const faltaAguinaldo =
    entrada.aguinaldoGeneraImporte &&
    leCorrespondeAguinaldo(aguinaldo, fechaIngreso, fechaEgreso) &&
    !hayConfirmadaDe(entrada.periodosAguinaldoConfirmados, aguinaldo)

  return faltaM0 || faltaM1 || faltaAguinaldo
}

/**
 * §4.2.3 — el estado resultante es el primero de la tabla que se cumple. El orden es
 * normativo: un empleado dado de baja con la liquidación final impaga muestra "Falta pagar",
 * no "Baja".
 */
export function estadoEmpleado(entrada: EntradaEstado): EstadoEmpleado {
  if (entrada.hayLiquidacionImpaga) return 'FALTA_PAGAR'
  if (faltaLiquidacion(entrada)) return 'FALTA_LIQUIDACION'
  if (entrada.fechaEgreso) return 'BAJA'
  return 'ACTIVO'
}

export const ETIQUETAS_ESTADO: Record<EstadoEmpleado, string> = {
  FALTA_PAGAR: 'Falta pagar',
  FALTA_LIQUIDACION: 'Falta liquidación',
  BAJA: 'Baja',
  ACTIVO: 'Activo',
}
