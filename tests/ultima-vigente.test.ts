/**
 * §7.6.1 — la última liquidación vigente de un período, a la que la Lista enlaza sin el id.
 */
import { describe, expect, it } from 'vitest'
import { ultimaVigente } from '@/lib/liquidacion/estadoVisible'

const fila = (id: string, secuencia: number, estado = 'CONFIRMADA', tipo = 'MENSUAL', periodoISO = '2026-07-01') => ({
  id,
  periodoISO,
  tipo,
  secuencia,
  estado,
})

describe('ultimaVigente', () => {
  it('es la de secuencia más alta, venga en el orden que venga', () => {
    const filas = [fila('a', 1), fila('c', 3), fila('b', 2)]
    expect(ultimaVigente(filas, '2026-07-01', 'MENSUAL')?.id).toBe('c')
  })

  it('no cuenta las anuladas', () => {
    const filas = [fila('a', 1), fila('b', 2, 'ANULADA')]
    expect(ultimaVigente(filas, '2026-07-01', 'MENSUAL')?.id).toBe('a')
  })

  it('con la #1 anulada y la nueva #1, es la nueva', () => {
    const filas = [fila('vieja', 1, 'ANULADA'), fila('nueva', 1)]
    expect(ultimaVigente(filas, '2026-07-01', 'MENSUAL')?.id).toBe('nueva')
  })

  it('no mezcla otro mes ni otro tipo, y sin vigentes es null', () => {
    const filas = [fila('a', 1, 'CONFIRMADA', 'MENSUAL', '2026-06-01'), fila('b', 1, 'CONFIRMADA', 'AGUINALDO')]
    expect(ultimaVigente(filas, '2026-07-01', 'MENSUAL')).toBeNull()
    expect(ultimaVigente([fila('x', 1, 'ANULADA')], '2026-07-01', 'MENSUAL')).toBeNull()
  })
})
