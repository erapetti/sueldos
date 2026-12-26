/**
 * §12 — pruebas de licencia, casos 24 a 33 (§4.15, §7.11, §7.12).
 * Los casos 26 y 33, que dependen de la base, están en tests/integracion.test.ts.
 * Acá va todo el cálculo puro: días hábiles, generación por año civil, libro, tramos y valorización.
 */
import Decimal from 'decimal.js'
import { describe, expect, it } from 'vitest'
import {
  calcularDiasHabiles,
  diasAnualesPorAntiguedad,
  diasDeLicencia,
  diasHabilesDeLicencia,
  fechaHastaPorDias,
  generacionDelAnio,
  libroDeLicencia,
  saldoDeDiasA,
  seSuperponen,
  type AsientoLicencia,
} from '@/lib/calculo/licencias'
import { redondearTramos, repartirConsumos, repartirDiasEnTramos } from '@/lib/calculo/licenciaTramos'
import { lineasDeDescuentosBps } from '@/lib/calculo/bps'
import { lineasDeSalarioVacacional } from '@/lib/calculo/licenciaLineas'
import {
  llevaComplementoSinBps,
  llevaComplementoVacacional,
  switchesParaGuardar,
} from '@/lib/calculo/switchesDeAporte'
import {
  agruparDias,
  calcularSalarioVacacional,
  diasTrabajadosEnRango,
  promedioAnual,
  renglonesDeHorasExtrasDeLicencia,
  type PromedioAnual,
} from '@/lib/calculo/licenciaValor'
import { calcularLiquidacionMensual } from '@/lib/calculo/liquidacion'
import type { ConceptoBpsResuelto } from '@/lib/calculo/tipos'
import { antiguedadEnAnios } from '@/lib/format/dates'
import { D, conceptoBps, entradaBase, f, falta, horaExtra, regimenLunesAViernes } from './helpers'

const asiento = (
  id: string,
  fechaISO: string,
  tipo: 'GOCE' | 'AJUSTE',
  debe: number,
  haber = 0,
): AsientoLicencia => ({
  id,
  fecha: f(fechaISO),
  tipo,
  debe: D(debe),
  haber: D(haber),
  concepto: tipo,
  licenciaId: tipo === 'GOCE' ? `lic-${id}` : null,
})

describe('24. días hábiles de un período de licencia (§4.15.3)', () => {
  it('descuenta domingos y feriados no laborables, pero no sábados', () => {
    // Lunes 6/4/2026 al domingo 19/4/2026: 14 días corridos, 2 domingos (12 y 19).
    const r = calcularDiasHabiles(f('2026-04-06'), f('2026-04-19'), [])
    expect(r.diasCorridos).toBe(14)
    expect(r.domingos).toBe(2)
    expect(r.feriados).toBe(0)
    expect(r.diasHabiles.toString()).toBe('12')
  })

  it('un feriado no laborable en día hábil se descuenta', () => {
    const r = calcularDiasHabiles(f('2026-04-06'), f('2026-04-19'), [
      { fecha: f('2026-04-08'), noLaborable: true },
    ])
    expect(r.feriados).toBe(1)
    expect(r.diasHabiles.toString()).toBe('11')
  })

  it('un feriado con no_laborable = false cuenta como hábil', () => {
    const r = calcularDiasHabiles(f('2026-04-06'), f('2026-04-19'), [
      { fecha: f('2026-04-08'), noLaborable: false },
    ])
    expect(r.feriados).toBe(0)
    expect(r.diasHabiles.toString()).toBe('12')
  })

  it('un domingo que además es feriado se descuenta una sola vez', () => {
    // Domingo 12/4/2026 declarado feriado.
    const r = calcularDiasHabiles(f('2026-04-06'), f('2026-04-19'), [
      { fecha: f('2026-04-12'), noLaborable: true },
    ])
    expect(r.domingos).toBe(2)
    expect(r.feriados).toBe(0)
    expect(r.diasHabiles.toString()).toBe('12')
  })

  it('no depende del régimen horario: los sábados cuentan', () => {
    // Sábado 11/4/2026 solo: 1 día corrido, 0 domingos.
    const r = calcularDiasHabiles(f('2026-04-11'), f('2026-04-11'), [])
    expect(r.diasHabiles.toString()).toBe('1')
  })

  it('un solo día que es domingo da 0 días hábiles', () => {
    expect(calcularDiasHabiles(f('2026-04-12'), f('2026-04-12'), []).diasHabiles.toString()).toBe('0')
  })

  it('un período de 20 días corridos típico', () => {
    // Lunes 6/4 al sábado 25/4: 20 días corridos, domingos 12 y 19.
    const r = calcularDiasHabiles(f('2026-04-06'), f('2026-04-25'), [])
    expect(r.diasCorridos).toBe(20)
    expect(r.diasHabiles.toString()).toBe('18')
  })
})

describe('24 bis. fecha hasta propuesta por cantidad de días (§4.15.3)', () => {
  it('20 días desde un lunes saltean los domingos del medio', () => {
    // Lunes 6/4/2026: 23 días corridos hasta el martes 28/4, con 3 domingos (12, 19 y 26): 20 hábiles.
    const hasta = fechaHastaPorDias(f('2026-04-06'), 20, [])!
    expect(hasta.toISOString().slice(0, 10)).toBe('2026-04-28')
    expect(calcularDiasHabiles(f('2026-04-06'), hasta, []).diasHabiles.toString()).toBe('20')
  })

  it('saltea también los feriados no laborables', () => {
    const hasta = fechaHastaPorDias(f('2026-04-06'), 20, [{ fecha: f('2026-04-08'), noLaborable: true }])!
    expect(hasta.toISOString().slice(0, 10)).toBe('2026-04-29')
    expect(
      calcularDiasHabiles(f('2026-04-06'), hasta, [{ fecha: f('2026-04-08'), noLaborable: true }])
        .diasHabiles.toString(),
    ).toBe('20')
  })

  it('el último día es siempre hábil, y los días hábiles son los de diasHabilesDeLicencia', () => {
    const hasta = fechaHastaPorDias(f('2026-04-11'), 2, [])!
    // Sábado 11 (hábil), domingo 12 (no), lunes 13.
    expect(hasta.toISOString().slice(0, 10)).toBe('2026-04-13')
    expect(diasHabilesDeLicencia(f('2026-04-11'), hasta, [])).toHaveLength(2)
  })

  it('con menos de un día no hay fecha', () => {
    expect(fechaHastaPorDias(f('2026-04-06'), 0, [])).toBeNull()
  })
})

describe('28. períodos superpuestos (§4.15.2)', () => {
  it('detecta la superposición en cualquier orden', () => {
    expect(seSuperponen(f('2026-04-06'), f('2026-04-17'), f('2026-04-15'), f('2026-04-20'))).toBe(true)
    expect(seSuperponen(f('2026-04-15'), f('2026-04-20'), f('2026-04-06'), f('2026-04-17'))).toBe(true)
  })

  it('un solo día compartido ya es superposición', () => {
    expect(seSuperponen(f('2026-04-06'), f('2026-04-17'), f('2026-04-17'), f('2026-04-20'))).toBe(true)
  })

  it('períodos consecutivos sin solaparse no lo son', () => {
    expect(seSuperponen(f('2026-04-06'), f('2026-04-17'), f('2026-04-18'), f('2026-04-20'))).toBe(false)
  })

  it('un período contenido en otro sí lo es', () => {
    expect(seSuperponen(f('2026-04-06'), f('2026-04-30'), f('2026-04-10'), f('2026-04-12'))).toBe(true)
  })
})

