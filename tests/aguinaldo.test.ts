/**
 * §7.7 — aguinaldo, casos 50 a 54, 71, 78 y 79 a 81 del §12 (la parte que no necesita base).
 *
 * Cada mes del semestre sale de `calcularLiquidacionMensual`, como en producción: el aguinaldo
 * lee las líneas que esa liquidación dejó, no vuelve a calcular el mes.
 *
 * Salario $65.000 por 30 h semanales → valor hora $500. Un mes completo, sin faltas, vale 65.000.
 */
import { describe, expect, it } from 'vitest'
import Decimal from 'decimal.js'
import { calcularLiquidacionMensual } from '@/lib/calculo/liquidacion'
import {
  calcularAguinaldo,
  diasSinAsistencia,
  mesesDelSemestre,
  remuneracionDelMes,
  semestreDelAguinaldo,
  type EntradaAguinaldo,
  type MesDelAguinaldo,
} from '@/lib/calculo/aguinaldo'
import { CODIGOS, type EntradaLiquidacion } from '@/lib/calculo/tipos'
import { D, conceptoBps, entradaBase, f, falta, horaExtra, periodoDe } from './helpers'

/** La remuneración de un mes tal como la lee el aguinaldo de su liquidación mensual. */
function mesDe(
  periodo: Date,
  over: Partial<EntradaLiquidacion> = {},
  generaInformal = false,
): MesDelAguinaldo {
  const entrada = entradaBase({ periodo, ...over })
  const r = calcularLiquidacionMensual(entrada)
  const rem = remuneracionDelMes(r.lineas, {
    aportaba: entrada.aporteBps!.aportaBps,
    // `generaInformal` enciende, a la vez, el aguinaldo informal y el de las horas sin BPS.
    generaInformal: generaInformal && !entrada.aporteBps!.aportaBps,
    incluyeHorasSinBps: generaInformal,
  })
  return {
    periodo,
    ...rem,
    faltasQueQuitanAsistencia: entrada.faltas
      .filter((x) => x.causal === 'CON_AVISO' || x.causal === 'SIN_AVISO')
      .map((x) => x.fecha),
  }
}

const mesesDeDiciembre = (over: (m: number) => Partial<EntradaLiquidacion> = () => ({}), gi = false) =>
  [6, 7, 8, 9, 10, 11].map((m) => mesDe(periodoDe(2026, m), over(m), gi))

function entradaAguinaldo(
  meses: MesDelAguinaldo[],
  over: Partial<EntradaAguinaldo> = {},
): EntradaAguinaldo {
  return {
    periodo: periodoDe(2026, 12),
    meses,
    aportaBps: true,
    conceptosBps: [],
    totalYaLiquidadoFormal: D(0),
    totalYaLiquidadoInformal: D(0),
    ...over,
  }
}

const linea = (r: ReturnType<typeof calcularAguinaldo>, codigo: string, tabla = 'FORMAL') =>
  r.lineas.find((l) => l.codigo === codigo && l.tabla === tabla)

describe('semestre y meses con vínculo', () => {
  it('el semestre de junio es dic–may y el de diciembre jun–nov', () => {
    const j = semestreDelAguinaldo(periodoDe(2026, 6))
    expect([j.desde.toISOString(), j.hasta.toISOString()]).toEqual([
      '2025-12-01T00:00:00.000Z',
      '2026-05-31T00:00:00.000Z',
    ])
    const d = semestreDelAguinaldo(periodoDe(2026, 12))
    expect([d.desde.toISOString(), d.hasta.toISOString()]).toEqual([
      '2026-06-01T00:00:00.000Z',
      '2026-11-30T00:00:00.000Z',
    ])
  })

  it('53. ingreso en agosto: el semestre de diciembre cuenta solo agosto a noviembre', () => {
    const meses = mesesDelSemestre(semestreDelAguinaldo(periodoDe(2026, 12)), f('2026-08-15'), null)
    expect(meses.map((m) => m.getUTCMonth() + 1)).toEqual([8, 9, 10, 11])
  })

  it('el egreso recorta el semestre al mes de egreso', () => {
    const meses = mesesDelSemestre(
      semestreDelAguinaldo(periodoDe(2026, 6)),
      f('2020-01-01'),
      f('2026-03-10'),
    )
    expect(meses.map((m) => m.getUTCMonth() + 1)).toEqual([12, 1, 2, 3])
  })
})

