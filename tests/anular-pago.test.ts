/**
 * §4.9 y §4.14 — anular un pago bancario devuelve la liquidación a «sin pagar».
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
} from './apoyo/base'
import { prisma } from '@/lib/db/prisma'
import { confirmarLiquidacionMensual } from '@/actions/liquidaciones'
import { anularMovimiento, registrarPagoBancario } from '@/actions/prestamos'
import { INCLUIR_PAGOS, pagoDeLiquidacion } from '@/lib/liquidacion/pago'
import { anularLiquidacionConfirmada } from '@/actions/liquidaciones'
import { liquidacionesParaPago } from '@/actions/prestamos'
import { listarTodosLosEmpleados } from '@/lib/consultas/empleados'
import { fecha } from '@/lib/format/dates'
import { borrarLicencia, registrarLicencia } from '@/actions/licencias'

let dueno: UsuarioDePrueba

beforeEach(async () => {
  await limpiarBase()
  dueno = await crearUsuarioDePrueba('dueno@x.com')
  await crearValorBoleto()
  actuarComo(dueno)
})

async function estadoDePagoDe(liquidacionId: string) {
  const liquidacion = await prisma.liquidacion.findUniqueOrThrow({
    where: { id: liquidacionId },
    include: INCLUIR_PAGOS,
  })
  return pagoDeLiquidacion(liquidacion).estado
}

describe('anular un pago bancario', () => {
  it('devuelve la liquidación a sin pagar y deja el saldo como antes del pago', async () => {
    const empleado = await crearEmpleadoDePrueba({ duenoId: dueno.id })
    expect((await confirmarLiquidacionMensual({ empleadoId: empleado.id, periodo: '2026-05' })).ok).toBe(true)
    const liquidacion = await prisma.liquidacion.findFirstOrThrow({
      where: { empleadoId: empleado.id, tipo: 'MENSUAL', estado: 'CONFIRMADA' },
    })
    const saldoAntes = await saldoDeCuenta(empleado.id)
    expect(await estadoDePagoDe(liquidacion.id)).toBe('SIN_PAGAR')

    const pago = await registrarPagoBancario({
      empleadoId: empleado.id,
      fecha: '2026-05-31',
      monto: liquidacion.totalAPagarFormal.toString(),
      libro: 'FORMAL',
      concepto: 'Pago',
      liquidacionId: liquidacion.id,
    })
    expect(pago.ok).toBe(true)
    expect(await estadoDePagoDe(liquidacion.id)).toBe('PAGADA')

    const anulado = await anularMovimiento(pago.ok ? pago.datos!.id : '')
    expect(anulado.ok).toBe(true)

    expect(await saldoDeCuenta(empleado.id)).toBe(saldoAntes)
    expect(await estadoDePagoDe(liquidacion.id)).toBe('SIN_PAGAR')

    // Y se puede volver a pagar.
    const otra = await registrarPagoBancario({
      empleadoId: empleado.id,
      fecha: '2026-06-01',
      monto: liquidacion.totalAPagarFormal.toString(),
      libro: 'FORMAL',
      concepto: 'Pago',
      liquidacionId: liquidacion.id,
    })
    expect(otra.ok).toBe(true)
    expect(await estadoDePagoDe(liquidacion.id)).toBe('PAGADA')
  })

  it('el listado, el diálogo de pago y la anulación de la liquidación lo ven sin pagar', async () => {
    const empleado = await crearEmpleadoDePrueba({ duenoId: dueno.id, fechaIngreso: fecha(2025, 1, 1) })
    // Un mes ya vencido: sin pago, el listado dice «Falta pagar».
    expect((await confirmarLiquidacionMensual({ empleadoId: empleado.id, periodo: '2026-01' })).ok).toBe(true)
    const liquidacion = await prisma.liquidacion.findFirstOrThrow({
      where: { empleadoId: empleado.id, tipo: 'MENSUAL', estado: 'CONFIRMADA' },
    })
    const estado = async () =>
      (await listarTodosLosEmpleados(dueno.id, false)).find((f) => f.id === empleado.id)!.estado
    const pendientes = async () => {
      const r = await liquidacionesParaPago(empleado.id)
      return r.ok ? r.datos!.liquidaciones.length : -1
    }
    const antes = await estado()
    const pendientesAntes = await pendientes()

    const pago = await registrarPagoBancario({
      empleadoId: empleado.id,
      fecha: '2026-01-05',
      monto: liquidacion.totalAPagarFormal.toString(),
      libro: 'FORMAL',
      concepto: 'Pago',
      liquidacionId: liquidacion.id,
    })
    expect(pago.ok).toBe(true)
    expect(await estado()).not.toBe(antes)
    expect(await pendientes()).toBe(pendientesAntes - 1)

    // Pagada: no se puede anular la liquidación.
    expect((await anularLiquidacionConfirmada({ liquidacionId: liquidacion.id })).ok).toBe(false)

    await anularMovimiento(pago.ok ? pago.datos!.id : '')
    expect(await estado()).toBe(antes)
    expect(await pendientes()).toBe(pendientesAntes)
    // Anulado el pago, la liquidación vuelve a poder anularse.
    expect((await anularLiquidacionConfirmada({ liquidacionId: liquidacion.id })).ok).toBe(true)
  })

  it('con el pago anulado se puede borrar la licencia', async () => {
    const empleado = await crearEmpleadoDePrueba({ duenoId: dueno.id, fechaIngreso: fecha(2025, 1, 1) })
    await registrarLicencia({ empleadoId: empleado.id, fechaDesde: '2026-04-06', fechaHasta: '2026-04-17' })
    const liquidacion = await prisma.liquidacion.findFirstOrThrow({
      where: { empleadoId: empleado.id, tipo: 'SALARIO_VACACIONAL' },
    })
    const libro = liquidacion.totalAPagarFormal.greaterThan(0) ? 'FORMAL' : 'INFORMAL'
    const pago = await registrarPagoBancario({
      empleadoId: empleado.id,
      fecha: '2026-04-03',
      monto: liquidacion.totalAPagar.toString(),
      libro,
      concepto: 'Pago',
      liquidacionId: liquidacion.id,
    })
    expect(pago.ok).toBe(true)
    const licencia = await prisma.licencia.findFirstOrThrow({ where: { empleadoId: empleado.id } })
    expect((await borrarLicencia(licencia.id)).ok).toBe(false)

    await anularMovimiento(pago.ok ? pago.datos!.id : '')
    expect((await borrarLicencia(licencia.id)).ok).toBe(true)
  })
})
