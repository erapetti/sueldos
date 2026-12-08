'use server'

/**
 * §7.11 — registrar y borrar una licencia.
 *
 * Todo el cálculo vive en `lib/liquidacion/licencia.ts` (`evaluarLicencia`) y en `lib/calculo/`:
 * el diálogo y esta acción ven exactamente el mismo resultado. Acá solo se validan las reglas de
 * negocio y se escribe.
 *
 * Al confirmar, en una única transacción (§11):
 *  1. se inserta el registro en `licencias` con sus días hábiles persistidos;
 *  2. el movimiento `GOCE` en `licencia_movimientos`, al debe;
 *  3. una liquidación de tipo `SALARIO_VACACIONAL` en estado `CONFIRMADA`;
 *  4. el asiento `LIQUIDACION` de cada libro con importe, al haber.
 *
 * Los pasos 3 y 4 no ocurren si ningún tramo de la licencia genera salario vacacional. Cada tramo
 * decide con la serie del aporte de su mes: con aporte va al libro formal; sin aporte, solo si está
 * encendido «salario vacacional sin aportes», y entonces va al libro informal.
 */
import { revalidatePath } from 'next/cache'
import Decimal from 'decimal.js'
import { prisma } from '@/lib/db/prisma'
import { auditar } from '@/lib/auditoria'
import { exigirEdicion, vinculoDe } from '@/lib/auth/guards'
import { ErrorNegocio, ejecutar, exito, validar } from '@/lib/acciones/resultado'
import {
  ETIQUETA_FUERA_DEL_VINCULO,
  MENSAJE_FUERA_DEL_VINCULO,
  fechaEnElVinculo,
} from '@/lib/validacion/vinculo'
import {
  ajusteLicencia as esquemaAjusteLicencia,
  idUuid,
  registrarLicencia as esquemaLicencia,
} from '@/lib/validacion/esquemas'
import { fechaHastaPorDias, seSuperponen } from '@/lib/calculo/licencias'
import { resumirLicencia } from '@/lib/calculo/licenciaResumen'
import { lineasDeSalarioVacacional } from '@/lib/calculo/licenciaLineas'
import { aColumnaCantidad } from '@/lib/db/mapeo'
import { evaluarLicencia } from '@/lib/liquidacion/licencia'
import { PAGO_VIGENTE } from '@/lib/liquidacion/pago'
import {
  crearAsientosDeLiquidacion,
  crearLiquidacionConfirmada,
} from '@/lib/liquidacion/persistir'
import {
  aISO,
  formatearFecha,
  formatearPeriodo,
  hoy,
  parseFechaISO,
  primerDiaDelMes,
} from '@/lib/format/dates'

/** Datos en vivo del diálogo de §7.11, antes de confirmar. */
export async function previsualizarLicencia(
  empleadoId: string,
  fechaDesdeISO: string,
  fechaHastaISO: string,
) {
  return ejecutar('licencias.previsualizar', async (log) => {
    const { usuario, empleado } = await exigirEdicion(empleadoId)
    log({ usuarioId: usuario.id, entidad: 'licencia', entidadId: empleado.id })

    const fechaDesde = parseFechaISO(fechaDesdeISO)
    const fechaHasta = parseFechaISO(fechaHastaISO)
    if (fechaHasta.getTime() < fechaDesde.getTime()) {
      throw new ErrorNegocio('La fecha de fin no puede ser anterior a la de inicio.')
    }

    return exito(resumirLicencia(await evaluarLicencia(empleado.id, fechaDesde, fechaHasta)))
  })
}

/**
 * §4.15.3 — «fecha desde y la cantidad de días, que propone la fecha hasta»: cuenta desde
 * `fecha_desde` saltando domingos y feriados no laborables.
 */
export async function proponerFechaHasta(empleadoId: string, fechaDesdeISO: string, dias: number) {
  return ejecutar('licencias.proponerHasta', async (log) => {
    const { usuario, empleado } = await exigirEdicion(empleadoId)
    log({ usuarioId: usuario.id, entidad: 'licencia', entidadId: empleado.id })

    const fechaDesde = parseFechaISO(fechaDesdeISO)
    const feriados = await prisma.feriado.findMany({
      where: { fecha: { gte: fechaDesde, lte: new Date(fechaDesde.getTime() + 400 * 86_400_000) } },
    })
    const hasta = fechaHastaPorDias(fechaDesde, dias, feriados)
    if (!hasta) throw new ErrorNegocio('La cantidad de días tiene que ser un entero mayor que cero.')
    return exito({ fechaHasta: aISO(hasta) })
  })
}

