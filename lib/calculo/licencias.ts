/**
 * §4.15 y §7.12 — licencia: días hábiles, generación por año civil y libro de días.
 *
 * Todo es código puro: los días generados **no se guardan**, se calculan cada vez que hacen falta.
 * El reparto de lo consumido por año de origen vive en `licenciaTramos.ts` (§4.15.5) y la
 * valorización en `licenciaValor.ts` (§7.11), que reutilizará la liquidación de egreso (§7.13).
 */
import Decimal from 'decimal.js'
import { redondear2 } from '@/lib/format/money'
import {
  anio,
  antiguedadEnAnios,
  aISO,
  diasCorridos,
  esDomingo,
  fecha,
  maxFecha,
  minFecha,
  sumarDias,
} from '@/lib/format/dates'
import type { FeriadoCalculo } from './tipos'

export type DesgloseDiasHabiles = {
  diasCorridos: number
  domingos: number
  feriados: number
  diasHabiles: Decimal
}

/**
 * §4.15.3 — días hábiles de un período de licencia:
 *
 *   días corridos − domingos − feriados con `noLaborable = true`
 *
 * Los sábados sí cuentan. No depende del régimen horario: es la definición legal del
 * período. Un domingo que además es feriado se descuenta una sola vez.
 */
export function calcularDiasHabiles(
  fechaDesde: Date,
  fechaHasta: Date,
  feriados: readonly FeriadoCalculo[],
): DesgloseDiasHabiles {
  const corridos = diasCorridos(fechaDesde, fechaHasta)
  if (corridos === 0) {
    return { diasCorridos: 0, domingos: 0, feriados: 0, diasHabiles: new Decimal(0) }
  }

  const feriadosNoLaborables = new Set(
    feriados.filter((f) => f.noLaborable).map((f) => aISO(f.fecha)),
  )

  let domingos = 0
  let feriadosContados = 0

  for (let i = 0; i < corridos; i += 1) {
    const f = sumarDias(fechaDesde, i)
    if (esDomingo(f)) {
      domingos += 1
      continue // un domingo feriado se descuenta una sola vez
    }
    if (feriadosNoLaborables.has(aISO(f))) feriadosContados += 1
  }

  return {
    diasCorridos: corridos,
    domingos,
    feriados: feriadosContados,
    diasHabiles: new Decimal(corridos - domingos - feriadosContados),
  }
}

/** Todos los días corridos comprendidos en un período de licencia. */
export function diasDeLicencia(fechaDesde: Date, fechaHasta: Date): Date[] {
  const total = diasCorridos(fechaDesde, fechaHasta)
  return Array.from({ length: total }, (_, i) => sumarDias(fechaDesde, i))
}

/**
 * §4.15.2 — los días de varios períodos de licencia, **recortados a una ventana**: una
 * licencia puede empezar antes del mes y terminar después, y lo que se pregunta siempre es
 * por los días de adentro.
 *
 * Lo necesitan el motor (`lib/liquidacion/datos.ts`), el calendario de las planillas
 * (`lib/consultas/planilla.ts`) y la validación del tope de faltas (`actions/novedades.ts`),
 * así que la expansión se escribe una sola vez.
 */
export function diasDeLicenciaEnRango(
  periodos: readonly { fechaDesde: Date; fechaHasta: Date }[],
  desde: Date,
  hasta: Date,
): Date[] {
  const dias: Date[] = []
  for (const periodo of periodos) {
    const inicio = periodo.fechaDesde < desde ? desde : periodo.fechaDesde
    const fin = periodo.fechaHasta > hasta ? hasta : periodo.fechaHasta
    if (fin < inicio) continue
    dias.push(...diasDeLicencia(inicio, fin))
  }
  return dias
}

/** Dos períodos se superponen si comparten al menos un día (§4.15.2). */
export function seSuperponen(
  aDesde: Date,
  aHasta: Date,
  bDesde: Date,
  bHasta: Date,
): boolean {
  return aDesde.getTime() <= bHasta.getTime() && bDesde.getTime() <= aHasta.getTime()
}

/**
 * §4.15.3 — los días hábiles de un período, uno por uno y en orden: los que cuentan para el
 * saldo. Es la misma regla que `calcularDiasHabiles`, pero devolviendo las fechas, que es lo que
 * hace falta para repartirlas entre tramos (§4.15.5) y entre meses (§7.11).
 */