describe('29. los días de licencia descuentan boletos y no descuentan sueldo (§6.4)', () => {
  it('no resta sueldo pero sí los boletos de esos días', () => {
    // Del lunes 6/4 al viernes 10/4: 5 días laborables del régimen.
    const r = calcularLiquidacionMensual(
      entradaBase({ diasLicencia: diasDeLicencia(f('2026-04-06'), f('2026-04-10')) }),
    )
    expect(r.materiaGravada.toFixed(2)).toBe('65000.00')
    expect(r.boletos!.diasATrabajar).toBe(17) // 22 − 5
  })

  it('los días de licencia que caen en sábado o domingo no cambian nada', () => {
    const r = calcularLiquidacionMensual(
      entradaBase({ diasLicencia: diasDeLicencia(f('2026-04-11'), f('2026-04-12')) }),
    )
    expect(r.boletos!.diasATrabajar).toBe(22)
  })

  it('un día de licencia que además es feriado se descuenta una sola vez', () => {
    const r = calcularLiquidacionMensual(
      entradaBase({
        diasLicencia: diasDeLicencia(f('2026-04-30'), f('2026-04-30')),
        feriados: [{ fecha: f('2026-04-30'), noLaborable: true }],
      }),
    )
    expect(r.boletos!.diasATrabajar).toBe(21)
  })

  it('un día de licencia que además tiene falta registrada se descuenta una sola vez', () => {
    const r = calcularLiquidacionMensual(
      entradaBase({
        diasLicencia: diasDeLicencia(f('2026-04-08'), f('2026-04-08')),
        faltas: [falta('2026-04-08', 6)],
      }),
    )
    expect(r.boletos!.diasATrabajar).toBe(21)
  })
})

describe('30. generación por año civil (§4.15.4)', () => {
  it.each([
    [0, 20],
    [4, 20],
    [5, 21],
    [7, 21],
    [8, 22],
    [11, 22],
    [12, 23],
    [15, 23],
    [16, 24],
  ])('antigüedad %i → %i días por año completo', (n, dias) => {
    expect(diasAnualesPorAntiguedad(n)).toBe(dias)
  })

  it('con antigüedad 4 corresponden 20 días, no 21', () => {
    expect(diasAnualesPorAntiguedad(4)).toBe(20)
  })

  it('un año completo con antigüedad al 31/12 de 5, 8 y 12 genera 21, 22 y 23', () => {
    // Ingreso 01/01/2000: el 31/12/2004 tiene 4 años completos y el 31/12/2005, 5.
    expect(generacionDelAnio(2004, f('2000-01-01'), null)!.dias.toString()).toBe('20')
    expect(generacionDelAnio(2005, f('2000-01-01'), null)!.dias.toString()).toBe('21')
    expect(generacionDelAnio(2008, f('2000-01-01'), null)!.dias.toString()).toBe('22')
    expect(generacionDelAnio(2012, f('2000-01-01'), null)!.dias.toString()).toBe('23')
  })

  it('la antigüedad es 0 el primer año y pasa a 1 el día del aniversario', () => {
    const ingreso = f('2025-06-10')
    expect(antiguedadEnAnios(ingreso, f('2026-06-09'))).toBe(0)
    expect(antiguedadEnAnios(ingreso, f('2026-06-10'))).toBe(1)
  })
})

describe('31. primer año incompleto (§4.15.4)', () => {
  it('ingreso el 01/07: 20 × 184 / 365 = 10,08 días, que se gozan desde el 1/1', () => {
    const g = generacionDelAnio(2025, f('2025-07-01'), null)!
    expect(g.diasConVinculo).toBe(184)
    expect(g.dias.toString()).toBe('10.08')
    expect(g.fechaCierre.toISOString().slice(0, 10)).toBe('2025-12-31')
  })

  it('antes del ingreso no hay generación', () => {
    expect(generacionDelAnio(2024, f('2025-07-01'), null)).toBeNull()
  })

  it('el año en curso no suma al saldo hasta cerrarse', () => {
    const entrada = { fechaIngreso: f('2025-07-01'), fechaEgreso: null, asientos: [] }
    const durante = libroDeLicencia({ ...entrada, referencia: f('2025-12-30') })
    expect(durante.saldo.toString()).toBe('0')
    expect(durante.enGeneracion?.anio).toBe(2025)
    const despues = libroDeLicencia({ ...entrada, referencia: f('2026-01-01') })
    expect(despues.saldo.toString()).toBe('10.08')
    expect(despues.filas[0]!.concepto).toBe('Generada en 2025: 184 días de vínculo, antigüedad 0')
  })
})

describe('32. año de egreso (§4.15.4)', () => {
  it('genera la proporción hasta fecha_egreso, que es su fecha de cierre', () => {
    const g = generacionDelAnio(2026, f('2020-03-15'), f('2026-06-30'))!
    expect(g.diasConVinculo).toBe(181)
    expect(g.dias.toString()).toBe(new Decimal(21).times(181).dividedBy(365).toDecimalPlaces(2).toString())
    expect(g.fechaCierre.toISOString().slice(0, 10)).toBe('2026-06-30')
  })

  it('con referencia = fecha de egreso el año de egreso ya suma, y después no hay más años', () => {
    const libro = libroDeLicencia({
      fechaIngreso: f('2025-07-01'),
      fechaEgreso: f('2026-06-30'),
      referencia: f('2026-06-30'),
      asientos: [],
    })
    expect(libro.filas.map((x) => x.clave)).toEqual(['generada-2025', 'generada-2026'])
    const mas = libroDeLicencia({
      fechaIngreso: f('2025-07-01'),
      fechaEgreso: f('2026-06-30'),
      referencia: f('2030-01-01'),
      asientos: [],
    })
    expect(mas.filas).toHaveLength(2)
  })

  it('las ausencias no entran en el cálculo: solo cuentan los días con vínculo', () => {
    // La función no recibe faltas ni licencias: el mismo resultado con o sin ausencias.
    expect(generacionDelAnio(2025, f('2020-01-01'), null)!.dias.toString()).toBe('21')
  })
})

describe('27. saldo y licencia adelantada (§4.15.1)', () => {
  const entrada = { fechaIngreso: f('2024-01-01'), fechaEgreso: null }

  it('el saldo suma lo generado en años cerrados y resta los goces', () => {
    // 2024 y 2025 generan 20 cada uno.
    const asientos = [asiento('a', '2026-03-02', 'GOCE', 12)]
    expect(saldoDeDiasA({ ...entrada, fecha: f('2026-03-01'), asientos }).toString()).toBe('40')
    expect(saldoDeDiasA({ ...entrada, fecha: f('2026-03-02'), asientos }).toString()).toBe('28')
  })

  it('una licencia mayor al saldo lo deja negativo', () => {
    const asientos = [asiento('a', '2026-03-02', 'GOCE', 45)]
    expect(saldoDeDiasA({ ...entrada, fecha: f('2026-03-02'), asientos }).toString()).toBe('-5')
  })

  it('el libro ordena por fecha con la generación antes que los asientos del mismo día', () => {
    const libro = libroDeLicencia({
      ...entrada,
      referencia: f('2026-03-01'),
      asientos: [asiento('a', '2024-12-31', 'GOCE', 1), asiento('b', '2025-06-01', 'AJUSTE', 0, 5)],
    })
    expect(libro.filas.map((x) => x.clave)).toEqual(['generada-2024', 'a', 'b', 'generada-2025'])
    expect(libro.filas.map((x) => x.saldo.toString())).toEqual(['20', '19', '24', '44'])
  })
})

