/**
 * §4.4.1, §7.7, §7.11 — los switches del pago sin aportes viajan en el registro de la serie del
 * aporte a BPS, con su misma vigencia (siempre un día 1).
 *
 * Con aporte, el salario vacacional y el aguinaldo rigen siempre: el registro los guarda
 * encendidos y la pantalla los muestra fijos. Sin aporte hay que encenderlos a propósito.
 * «Horas extras sin aportes se consideran para la licencia» y «... para el aguinaldo» no dependen
 * del aporte.
 *
 * **El complemento no se fuerza.** Con aporte, el 15 % de la parte formal se paga siempre, pero
 * el switch decide el 15 % del salario vacacional por las horas extras sin BPS, que es informal
 * (`llevaComplementoSinBps`). Todos los switches «sin aportes» deciden solo la parte informal.
 */

export type SwitchesDeAporte = {
  /** Si la licencia suma al jornal las horas extras sin BPS. La vigencia es la de **las horas**. */
  licenciaIncluyeHorasExtrasSinBps: boolean
  sinAportesGeneraVacacional: boolean
  /**
   * El 15 % de la parte informal del salario vacacional. Solo tiene efecto junto con
   * `sinAportesGeneraVacacional` (ver `llevaComplementoVacacional` y `llevaComplementoSinBps`).
   */
  sinAportesComplementoVacacional: boolean
  sinAportesGeneraAguinaldo: boolean
  /** Si el aguinaldo suma las horas extras sin BPS del mes. Independiente del aporte. */
  aguinaldoIncluyeHorasExtrasSinBps: boolean
}

/**
 * Lo que guarda el registro: con aporte, vacacional y aguinaldo van encendidos. El complemento
 * guarda lo pedido y, si no se pide nada —el alta—, arranca encendido con aporte: es lo que regía
 * antes de que el switch decidiera el 15 % de las horas sin BPS.
 */
export function switchesParaGuardar(
  aportaBps: boolean,
  pedidos: Partial<SwitchesDeAporte>,
): SwitchesDeAporte {
  return {
    licenciaIncluyeHorasExtrasSinBps: pedidos.licenciaIncluyeHorasExtrasSinBps ?? false,
    sinAportesGeneraVacacional: aportaBps || (pedidos.sinAportesGeneraVacacional ?? false),
    sinAportesComplementoVacacional: pedidos.sinAportesComplementoVacacional ?? aportaBps,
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
 * ¿Los renglones del tramo llevan el complemento del 15 %? Con aporte siempre (punto 39): es la
 * parte formal y el switch no la toca. Sin aporte, solo si se paga el
 * vacacional **y** está encendido el complemento: el servidor no valida la dependencia, la resuelve
 * este AND.
 */
export function llevaComplementoVacacional(r: Registro): boolean {
  return r.aportaBps || (r.sinAportesGeneraVacacional && r.sinAportesComplementoVacacional)
}

/**
 * ¿El salario vacacional por las horas extras sin BPS lleva el 15 %? Es informal con o sin aporte,
 * así que lo decide el switch: sin aporte coincide con `llevaComplementoVacacional`; con aporte es
 * el switch solo, porque el vacacional rige siempre.
 */
export function llevaComplementoSinBps(r: Registro): boolean {
  return generaVacacional(r) && r.sinAportesComplementoVacacional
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
