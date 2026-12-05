/**
 * §12 — pruebas del estado derivado del empleado (§4.2.3), casos 34 a 41.
 */
import { describe, expect, it } from 'vitest'
import {
  estadoEmpleado,
  faltaLiquidacion,
  ultimoAguinaldoVencido,
  type EntradaEstado,
} from '@/lib/calculo/estado'
import { periodoDe } from '@/lib/format/dates'
import { f } from './helpers'

/**
 * Por defecto el último aguinaldo vencido a `hoy` ya está confirmado: estos casos hablan de las
 * mensuales, y el aguinaldo tiene los suyos más abajo.
 */
function entrada(over: Partial<EntradaEstado> = {}): EntradaEstado {
  const hoy = over.hoy ?? f('2026-04-10')
  return {
    hoy,
    fechaIngreso: f('2020-01-01'),
    fechaEgreso: null,
    periodosMensualesConfirmados: [],
    periodosAguinaldoConfirmados: [ultimoAguinaldoVencido(hoy)],
    aguinaldoGeneraImporte: true,
    hayLiquidacionImpaga: false,
    ...over,
  }
}

describe('34. día 10, mes anterior liquidado y pagado, mes en curso sin liquidar', () => {
  it('da Activo: el umbral del 23 todavía no se alcanzó', () => {
    const e = entrada({
      hoy: f('2026-04-10'),
      periodosMensualesConfirmados: [periodoDe(2026, 3)],
    })
    expect(faltaLiquidacion(e)).toBe(false)
    expect(estadoEmpleado(e)).toBe('ACTIVO')
  })
})

describe('35. día 23, mismo escenario', () => {
  it('da Falta liquidación', () => {
    const e = entrada({
      hoy: f('2026-04-23'),
      periodosMensualesConfirmados: [periodoDe(2026, 3)],
    })
    expect(estadoEmpleado(e)).toBe('FALTA_LIQUIDACION')
  })

  it('el día 22 todavía no', () => {
    const e = entrada({
      hoy: f('2026-04-22'),
      periodosMensualesConfirmados: [periodoDe(2026, 3)],
    })
    expect(estadoEmpleado(e)).toBe('ACTIVO')
  })

  it('el día 23 con el mes en curso ya liquidado da Activo', () => {
    const e = entrada({
      hoy: f('2026-04-23'),
      periodosMensualesConfirmados: [periodoDe(2026, 3), periodoDe(2026, 4)],
    })
    expect(estadoEmpleado(e)).toBe('ACTIVO')
  })
})

describe('36. día 5 y mes anterior sin liquidar', () => {
  it('da Falta liquidación sin que intervenga el umbral del 23', () => {
    const e = entrada({ hoy: f('2026-04-05'), periodosMensualesConfirmados: [] })
    expect(estadoEmpleado(e)).toBe('FALTA_LIQUIDACION')
  })
})

describe('37. precedencia de Falta pagar sobre Falta liquidación', () => {
  it('mes anterior liquidado sin pago registrado da Falta pagar', () => {
    const e = entrada({
      hoy: f('2026-04-10'),
      periodosMensualesConfirmados: [periodoDe(2026, 3)],
      hayLiquidacionImpaga: true,
    })
    expect(estadoEmpleado(e)).toBe('FALTA_PAGAR')
  })

  it('aunque además falte liquidar el mes en curso', () => {
    const e = entrada({
      hoy: f('2026-04-25'),
      periodosMensualesConfirmados: [periodoDe(2026, 3)],
      hayLiquidacionImpaga: true,
    })
    expect(faltaLiquidacion(e)).toBe(true)
    expect(estadoEmpleado(e)).toBe('FALTA_PAGAR')
  })
})

describe('38. empleado dado de baja con la liquidación final impaga', () => {
  it('muestra Falta pagar, no Baja', () => {
    const e = entrada({
      hoy: f('2026-04-10'),
      fechaEgreso: f('2026-03-20'),
      periodosMensualesConfirmados: [periodoDe(2026, 3)],
      hayLiquidacionImpaga: true,
    })
    expect(estadoEmpleado(e)).toBe('FALTA_PAGAR')
  })
})

describe('39. empleado dado de baja con todo liquidado y pagado', () => {
  it('muestra Baja', () => {
    const e = entrada({
      hoy: f('2026-04-10'),
      fechaEgreso: f('2026-03-20'),
      periodosMensualesConfirmados: [periodoDe(2026, 3)],
      hayLiquidacionImpaga: false,
    })
    expect(estadoEmpleado(e)).toBe('BAJA')
  })
})

describe('40. empleado que ingresó este mes', () => {
  it('no se le exige la liquidación del mes anterior', () => {
    const e = entrada({ hoy: f('2026-04-10'), fechaIngreso: f('2026-04-06') })
    expect(faltaLiquidacion(e)).toBe(false)
    expect(estadoEmpleado(e)).toBe('ACTIVO')
  })

  it('pero pasado el 23 sí se le exige la del mes en curso', () => {
    const e = entrada({ hoy: f('2026-04-23'), fechaIngreso: f('2026-04-06') })
    expect(estadoEmpleado(e)).toBe('FALTA_LIQUIDACION')
  })
})