describe('tramos por año de origen (§4.15.5)', () => {
  const base = { fechaIngreso: f('2024-01-01'), fechaEgreso: null }

  it('consume del año más viejo al más nuevo', () => {
    // Saldo: 20 de 2024 y 20 de 2025; licencia de 30 días en 2026.
    const r = repartirConsumos({
      ...base,
      referencia: f('2026-03-01'),
      asientos: [asiento('a', '2026-02-02', 'GOCE', 30)],
    })
    expect(r.tramosPorAsiento.get('a')!.map((t) => [t.anioOrigen, t.dias.toString(), t.adelantado])).toEqual([
      [2024, '20', false],
      [2025, '10', false],
    ])
    expect(r.remanente.map((t) => [t.anioOrigen, t.dias.toString()])).toEqual([[2025, '10']])
    expect(r.saldo.toString()).toBe('10')
  })

  it('los goces siguientes siguen donde dejó el anterior', () => {
    const r = repartirConsumos({
      ...base,
      referencia: f('2026-12-01'),
      asientos: [asiento('a', '2026-02-02', 'GOCE', 15), asiento('b', '2026-05-04', 'GOCE', 15)],
    })
    expect(r.tramosPorAsiento.get('b')!.map((t) => [t.anioOrigen, t.dias.toString()])).toEqual([
      [2024, '5'],
      [2025, '10'],
    ])
  })

  it('un AJUSTE al haber cuenta como generado en el año anterior al de su fecha', () => {
    const r = repartirConsumos({
      fechaIngreso: f('2026-03-01'),
      fechaEgreso: null,
      referencia: f('2026-06-01'),
      asientos: [asiento('aj', '2026-01-01', 'AJUSTE', 0, 8), asiento('g', '2026-04-06', 'GOCE', 5)],
    })
    expect(r.tramosPorAsiento.get('g')!.map((t) => [t.anioOrigen, t.dias.toString()])).toEqual([[2025, '5']])
  })

  it('un AJUSTE al debe consume como un goce, sin licencia', () => {
    const r = repartirConsumos({
      ...base,
      referencia: f('2026-03-01'),
      asientos: [asiento('aj', '2026-01-05', 'AJUSTE', 25)],
    })
    expect(r.tramosPorAsiento.get('aj')!.map((t) => [t.anioOrigen, t.dias.toString()])).toEqual([
      [2024, '20'],
      [2025, '5'],
    ])
  })

  it('licencia adelantada: lo que falta forma un tramo del año siguiente al último que generó', () => {
    const r = repartirConsumos({
      ...base,
      referencia: f('2026-03-01'),
      asientos: [asiento('a', '2026-02-02', 'GOCE', 45)],
    })
    expect(r.tramosPorAsiento.get('a')!.map((t) => [t.anioOrigen, t.dias.toString(), t.adelantado])).toEqual([
      [2024, '20', false],
      [2025, '20', false],
      [2026, '5', true],
    ])
    expect(r.saldo.toString()).toBe('-5')
    expect(r.remanente).toEqual([])
  })

  it('el adelanto se descuenta de su propio año cuando cierra: no se cuenta dos veces', () => {
    // 2024 y 2025 generaron 40; en 2026 se gozaron 45 (5 adelantados); 2026 cierra con 20.
    const r = repartirConsumos({
      ...base,
      referencia: f('2027-01-01'),
      asientos: [asiento('a', '2026-02-02', 'GOCE', 45)],
    })
    expect(r.saldo.toString()).toBe('15')
    expect(r.remanente.map((t) => [t.anioOrigen, t.dias.toString()])).toEqual([[2026, '15']])
  })

  it('la licencia adelantada de quien todavía no generó nada usa el año del ingreso', () => {
    const r = repartirConsumos({
      fechaIngreso: f('2026-03-01'),
      fechaEgreso: null,
      referencia: f('2026-06-01'),
      asientos: [asiento('a', '2026-05-04', 'GOCE', 10)],
    })
    expect(r.tramosPorAsiento.get('a')!.map((t) => [t.anioOrigen, t.adelantado])).toEqual([[2026, true]])
  })

  it('un goce no consume lo que se genera después de su fecha', () => {
    // El goce del 15/12/2025 no puede usar los 20 días de 2025, que se generan el 31/12.
    const r = repartirConsumos({
      ...base,
      referencia: f('2026-03-01'),
      asientos: [asiento('a', '2025-12-15', 'GOCE', 25)],
    })
    expect(r.tramosPorAsiento.get('a')!.map((t) => [t.anioOrigen, t.dias.toString(), t.adelantado])).toEqual([
      [2024, '20', false],
      [2025, '5', true],
    ])
  })

  it('reparte los días corridos de la licencia: los primeros son del tramo más viejo', () => {
    const dias = diasHabilesDeLicencia(f('2026-02-02'), f('2026-02-07'), []) // lunes a sábado
    const r = repartirDiasEnTramos(dias, [
      { anioOrigen: 2024, dias: D(4), adelantado: false },
      { anioOrigen: 2025, dias: D(2), adelantado: false },
    ])
    expect(r.map((d) => d.anioOrigen)).toEqual([2024, 2024, 2024, 2024, 2025, 2025])
  })

  it('un tramo con decimales se redondea hacia arriba: el día donde termina es entero suyo', () => {
    const dias = diasHabilesDeLicencia(f('2026-02-02'), f('2026-02-05'), []) // lunes a jueves
    const r = repartirDiasEnTramos(dias, [
      { anioOrigen: 2024, dias: D('1.08'), adelantado: false },
      { anioOrigen: 2025, dias: D('2.92'), adelantado: false },
    ])
    expect(r.map((d) => d.anioOrigen)).toEqual([2024, 2024, 2025, 2025])
  })

  it('redondearTramos redondea el acumulado y conserva el total', () => {
    const r = redondearTramos([
      { anioOrigen: 2024, dias: D('10.5'), adelantado: false },
      { anioOrigen: 2025, dias: D('0.4'), adelantado: false },
      { anioOrigen: 2026, dias: D('3.1'), adelantado: false },
    ])
    expect(r.map((t) => [t.anioOrigen, t.dias.toString()])).toEqual([
      [2024, '11'],
      [2026, '3'],
    ])
  })
})

// ── Valorización (§7.11) ──────────────────────────────────────────────────────

/** La configuración de pago del mes (§7.11): por defecto aporta, así que genera vacacional y complemento. */
type ConfigDePago = {
  aportaBps: boolean
  generaVacacional: boolean
  llevaComplemento: boolean
  llevaComplementoSinBps: boolean
}
const APORTA: ConfigDePago = { aportaBps: true, generaVacacional: true, llevaComplemento: true, llevaComplementoSinBps: true }

const valores = (
  valorHora: number,
  negro: number | null = null,
  salario = 60000,
  conceptos: ConceptoBpsResuelto[] = [],
  config: ConfigDePago = APORTA,
) => () => ({
  salario: D(salario),
  conceptosBps: config.aportaBps ? conceptos : [],
  valorHora: D(valorHora),
  valorHoraNegro: negro === null ? null : D(negro),
  ...config,
})
const unTramo = (desde: string, hasta: string, anioOrigen = 2025) =>
  repartirDiasEnTramos(diasHabilesDeLicencia(f(desde), f(hasta), []), [
    {
      anioOrigen,
      dias: D(diasHabilesDeLicencia(f(desde), f(hasta), []).length),
      adelantado: false,
    },
  ])
const sinPromedios = new Map<number, PromedioAnual>()