describe('50. la base del aguinaldo', () => {
  it('Σ de los pasos 1 a 3.1 de las mensuales / 12; una falta descontada baja la base', () => {
    // Septiembre con una falta de 4 h: −2.000. Octubre con 2 h extras con BPS al 100 %: +2.000.
    const meses = mesesDeDiciembre((m) =>
      m === 9
        ? { faltas: [falta('2026-09-08', 4, 'ENFERMEDAD', true)] }
        : m === 10
          ? { horasExtras: [horaExtra('2026-10-09', 2, true, 100)] }
          : {},
    )
    expect(meses.map((m) => m.formal.toNumber())).toEqual([65000, 65000, 65000, 63000, 67000, 65000])
    const r = calcularAguinaldo(entradaAguinaldo(meses))
    expect(linea(r, CODIGOS.AGUINALDO_SEMESTRE)!.importe.toNumber()).toBe(390000)
    expect(r.aguinaldoFormal.toNumber()).toBe(32500)
  })

  it('boletos, pagos adicionales y cuotas del plan no integran la base', () => {
    const meses = mesesDeDiciembre((m) =>
      m === 7
        ? {
            pagosAdicionales: [{ fecha: f('2026-07-10'), monto: D(5000), concepto: null }],
          }
        : {},
    )
    expect(meses[1].formal.toNumber()).toBe(65000)
  })

  it('las horas extras sin BPS solo generan aguinaldo informal si el campo está encendido', () => {
    const conHoras = (m: number) => (m === 8 ? { horasExtras: [horaExtra('2026-08-07', 10, false, 0)] } : {})
    // 10 h × $300 = $3.000.
    const apagado = calcularAguinaldo(entradaAguinaldo(mesesDeDiciembre(conHoras, false)))
    expect(apagado.aguinaldoInformal.toNumber()).toBe(0)
    expect(apagado.lineas.some((l) => l.tabla === 'INFORMAL')).toBe(false)

    const encendido = calcularAguinaldo(entradaAguinaldo(mesesDeDiciembre(conHoras, true)))
    expect(encendido.aguinaldoInformal.toNumber()).toBe(250) // 3.000 / 12
    expect(linea(encendido, CODIGOS.AGUINALDO, 'INFORMAL')!.importe.toNumber()).toBe(250)
  })

  it('las horas extras de licencia integran la base: son materia gravada', () => {
    const r = remuneracionDelMes(
      [
        { tabla: 'FORMAL', codigo: CODIGOS.SALARIO_BASE, importe: D(65000), signo: 1 },
        { tabla: 'FORMAL', codigo: CODIGOS.HORAS_EXTRAS_LICENCIA, importe: D(1200), signo: 1 },
        { tabla: 'INFORMAL', codigo: CODIGOS.HORAS_EXTRAS_SIN_BPS_LICENCIA, importe: D(300), signo: 1 },
      ],
      { aportaba: true, generaInformal: false, incluyeHorasSinBps: true },
    )
    expect(r.formal.toNumber()).toBe(66200)
    expect(r.informal.toNumber()).toBe(300)
  })
})

