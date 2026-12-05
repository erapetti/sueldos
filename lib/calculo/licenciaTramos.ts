/**
 * §4.15.5 — año de origen de los días gozados: cada licencia queda partida en **tramos**
 * `(año_origen, días)`.
 *
 * Código puro, y a propósito independiente de quién pregunta: la licencia que se registra
 * (§7.11), la liquidación mensual con días de licencia (§6.2 paso 3.2) y la liquidación de egreso
 * (§7.13, que valoriza el saldo que queda por año de origen) usan el mismo reparto. Como el resto
 * del libro, los tramos se calculan en el momento y no se guardan.
 */
import Decimal from 'decimal.js'
import { anio, maxFecha } from '@/lib/format/dates'
import {
  generacionHasta,
  type AsientoLicencia,
  type GeneracionAnual,
} from './licencias'

export type Tramo = {
  anioOrigen: number
  dias: Decimal
  /**
   * `true` si son días de una licencia adelantada: no había generada suficiente, y el año de
   * origen es el que todavía no cerró (el próximo al último que generó días).
   */
  adelantado: boolean
}

export type ConsumoDeLicencias = {
  /** Los tramos de cada asiento al debe, por id de asiento (`GOCE` y `AJUSTE`). */
  tramosPorAsiento: Map<string, Tramo[]>
  /**
   * Lo que queda de cada año de origen a `referencia`, del más viejo al más nuevo, solo los años
   * con días a favor. Es lo que se valoriza como licencia no gozada al egresar (§7.13).
   */
  remanente: Tramo[]
  /** Saldo de días a `referencia`. Si es negativo, no hay nada a favor aunque `remanente` tenga años. */
  saldo: Decimal
}

/** Una porción de días generados: de un año civil cerrado, o de un `AJUSTE` al haber. */
type Aporte = { anio: number; disponibleDesde: Date; dias: Decimal }

function aportesDe(
  generadas: readonly GeneracionAnual[],
  asientos: readonly AsientoLicencia[],
): Aporte[] {
  return [
    ...generadas.map((g) => ({ anio: g.anio, disponibleDesde: g.fechaCierre, dias: g.dias })),
    // Los AJUSTE al haber cuentan como días generados en el año anterior al de su fecha.
    ...asientos
      .filter((a) => a.haber.greaterThan(0))
      .map((a) => ({ anio: anio(a.fecha) - 1, disponibleDesde: a.fecha, dias: a.haber })),
  ]
}

function sumarPorAnio(aportes: readonly Aporte[], hasta: Date): Map<number, Decimal> {
  const porAnio = new Map<number, Decimal>()
  for (const a of aportes) {
    if (a.disponibleDesde.getTime() > hasta.getTime()) continue
    porAnio.set(a.anio, (porAnio.get(a.anio) ?? new Decimal(0)).plus(a.dias))
  }
  return porAnio
}

function unirContiguos(tramos: Tramo[]): Tramo[] {
  const unidos: Tramo[] = []
  for (const t of tramos) {
    const ultimo = unidos[unidos.length - 1]
    if (ultimo && ultimo.anioOrigen === t.anioOrigen && ultimo.adelantado === t.adelantado) {
      ultimo.dias = ultimo.dias.plus(t.dias)
    } else {
      unidos.push({ ...t })
    }
  }
  return unidos
}

/**
 * §4.15.5 — aplica los movimientos al debe en orden de fecha, cada uno consumiendo los días
 * generados hace más tiempo que ya estuvieran disponibles ese día.
 *
 * Si no alcanzan, los días que faltan forman un tramo `adelantado` cuyo año de origen es el
 * próximo al último que generó días (o el del ingreso, si todavía no generó ninguno). Ese año se
 * descuenta de su propia generación cuando cierre, así que el saldo no cuenta dos veces la deuda.
 *
 * `asientos` va en el orden de registro: con la misma fecha, el que llegó antes consume primero.
 */