describe('25. salario vacacional (§7.11)', () => {
  it('sin horas extras: (salario − descuentos BPS) / 30 × días hábiles', () => {
    // 20 días hábiles (lunes 6/4 al martes 28/4), salario $60.000, descuentos 15 %.
    const grupos = agruparDias(unTramo('2026-04-06', '2026-04-28'), valores(0, null, 60000, [conceptoBps('Jubilatorio', 15)]))
    const r = calcularSalarioVacacional({
      grupos,
      promedios: sinPromedios,
    })
    // bruto 2000 × 20 = 40000; descuento 6000; líquido 34000 = (60000 − 9000) / 30 × 20.
    expect(r.renglones).toHaveLength(1)
    expect(r.renglones[0]!.bruto.toString()).toBe('40000')
    expect(r.renglones[0]!.descuentos[0]!.importe.toString()).toBe('6000')
    // + complementario del 15 % (año de origen 2025): 34000 × 0,15 = 5100.
    expect(r.complementarios.map((c) => [c.tabla, c.base.toString(), c.importe.toString()])).toEqual([
      ['FORMAL', '34000', '5100'],
    ])
    expect(r.totalFormal.toString()).toBe('39100')
    expect(r.totalInformal.toString()).toBe('0')
  })

  it('los descuentos son una línea por concepto, redondeada, y el líquido resta las líneas ya redondeadas', () => {
    const grupos = agruparDias(
      unTramo('2026-04-06', '2026-04-17'),
      valores(0, null, 57777, [conceptoBps('Jubilatorio', 15), conceptoBps('FONASA', 4.5), conceptoBps('FRL', 0.1)]),
    ) // 11 días hábiles
    const r = calcularSalarioVacacional({
      grupos,
      promedios: sinPromedios,
    })
    const [r1] = r.renglones
    const suma = r1!.descuentos.reduce((a, d) => a.plus(d.importe), D(0))
    expect(r1!.bruto.toString()).toBe('21185') // 57777 / 30 × 11 = 21184,9
    expect(suma.isInteger()).toBe(true)
    expect(r1!.liquido.toString()).toBe(r1!.bruto.minus(suma).toString())
  })

  it('con horas extras suma el jornal de horas extras del año de origen de cada tramo', () => {
    // 2025: 312 días trabajados y 312 horas extras, 208 al 100 % y 104 al 150 % → 1 h por día.
    const promedio: PromedioAnual = {
      anio: 2025,
      diasTrabajados: 312,
      conBps: [
        { recargoPct: 100, horasDiarias: D(208).dividedBy(312) },
        { recargoPct: 150, horasDiarias: D(104).dividedBy(312) },
      ],
      sinBps: [],
      sinBpsIncluido: false,
    }
    const grupos = agruparDias(unTramo('2026-04-06', '2026-04-11'), valores(300)) // 6 días
    const r = calcularSalarioVacacional({
      grupos,
      promedios: new Map([[2025, promedio]]),
    })
    // jornal = 2000 + 300 × (2/3 × 2 + 1/3 × 2,5) = 2000 + 300 × 2,1666… = 2650
    expect(r.renglones[0]!.jornalHorasExtras.toDecimalPlaces(2).toString()).toBe('650')
    expect(r.renglones[0]!.horasMensuales.toString()).toBe('30')
    expect(r.totalFormal.toString()).toBe('18285') // 15900 + 15 %
  })

  it('el sueldo y el valor hora son los de cada día: una licencia que cruza un aumento da dos renglones', () => {
    const promedio: PromedioAnual = {
      anio: 2025,
      diasTrabajados: 300,
      conBps: [{ recargoPct: 0, horasDiarias: D(1) }],
      sinBps: [],
      sinBpsIncluido: false,
    }
    const dias = repartirDiasEnTramos(diasHabilesDeLicencia(f('2025-12-29'), f('2026-01-03'), []), [
      { anioOrigen: 2025, dias: D(6), adelantado: false },
    ])
    // El aumento de enero sube el sueldo y el valor hora: cada día se valoriza con el de su mes.
    const grupos = agruparDias(dias, (fecha) =>
      fecha.getUTCFullYear() === 2025
        ? { salario: D(60000), conceptosBps: [], valorHora: D(300), valorHoraNegro: null, ...APORTA }
        : { salario: D(66000), conceptosBps: [], valorHora: D(330), valorHoraNegro: null, ...APORTA },
    )
    expect(grupos.map((g) => [g.valorHora.toString(), g.dias.toString()])).toEqual([
      ['300', '3'],
      ['330', '3'],
    ])
    const r = calcularSalarioVacacional({
      grupos,
      promedios: new Map([[2025, promedio]]),
    })
    expect(r.renglones.map((x) => x.liquido.toString())).toEqual(['6900', '7590']) // (2000+300)×3, (2200+330)×3
  })

  it('las horas sin BPS van aparte, sin descuentos, solo si el empleado las incluye', () => {
    const promedio: PromedioAnual = {
      anio: 2025,
      diasTrabajados: 300,
      conBps: [],
      sinBps: [{ recargoPct: 100, horasDiarias: D(1) }],
      sinBpsIncluido: true,
    }
    const grupos = agruparDias(
      unTramo('2026-04-06', '2026-04-10'),
      valores(300, 250, 60000, [conceptoBps('Jubilatorio', 15)]),
    ) // 5 días
    const con = calcularSalarioVacacional({
      grupos,
      promedios: new Map([[2025, promedio]]),
    })
    expect(con.sinBps).toHaveLength(1)
    expect(con.sinBps[0]!.importe.toString()).toBe('2500') // 250 × 2 × 5
    // Cada tabla lleva su complementario: 2500 → 375 y 8500 → 1275.
    expect(con.totalInformal.toString()).toBe('2875')
    expect(con.totalFormal.toString()).toBe('9775') // (2000 × 5) − 15 %, + 15 %
    // Sin el switch encendido en los meses de las horas, el promedio llega sin horas sin BPS.
    const sin = calcularSalarioVacacional({
      grupos,
      promedios: new Map([[2025, { ...promedio, sinBps: [] }]]),
    })
    expect(sin.sinBps).toEqual([])
    expect(sin.totalInformal.toString()).toBe('0')
  })

  it('un aumento a mitad de año (julio) parte la licencia en dos renglones del mismo año de origen', () => {
    const dias = repartirDiasEnTramos(diasHabilesDeLicencia(f('2026-06-29'), f('2026-07-04'), []), [
      { anioOrigen: 2025, dias: D(6), adelantado: false },
    ])
    const grupos = agruparDias(dias, (fecha) => ({
      salario: D(fecha.getUTCMonth() >= 6 ? 63000 : 60000),
      conceptosBps: [],
      valorHora: D(fecha.getUTCMonth() >= 6 ? 315 : 300),
      valorHoraNegro: null,
      ...APORTA,
    }))
    expect(grupos.map((g) => [g.anioOrigen, g.salario.toString(), g.dias.toString()])).toEqual([
      [2025, '60000', '2'],
      [2025, '63000', '4'],
    ])
    const r = calcularSalarioVacacional({ grupos, promedios: sinPromedios })
    expect(r.renglones.map((x) => x.liquido.toString())).toEqual(['4000', '8400'])
  })

  it('los conceptos BPS también son los del mes de cada día', () => {
    const dias = repartirDiasEnTramos(diasHabilesDeLicencia(f('2025-12-30'), f('2026-01-02'), []), [
      { anioOrigen: 2025, dias: D(4), adelantado: false },
    ])
    const grupos = agruparDias(dias, (fecha) => ({
      salario: D(60000),
      conceptosBps: [conceptoBps('Jubilatorio', fecha.getUTCFullYear() === 2025 ? 15 : 10)],
      valorHora: D(300),
      valorHoraNegro: null,
      ...APORTA,
    }))
    const r = calcularSalarioVacacional({ grupos, promedios: sinPromedios })
    // 2 días a 2000: bruto 4000 − 15 % = 3400 en diciembre; 4000 − 10 % = 3600 en enero.
    expect(r.renglones.map((x) => x.liquido.toString())).toEqual(['3400', '3600'])
  })

  it('sin aportes el vacacional es el nominal y va todo a la tabla informal', () => {
    const promedio: PromedioAnual = {
      anio: 2025,
      diasTrabajados: 300,
      conBps: [],
      sinBps: [{ recargoPct: 100, horasDiarias: D(1) }],
      sinBpsIncluido: true,
    }
    // Los conceptos BPS del mes no se aplican: no aporta.
    const grupos = agruparDias(
      unTramo('2026-04-06', '2026-04-10'),
      valores(300, 250, 60000, [conceptoBps('Jubilatorio', 15)], {
        aportaBps: false,
        generaVacacional: true,
        llevaComplemento: true,
        llevaComplementoSinBps: true,
      }),
    ) // 5 días
    const r = calcularSalarioVacacional({
      grupos,
      promedios: new Map([[2025, promedio]]),
    })
    expect(r.renglones.every((x) => x.tabla === 'INFORMAL')).toBe(true)
    expect(r.renglones[0]!.descuentos).toEqual([])
    expect(r.renglones[0]!.liquido.toString()).toBe('10000') // 2000 × 5, sin descuentos
    expect(r.totalFormal.toString()).toBe('0')
    // 10000 + 250 × 2 × 5 de horas sin BPS = 12500, más su 15 % en la misma tabla única.
    expect(r.totalInformal.toString()).toBe('14375')

    const lineas = lineasDeSalarioVacacional(r)
    expect(lineas.every((l) => l.tabla === 'INFORMAL')).toBe(true)
    expect(lineas.filter((l) => l.codigo === 'TOTAL')).toHaveLength(1)
    expect(lineas.at(-1)!.importe.toString()).toBe('14375')
  })

  describe('los renglones explican de dónde sale el jornal líquido', () => {
    // El caso que lo motivó: $ 30.808 por mes, 6 días, 21,1 % de aportes con el FONASA por hijos.
    const conceptos = [
      conceptoBps('Aporte Jubilatorio', 15),
      conceptoBps('FONASA', 4.5),
      conceptoBps('FRL', 0.1),
      conceptoBps('FONASA adicional por hijos', 1.5, '1'),
    ]
    const sumaConSigno = (lineas: ReturnType<typeof lineasDeSalarioVacacional>) =>
      lineas.filter((l) => l.codigo !== 'TOTAL').reduce((acc, l) => acc.plus(l.importe.times(l.signo)), D(0))

    it('sin horas extras: jornal, los descuentos como en el mensual, el líquido y el 15 % en columnas', () => {
      const grupos = agruparDias(unTramo('2026-12-21', '2026-12-26'), valores(374, null, 30808, conceptos))
      const r = calcularSalarioVacacional({ grupos, promedios: sinPromedios })
      const lineas = lineasDeSalarioVacacional(r)
      expect(
        lineas.map((l) => [
          l.codigo,
          l.descripcion,
          l.cantidad?.toString() ?? null,
          l.valorUnitario?.toDecimalPlaces(2).toString() ?? null,
          l.importe.toString(),
          l.signo,
        ]),
      ).toEqual([
        ['SV_JORNAL', 'Jornal de licencia (6 días): sueldo $ 30.808 / 30', '6', '1026.93', '6162', 1],
        ['DESC_BPS', 'Aporte Jubilatorio', '15', '6162', '924', -1],
        ['DESC_BPS', 'FONASA', '4.5', '6162', '277', -1],
        ['DESC_BPS', 'FRL', '0.1', '6162', '6', -1],
        ['DESC_BPS', 'FONASA adicional por hijos (seguro 1)', '1.5', '6162', '92', -1],
        ['SALARIO_VACACIONAL', 'Salario vacacional (6 días)', '6', '810.5', '4863', 0],
        ['SV_COMPLEMENTARIO', 'Salario vacacional complementario (convenio 19/04/2016)', '15', '4863', '729', 1],
        ['TOTAL', 'Total a pagar', null, null, '5592', 0],
      ])
      // La columna cierra: jornal − descuentos + complementario = total.
      expect(sumaConSigno(lineas).toString()).toBe('5592')
    })

    it('los descuentos son los mismos renglones que los del mensual', () => {
      const grupos = agruparDias(unTramo('2026-12-21', '2026-12-26'), valores(374, null, 30808, conceptos))
      const r = calcularSalarioVacacional({ grupos, promedios: sinPromedios })
      const delVacacional = lineasDeSalarioVacacional(r).filter((l) => l.codigo === 'DESC_BPS')
      expect(delVacacional).toEqual(lineasDeDescuentosBps(D(6162), conceptos, 'FORMAL').lineas)
    })

    it('con horas extras, el jornal se desglosa en sueldo y horas, que suman el bruto y no la columna', () => {
      const grupos = agruparDias(unTramo('2026-12-21', '2026-12-26'), valores(374, null, 30808, conceptos))
      const r = calcularSalarioVacacional({
        grupos,
        promedios: new Map([
          [2025, { anio: 2025, diasTrabajados: 300, conBps: [{ recargoPct: 100, horasDiarias: D(0.5) }], sinBps: [], sinBpsIncluido: false }],
        ]),
      })
      const lineas = lineasDeSalarioVacacional(r)
      const de = (codigo: string) => lineas.find((l) => l.codigo === codigo)!
      // (30808 / 30 + 0,5 × 374 × 2) × 6 = 8405,6 → 8406; la parte del sueldo, 6162.
      expect(de('SV_JORNAL_SUELDO')).toMatchObject({ descripcion: 'Jornal: sueldo $ 30.808 / 30', signo: 0 })
      expect(de('SV_JORNAL_SUELDO').importe.toString()).toBe('6162')
      expect(de('SV_HORAS_EXTRAS')).toMatchObject({ descripcion: 'Horas extras de licencia (promedio 2025: 15,00 h por mes)', signo: 0 })
      expect(de('SV_HORAS_EXTRAS').importe.toString()).toBe('2244')
      expect(de('SV_JORNAL')).toMatchObject({ descripcion: 'Jornal de licencia (6 días)', signo: 1 })
      expect(de('SV_JORNAL').importe.toString()).toBe('8406')
      expect(sumaConSigno(lineas).toString()).toBe(lineas.at(-1)!.importe.toString())
    })

    it('una licencia que cruza un aumento da un bloque por tramo, con su rango, y cierra con el subtotal y el 15 %', () => {
      // Lunes 29/06 a sábado 04/07: 2 días con el sueldo de junio y 4 con el aumento de julio.
      const sueldoDelMes = (x: Date) => ({ ...valores(374, null, x.getUTCMonth() < 6 ? 30808 : 33500, conceptos)() })
      const grupos = agruparDias(unTramo('2026-06-29', '2026-07-04'), sueldoDelMes)
      const r = calcularSalarioVacacional({ grupos, promedios: sinPromedios })
      const lineas = lineasDeSalarioVacacional(r)
      expect(lineas.map((l) => [l.codigo, l.descripcion, l.importe.toString()])).toEqual([
        ['SV_JORNAL', 'Jornal de licencia del 29/06 al 30/06 (2 días): sueldo $ 30.808 / 30', '2054'],
        ['DESC_BPS', 'Aporte Jubilatorio', '308'],
        ['DESC_BPS', 'FONASA', '92'],
        ['DESC_BPS', 'FRL', '2'],
        ['DESC_BPS', 'FONASA adicional por hijos (seguro 1)', '31'],
        ['SALARIO_VACACIONAL', 'Salario vacacional del 29/06 al 30/06 (2 días)', '1621'],
        ['SV_JORNAL', 'Jornal de licencia del 01/07 al 04/07 (4 días): sueldo $ 33.500 / 30', '4467'],
        ['DESC_BPS', 'Aporte Jubilatorio', '670'],
        ['DESC_BPS', 'FONASA', '201'],
        ['DESC_BPS', 'FRL', '4'],
        ['DESC_BPS', 'FONASA adicional por hijos (seguro 1)', '67'],
        ['SALARIO_VACACIONAL', 'Salario vacacional del 01/07 al 04/07 (4 días)', '3525'],
        ['SUBTOTAL', 'Salario vacacional (6 días)', '5146'],
        ['SV_COMPLEMENTARIO', 'Salario vacacional complementario (convenio 19/04/2016)', '772'],
        ['TOTAL', 'Total a pagar', '5918'],
      ])
      expect(sumaConSigno(lineas).toString()).toBe('5918')
    })

    it('con un solo tramo no hay rango ni subtotal: el salario vacacional ya es la base del 15 %', () => {
      const grupos = agruparDias(unTramo('2026-12-21', '2026-12-26'), valores(374, null, 30808, conceptos))
      const lineas = lineasDeSalarioVacacional(calcularSalarioVacacional({ grupos, promedios: sinPromedios }))
      expect(lineas.some((l) => l.codigo === 'SUBTOTAL')).toBe(false)
      expect(lineas.some((l) => l.descripcion.includes(' del '))).toBe(false)
    })
  })

  it('con aportes las líneas van a la tabla formal y las horas sin BPS a la informal', () => {
    const grupos = agruparDias(unTramo('2026-04-06', '2026-04-10'), valores(300, 250))
    const r = calcularSalarioVacacional({
      grupos,
      promedios: new Map([
        [2025, { anio: 2025, diasTrabajados: 300, conBps: [], sinBps: [{ recargoPct: 0, horasDiarias: D(1) }], sinBpsIncluido: true }],
      ]),
    })
    const lineas = lineasDeSalarioVacacional(r)
    expect(lineas.filter((l) => l.tabla === 'FORMAL').map((l) => l.codigo)).toEqual([
      'SALARIO_VACACIONAL',
      'SV_COMPLEMENTARIO',
      'TOTAL',
    ])
    expect(lineas.filter((l) => l.tabla === 'INFORMAL').map((l) => l.codigo)).toEqual([
      'SV_SIN_BPS',
      'SV_COMPLEMENTARIO',
      'TOTAL',
    ])
  })

  it('con aportes y el complemento apagado, el 15 % va solo en la formal: las horas sin BPS no lo llevan', () => {
    const sinComplementoInformal: ConfigDePago = { ...APORTA, llevaComplementoSinBps: false }
    const grupos = agruparDias(
      unTramo('2026-04-06', '2026-04-10'),
      valores(300, 250, 60000, [], sinComplementoInformal),
    )
    const r = calcularSalarioVacacional({
      grupos,
      promedios: new Map([
        [2025, { anio: 2025, diasTrabajados: 300, conBps: [], sinBps: [{ recargoPct: 0, horasDiarias: D(1) }], sinBpsIncluido: true }],
      ]),
    })
    // Formal: 2000 × 5 = 10000 + 15 %. Informal: 250 × 1 × 5 = 1250, sin 15 %.
    expect(r.complementarios.map((c) => [c.tabla, c.importe.toString()])).toEqual([['FORMAL', '1500']])
    expect(r.totalFormal.toString()).toBe('11500')
    expect(r.totalInformal.toString()).toBe('1250')
    const lineas = lineasDeSalarioVacacional(r)
    expect(lineas.filter((l) => l.tabla === 'INFORMAL').map((l) => l.codigo)).toEqual(['SV_SIN_BPS', 'TOTAL'])
  })

  it('el switch del complemento con aportes: solo decide el 15 % de las horas sin BPS', () => {
    const conAporte = { aportaBps: true, ...switchesParaGuardar(true, { sinAportesComplementoVacacional: false }) }
    expect(llevaComplementoVacacional(conAporte)).toBe(true)
    expect(llevaComplementoSinBps(conAporte)).toBe(false)
    // Sin pedirlo, con aporte arranca encendido; sin aporte, apagado.
    expect(switchesParaGuardar(true, {}).sinAportesComplementoVacacional).toBe(true)
    expect(switchesParaGuardar(false, {}).sinAportesComplementoVacacional).toBe(false)
    // Sin aporte, los dos coinciden: es todo informal.
    const sinAporte = {
      aportaBps: false,
      ...switchesParaGuardar(false, { sinAportesGeneraVacacional: false, sinAportesComplementoVacacional: true }),
    }
    expect(llevaComplementoVacacional(sinAporte)).toBe(false)
    expect(llevaComplementoSinBps(sinAporte)).toBe(false)
  })

  it('sin días trabajados o sin horas extras el jornal de horas extras vale 0', () => {
    const grupos = agruparDias(unTramo('2026-04-06', '2026-04-10'), valores(300))
    const r = calcularSalarioVacacional({
      grupos,
      promedios: new Map([[2025, promedioAnual({ anio: 2025, diasTrabajados: 0, horasExtras: [], feriados: [], regimenDe: () => null })]]),
    })
    expect(r.totalFormal.toString()).toBe('11500')
  })
})

