import { describe, expect, it } from 'vitest'
import { corregirUtf8DeHeader } from '@/lib/auth/currentUser'

const comoLlegaPorHeader = (s: string) => Buffer.from(s, 'utf8').toString('latin1')

describe('corregirUtf8DeHeader', () => {
  it('repara el nombre que llega como UTF-8 leído en Latin-1', () => {
    expect(corregirUtf8DeHeader(comoLlegaPorHeader('Martín Leon Barreto'))).toBe('Martín Leon Barreto')
    expect(corregirUtf8DeHeader('MartÃ­n Leon Barreto')).toBe('Martín Leon Barreto')
  })

  it('deja igual lo que ya está bien o es ASCII', () => {
    expect(corregirUtf8DeHeader('Ana Pérez')).toBe('Ana Pérez')
    expect(corregirUtf8DeHeader('Ana Perez')).toBe('Ana Perez')
    expect(corregirUtf8DeHeader('')).toBe('')
    expect(corregirUtf8DeHeader('Łukasz')).toBe('Łukasz')
  })
})
