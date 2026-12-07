/**
 * Apoyo de los tests de integración: base limpia y datos de referencia.
 *
 * Los tests corren contra la base apuntada por `DATABASE_URL`. **Borran todas las tablas**
 * antes de cada caso, así que nunca deben apuntarse a una base con datos reales.
 *
 * Por eso importar este módulo requiere `DELETE_ALL_DATA=1`, que solo pone el script
 * `delete_all_data_and_test`. Con `npm test` a secas, los tests que borran datos fallan
 * al cargar en vez de vaciar la base por descuido.
 */
import { vi } from 'vitest'
import { prisma } from '@/lib/db/prisma'
import { fecha, primerDiaDelMes } from '@/lib/format/dates'
import { switchesParaGuardar, type SwitchesDeAporte } from '@/lib/calculo/switchesDeAporte'

if (process.env.DELETE_ALL_DATA !== '1') {
  throw new Error(
    'Estos tests BORRAN TODAS LAS TABLAS de la base apuntada por DATABASE_URL.\n' +
      'Para correrlos: npm run delete_all_data_and_test\n' +
      'Antes de hacerlo, verificá que DATABASE_URL no apunte a producción.',
  )
}

// Segunda barrera: ni con la variable puesta se borra una base de producción.
if (process.env.NODE_ENV === 'production') {
  throw new Error('Los tests que borran datos no se pueden correr con NODE_ENV=production.')
}

export type UsuarioDePrueba = {
  id: string
  email: string
  nombre: string | null
  esAdmin: boolean
}

/** Usuario que devuelven los guards durante los tests. Se cambia con `actuarComo`. */
let usuarioActivo: UsuarioDePrueba | null = null

vi.mock('@/lib/auth/currentUser', () => ({
  usuarioActual: async () => usuarioActivo,
  identidadActual: async () =>
    usuarioActivo
      ? { estado: 'OK' as const, usuario: usuarioActivo }
      : { estado: 'SIN_ACCESO' as const, motivo: 'NO_REGISTRADO' as const, email: null },
}))

export function actuarComo(usuario: UsuarioDePrueba | null) {
  usuarioActivo = usuario
}

/** Borra todo, respetando el orden de las claves foráneas. */
export async function limpiarBase() {
  await prisma.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 0')
  const tablas = [
    'auditoria',
    'liquidacion_lineas',
    'plan_pagos',
    'cuenta_corriente',
    'licencia_movimientos',
    'licencias',
    'liquidaciones',
    'horas_extras',
    'faltas',
    'pagos_adicionales',
    'empleado_permisos',
    'empleado_regimenes',
    'empleado_valor_hora_negro',
    'empleado_aporte_bps',
    'empleado_salarios',
    'empleados',
    'usuarios',
    'bps_conceptos',
    'valor_boleto',
    'feriados',
  ]
  for (const tabla of tablas) {
    await prisma.$executeRawUnsafe(`DELETE FROM \`${tabla}\``)
  }
  await prisma.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 1')
  actuarComo(null)
}

export async function crearUsuarioDePrueba(
  email: string,
  esAdmin = false,
): Promise<UsuarioDePrueba> {
  const creado = await prisma.usuario.create({
    data: { email, nombre: email.split('@')[0], esAdmin, activo: true },
  })
  return { id: creado.id, email: creado.email, nombre: creado.nombre, esAdmin: creado.esAdmin }
}

export type OpcionesEmpleado = Partial<SwitchesDeAporte> & {
  alias?: string
  duenoId: string
  fechaIngreso?: Date
  cobraBoletos?: boolean
  aportaBps?: boolean
  seguroSalud?: string | null
  salario?: string
  horasSemanales?: string
  valorHoraNegro?: string
  horasPorDiaHabil?: string
}

/**
 * Empleado equivalente al de los tests unitarios: $65.000 por 30 h semanales, régimen de
 * lunes a viernes de 6 h, con vigencias desde enero de 2020.
 */