describe('39. salario vacacional complementario del 15 % (§7.11)', () => {
  const calcular = (grupos: ReturnType<typeof agruparDias>, conSinBps = false) =>
    calcularSalarioVacacional({
      grupos,
      promedios: new Map([
        [
          2025,
          {
            anio: 2025,
            diasTrabajados: 300,
            conBps: [],
            sinBps: conSinBps ? [{ recargoPct: 0, horasDiarias: D(1) }] : [],
            sinBpsIncluido: conSinBps,
          },
        ],
      ]),
    })

  it('93. 10 días del 2025 con jornal líquido de $1.000: vacacional $10.000, complementario $1.500 en su línea', () => {
    // salario 30.000 → jornal 1.000; lunes 6/4 al jueves 16/4 = 10 días hábiles (el sábado cuenta, el domingo no).
    const r = calcular(agruparDias(unTramo('2026-04-06', '2026-04-16'), valores(0, null, 30000)))
    expect(r.renglones[0]!.liquido.toString()).toBe('10000')
    expect(r.complementarios).toHaveLength(1)
    expect(r.complementarios[0]!.importe.toString()).toBe('1500')
    expect(r.totalFormal.toString()).toBe('11500')

    const lineas = lineasDeSalarioVacacional(r)
    const complementaria = lineas.find((l) => l.codigo === 'SV_COMPLEMENTARIO')!
    expect(complementaria.tabla).toBe('FORMAL')
    expect(complementaria.importe.toString()).toBe('1500')
    expect(complementaria.descripcion).toContain('convenio 19/04/2016')
    expect(lineas.at(-1)!.importe.toString()).toBe('11500')
  })

  it('94. con horas extras sin BPS incluidas, la tabla informal lleva su salario vacacional y su 15 %', () => {
    const grupos = agruparDias(unTramo('2026-04-06', '2026-04-16'), valores(0, 200, 30000))
    const r = calcular(grupos, true)
    // 200 × 1 h × 10 días = 2000 en la informal; 15 % = 300. La formal: 10000 y 1500.
    expect(r.sinBps[0]!.importe.toString()).toBe('2000')
    expect(r.complementarios.map((c) => [c.tabla, c.importe.toString()])).toEqual([
      ['FORMAL', '1500'],
      ['INFORMAL', '300'],
    ])
    expect(r.totalFormal.toString()).toBe('11500')
    expect(r.totalInformal.toString()).toBe('2300')
  })

  it('solo lo generado desde 2016: un año de origen anterior no lo lleva, y el límite es el 2016', () => {
    const tramos = repartirDiasEnTramos(diasHabilesDeLicencia(f('2026-04-06'), f('2026-04-16'), []), [
      { anioOrigen: 2015, dias: D(4), adelantado: false },
      { anioOrigen: 2016, dias: D(6), adelantado: false },
    ])
    const r = calcular(agruparDias(tramos, valores(0, null, 30000)))
    // 4 días de 2015 (4000) no lo llevan; 6 de 2016 (6000) sí: 900.
    expect(r.totalFormal.toString()).toBe(String(10000 + 900))
    expect(r.complementarios[0]!.base.toString()).toBe('6000')
  })

  it('sin tramos de 2016 en adelante no hay línea de complementario', () => {
    const r = calcular(agruparDias(unTramo('2026-04-06', '2026-04-16', 2015), valores(0, null, 30000)))
    expect(r.complementarios).toEqual([])
    expect(r.totalFormal.toString()).toBe('10000')
    expect(lineasDeSalarioVacacional(r).map((l) => l.codigo)).toEqual(['SALARIO_VACACIONAL', 'TOTAL'])
  })

  it('sin aportes y con el vacacional apagado, el tramo no genera nada', () => {
    const apagado: ConfigDePago = { aportaBps: false, generaVacacional: false, llevaComplemento: false, llevaComplementoSinBps: false }
    const r = calcular(agruparDias(unTramo('2026-04-06', '2026-04-16'), valores(0, null, 30000, [], apagado)))
    expect(r.renglones).toEqual([])
    expect(r.sinVacacional).toHaveLength(1)
    expect(r.sinVacacional[0]!.dias.toString()).toBe('10')
    expect(r.totalFormal.toString()).toBe('0')
    expect(r.totalInformal.toString()).toBe('0')
  })

  it('sin aportes, con el vacacional encendido y el complemento apagado, no lleva el 15 %', () => {
    const sinComplemento: ConfigDePago = { aportaBps: false, generaVacacional: true, llevaComplemento: false, llevaComplementoSinBps: false }
    const r = calcular(agruparDias(unTramo('2026-04-06', '2026-04-16'), valores(0, null, 30000, [], sinComplemento)))
    expect(r.renglones[0]!.tabla).toBe('INFORMAL')
    expect(r.complementarios).toEqual([])
    expect(r.totalInformal.toString()).toBe('10000')
    expect(r.totalFormal.toString()).toBe('0')
  })

  it('sin aportes, con vacacional y complemento encendidos, el 15 % va a la tabla informal', () => {
    const completo: ConfigDePago = { aportaBps: false, generaVacacional: true, llevaComplemento: true, llevaComplementoSinBps: true }
    const r = calcular(agruparDias(unTramo('2026-04-06', '2026-04-16'), valores(0, null, 30000, [], completo)))
    expect(r.complementarios.map((c) => [c.tabla, c.importe.toString()])).toEqual([['INFORMAL', '1500']])
    expect(r.totalInformal.toString()).toBe('11500')
    expect(r.totalFormal.toString()).toBe('0')
  })

  it('una licencia que cruza un cambio de aporte se parte en tramos, cada uno con su tabla', () => {
    // Del jueves 30/4 al martes 5/5: abril aporta (1 día: el jueves) y mayo no aporta (4: vie, sáb, lun y mar).
    const dias = repartirDiasEnTramos(diasHabilesDeLicencia(f('2026-04-30'), f('2026-05-05'), []), [
      { anioOrigen: 2025, dias: D(5), adelantado: false },
    ])
    const grupos = agruparDias(dias, (fecha) =>
      valores(0, null, 30000, [], fecha.getUTCMonth() === 3
        ? APORTA
        : { aportaBps: false, generaVacacional: true, llevaComplemento: false, llevaComplementoSinBps: false })(),
    )
    expect(grupos.map((g) => [g.aportaBps, g.dias.toString()])).toEqual([
      [true, '1'],
      [false, '4'],
    ])
    const r = calcular(grupos)
    expect(r.renglones.map((x) => [x.tabla, x.liquido.toString()])).toEqual([
      ['FORMAL', '1000'],
      ['INFORMAL', '4000'],
    ])
    // El 15 % solo de lo que aporta: 1000 → 150.
    expect(r.complementarios.map((c) => [c.tabla, c.importe.toString()])).toEqual([['FORMAL', '150']])
    expect(r.totalFormal.toString()).toBe('1150')
    expect(r.totalInformal.toString()).toBe('4000')
    const lineas = lineasDeSalarioVacacional(r)
    expect(lineas.filter((l) => l.codigo === 'TOTAL').map((l) => [l.tabla, l.importe.toString()])).toEqual([
      ['FORMAL', '1150'],
      ['INFORMAL', '4000'],
    ])
  })

  it('la licencia adelantada también lo lleva si su año de origen es de 2016 en adelante', () => {
    const tramos = repartirDiasEnTramos(diasHabilesDeLicencia(f('2026-04-06'), f('2026-04-10'), []), [
      { anioOrigen: 2026, dias: D(5), adelantado: true },
    ])
    const r = calcular(agruparDias(tramos, valores(0, null, 30000)))
    expect(r.complementarios[0]!.importe.toString()).toBe('750') // 5000 × 15 %
  })
})