describe('51. descuentos', () => {
  it('con aportes: una línea por concepto sobre aguinaldo + prima', () => {
    const r = calcularAguinaldo(
      entradaAguinaldo(mesesDeDiciembre(), {
        conceptosBps: [conceptoBps('Jubilatorio', 15), conceptoBps('FONASA', 5)],
      }),
    )
    // Aguinaldo 32.500 y prima 8.125 (asistencia perfecta): materia gravada 40.625.
    expect(linea(r, CODIGOS.MATERIA_GRAVADA)!.importe.toNumber()).toBe(40625)
    const descuentos = r.lineas.filter((l) => l.codigo === CODIGOS.DESCUENTO_BPS)
    expect(descuentos.map((l) => l.importe.toNumber())).toEqual([6094, 2031]) // 6.093,75 y 2.031,25
    expect(r.totalDescuentosBps.toNumber()).toBe(8125)
    expect(r.totalAPagarFormal.toNumber()).toBe(32500)
    expect(r.totalAPagar.toNumber()).toBe(32500)
  })

  it('sin aportes en el mes del aguinaldo: ninguna línea de descuento y sin prima', () => {
    const r = calcularAguinaldo(
      entradaAguinaldo(mesesDeDiciembre(), {
        aportaBps: false,
        conceptosBps: [conceptoBps('Jubilatorio', 15)],
      }),
    )
    expect(r.lineas.some((l) => l.codigo === CODIGOS.DESCUENTO_BPS)).toBe(false)
    expect(r.lineas.some((l) => l.codigo === CODIGOS.PRIMA_PRESENTISMO)).toBe(false)
    expect(r.totalAPagarFormal.toNumber()).toBe(32500)
  })
})

describe('prima por presentismo (§7.7)', () => {
  it('semestre completo sin faltas: el 25 % del aguinaldo', () => {
    const r = calcularAguinaldo(entradaAguinaldo(mesesDeDiciembre()))
    const prima = linea(r, CODIGOS.PRIMA_PRESENTISMO)!
    expect(prima.descripcion).toBe('Prima por presentismo (6 de 6 meses)')
    expect(prima.importe.toNumber()).toBe(8125)
  })

  it('71. ingreso el 01/09: 3 meses con vínculo, sin faltas la prima es el aguinaldo / 4', () => {
    const meses = mesesDelSemestre(semestreDelAguinaldo(periodoDe(2026, 12)), f('2026-09-01'), null)
    const r = calcularAguinaldo(
      entradaAguinaldo(meses.map((m) => mesDe(m))),
    )
    expect(r.mesesConVinculo).toBe(3)
    expect(r.aguinaldoFormal.toNumber()).toBe(16250) // 195.000 / 12
    expect(r.prima.toNumber()).toBe(4063) // 16.250 / 4 = 4.062,5
  })

  it('una falta con aviso o sin aviso quita el mes; enfermedad no', () => {
    const conAviso = mesesDeDiciembre((m) =>
      m === 10 ? { faltas: [falta('2026-10-08', 6, 'CON_AVISO')] } : {},
    )
    const r1 = calcularAguinaldo(entradaAguinaldo(conAviso))
    expect(linea(r1, CODIGOS.PRIMA_PRESENTISMO)!.descripcion).toContain('(5 de 6 meses)')
    expect(r1.avisos.join(' ')).toContain('Sin asistencia perfecta en octubre 2026')

    const enfermedad = mesesDeDiciembre((m) =>
      m === 10 ? { faltas: [falta('2026-10-08', 6, 'ENFERMEDAD', false)] } : {},
    )
    const r2 = calcularAguinaldo(entradaAguinaldo(enfermedad))
    expect(linea(r2, CODIGOS.PRIMA_PRESENTISMO)!.descripcion).toContain('(6 de 6 meses)')
  })

  it('78. egreso el 15/04 con ingreso el 01/01: 4 meses y abril cuenta con asistencia perfecta', () => {
    const meses = mesesDelSemestre(
      semestreDelAguinaldo(periodoDe(2026, 6)),
      f('2026-01-01'),
      f('2026-04-15'),
    )
    expect(meses).toHaveLength(4)
    const mensuales = meses.map((m) =>
      mesDe(m, { empleado: { fechaIngreso: f('2026-01-01'), fechaEgreso: f('2026-04-15') } }),
    )
    const r = calcularAguinaldo(entradaAguinaldo(mensuales, { periodo: periodoDe(2026, 4) }))
    expect(linea(r, CODIGOS.PRIMA_PRESENTISMO)!.descripcion).toContain('(4 de 4 meses)')
    // Abril se prorratea 15/30: 32.500. Σ = 3 × 65.000 + 32.500 = 227.500 → / 12 = 18.958,33.
    expect(r.aguinaldoFormal.toNumber()).toBe(18958)
    expect(r.prima.toNumber()).toBe(4740) // 18.958,33 / 4 = 4.739,58
  })
})

