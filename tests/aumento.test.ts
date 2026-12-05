/**
 * §12 — caso 22 (aumento masivo).
 * Corren contra la base apuntada por `DATABASE_URL`.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import {
  actuarComo,
  crearEmpleadoDePrueba,
  crearUsuarioDePrueba,
  limpiarBase,
  type UsuarioDePrueba,
} from './apoyo/base'
import { prisma } from '@/lib/db/prisma'
import { aplicarAumentoMasivo } from '@/actions/aumento'
import { fecha } from '@/lib/format/dates'

let admin: UsuarioDePrueba
let comun: UsuarioDePrueba

beforeEach(async () => {
  await limpiarBase()
  admin = await crearUsuarioDePrueba('admin@x.com', true)
  comun = await crearUsuarioDePrueba('comun@x.com')
  actuarComo(admin)
})

describe('22. aumento masivo (§7.8)', () => {
  it('el valor hora "en negro" sube el mismo porcentaje que el salario, con porcentajes distintos por empleado', async () => {
    // Ana: $65.000 y $300 la hora en negro. Aumento del 10 % → $71.500 y $330.
    const ana = await crearEmpleadoDePrueba({
      duenoId: admin.id,
      alias: 'Ana',
      salario: '65000.00',
      valorHoraNegro: '300.00',
    })
    // Beto: $50.000 y $250. Aumento del 20 % → $60.000 y $300.
    const beto = await crearEmpleadoDePrueba({
      duenoId: comun.id,
      alias: 'Beto',
      salario: '50000.00',
      valorHoraNegro: '250.00',
    })
    // Carla queda excluida con el checkbox.
    const carla = await crearEmpleadoDePrueba({
      duenoId: comun.id,
      alias: 'Carla',
      salario: '40000.00',
      valorHoraNegro: '200.00',
    })

    const resultado = await aplicarAumentoMasivo({
      fechaVigencia: '2026-07-01',
      lineas: [
        { empleadoId: ana.id, salarioNuevo: '71500', incluido: true },
        { empleadoId: beto.id, salarioNuevo: '60000', incluido: true },
        { empleadoId: carla.id, salarioNuevo: '44000', incluido: false },
      ],
    })
    expect(resultado.ok).toBe(true)

    const vigencia = fecha(2026, 7, 1)

    const salarioAna = await prisma.empleadoSalario.findUniqueOrThrow({
      where: { empleadoId_fechaVigencia: { empleadoId: ana.id, fechaVigencia: vigencia } },
    })
    expect(salarioAna.salario.toString()).toBe('71500')
    expect(salarioAna.origen).toBe('AUMENTO_MASIVO')
    // El aumento no cambia la carga horaria.
    expect(salarioAna.horasSemanales.toString()).toBe('30')

    const vhnAna = await prisma.empleadoValorHoraNegro.findUniqueOrThrow({
      where: { empleadoId_fechaVigencia: { empleadoId: ana.id, fechaVigencia: vigencia } },
    })
    expect(vhnAna.valor.toString()).toBe('330') // 300 × 1,10
    expect(vhnAna.origen).toBe('AUMENTO_MASIVO')

    const vhnBeto = await prisma.empleadoValorHoraNegro.findUniqueOrThrow({
      where: { empleadoId_fechaVigencia: { empleadoId: beto.id, fechaVigencia: vigencia } },
    })
    expect(vhnBeto.valor.toString()).toBe('300') // 250 × 1,20

    // Ambos registros comparten la fecha de vigencia.
    expect(vhnAna.fechaVigencia.toISOString()).toBe(salarioAna.fechaVigencia.toISOString())

    // El empleado excluido no recibe ninguno de los dos registros.
    expect(
      await prisma.empleadoSalario.count({ where: { empleadoId: carla.id, fechaVigencia: vigencia } }),
    ).toBe(0)
    expect(
      await prisma.empleadoValorHoraNegro.count({
        where: { empleadoId: carla.id, fechaVigencia: vigencia },
      }),
    ).toBe(0)
  })

  it('alcanza a todos los empleados del sistema, sea quien sea el dueño', async () => {
    const ajeno = await crearEmpleadoDePrueba({ duenoId: comun.id, alias: 'Ajeno' })

    const resultado = await aplicarAumentoMasivo({
      fechaVigencia: '2026-07-01',
      lineas: [{ empleadoId: ajeno.id, salarioNuevo: '71500', incluido: true }],
    })
    expect(resultado.ok).toBe(true)
    expect(
      await prisma.empleadoSalario.count({
        where: { empleadoId: ajeno.id, fechaVigencia: fecha(2026, 7, 1) },
      }),
    ).toBe(1)
  })

  it('solo alcanza a empleados activos', async () => {
    const inactivo = await crearEmpleadoDePrueba({ duenoId: admin.id, alias: 'Inactivo' })
    await prisma.empleado.update({ where: { id: inactivo.id }, data: { activo: false } })

    const resultado = await aplicarAumentoMasivo({
      fechaVigencia: '2026-07-01',
      lineas: [{ empleadoId: inactivo.id, salarioNuevo: '71500', incluido: true }],
    })
    expect(resultado.ok).toBe(true)
    if (resultado.ok) expect(resultado.datos.aplicados).toBe(0)
  })

  it('un usuario común no puede aplicarlo', async () => {
    const empleado = await crearEmpleadoDePrueba({ duenoId: comun.id })
    actuarComo(comun)

    const resultado = await aplicarAumentoMasivo({
      fechaVigencia: '2026-07-01',
      lineas: [{ empleadoId: empleado.id, salarioNuevo: '71500', incluido: true }],
    })
    expect(resultado.ok).toBe(false)
    if (!resultado.ok) expect(resultado.error).toContain('administradores')
  })
})