describe('días trabajados y promedio de horas extras (§7.11)', () => {
  const regimenDe = () => regimenLunesAViernes(8)

  it('cuenta los días con horas de régimen, sin feriados no laborables, licencia ni falta completa', () => {
    // Semana lunes 6/4 a domingo 12/4: 5 días de régimen.
    const base = {
      desde: f('2026-04-06'),
      hasta: f('2026-04-12'),
      fechaIngreso: f('2020-01-01'),
      fechaEgreso: null,
      regimenDe,
      feriados: [],
      diasLicencia: [],
      faltas: [],
      horasExtras: [],
    }
    expect(diasTrabajadosEnRango(base)).toBe(5)
    expect(diasTrabajadosEnRango({ ...base, feriados: [{ fecha: f('2026-04-07'), noLaborable: true }] })).toBe(4)
    expect(diasTrabajadosEnRango({ ...base, diasLicencia: [f('2026-04-08')] })).toBe(4)
    expect(diasTrabajadosEnRango({ ...base, faltas: [falta('2026-04-09', 8)] })).toBe(4)
    expect(diasTrabajadosEnRango({ ...base, faltas: [falta('2026-04-09', 4)] })).toBe(5)
  })

  it('suma los días fuera de régimen con algún renglón de horas, también de 0 horas', () => {
    const r = diasTrabajadosEnRango({
      desde: f('2026-04-06'),
      hasta: f('2026-04-12'),
      fechaIngreso: f('2020-01-01'),
      fechaEgreso: null,
      regimenDe,
      feriados: [],
      diasLicencia: [],
      faltas: [],
      horasExtras: [{ fecha: f('2026-04-11') }, { fecha: f('2026-04-11') }, { fecha: f('2026-04-12') }],
    })
    expect(r).toBe(7)
  })

  it('un día de licencia con horas extras no suma por la segunda vía', () => {
    const r = diasTrabajadosEnRango({
      desde: f('2026-04-06'),
      hasta: f('2026-04-06'),
      fechaIngreso: f('2020-01-01'),
      fechaEgreso: null,
      regimenDe,
      feriados: [],
      diasLicencia: [f('2026-04-06')],
      faltas: [],
      horasExtras: [{ fecha: f('2026-04-06') }],
    })
    expect(r).toBe(0)
  })

  it('no cuenta días antes del ingreso ni después del egreso', () => {
    const r = diasTrabajadosEnRango({
      desde: f('2026-04-06'),
      hasta: f('2026-04-12'),
      fechaIngreso: f('2026-04-08'),
      fechaEgreso: f('2026-04-10'),
      regimenDe,
      feriados: [],
      diasLicencia: [],
      faltas: [],
      horasExtras: [],
    })
    expect(r).toBe(3)
  })

  it('el promedio es horas por recargo sobre días trabajados, y las horas de feriado no laborable no entran', () => {
    const p = promedioAnual({
      anio: 2025,
      diasTrabajados: 312,
      horasExtras: [
        horaExtra('2025-03-03', 208, true, 100),
        horaExtra('2025-03-04', 104, true, 150),
        // 8 horas al 0 % en un feriado no laborable de lunes: es el feriado trabajado, no hora extra.
        horaExtra('2025-05-19', 8, true, 0),
      ],
      feriados: [{ fecha: f('2025-05-19'), noLaborable: true }],
      regimenDe,
    })
    expect(p.conBps.map((x) => [x.recargoPct, x.horasDiarias.toDecimalPlaces(4).toString()])).toEqual([
      [100, '0.6667'],
      [150, '0.3333'],
    ])
  })

  it('separa las horas con y sin BPS', () => {
    const p = promedioAnual({
      anio: 2025,
      diasTrabajados: 100,
      horasExtras: [horaExtra('2025-03-03', 10, true, 100), horaExtra('2025-03-04', 20, false, 100)],
      feriados: [],
      regimenDe,
    })
    expect(p.conBps[0]!.horasDiarias.toString()).toBe('0.1')
    expect(p.sinBps[0]!.horasDiarias.toString()).toBe('0.2')
  })
})

