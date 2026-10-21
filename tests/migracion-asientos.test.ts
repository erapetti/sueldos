/**
 * Migración `20261021000000_asientos_sueldo_y_plan_de_pagos`: parte en «Sueldo» y «Plan de
 * pagos» los asientos que antes llevaban un único importe por el devengado bruto.
 *
 * El método: se liquida con el código nuevo, se lleva la base **hacia atrás** al formato viejo
 * —un asiento por el bruto, llamado «Liquidación …»—, se corre el SQL de la migración y se
 * compara con lo que el código nuevo había escrito. Si migrar y liquidar de cero no dan lo
 * mismo, alguna de las dos cosas está mal.
 *
 * Ojo: cada caso **borra todas las tablas** de la base apuntada por `DATABASE_URL`.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  actuarComo,
  crearEmpleadoDePrueba,
  crearUsuarioDePrueba,
  crearValorBoleto,
  limpiarBase,
  type UsuarioDePrueba,
} from './apoyo/base'
import { prisma } from '@/lib/db/prisma'
import { anularLiquidacionConfirmada, confirmarLiquidacionMensual } from '@/actions/liquidaciones'
import { registrarPrestamo } from '@/actions/prestamos'

const MIGRACION = join(
  process.cwd(),
  'prisma/migrations/20261021000000_asientos_sueldo_y_plan_de_pagos/migration.sql',
)

let dueno: UsuarioDePrueba

beforeEach(async () => {
  await limpiarBase()
  dueno = await crearUsuarioDePrueba('dueno@x.com')
  await crearValorBoleto()
  actuarComo(dueno)
})

type Asiento = {
  empleadoId: string
  fecha: string
  libro: string
  concepto: string
  debe: string
  haber: string
  liquidacionId: string | null
  reversaDeId: string | null
}

/** Los asientos de liquidación, en el orden en que los muestra la cuenta. */
async function asientos(): Promise<(Asiento & { id: string })[]> {
  const filas = await prisma.cuentaCorriente.findMany({
    where: { tipo: 'LIQUIDACION' },
    orderBy: [{ fecha: 'asc' }, { creadoEn: 'asc' }, { concepto: 'asc' }],
  })
  return filas.map((f) => ({
    id: f.id,
    empleadoId: f.empleadoId,
    fecha: f.fecha.toISOString().slice(0, 10),
    libro: f.libro,
    concepto: f.concepto,
    debe: f.debe.toString(),
    haber: f.haber.toString(),
    liquidacionId: f.liquidacionId,
    reversaDeId: f.reversaDeId,
  }))
}

/** Sin el id, que la migración inventa nuevo, y con los contra-asientos apuntando por concepto. */
const sinId = (a: Asiento & { id: string }) => {
  const { id, reversaDeId, ...resto } = a
  void id
  return { ...resto, esReversa: reversaDeId !== null }
}

/**
 * Deshace el partido: cada par «Sueldo» + «Plan de pagos» de un mismo libro vuelve a ser un
 * único asiento «Liquidación …» por la suma, y los «Sueldo» solos también cambian de nombre.
 */
async function alFormatoViejo() {
  const todos = await asientos()
  for (const plan of todos.filter((a) => a.concepto.includes('Plan de pagos '))) {
    const conceptoDelSueldo = plan.concepto.replace('Plan de pagos ', 'Sueldo ')
    const sueldo = todos.find(
      (a) =>
        a.liquidacionId === plan.liquidacionId &&
        a.libro === plan.libro &&
        a.concepto === conceptoDelSueldo,
    )
    if (!sueldo) continue
    const neto = Number(sueldo.haber) - Number(sueldo.debe) + Number(plan.haber) - Number(plan.debe)
    await prisma.cuentaCorriente.update({
      where: { id: sueldo.id },
      data: { haber: Math.max(neto, 0), debe: Math.max(-neto, 0) },
    })
    await prisma.cuentaCorriente.delete({ where: { id: plan.id } })
  }
  for (const a of await asientos()) {
    const viejo = a.concepto
      .replace(/^Sueldo /, 'Liquidación ')
      .replace(/^Anulación: Sueldo /, 'Anulación: Liquidación ')
    await prisma.cuentaCorriente.update({ where: { id: a.id }, data: { concepto: viejo } })
  }
}

async function correrMigracion(alterar: (sql: string) => string = (sql) => sql) {
  const sql = alterar(readFileSync(MIGRACION, 'utf8'))
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n')
  for (const sentencia of sql.split(/;\s*\n/).filter((s) => s.trim())) {
    await prisma.$executeRawUnsafe(sentencia)
  }
}