export async function crearEmpleadoDePrueba(opciones: OpcionesEmpleado) {
  const fechaIngreso = opciones.fechaIngreso ?? fecha(2020, 1, 1)
  const vigencia = primerDiaDelMes(fechaIngreso)
  const horas = opciones.horasPorDiaHabil ?? '6.00'

  const empleado = await prisma.empleado.create({
    data: {
      duenoId: opciones.duenoId,
      alias: opciones.alias ?? 'Ana',
      nombreCompleto: 'Ana Pérez',
      banco: 'BROU',
      cuenta: 'ABC123',
      fechaIngreso,
    },
  })

  // §6.4 — «cobra boletos» es una serie: el primer registro rige desde el mes de ingreso,
  // como lo crea el alta real (§4.2.2).
  await prisma.empleadoCobraBoletos.create({
    data: {
      empleadoId: empleado.id,
      fechaVigencia: vigencia,
      cobraBoletos: opciones.cobraBoletos ?? true,
    },
  })

  // §4.4.1 — el aporte es una serie: el primer registro rige desde el mes de ingreso, como
  // lo crea el alta real (§4.2.2).
  await prisma.empleadoAporteBps.create({
    data: {
      empleadoId: empleado.id,
      fechaVigencia: vigencia,
      aportaBps: opciones.aportaBps ?? true,
      seguroSalud: opciones.seguroSalud ?? null,
      // §7.7, §7.11 — con aporte rigen vacacional, complemento y aguinaldo; sin aporte, a pedido.
      ...switchesParaGuardar(opciones.aportaBps ?? true, opciones),
    },
  })

  await prisma.empleadoSalario.create({
    data: {
      empleadoId: empleado.id,
      salario: opciones.salario ?? '65000.00',
      horasSemanales: opciones.horasSemanales ?? '30.00',
      fechaVigencia: vigencia,
    },
  })

  await prisma.empleadoValorHoraNegro.create({
    data: {
      empleadoId: empleado.id,
      valor: opciones.valorHoraNegro ?? '300.00',
      fechaVigencia: vigencia,
    },
  })

  await prisma.empleadoRegimen.create({
    data: {
      empleadoId: empleado.id,
      fechaVigencia: vigencia,
      horasLunes: horas,
      horasMartes: horas,
      horasMiercoles: horas,
      horasJueves: horas,
      horasViernes: horas,
      horasSabado: '0.00',
      horasDomingo: '0.00',
    },
  })

  return empleado
}

export async function crearValorBoleto(monto = '50.00', vigencia = fecha(2020, 1, 1)) {
  return prisma.valorBoleto.create({ data: { monto, fechaVigencia: vigencia } })
}

export async function saldoDeCuenta(empleadoId: string): Promise<string> {
  const movimientos = await prisma.cuentaCorriente.findMany({
    where: { empleadoId },
    select: { debe: true, haber: true },
  })
  const { default: Decimal } = await import('decimal.js')
  return movimientos
    .reduce(
      (acc: InstanceType<typeof Decimal>, m) =>
        acc.plus(m.haber.toString()).minus(m.debe.toString()),
      new Decimal(0),
    )
    .toFixed(2)
}

/**
 * §4.15.1 — saldo de días al `fechaISO`: los días generados (calculados, §4.15.4) más los asientos
 * guardados. Nada de esto se lee de la base salvo los asientos: la generación no se guarda.
 */
export async function saldoDeDias(empleadoId: string, fechaISO: string): Promise<string> {
  const [{ cargarAsientos }, { saldoDeDiasA }, { parseFechaISO }] = await Promise.all([
    import('@/lib/liquidacion/licencia'),
    import('@/lib/calculo/licencias'),
    import('@/lib/format/dates'),
  ])
  const empleado = await prisma.empleado.findUniqueOrThrow({
    where: { id: empleadoId },
    select: { fechaIngreso: true, fechaEgreso: true },
  })
  return saldoDeDiasA({
    fechaIngreso: empleado.fechaIngreso,
    fechaEgreso: empleado.fechaEgreso,
    fecha: parseFechaISO(fechaISO),
    asientos: await cargarAsientos(empleadoId),
  }).toString()
}

/**
 * Cambia los switches del pago sin aportes en **todos** los registros de la serie del aporte del
 * empleado (los tests parten de un registro único, el del mes de ingreso). Se escriben tal cual,
 * sin la normalización de la acción: el cálculo es el que resuelve el AND con el aporte.
 */
export async function fijarSwitches(empleadoId: string, valores: Partial<SwitchesDeAporte>) {
  await prisma.empleadoAporteBps.updateMany({ where: { empleadoId }, data: valores })
}
