/**
 * §7.7 — el aguinaldo contra la base: confirmar, ½ aguinaldo con mes sin liquidar, caso 81,
 * anular y complementaria.
 *
 * Ojo: cada caso **borra todas las tablas** de la base apuntada por `DATABASE_URL`.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import {
  actuarComo,
  crearEmpleadoDePrueba,
  crearUsuarioDePrueba,
  crearValorBoleto,
  limpiarBase,
  saldoDeCuenta,
  type UsuarioDePrueba,
  fijarSwitches,
} from './apoyo/base'
import { prisma } from '@/lib/db/prisma'
import { fecha } from '@/lib/format/dates'
import { anularLiquidacionConfirmada, confirmarLiquidacionMensual } from '@/actions/liquidaciones'
import { guardarHorasExtras } from '@/actions/novedades'
import { registrarAporteBps } from '@/actions/series'
import { liquidacionGuardada } from '@/lib/liquidacion/guardada'

let dueno: UsuarioDePrueba

beforeEach(async () => {
  await limpiarBase()
  dueno = await crearUsuarioDePrueba('dueno@x.com')
  await crearValorBoleto()
  actuarComo(dueno)
})

const mensual = (empleadoId: string, periodo: string) =>
  confirmarLiquidacionMensual({ empleadoId, periodo })
const aguinaldo = (empleadoId: string, periodo: string, aceptaComplementaria = false) =>
  confirmarLiquidacionMensual({ empleadoId, periodo, tipo: 'AGUINALDO', aceptaComplementaria })

async function liquidarSemestre(empleadoId: string, meses = ['06', '07', '08', '09', '10', '11']) {
  for (const m of meses) expect((await mensual(empleadoId, `2026-${m}`)).ok).toBe(true)
}

describe('½ aguinaldo de diciembre', () => {
  it('suma las mensuales de junio a noviembre, con su prima, y asienta «Aguinaldo diciembre 2026»', async () => {
    const empleado = await crearEmpleadoDePrueba({ duenoId: dueno.id })
    await liquidarSemestre(empleado.id)
    const saldoAntes = await saldoDeCuenta(empleado.id)

    const r = await aguinaldo(empleado.id, '2026-12')
    expect(r.ok).toBe(true)

    // 6 × 65.000 / 12 = 32.500, más la prima de 8.125 (6 de 6 meses): 40.625.
    const guardada = await prisma.liquidacion.findFirstOrThrow({
      where: { empleadoId: empleado.id, tipo: 'AGUINALDO' },
      include: { lineas: true },
    })
    expect(guardada.periodo).toEqual(fecha(2026, 12, 1))
    expect(guardada.totalAPagarFormal.toString()).toBe('40625')
    expect(guardada.totalAPagarInformal.toString()).toBe('0')
    expect(guardada.lineas.map((l) => l.codigo)).toContain('PRIMA_PRESENTISMO')

    const asiento = await prisma.cuentaCorriente.findFirstOrThrow({
      where: { liquidacionId: guardada.id },
    })
    expect(asiento.concepto).toBe('Aguinaldo diciembre 2026')
    expect(Number(await saldoDeCuenta(empleado.id)) - Number(saldoAntes)).toBe(40625)
  })

  it('con un mes sin liquidación mensual confirmada no se calcula', async () => {
    const empleado = await crearEmpleadoDePrueba({ duenoId: dueno.id })
    await liquidarSemestre(empleado.id, ['06', '07', '08', '09', '11'])

    const r = await aguinaldo(empleado.id, '2026-12')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('octubre 2026')
    expect(await prisma.liquidacion.count({ where: { tipo: 'AGUINALDO' } })).toBe(0)
  })

  it('rechaza el aguinaldo de un mes que no es junio ni diciembre', async () => {
    const empleado = await crearEmpleadoDePrueba({ duenoId: dueno.id })
    const r = await aguinaldo(empleado.id, '2026-11')
    expect(r.ok).toBe(false)
  })

  it('81. el aguinaldo confirmado se reimprime igual después de cambiar la serie del aporte', async () => {
    // Con aporte el aguinaldo rige siempre; las horas sin BPS entran porque el switch está encendido.
    const empleado = await crearEmpleadoDePrueba({
      duenoId: dueno.id,
      aguinaldoIncluyeHorasExtrasSinBps: true,
    })
    expect(
      (
        await guardarHorasExtras({
          empleadoId: empleado.id,
          periodo: '2026-08',
          renglones: [{ fecha: '2026-08-04', horas: 10, conBps: false, recargoPct: 0 }],
          borrar: [],
        })
      ).ok,
    ).toBe(true)
    await liquidarSemestre(empleado.id)

    expect((await aguinaldo(empleado.id, '2026-12')).ok).toBe(true)
    const fila = await prisma.liquidacion.findFirstOrThrow({ where: { tipo: 'AGUINALDO' } })
    // 10 h × $300 = $3.000 / 12 = $250 en la tabla informal.
    expect(fila.totalAPagarInformal.toString()).toBe('250')

    await prisma.empleadoAporteBps.updateMany({
      where: { empleadoId: empleado.id },
      data: { aportaBps: false, sinAportesGeneraAguinaldo: false },
    })
    const reimpresa = await liquidacionGuardada(empleado.id, fecha(2026, 12, 1), 'AGUINALDO', fila.id)
    expect(reimpresa?.porLibro.INFORMAL.aPagar).toBe('250.00')
  })
})

describe('horas extras sin aportes en el aguinaldo (§7.7)', () => {
  const horasDeAgosto = (empleadoId: string) =>
    guardarHorasExtras({
      empleadoId,
      periodo: '2026-08',
      renglones: [{ fecha: '2026-08-04', horas: 10, conBps: false, recargoPct: 0 }],
      borrar: [],
    })

  it('con aporte y el switch apagado, las horas sin BPS no suman al aguinaldo', async () => {
    const empleado = await crearEmpleadoDePrueba({ duenoId: dueno.id })
    expect((await horasDeAgosto(empleado.id)).ok).toBe(true)
    await liquidarSemestre(empleado.id)

    expect((await aguinaldo(empleado.id, '2026-12')).ok).toBe(true)
    const fila = await prisma.liquidacion.findFirstOrThrow({ where: { tipo: 'AGUINALDO' } })
    expect(fila.totalAPagarInformal.toString()).toBe('0')
    expect((fila.snapshot as { mesesConAguinaldoInformal: string[] }).mesesConAguinaldoInformal).toEqual([])
  })

  it('sin aporte, el switch de horas solo tiene efecto junto con el aguinaldo encendido', async () => {
    const empleado = await crearEmpleadoDePrueba({
      duenoId: dueno.id,
      aportaBps: false,
      aguinaldoIncluyeHorasExtrasSinBps: true,
    })
    expect((await horasDeAgosto(empleado.id)).ok).toBe(true)
    await liquidarSemestre(empleado.id)

    // Con el aguinaldo apagado el semestre no genera nada, por más que el switch de horas esté encendido.
    expect((await aguinaldo(empleado.id, '2026-12')).ok).toBe(false)
    expect(await prisma.liquidacion.count({ where: { tipo: 'AGUINALDO' } })).toBe(0)
  })
})

describe('aguinaldo sin aportes por mes del semestre (§7.7)', () => {
  it('suma solo los meses en que estaba encendido «aguinaldo sin aportes» cuando se liquidaron', async () => {
    const empleado = await crearEmpleadoDePrueba({ duenoId: dueno.id, aportaBps: false })
    // Apagado de junio a agosto; encendido desde septiembre.
    expect(
      (
        await registrarAporteBps({
          empleadoId: empleado.id,
          fechaVigencia: '2026-09-01',
          aportaBps: false,
          sinAportesGeneraAguinaldo: true,
        })
      ).ok,
    ).toBe(true)
    await liquidarSemestre(empleado.id)

    expect((await aguinaldo(empleado.id, '2026-12')).ok).toBe(true)
    const fila = await prisma.liquidacion.findFirstOrThrow({ where: { tipo: 'AGUINALDO' } })
    // Septiembre, octubre y noviembre: 3 × 65.000 / 12 = 16.250, en la tabla informal y sin prima.
    expect(fila.totalAPagarInformal.toString()).toBe('16250')
    expect(fila.totalAPagarFormal.toString()).toBe('0')
    const snapshot = fila.snapshot as { mesesConAguinaldoInformal: string[] }
    expect(snapshot.mesesConAguinaldoInformal).toEqual(['2026-09-01', '2026-10-01', '2026-11-01'])
  })
})

describe('anular y complementaria del aguinaldo', () => {
  it('anular una confirmada sin pagar revierte su asiento', async () => {
    const empleado = await crearEmpleadoDePrueba({ duenoId: dueno.id })
    await liquidarSemestre(empleado.id)
    const saldoAntes = await saldoDeCuenta(empleado.id)

    expect((await aguinaldo(empleado.id, '2026-12')).ok).toBe(true)
    const fila = await prisma.liquidacion.findFirstOrThrow({ where: { tipo: 'AGUINALDO' } })

    expect((await anularLiquidacionConfirmada({ liquidacionId: fila.id })).ok).toBe(true)
    expect(await saldoDeCuenta(empleado.id)).toBe(saldoAntes)

    // Anulada, el período admite una liquidación nueva (secuencia 1 otra vez).
    expect((await aguinaldo(empleado.id, '2026-12')).ok).toBe(true)
  })
})