describe('horas extras de licencia en el sueldo (§6.2 pasos 3.2 y 1.1)', () => {
  const promedio: PromedioAnual = {
    anio: 2025,
    diasTrabajados: 300,
    conBps: [{ recargoPct: 100, horasDiarias: D(0.5) }],
    sinBps: [{ recargoPct: 0, horasDiarias: D(1) }],
    sinBpsIncluido: true,
  }

  it('un renglón por año de origen, jornal × días del año en el mes', () => {
    const dias = repartirDiasEnTramos(diasHabilesDeLicencia(f('2026-04-06'), f('2026-04-10'), []), [
      { anioOrigen: 2024, dias: D(2), adelantado: false },
      { anioOrigen: 2025, dias: D(3), adelantado: false },
    ])
    const r = renglonesDeHorasExtrasDeLicencia({
      grupos: agruparDias(dias, valores(300, 250)),
      promedios: new Map([[2025, promedio]]),
    })
    // 2024 no tiene promedio: sin renglón. 2025: 300 × 2 × 0,5 = 300 por día × 3 días.
    expect(r.conBps.map((x) => [x.anioOrigen, x.dias.toString(), x.importe.toString()])).toEqual([[2025, '3', '900']])
    expect(r.sinBps.map((x) => [x.anioOrigen, x.importe.toString()])).toEqual([[2025, '750']])
  })

  it('sin la marca del empleado no hay renglón de horas sin BPS', () => {
    const dias = unTramo('2026-04-06', '2026-04-10')
    // Sin el switch encendido en los meses de las horas, el promedio llega sin horas sin BPS.
    const r = renglonesDeHorasExtrasDeLicencia({
      grupos: agruparDias(dias, valores(300, 250)),
      promedios: new Map([[2025, { ...promedio, sinBps: [] }]]),
    })
    expect(r.sinBps).toEqual([])
    expect(r.conBps).toHaveLength(1)
  })
})