export function diasHabilesDeLicencia(
  fechaDesde: Date,
  fechaHasta: Date,
  feriados: readonly FeriadoCalculo[],
): Date[] {
  const noLaborables = new Set(feriados.filter((f) => f.noLaborable).map((f) => aISO(f.fecha)))
  return diasDeLicencia(fechaDesde, fechaHasta).filter(
    (f) => !esDomingo(f) && !noLaborables.has(aISO(f)),
  )
}

/**
 * §4.15.3 — la `fecha_hasta` que corresponde a `dias` días hábiles contados desde `fechaDesde`,
 * saltando domingos y feriados no laborables. El último día es siempre hábil. Con `dias < 1`
 * devuelve `null`.
 */
export function fechaHastaPorDias(
  fechaDesde: Date,
  dias: number,
  feriados: readonly FeriadoCalculo[],
): Date | null {
  if (!Number.isInteger(dias) || dias < 1) return null
  const noLaborables = new Set(feriados.filter((f) => f.noLaborable).map((f) => aISO(f.fecha)))
  let contados = 0
  let f = fechaDesde
  // Cota de seguridad: ni con todos los feriados del mundo hacen falta tantos días.
  for (let i = 0; i < dias * 3 + 400; i += 1) {
    if (!esDomingo(f) && !noLaborables.has(aISO(f))) {
      contados += 1
      if (contados === dias) return f
    }
    f = sumarDias(f, 1)
  }
  return null
}

// ── §4.15.4 Generación por año civil ─────────────────────────────────────────

/** `extra(n) = n > 4 ? int(n / 4) : 0`. En `n = 4` la condición no se cumple: son 20 días. */
export function extraPorAntiguedad(n: number): number {
  return n > 4 ? Math.trunc(n / 4) : 0
}

/** Días de licencia de un año completo con antigüedad `n`: `20 + extra(n)`. */
export function diasAnualesPorAntiguedad(n: number): number {
  return 20 + extraPorAntiguedad(n)
}

export type GeneracionAnual = {
  anio: number
  /** Días corridos con vínculo dentro del año, ambos extremos inclusive. */
  diasConVinculo: number
  /** `antigüedad(31/12 del año)`. */
  antiguedad: number
  /** Redondeado a 2 decimales. */
  dias: Decimal
  /** 31/12 del año, o la fecha de egreso si cae en ese año: desde ahí los días se pueden gozar. */
  fechaCierre: Date
}

/**
 * §4.15.4 — lo que genera el año civil `anioN`, o `null` si no hubo vínculo en ese año.
 *
 *   dias_generados(N) = ( 20 + extra(n) ) × días_con_vínculo_en(N) / días_del_año(N)
 *   n                 = antigüedad(31/12 del año N)
 */
export function generacionDelAnio(
  anioN: number,
  fechaIngreso: Date,
  fechaEgreso: Date | null,
): GeneracionAnual | null {
  const primero = fecha(anioN, 1, 1)
  const ultimo = fecha(anioN, 12, 31)
  const desde = maxFecha(fechaIngreso, primero)
  const hasta = fechaEgreso ? minFecha(fechaEgreso, ultimo) : ultimo
  const conVinculo = diasCorridos(desde, hasta)
  if (conVinculo === 0) return null

  const n = antiguedadEnAnios(fechaIngreso, ultimo)
  const diasDelAnio = diasCorridos(primero, ultimo)
  return {
    anio: anioN,
    diasConVinculo: conVinculo,
    antiguedad: n,
    dias: redondear2(new Decimal(diasAnualesPorAntiguedad(n)).times(conVinculo).dividedBy(diasDelAnio)),
    fechaCierre: hasta,
  }
}

/**
 * Los años que generaron días hasta `referencia`, y el año en curso aparte.
 *
 * Un año está **cerrado** cuando llegó su `fechaCierre` (31/12, o el egreso): recién ahí suma al
 * saldo. El año en curso se informa como «en generación» y no suma, salvo que `referencia` sea
 * la fecha de egreso, que es justamente su cierre (§7.13).
 */
export function generacionHasta(
  fechaIngreso: Date,
  fechaEgreso: Date | null,
  referencia: Date,
): { cerradas: GeneracionAnual[]; enGeneracion: GeneracionAnual | null } {
  const cerradas: GeneracionAnual[] = []
  let enGeneracion: GeneracionAnual | null = null
  for (let a = anio(fechaIngreso); a <= anio(referencia); a += 1) {
    const g = generacionDelAnio(a, fechaIngreso, fechaEgreso)
    if (g === null) continue
    if (g.fechaCierre.getTime() <= referencia.getTime()) cerradas.push(g)
    else enGeneracion = g
  }
  return { cerradas, enGeneracion }
}