describe('41. empleado dado de baja hace tres meses', () => {
  it('no se le exigen liquidaciones posteriores al egreso', () => {
    const e = entrada({
      hoy: f('2026-04-10'),
      fechaEgreso: f('2026-01-20'),
      periodosMensualesConfirmados: [periodoDe(2026, 1)],
    })
    expect(faltaLiquidacion(e)).toBe(false)
    expect(estadoEmpleado(e)).toBe('BAJA')
  })

  it('ni siquiera pasado el día 23', () => {
    const e = entrada({
      hoy: f('2026-04-25'),
      fechaEgreso: f('2026-01-20'),
      periodosMensualesConfirmados: [periodoDe(2026, 1)],
    })
    expect(estadoEmpleado(e)).toBe('BAJA')
  })

  it('si le falta liquidar el mes del egreso, sí lo reclama', () => {
    const e = entrada({
      hoy: f('2026-02-10'),
      fechaEgreso: f('2026-01-20'),
      periodosMensualesConfirmados: [],
    })
    expect(estadoEmpleado(e)).toBe('FALTA_LIQUIDACION')
  })
})

describe('cambio de año', () => {
  it('en enero el mes anterior es diciembre del año pasado', () => {
    const e = entrada({
      hoy: f('2026-01-10'),
      periodosMensualesConfirmados: [periodoDe(2025, 12)],
    })
    expect(estadoEmpleado(e)).toBe('ACTIVO')

    const sinDiciembre = entrada({ hoy: f('2026-01-10'), periodosMensualesConfirmados: [] })
    expect(estadoEmpleado(sinDiciembre)).toBe('FALTA_LIQUIDACION')
  })
})

describe('aguinaldo sin confirmar (§7.7)', () => {
  /** Mensuales al día a `hoy`, para que el único motivo posible sea el aguinaldo. */
  const alDia = (hoy: string, mensuales: Date[]) =>
    entrada({ hoy: f(hoy), periodosMensualesConfirmados: mensuales, periodosAguinaldoConfirmados: [] })

  it('el último aguinaldo vencido cambia el 15/06 y el 15/12', () => {
    const per = (iso: string) => ultimoAguinaldoVencido(f(iso)).toISOString().slice(0, 10)
    expect(per('2026-01-10')).toBe('2025-12-01')
    expect(per('2026-06-14')).toBe('2025-12-01')
    expect(per('2026-06-15')).toBe('2026-06-01')
    expect(per('2026-12-14')).toBe('2026-06-01')
    expect(per('2026-12-15')).toBe('2026-12-01')
  })

  it('antes del 15/06 no se reclama el de junio', () => {
    const e = alDia('2026-06-14', [periodoDe(2026, 5), periodoDe(2026, 6)])
    // Reclama el de diciembre del año anterior, que sigue vigente hasta el 15/06.
    expect(faltaLiquidacion({ ...e, periodosAguinaldoConfirmados: [f('2025-12-01')] })).toBe(false)
  })

  it('desde el 15/06 sin el aguinaldo de junio confirmado da Falta liquidación', () => {
    const e = alDia('2026-06-15', [periodoDe(2026, 5), periodoDe(2026, 6)])
    expect(estadoEmpleado(e)).toBe('FALTA_LIQUIDACION')
    expect(
      estadoEmpleado({ ...e, periodosAguinaldoConfirmados: [f('2026-06-01')] }),
    ).toBe('ACTIVO')
  })

  it('el de diciembre se sigue reclamando en enero, hasta que se confirma', () => {
    const e = alDia('2027-01-10', [periodoDe(2026, 12), periodoDe(2027, 1)])
    expect(estadoEmpleado(e)).toBe('FALTA_LIQUIDACION')
  })

  it('un aguinaldo confirmado y sin pagar da Falta pagar, no Falta liquidación', () => {
    const e = { ...alDia('2026-12-20', [periodoDe(2026, 11), periodoDe(2026, 12)]), hayLiquidacionImpaga: true }
    expect(estadoEmpleado(e)).toBe('FALTA_PAGAR')
  })

  it('no se reclama a quien ingresó en el mes del aguinaldo: no tiene meses en el semestre', () => {
    const e = {
      ...alDia('2026-12-20', [periodoDe(2026, 11), periodoDe(2026, 12)]),
      fechaIngreso: f('2026-12-02'),
    }
    expect(faltaLiquidacion(e)).toBe(false)
  })

  it('no se reclama a quien egresó antes del mes del aguinaldo: va en su liquidación final', () => {
    const e = { ...alDia('2026-12-20', []), fechaEgreso: f('2026-09-30'), periodosMensualesConfirmados: [] }
    expect(faltaLiquidacion(e)).toBe(false)
  })

  it('no se reclama si el semestre no genera aguinaldo (sin aportes y campo apagado)', () => {
    const e = {
      ...alDia('2026-12-20', [periodoDe(2026, 11), periodoDe(2026, 12)]),
      aguinaldoGeneraImporte: false,
    }
    expect(faltaLiquidacion(e)).toBe(false)
  })
})
