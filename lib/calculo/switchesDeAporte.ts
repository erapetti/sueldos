/**
 * §4.4.1, §7.7, §7.11 — los switches del pago sin aportes viajan en el registro de la serie del
 * aporte a BPS, con su misma vigencia (siempre un día 1).
 *
 * Con aporte, el salario vacacional, su complemento y el aguinaldo rigen siempre: el registro los
 * guarda encendidos y la pantalla los muestra fijos. Sin aporte hay que encenderlos a propósito.
 * «Horas extras sin aportes se consideran para la licencia» y «... para el aguinaldo» no dependen
 * del aporte.
 */

export type SwitchesDeAporte = {
  /** Si la licencia suma al jornal las horas extras sin BPS. La vigencia es la de **las horas**. */
  licenciaIncluyeHorasExtrasSinBps: boolean
  sinAportesGeneraVacacional: boolean
  /** Solo tiene efecto junto con `sinAportesGeneraVacacional` (ver `llevaComplementoVacacional`). */
  sinAportesComplementoVacacional: boolean
  sinAportesGeneraAguinaldo: boolean
  /** Si el aguinaldo suma las horas extras sin BPS del mes. Independiente del aporte. */
  aguinaldoIncluyeHorasExtrasSinBps: boolean
}

/** Lo que guarda el registro: con aporte, vacacional, complemento y aguinaldo van encendidos. */
export function switchesParaGuardar(
  aportaBps: boolean,
  pedidos: Partial<SwitchesDeAporte>,
): SwitchesDeAporte {
  return {
    licenciaIncluyeHorasExtrasSinBps: pedidos.licenciaIncluyeHorasExtrasSinBps ?? false,
    sinAportesGeneraVacacional: aportaBps || (pedidos.sinAportesGeneraVacacional ?? false),
    sinAportesComplementoVacacional: aportaBps || (pedidos.sinAportesComplementoVacacional ?? false),
    sinAportesGeneraAguinaldo: aportaBps || (pedidos.sinAportesGeneraAguinaldo ?? false),
    aguinaldoIncluyeHorasExtrasSinBps: pedidos.aguinaldoIncluyeHorasExtrasSinBps ?? false,
  }
}

/** El registro del alta: aporta o no, y nada encendido a propósito. */
export const SWITCHES_DEL_ALTA = (aportaBps: boolean): SwitchesDeAporte =>
  switchesParaGuardar(aportaBps, {})

type Registro = SwitchesDeAporte & { aportaBps: boolean }

/** ¿Este mes genera salario vacacional? Con aporte siempre; sin aporte, si el switch está encendido. */
export function generaVacacional(r: Registro): boolean {
  return r.aportaBps || r.sinAportesGeneraVacacional
}

/**
 * ¿Lleva el complemento del 15 %? Con aporte siempre (punto 39). Sin aporte, solo si se paga el
 * vacacional **y** está encendido el complemento: el servidor no valida la dependencia, la resuelve
 * este AND.
 */
export function llevaComplementoVacacional(r: Registro): boolean {
  return r.aportaBps || (r.sinAportesGeneraVacacional && r.sinAportesComplementoVacacional)
}

/**
 * ¿Este mes del semestre suma al aguinaldo el sueldo pagado sin aportes (§7.7)? Solo sin aporte y
 * con el switch encendido: quien aporta cobra su sueldo por la tabla formal.
 */
export function generaAguinaldoInformal(r: Registro): boolean {
  return !r.aportaBps && r.sinAportesGeneraAguinaldo
}

/**
 * ¿Este mes del semestre suma al aguinaldo las horas extras sin BPS? Si el switch está encendido
 * y el aguinaldo informal rige: con aporte siempre rige; sin aporte, si está encendido
 * `sinAportesGeneraAguinaldo`. Igual que el complemento, el servidor no valida la dependencia: la
 * resuelve este AND.
 */
export function aguinaldoIncluyeHorasSinBps(r: Registro): boolean {
  return (r.aportaBps || r.sinAportesGeneraAguinaldo) && r.aguinaldoIncluyeHorasExtrasSinBps
}