// ── §4.15.1 Libro de días ────────────────────────────────────────────────────

/** Un asiento guardado de `licencia_movimientos`. */
export type AsientoLicencia = {
  id: string
  fecha: Date
  tipo: 'GOCE' | 'AJUSTE'
  debe: Decimal
  haber: Decimal
  concepto: string
  licenciaId: string | null
}

export type FilaDelLibro = {
  /** `generada-AAAA` o el id del asiento: estable para usar como clave. */
  clave: string
  fecha: Date
  tipo: 'GENERADA' | 'GOCE' | 'AJUSTE'
  debe: Decimal
  haber: Decimal
  concepto: string
  /** Presente en las filas guardadas. */
  asiento: AsientoLicencia | null
  /** Saldo acumulado después de esta fila. */
  saldo: Decimal
}

export type LibroDeLicencia = {
  filas: FilaDelLibro[]
  /** El año en curso, que todavía no suma al saldo (§4.15.4). */
  enGeneracion: GeneracionAnual | null
  /** Saldo al final del libro: todas las filas, incluidos goces de fecha futura. */
  saldo: Decimal
}

export function conceptoDeGeneracion(g: GeneracionAnual): string {
  return `Generada en ${g.anio}: ${g.diasConVinculo} días de vínculo, antigüedad ${g.antiguedad}`
}

/**
 * §4.15.1 y §7.12 — el libro de días: las filas calculadas de los años cerrados hasta
 * `referencia` más los asientos guardados, ordenados por fecha y con saldo acumulado.
 *
 * Con la misma fecha, la generación va antes que los asientos: lo generado el 31/12 está
 * disponible para un goce de ese mismo día. Los asientos conservan el orden en que llegan.
 */
export function libroDeLicencia(entrada: {
  fechaIngreso: Date
  fechaEgreso: Date | null
  referencia: Date
  asientos: readonly AsientoLicencia[]
}): LibroDeLicencia {
  const { cerradas, enGeneracion } = generacionHasta(
    entrada.fechaIngreso,
    entrada.fechaEgreso,
    entrada.referencia,
  )

  const sinSaldo: Omit<FilaDelLibro, 'saldo'>[] = [
    ...cerradas.map((g) => ({
      clave: `generada-${g.anio}`,
      fecha: g.fechaCierre,
      tipo: 'GENERADA' as const,
      debe: new Decimal(0),
      haber: g.dias,
      concepto: conceptoDeGeneracion(g),
      asiento: null,
    })),
    ...entrada.asientos.map((a) => ({
      clave: a.id,
      fecha: a.fecha,
      tipo: a.tipo,
      debe: a.debe,
      haber: a.haber,
      concepto: a.concepto,
      asiento: a,
    })),
  ]
    .map((fila, orden) => ({ fila, orden }))
    .sort((x, y) => {
      const porFecha = x.fila.fecha.getTime() - y.fila.fecha.getTime()
      if (porFecha !== 0) return porFecha
      const xGenerada = x.fila.tipo === 'GENERADA' ? 0 : 1
      const yGenerada = y.fila.tipo === 'GENERADA' ? 0 : 1
      return xGenerada - yGenerada || x.orden - y.orden
    })
    .map(({ fila }) => fila)

  let saldo = new Decimal(0)
  const filas = sinSaldo.map((fila) => {
    saldo = saldo.plus(fila.haber).minus(fila.debe)
    return { ...fila, saldo }
  })

  return { filas, enGeneracion, saldo }
}

/**
 * §4.15.1 — `saldo_dias(fecha)`: los años cerrados hasta esa fecha más los asientos guardados con
 * fecha menor o igual. Es el «antes» del diálogo de §7.11.
 */
export function saldoDeDiasA(entrada: {
  fechaIngreso: Date
  fechaEgreso: Date | null
  fecha: Date
  asientos: readonly AsientoLicencia[]
}): Decimal {
  return libroDeLicencia({
    fechaIngreso: entrada.fechaIngreso,
    fechaEgreso: entrada.fechaEgreso,
    referencia: entrada.fecha,
    asientos: entrada.asientos.filter((a) => a.fecha.getTime() <= entrada.fecha.getTime()),
  }).saldo
}