describe('79 y 80. aguinaldo del trabajo sin aportes', () => {
  it('sin aportes de junio a noviembre: apagado no hay aguinaldo; encendido, todo va al informal', () => {
    const sinAportes = { aporteBps: { aportaBps: false, seguroSalud: null } }
    const apagado = calcularAguinaldo(
      entradaAguinaldo(mesesDeDiciembre(() => sinAportes, false), { aportaBps: false }),
    )
    expect(apagado.lineas).toHaveLength(0)
    expect(apagado.avisos[0]).toContain('No hay aguinaldo')

    const encendido = calcularAguinaldo(
      entradaAguinaldo(mesesDeDiciembre(() => sinAportes, true), { aportaBps: false }),
    )
    expect(encendido.lineas.some((l) => l.tabla === 'FORMAL')).toBe(false)
    expect(encendido.aguinaldoInformal.toNumber()).toBe(32500)
    expect(encendido.totalAPagarInformal.toNumber()).toBe(32500)
  })

  it('con aportes en junio y sin aportes de julio a noviembre: junio va al formal y el resto al informal', () => {
    const meses = mesesDeDiciembre(
      (m) => (m === 6 ? {} : { aporteBps: { aportaBps: false, seguroSalud: null } }),
      true,
    )
    const r = calcularAguinaldo(entradaAguinaldo(meses, { aportaBps: false }))
    expect(r.aguinaldoFormal.toNumber()).toBe(5417) // 65.000 / 12
    expect(r.aguinaldoInformal.toNumber()).toBe(27083) // 325.000 / 12
    // Sin aportes en el mes del aguinaldo: sin descuentos ni prima.
    expect(r.lineas.some((l) => l.codigo === CODIGOS.PRIMA_PRESENTISMO)).toBe(false)
  })
})

describe('52. lo ya liquidado', () => {
  it('la complementaria liquida solo la diferencia, libro por libro', () => {
    const r = calcularAguinaldo(
      entradaAguinaldo(mesesDeDiciembre(), {
        totalYaLiquidadoFormal: D(30000),
        totalYaLiquidadoInformal: D(0),
      }),
    )
    expect(r.totalRecalculadoFormal.toNumber()).toBe(40625)
    expect(r.totalAPagarFormal.toNumber()).toBe(10625)
    expect(r.totalYaLiquidado).toEqual(new Decimal(30000))
  })
})

describe('§7.7 diasSinAsistencia: las faltas de hoy contra las de la foto', () => {
  it('solo cuentan con aviso y sin aviso, y da lo mismo Date que texto ISO', () => {
    const hoy = [
      { fecha: f('2026-07-14'), causal: 'CON_AVISO' },
      { fecha: f('2026-07-02'), causal: 'ENFERMEDAD' },
      { fecha: f('2026-07-20'), causal: 'SIN_AVISO' },
    ]
    const foto = [
      { fecha: '2026-07-20T00:00:00.000Z', causal: 'SIN_AVISO' },
      { fecha: '2026-07-14T00:00:00.000Z', causal: 'CON_AVISO' },
    ]
    expect(diasSinAsistencia(hoy)).toEqual(['2026-07-14', '2026-07-20'])
    expect(diasSinAsistencia(foto)).toEqual(diasSinAsistencia(hoy))
  })

  it('pasar una falta de enfermedad a con aviso cambia la asistencia', () => {
    const foto = [{ fecha: '2026-07-14T00:00:00.000Z', causal: 'ENFERMEDAD' }]
    const hoy = [{ fecha: f('2026-07-14'), causal: 'CON_AVISO' }]
    expect(diasSinAsistencia(foto)).toEqual([])
    expect(diasSinAsistencia(hoy)).toEqual(['2026-07-14'])
  })
})