async function empleadaConPrestamo() {
  const empleado = await crearEmpleadoDePrueba({ duenoId: dueno.id })
  const prestamo = await registrarPrestamo({
    empleadoId: empleado.id,
    fecha: '2026-04-15',
    monto: '11100',
    concepto: 'Adelanto',
    conPlan: true,
    cuotas: [
      { fecha: '2026-05-01', monto: '5550' },
      { fecha: '2026-06-01', monto: '5550' },
    ],
  })
  expect(prestamo.ok).toBe(true)
  return empleado
}

describe('asientos de una liquidación con cuotas (código nuevo)', () => {
  it('el sueldo y el plan de pagos suman el devengado bruto', async () => {
    const empleado = await empleadaConPrestamo()
    const r = await confirmarLiquidacionMensual({
      empleadoId: empleado.id,
      periodo: '2026-05',
      aceptaComplementaria: false,
    })
    expect(r.ok).toBe(true)

    const filas = await asientos()
    expect(filas.map((a) => [a.concepto, a.debe, a.haber])).toEqual([
      ['Sueldo mayo 2026', '0', '61550'],
      ['Plan de pagos mayo 2026', '0', '5550'],
    ])
  })
})

describe('migración de los asientos ya confirmados', () => {
  it('migrar da lo mismo que haber liquidado con el código nuevo', async () => {
    const empleado = await empleadaConPrestamo()
    const confirmar = (periodo: string, acepta = false) =>
      confirmarLiquidacionMensual({ empleadoId: empleado.id, periodo, aceptaComplementaria: acepta })

    // Una con cuotas, y otra sin: abril no tiene cuotas aplicadas y sale un solo asiento.
    expect((await confirmar('2026-04')).ok).toBe(true)
    expect((await confirmar('2026-05')).ok).toBe(true)

    const esperado = (await asientos()).map(sinId)
    expect(esperado.length).toBeGreaterThan(2)

    await alFormatoViejo()
    const viejo = await asientos()
    // Antes de migrar hay un solo asiento por liquidación, por el bruto.
    expect(viejo.every((a) => a.concepto.startsWith('Liquidación '))).toBe(true)
    const brutoDeMayo = viejo.find((a) => a.concepto === 'Liquidación mayo 2026')
    expect(brutoDeMayo?.haber).toBe('67100')

    await correrMigracion()
    const migrado = (await asientos()).map(sinId)
    expect(migrado).toEqual(esperado)

    // El total por liquidación y por libro, y la fecha, no cambian.
    const netoViejo = viejo.reduce((acc, a) => acc + Number(a.haber) - Number(a.debe), 0)
    const netoNuevo = migrado.reduce((acc, a) => acc + Number(a.haber) - Number(a.debe), 0)
    expect(netoNuevo).toBe(netoViejo)

    // Y no deja tablas de control.
    const tablas = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
      "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('_control_asientos', '_asientos_a_partir', '_control_resultado')",
    )
    expect(Number(tablas[0].n)).toBe(0)
  })

  it('una liquidación anulada no se toca: su asiento y su contra-asiento siguen sumando cero', async () => {
    const empleado = await empleadaConPrestamo()
    await confirmarLiquidacionMensual({
      empleadoId: empleado.id,
      periodo: '2026-05',
      aceptaComplementaria: false,
    })
    const liquidacion = await prisma.liquidacion.findFirstOrThrow({ where: { empleadoId: empleado.id } })
    expect((await anularLiquidacionConfirmada({ liquidacionId: liquidacion.id })).ok).toBe(true)

    await alFormatoViejo()
    const antes = (await asientos()).map(sinId)
    expect(antes).toHaveLength(2)

    await correrMigracion()
    expect((await asientos()).map(sinId)).toEqual(antes)
  })

  it('la comprobación final aborta si lo asentado no coincide con lo que había', async () => {
    const empleado = await empleadaConPrestamo()
    await confirmarLiquidacionMensual({
      empleadoId: empleado.id,
      periodo: '2026-05',
      aceptaComplementaria: false,
    })
    await alFormatoViejo()

    // Una migración defectuosa: el asiento del plan de pagos sale por un peso de más.
    await expect(
      correrMigracion((sql) => sql.replace('0, a.`cuotas`,', '0, a.`cuotas` + 1,')),
    ).rejects.toThrow()
  })

  it('es idempotente: correrla dos veces no parte lo ya partido', async () => {
    const empleado = await empleadaConPrestamo()
    await confirmarLiquidacionMensual({
      empleadoId: empleado.id,
      periodo: '2026-05',
      aceptaComplementaria: false,
    })
    const esperado = (await asientos()).map(sinId)
    await correrMigracion()
    expect((await asientos()).map(sinId)).toEqual(esperado)
  })
})