export function repartirConsumos(entrada: {
  fechaIngreso: Date
  fechaEgreso: Date | null
  referencia: Date
  asientos: readonly AsientoLicencia[]
}): ConsumoDeLicencias {
  const { fechaIngreso, fechaEgreso, referencia, asientos } = entrada

  // Alcanza con generar hasta lo último que se pregunta: la referencia o el último asiento.
  const limite = asientos.reduce((m, a) => maxFecha(m, a.fecha), referencia)
  const { cerradas } = generacionHasta(fechaIngreso, fechaEgreso, limite)
  const aportes = aportesDe(cerradas, asientos)

  const consumido = new Map<number, Decimal>() // incluye lo adelantado
  const tramosPorAsiento = new Map<string, Tramo[]>()

  const alDebe = asientos
    .map((a, orden) => ({ a, orden }))
    .filter(({ a }) => a.debe.greaterThan(0))
    .sort((x, y) => x.a.fecha.getTime() - y.a.fecha.getTime() || x.orden - y.orden)

  for (const { a } of alDebe) {
    const disponibles = sumarPorAnio(aportes, a.fecha)
    const tramos: Tramo[] = []
    let restante = a.debe

    const anios = [...disponibles.keys()].sort((x, y) => x - y)
    for (const anioOrigen of anios) {
      if (restante.lessThanOrEqualTo(0)) break
      const libre = (disponibles.get(anioOrigen) ?? new Decimal(0)).minus(
        consumido.get(anioOrigen) ?? 0,
      )
      if (libre.lessThanOrEqualTo(0)) continue
      const toma = Decimal.min(libre, restante)
      tramos.push({ anioOrigen, dias: toma, adelantado: false })
      consumido.set(anioOrigen, (consumido.get(anioOrigen) ?? new Decimal(0)).plus(toma))
      restante = restante.minus(toma)
    }

    if (restante.greaterThan(0)) {
      const ultimoQueGenero = anios.length > 0 ? anios[anios.length - 1]! : anio(fechaIngreso) - 1
      const anioAdelanto = ultimoQueGenero + 1
      tramos.push({ anioOrigen: anioAdelanto, dias: restante, adelantado: true })
      consumido.set(anioAdelanto, (consumido.get(anioAdelanto) ?? new Decimal(0)).plus(restante))
    }

    tramosPorAsiento.set(a.id, unirContiguos(tramos))
  }

  const aFavor = sumarPorAnio(aportes, referencia)
  const remanente: Tramo[] = [...aFavor.keys()]
    .sort((x, y) => x - y)
    .map((anioOrigen) => ({
      anioOrigen,
      dias: (aFavor.get(anioOrigen) ?? new Decimal(0)).minus(consumido.get(anioOrigen) ?? 0),
      adelantado: false,
    }))
    .filter((t) => t.dias.greaterThan(0))

  let saldo = new Decimal(0)
  for (const dias of aFavor.values()) saldo = saldo.plus(dias)
  for (const dias of consumido.values()) saldo = saldo.minus(dias)

  return { tramosPorAsiento, remanente, saldo }
}

/**
 * Los días de cada tramo, **redondeados hacia arriba**: el día en que un tramo termina a mitad
 * de día es entero de ese tramo (el de año más viejo), y el siguiente pierde ese día.
 *
 * Es el redondeo del saldo (que se muestra con `Math.ceil`) llevado al pago: lo que se ve en la
 * pantalla es lo que se valoriza. El redondeo es sobre el acumulado y no tramo a tramo, para que
 * la suma de los tramos siga siendo la de los días de la licencia.
 */
export function redondearTramos(tramos: readonly Tramo[]): Tramo[] {
  const redondeados: Tramo[] = []
  let acumulado = new Decimal(0)
  let yaRedondeado = new Decimal(0)
  for (const t of tramos) {
    acumulado = acumulado.plus(t.dias)
    const hasta = acumulado.ceil()
    const dias = hasta.minus(yaRedondeado)
    yaRedondeado = hasta
    if (dias.greaterThan(0)) redondeados.push({ ...t, dias })
  }
  return redondeados
}

/** Un día hábil de licencia con su año de origen. Cada día es de un solo año. */
export type DiaDeTramo = {
  fecha: Date
  anioOrigen: number
  adelantado: boolean
}

/**
 * §4.15.5 — «dentro de una licencia, los primeros días corridos son los del tramo más viejo»:
 * reparte los días hábiles de la licencia, en orden, entre sus tramos (redondeados hacia arriba,
 * ver `redondearTramos`).
 */
export function repartirDiasEnTramos(
  diasHabiles: readonly Date[],
  tramos: readonly Tramo[],
): DiaDeTramo[] {
  const resultado: DiaDeTramo[] = []
  const pendientes = redondearTramos(tramos)
  let actual = 0

  for (const fecha of diasHabiles) {
    while (actual < pendientes.length && pendientes[actual]!.dias.lessThanOrEqualTo(0)) actual += 1
    const tramo = pendientes[actual]
    if (!tramo) break
    resultado.push({ fecha, anioOrigen: tramo.anioOrigen, adelantado: tramo.adelantado })
    tramo.dias = tramo.dias.minus(1)
  }
  return resultado
}
