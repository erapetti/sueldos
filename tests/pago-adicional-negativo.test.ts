/**
 * §7.3 — el pago adicional admite montos negativos para ajustar diferencias chicas (redondeo,
 * tipo de cambio). En la liquidación va como una resta: importe en positivo y signo -1.
 */
import { describe, expect, it } from 'vitest'
import { pagoAdicional } from '@/lib/validacion/esquemas'
import { calcularLiquidacionMensual } from '@/lib/calculo/liquidacion'
import { CODIGOS } from '@/lib/calculo/tipos'
import { D, entradaBase, f } from './helpers'

function monto(valor: string) {
  const r = pagoAdicional.safeParse({
    empleadoId: 'x',
    fecha: '2026-04-15',
    monto: valor,
    concepto: '',
  })
  return r.success ? { ok: true as const, monto: r.data.monto } : { ok: false as const }
}

describe('pago adicional negativo', () => {
  it('el esquema acepta negativos y rechaza el cero', () => {
    expect(monto('-150')).toEqual({ ok: true, monto: '-150' })
    expect(monto('-12,5')).toEqual({ ok: true, monto: '-12.5' })
    expect(monto('−80')).toEqual({ ok: true, monto: '-80' })
    expect(monto('300')).toEqual({ ok: true, monto: '300' })
    expect(monto('0').ok).toBe(false)
    expect(monto('-0').ok).toBe(false)
    expect(monto('--5').ok).toBe(false)
  })

  it('resta del total como una línea de signo -1', () => {
    const sin = calcularLiquidacionMensual(entradaBase({}))
    const con = calcularLiquidacionMensual(
      entradaBase({
        pagosAdicionales: [
          { fecha: f('2026-04-15'), monto: D(1000), concepto: 'Premio' },
          { fecha: f('2026-04-20'), monto: D(-150), concepto: 'Ajuste de redondeo' },
        ],
      }),
    )
    const pagos = con.lineas.filter((l) => l.codigo === CODIGOS.PAGO_ADICIONAL)
    expect(pagos.map((l) => [l.importe.toFixed(0), l.signo])).toEqual([
      ['1000', 1],
      ['150', -1],
    ])
    expect(con.totalRecalculado.minus(sin.totalRecalculado).toFixed(2)).toBe('850.00')
  })
})
