/**
 * Una serie de salario cargada **fuera de orden** (primero la vigencia de julio, después una de
 * enero) no cambia lo que rige en julio y en los meses que le siguen: rige el registro de mayor
 * vigencia que no pase del período, sin importar cuándo se cargó.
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
  type UsuarioDePrueba,
} from './apoyo/base'
import { fecha } from '@/lib/format/dates'
import { registrarSalario } from '@/actions/series'
import { calcularPeriodo } from '@/lib/liquidacion/datos'

let dueno: UsuarioDePrueba

beforeEach(async () => {
  await limpiarBase()
  dueno = await crearUsuarioDePrueba('dueno@x.com')
  await crearValorBoleto()
  actuarComo(dueno)
})

describe('el valor hora sigue a la serie de salario, no al orden de carga', () => {
  it('con la vigencia de julio cargada antes que la de enero, julio y agosto usan la de julio', async () => {
    const empleado = await crearEmpleadoDePrueba({ duenoId: dueno.id, salario: '60000.00' })

    // 30 h semanales → 130 h al mes: 466 × 130 = 60.580 y 457 × 130 = 59.410.
    const r1 = await registrarSalario({
      empleadoId: empleado.id, salario: '60580', horasSemanales: 30, fechaVigencia: '2026-07-01',
    })
    expect(r1.ok).toBe(true)
    const r2 = await registrarSalario({
      empleadoId: empleado.id, salario: '59410', horasSemanales: 30, fechaVigencia: '2026-01-01',
    })
    expect(r2.ok).toBe(true)

    const valorHora = async (anio: number, mes: number) =>
      (await calcularPeriodo(empleado.id, fecha(anio, mes, 1))).resultado.valorHoraCalculado.toString()

    expect(await valorHora(2026, 6)).toBe('457')
    expect(await valorHora(2026, 7)).toBe('466')
    expect(await valorHora(2026, 8)).toBe('466')
    // Y volver a pedir julio después de agosto da lo mismo.
    expect(await valorHora(2026, 7)).toBe('466')
  })
})