export async function registrarLicencia(entrada: unknown) {
  return ejecutar('licencias.registrar', async (log) => {
    const datos = validar(esquemaLicencia, entrada)
    const { usuario, empleado } = await exigirEdicion(datos.empleadoId)
    log({ usuarioId: usuario.id, entidad: 'licencia', entidadId: empleado.id })

    const fechaDesde = parseFechaISO(datos.fechaDesde)
    const fechaHasta = parseFechaISO(datos.fechaHasta)

    /*
      §4.15.2 — la licencia va entera adentro del vínculo, **las dos puntas**: no se goza antes
      de entrar ni después del cese. Antes solo se miraba `fechaDesde`, así que una licencia
      que arrancaba el último día alcanzaba para meter semanas posteriores al egreso, y esos
      días cuentan para el saldo y para los boletos.
    */
    const vinculo = vinculoDe(empleado)
    for (const [campo, fecha] of [
      ['fechaDesde', fechaDesde],
      ['fechaHasta', fechaHasta],
    ] as const) {
      const posicion = fechaEnElVinculo(aISO(fecha), vinculo)
      if (posicion !== 'OK') {
        throw new ErrorNegocio(MENSAJE_FUERA_DEL_VINCULO[posicion], {
          [campo]: ETIQUETA_FUERA_DEL_VINCULO[posicion],
        })
      }
    }

    // §4.15.2 — no se admiten períodos superpuestos para el mismo empleado.
    const existentes = await prisma.licencia.findMany({
      where: { empleadoId: empleado.id },
      select: { fechaDesde: true, fechaHasta: true },
    })
    const solapada = existentes.find((l) =>
      seSuperponen(fechaDesde, fechaHasta, l.fechaDesde, l.fechaHasta),
    )
    if (solapada) {
      throw new ErrorNegocio(
        `Se superpone con la licencia del ${formatearFecha(solapada.fechaDesde)} al ${formatearFecha(solapada.fechaHasta)}.`,
        { fechaDesde: 'Período superpuesto' },
      )
    }

    const evaluada = await evaluarLicencia(empleado.id, fechaDesde, fechaHasta)
    const resumen = resumirLicencia(evaluada)
    const periodo = primerDiaDelMes(fechaDesde)
    const diasHabiles = evaluada.desglose.diasHabiles

    const vacacional = evaluada.vacacional
    const totalFormal = vacacional?.totalFormal ?? new Decimal(0)
    const totalInformal = vacacional?.totalInformal ?? new Decimal(0)
    const totalSalarioVacacional = totalFormal.plus(totalInformal)
    const auditoriaCols = { creadoPor: usuario.id, modificadoPor: usuario.id }

    const resultado = await prisma.$transaction(async (tx) => {
      const licencia = await tx.licencia.create({
        data: {
          empleadoId: empleado.id,
          fechaDesde,
          fechaHasta,
          diasHabiles: aColumnaCantidad(diasHabiles),
          nota: datos.nota?.trim() || null,
          ...auditoriaCols,
        },
      })

      await tx.licenciaMovimiento.create({
        data: {
          empleadoId: empleado.id,
          fecha: fechaDesde,
          tipo: 'GOCE',
          debe: aColumnaCantidad(diasHabiles),
          haber: '0',
          concepto: `Licencia del ${formatearFecha(fechaDesde)} al ${formatearFecha(fechaHasta)}`,
          licenciaId: licencia.id,
          ...auditoriaCols,
        },
      })

      let liquidacionId: string | null = null
      if (vacacional) {
        // §7.11 — una segunda licencia del mismo mes es la secuencia 2 con su propio vacacional.
        const previas = await tx.liquidacion.count({
          where: {
            empleadoId: empleado.id,
            periodo,
            tipo: 'SALARIO_VACACIONAL',
            estado: { not: 'ANULADA' },
          },
        })
        const secuencia = previas + 1

        const liquidacion = await crearLiquidacionConfirmada(tx, {
          empleadoId: empleado.id,
          periodo,
          tipo: 'SALARIO_VACACIONAL',
          secuencia,
          usuarioId: usuario.id,
          totales: {
            totalRecalculado: totalSalarioVacacional,
            totalYaLiquidado: new Decimal(0),
            totalAPagar: totalSalarioVacacional,
            totalRecalculadoFormal: totalFormal,
            totalRecalculadoInformal: totalInformal,
            totalAPagarFormal: totalFormal,
            totalAPagarInformal: totalInformal,
          },
          snapshot: {
            version: 2,
            tipo: 'SALARIO_VACACIONAL',
            fechaDesde: datos.fechaDesde,
            fechaHasta: datos.fechaHasta,
            // Lo que se mostró al confirmar, incluidos los promedios de horas extras y la marca del empleado.
            resumen: JSON.parse(JSON.stringify(resumen)),
            horasExtrasSinBpsIncluidas: resumen.incluirHorasSinBps,
          },
          lineas: lineasDeSalarioVacacional(vacacional).map((l, i) => ({ ...l, orden: i + 1 })),
        })
        liquidacionId = liquidacion.id

        await tx.licencia.update({ where: { id: licencia.id }, data: { liquidacionId } })

        const concepto = `Salario vacacional ${formatearPeriodo(periodo)}${
          secuencia > 1 ? ` (#${secuencia})` : ''
        }`
        await crearAsientosDeLiquidacion(tx, {
          empleadoId: empleado.id,
          liquidacionId,
          usuarioId: usuario.id,
          asientos: (['FORMAL', 'INFORMAL'] as const)
            .map((libro) => ({ libro, monto: libro === 'FORMAL' ? totalFormal : totalInformal, concepto }))
            .filter((a) => !a.monto.isZero()),
        })
      }

      await auditar(
        {
          usuarioId: usuario.id,
          entidad: 'licencia',
          entidadId: licencia.id,
          accion: 'REGISTRAR_LICENCIA',
          datosDespues: {
            fechaDesde: datos.fechaDesde,
            fechaHasta: datos.fechaHasta,
            diasHabiles: diasHabiles.toString(),
            salarioVacacional: totalSalarioVacacional.toFixed(2),
          },
        },
        tx,
      )

      return { licenciaId: licencia.id, liquidacionId }
    })

    log({ entidadId: resultado.licenciaId })
    revalidatePath('/empleados')
    revalidatePath(`/empleados/${empleado.id}`)

    return exito(
      resultado,
      evaluada.saldoDespues.isNegative()
        ? `Licencia registrada. El saldo de licencia queda en ${evaluada.saldoDespues.toString()} días.`
        : 'Licencia registrada.',
    )
  })
}

/**
 * §7.11 — una licencia se puede **borrar** mientras su salario vacacional no tenga ningún pago.
 * Al borrarla se van también su movimiento de días, su liquidación de salario vacacional y los
 * asientos de esa liquidación, con sus contra-asientos si estaba anulada. Si la licencia no
 * generó salario vacacional (el mes no aportaba), se borra sin más.
 */
export async function borrarLicencia(licenciaId: string) {
  return ejecutar('licencias.borrar', async (log) => {
    const licencia = await prisma.licencia.findUnique({
      where: { id: validar(idUuid, licenciaId) },
      include: { liquidacion: { select: { id: true } } },
    })
    if (!licencia) throw new ErrorNegocio('No se encontró la licencia.')

    const { usuario, empleado } = await exigirEdicion(licencia.empleadoId)
    log({ usuarioId: usuario.id, entidad: 'licencia', entidadId: licencia.id })

    if (licencia.liquidacion) {
      const pagos = await prisma.cuentaCorriente.count({
        where: { liquidacionId: licencia.liquidacion.id, ...PAGO_VIGENTE },
      })
      if (pagos > 0) {
        throw new ErrorNegocio(
          'No se puede borrar la licencia: su salario vacacional ya tiene un pago registrado.',
        )
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.licenciaMovimiento.deleteMany({ where: { licenciaId: licencia.id } })
      await tx.licencia.delete({ where: { id: licencia.id } })

      if (licencia.liquidacion) {
        const liquidacionId = licencia.liquidacion.id
        // Primero los contra-asientos, que apuntan a los originales.
        await tx.cuentaCorriente.deleteMany({
          where: { liquidacionId, reversaDeId: { not: null } },
        })
        await tx.cuentaCorriente.deleteMany({ where: { liquidacionId } })
        await tx.liquidacion.delete({ where: { id: liquidacionId } })
      }

      await auditar(
        {
          usuarioId: usuario.id,
          entidad: 'licencia',
          entidadId: licencia.id,
          accion: 'BORRAR_LICENCIA',
          datosAntes: {
            fechaDesde: aISO(licencia.fechaDesde),
            fechaHasta: aISO(licencia.fechaHasta),
            diasHabiles: licencia.diasHabiles.toString(),
          },
        },
        tx,
      )
    })

    revalidatePath('/empleados')
    revalidatePath(`/empleados/${empleado.id}`)
    return exito(undefined, 'Se borró la licencia.')
  })
}

/**
 * §4.15.1 — ajuste manual del saldo de días: positivo suma (al haber), negativo resta (al debe).
 * Con `fecha` se cargan saldos de años anteriores: un `AJUSTE` al haber cuenta como generado en el
 * año anterior al de su fecha (§4.15.5). Sin ella, es de hoy.
 */
export async function ajustarSaldoLicencia(entrada: unknown) {
  return ejecutar('licencias.ajustar', async (log) => {
    const datos = validar(esquemaAjusteLicencia, entrada)
    const { usuario, empleado } = await exigirEdicion(datos.empleadoId)
    log({ usuarioId: usuario.id, entidad: 'licencia_movimiento', entidadId: empleado.id })

    const cantidad = new Decimal(datos.dias)
    if (cantidad.isZero()) throw new ErrorNegocio('El ajuste no puede ser de cero días.', { dias: 'No puede ser cero' })

    const fecha = parseFechaISO(datos.fecha)
    if (fecha.getTime() > hoy().getTime()) {
      throw new ErrorNegocio('La fecha del ajuste no puede ser futura.', { fecha: 'No puede ser futura' })
    }

    await prisma.licenciaMovimiento.create({
      data: {
        empleadoId: empleado.id,
        fecha,
        tipo: 'AJUSTE',
        debe: cantidad.isNegative() ? aColumnaCantidad(cantidad.abs()) : '0',
        haber: cantidad.isNegative() ? '0' : aColumnaCantidad(cantidad),
        concepto: datos.concepto,
        creadoPor: usuario.id,
        modificadoPor: usuario.id,
      },
    })

    revalidatePath(`/empleados/${empleado.id}`)
    return exito(undefined, 'Ajuste registrado.')
  })
}