describe('liquidación mensual con días de licencia (§6.2 pasos 3.2 y 1.1)', () => {
  const dias = repartirDiasEnTramos(diasHabilesDeLicencia(f('2026-04-06'), f('2026-04-10'), []), [
    { anioOrigen: 2024, dias: D(2), adelantado: false },
    { anioOrigen: 2025, dias: D(3), adelantado: false },
  ])
  const promedios: PromedioAnual[] = [
    { anio: 2024, diasTrabajados: 300, conBps: [{ recargoPct: 0, horasDiarias: D(1) }], sinBps: [], sinBpsIncluido: false },
    {
      anio: 2025,
      diasTrabajados: 300,
      conBps: [{ recargoPct: 100, horasDiarias: D(0.5) }],
      sinBps: [{ recargoPct: 0, horasDiarias: D(1) }],
      sinBpsIncluido: true,
    },
  ]

  it('agrega un renglón por año de origen, que es materia gravada y lleva descuentos', () => {
    const r = calcularLiquidacionMensual(
      entradaBase({
        diasLicencia: diasDeLicencia(f('2026-04-06'), f('2026-04-10')),
        horasExtrasDeLicencia: { dias, promedios: promedios.map((p) => ({ ...p, sinBps: [] })) },
      }),
    )
    const renglones = r.lineas.filter((l) => l.codigo === 'HE_LICENCIA')
    // valor hora 500: 2024 → 500 × 1 × 2 días = 1000; 2025 → 500 × 0,5 × 2 = 500 por día × 3 = 1500.
    expect(renglones.map((l) => l.descripcion)).toEqual([
      'Horas extras de licencia 2024 (promedio 30,00 h por mes)',
      'Horas extras de licencia 2025 (promedio 15,00 h por mes)',
    ])
    expect(renglones.map((l) => l.importe.toString())).toEqual(['1000', '1500'])
    expect(renglones.every((l) => l.tabla === 'FORMAL')).toBe(true)
    expect(r.materiaGravada.toString()).toBe('67500')
  })

  it('las horas sin BPS van a la informal solo si estaba encendido el switch cuando se hicieron', () => {
    // El switch se resuelve al armar los promedios: apagado, llegan sin horas sin BPS.
    const entrada = (incluirSinBps: boolean) =>
      entradaBase({
        valorHoraNegro: D(400),
        horasExtrasDeLicencia: {
          dias,
          promedios: incluirSinBps ? promedios : promedios.map((p) => ({ ...p, sinBps: [] })),
        },
      })
    expect(calcularLiquidacionMensual(entrada(false)).lineas.some((l) => l.codigo === 'HE_SIN_BPS_LICENCIA')).toBe(false)
    const r = calcularLiquidacionMensual(entrada(true))
    const l = r.lineas.filter((x) => x.codigo === 'HE_SIN_BPS_LICENCIA')
    expect(l).toHaveLength(1)
    expect(l[0]!.tabla).toBe('INFORMAL')
    expect(l[0]!.importe.toString()).toBe('1200') // 400 × 1 × 3 días de 2025
  })

  it('sin licencia en el mes no hay renglones', () => {
    const r = calcularLiquidacionMensual(entradaBase())
    expect(r.lineas.some((l) => l.codigo.includes('LICENCIA'))).toBe(false)
  })
})
