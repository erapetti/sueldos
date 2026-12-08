'use server'

/**
 * §7.6 y §7.6.1 — confirmar, anular y recalcular liquidaciones.
 *
 * `confirmarLiquidacionMensual` confirma también el ½ aguinaldo (§7.7), que es un período más de
 * la secuencia: lo que cambia entre tipos es qué se calcula (`preparar`), no cómo se confirma.
 */
import { revalidatePath } from 'next/cache'
import Decimal from 'decimal.js'
import { prisma } from '@/lib/db/prisma'
import { auditar } from '@/lib/auditoria'
import { exigirEdicion } from '@/lib/auth/guards'
import { ErrorNegocio, ejecutar, exito, validar } from '@/lib/acciones/resultado'
import { anularLiquidacion as esquemaAnular, confirmarLiquidacion } from '@/lib/validacion/esquemas'
import { calcularPeriodo } from '@/lib/liquidacion/datos'
import { calcularAguinaldoDelPeriodo } from '@/lib/liquidacion/aguinaldo'
import type { LiquidacionPrevia } from '@/lib/liquidacion/previas'
import { crearAsientosDeLiquidacion, crearLiquidacionConfirmada } from '@/lib/liquidacion/persistir'
import { asientosDeLiquidacion, conceptoDeAsiento } from '@/lib/calculo/cuentaCorriente'
import type { Libro, LineaLiquidacion, ResultadoLiquidacion } from '@/lib/calculo/tipos'
import type { TotalesDeCierre } from '@/lib/calculo/cierre'
import type { ResultadoAguinaldo } from '@/lib/calculo/aguinaldo'
import { formatearPeriodo, hoy, parsePeriodo, primerDiaDelMes } from '@/lib/format/dates'
import { admiteLiquidacionNueva, periodoValido } from '@/lib/calculo/periodos'

const lineasDeSnapshot = (lineas: readonly LineaLiquidacion[]) =>
  lineas.map((l) => ({
    orden: l.orden,
    tabla: l.tabla,
    codigo: l.codigo,
    descripcion: l.descripcion,
    cantidad: l.cantidad?.toString() ?? null,
    valorUnitario: l.valorUnitario?.toString() ?? null,
    importe: l.importe.toFixed(2),
    signo: l.signo,
  }))

const totalesDeSnapshot = (r: TotalesDeCierre) => ({
  totalRecalculadoFormal: r.totalRecalculadoFormal.toFixed(2),
  totalRecalculadoInformal: r.totalRecalculadoInformal.toFixed(2),
  totalRecalculado: r.totalRecalculado.toFixed(2),
  totalYaLiquidadoFormal: r.totalYaLiquidadoFormal.toFixed(2),
  totalYaLiquidadoInformal: r.totalYaLiquidadoInformal.toFixed(2),
  totalYaLiquidado: r.totalYaLiquidado.toFixed(2),
  totalAPagarFormal: r.totalAPagarFormal.toFixed(2),
  totalAPagarInformal: r.totalAPagarInformal.toFixed(2),
  totalAPagar: r.totalAPagar.toFixed(2),
})

/** Snapshot completo del cálculo, para que reimprimir la liquidación dé lo mismo (§4.14). */
function armarSnapshot(resultado: ResultadoLiquidacion, entrada: unknown) {
  return {
    version: 1,
    calculadoEn: new Date().toISOString(),
    entrada: JSON.parse(JSON.stringify(entrada, (_clave, valor) => valor)),
    resultado: {
      valorHoraCalculado: resultado.valorHoraCalculado.toString(),
      factorProrrateo: resultado.factorProrrateo.toString(),
      diasConVinculo: resultado.diasConVinculo,
      diasDelMes: resultado.diasDelMes,
      materiaGravada: resultado.materiaGravada.toFixed(2),
      totalDescuentosBps: resultado.totalDescuentosBps.toFixed(2),
      subtotal: resultado.subtotal.toFixed(2),
      boletos: resultado.boletos,
      ...totalesDeSnapshot(resultado),
      avisos: resultado.avisos,
      lineas: lineasDeSnapshot(resultado.lineas),
    },
  }
}

/**
 * §7.7 — snapshot del aguinaldo. Lleva los meses con lo que aportó cada uno y el valor de
 * `sin_aportes_genera_aguinaldo` con que se calculó, para que reimprimirlo dé lo mismo aunque
 * después se apague el campo (caso 81).
 */
function armarSnapshotAguinaldo(
  resultado: ResultadoAguinaldo,
  entrada: unknown,
  sinAportesGeneraAguinaldo: boolean,
  mesesConAguinaldoInformal: string[],
) {
  return {
    version: 1,
    tipo: 'AGUINALDO',
    calculadoEn: new Date().toISOString(),
    sinAportesGeneraAguinaldo,
    mesesConAguinaldoInformal,
    entrada: JSON.parse(JSON.stringify(entrada)),
    resultado: {
      materiaGravada: resultado.materiaGravada.toFixed(2),
      totalDescuentosBps: resultado.totalDescuentosBps.toFixed(2),
      aguinaldoFormal: resultado.aguinaldoFormal.toFixed(2),
      aguinaldoInformal: resultado.aguinaldoInformal.toFixed(2),
      prima: resultado.prima.toFixed(2),
      mesesConVinculo: resultado.mesesConVinculo,
      mesesConAsistenciaPerfecta: resultado.mesesConAsistenciaPerfecta,
      ...totalesDeSnapshot(resultado),
      avisos: resultado.avisos,
      lineas: lineasDeSnapshot(resultado.lineas),
    },
  }
}

/**
 * Lo que la confirmación necesita saber de cada tipo de liquidación: qué se calculó, cómo se
 * guarda y qué asientos lleva. Todo lo demás —las reglas de §7.6.1, la transacción, los
 * asientos— es igual para la mensual y el aguinaldo.
 */
type Preparada = {
  proximaSecuencia: number
  liquidacionesPrevias: LiquidacionPrevia[]
  lineas: LineaLiquidacion[]
  totales: TotalesDeCierre
  snapshot: Parameters<typeof crearLiquidacionConfirmada>[1]['snapshot']
  cuotasPendientesIds: string[]
  cuotasAplicadasAhora: (libro: Libro) => Decimal
  /** «Sueldo» o «Aguinaldo»: cómo se llama el asiento principal. */
  rotulo: string
}

const nombreDelPeriodo = (tipo: 'MENSUAL' | 'AGUINALDO', periodo: Date) =>
  tipo === 'AGUINALDO' ? `½ aguinaldo de ${formatearPeriodo(periodo)}` : formatearPeriodo(periodo)

/** Calcula el período y lo deja en la forma común que confirma `confirmarLiquidacionMensual`. */
async function preparar(
  tipo: 'MENSUAL' | 'AGUINALDO',
  empleadoId: string,
  periodo: Date,
): Promise<Preparada> {
  if (tipo === 'AGUINALDO') {
    const { contexto, resultado } = await calcularAguinaldoDelPeriodo(empleadoId, periodo)
    // Un semestre sin nada que genere aguinaldo (§7.7, caso 80) no tiene qué confirmar.
    if (resultado.lineas.length === 0) {
      throw new ErrorNegocio(resultado.avisos[0] ?? 'No hay aguinaldo para liquidar.')
    }
    return {
      proximaSecuencia: contexto.proximaSecuencia,
      liquidacionesPrevias: contexto.liquidacionesPrevias,
      lineas: resultado.lineas,
      totales: resultado,
      snapshot: armarSnapshotAguinaldo(
        resultado,
        contexto.entrada,
        contexto.sinAportesGeneraAguinaldo,
        contexto.mesesConAguinaldoInformal,
      ),
      // El aguinaldo no lleva cuotas del plan de pagos (§7.7).
      cuotasPendientesIds: [],
      cuotasAplicadasAhora: () => new Decimal(0),
      rotulo: 'Aguinaldo',
    }
  }

  const { contexto, resultado } = await calcularPeriodo(empleadoId, periodo)
  return {
    proximaSecuencia: contexto.proximaSecuencia,
    liquidacionesPrevias: contexto.liquidacionesPrevias,
    lineas: resultado.lineas,
    totales: resultado,
    snapshot: armarSnapshot(resultado, contexto.entrada),
    cuotasPendientesIds: contexto.cuotasPendientesIds,
    cuotasAplicadasAhora: (libro) =>
      contexto.entrada.cuotasPlan
        .filter((c) => !c.yaAplicada && c.libro === libro)
        .reduce((acc, c) => acc.plus(c.monto), new Decimal(0)),
    rotulo: 'Sueldo',
  }
}

/**
 * §7.6 — confirmar la liquidación del período. En una transacción:
 *
 *  - persiste la liquidación con su snapshot y sus líneas;
 *  - marca `APLICADA` las cuotas del plan que estaban `PENDIENTE`;
 *  - crea el movimiento `LIQUIDACION` en cuenta corriente por el **devengado bruto**.
 *
 * §7.6.1 — si el período ya tiene una liquidación confirmada y pagada, no se modifica: se
 * genera una complementaria por la diferencia, previa confirmación explícita del usuario.
 */
export async function confirmarLiquidacionMensual(entrada: unknown) {
  return ejecutar('liquidaciones.confirmar', async (log) => {
    const datos = validar(confirmarLiquidacion, entrada)
    const { usuario, empleado } = await exigirEdicion(datos.empleadoId)
    log({ usuarioId: usuario.id, entidad: 'liquidacion', entidadId: empleado.id })

    const periodo = parsePeriodo(datos.periodo)

    // §6.10 — no se permiten períodos futuros.
    if (periodo.getTime() > primerDiaDelMes(hoy()).getTime()) {
      throw new ErrorNegocio('No se puede liquidar un período futuro.')
    }

    if (datos.tipo === 'AGUINALDO' && !periodoValido({ periodo, tipo: 'AGUINALDO' })) {
      throw new ErrorNegocio('El aguinaldo se liquida en junio y en diciembre.')
    }

    const preparada = await preparar(datos.tipo, empleado.id, periodo)
    const { totales: resultado } = preparada
    const contexto = preparada

    const previasConfirmadas = contexto.liquidacionesPrevias.filter((l) => l.confirmadaEn !== null)
    // La última **vigente** del período: las anuladas no cuentan, no llegan hasta acá.
    const ultima = previasConfirmadas.at(-1) ?? null
    const esComplementaria = ultima !== null

    /*
      §7.6.1 — no se apilan liquidaciones confirmadas sin pagar; el porqué está en
      `admiteLiquidacionNueva`. La pantalla ya apaga el botón, y acá va igual: la acción no
      confía en el cliente (§2.3), y entre que se dibuja la pantalla y se aprieta el botón el
      estado del período pudo cambiar.
    */
    if (ultima && !admiteLiquidacionNueva({ pago: ultima.pago.estado })) {
      throw new ErrorNegocio(
        `La liquidación #${ultima.secuencia} de ${formatearPeriodo(periodo)} todavía no está pagada. Pagala o anulala antes de generar otra.`,
      )
    }

    if (esComplementaria && !datos.aceptaComplementaria) {
      throw new ErrorNegocio(
        `La liquidación de ${formatearPeriodo(periodo)} ya fue pagada. No se puede modificar: hay que generar una liquidación complementaria por la diferencia.`,
      )
    }

    // §4.9 — los asientos salen de una sola función, sea la liquidación o la complementaria.
    const asientos = asientosDeLiquidacion(
      { formal: resultado.totalAPagarFormal, informal: resultado.totalAPagarInformal },
      {
        formal: preparada.cuotasAplicadasAhora('FORMAL'),
        informal: preparada.cuotasAplicadasAhora('INFORMAL'),
      },
    )

    const liquidacion = await prisma.$transaction(async (tx) => {
      const creada = await crearLiquidacionConfirmada(tx, {
        empleadoId: empleado.id,
        periodo,
        tipo: datos.tipo,
        secuencia: contexto.proximaSecuencia,
        usuarioId: usuario.id,
        totales: resultado,
        snapshot: preparada.snapshot,
        lineas: preparada.lineas,
      })

      // §7.6.1 — solo se marcan las que estaban PENDIENTE; las ya aplicadas no se tocan.
      // Se guarda qué liquidación las aplicó, para poder revertir exactamente esas al anular.
      if (preparada.cuotasPendientesIds.length > 0) {
        await tx.planPago.updateMany({
          where: { id: { in: preparada.cuotasPendientesIds } },
          data: {
            estado: 'APLICADA',
            liquidacionAplicadaId: creada.id,
            modificadoPor: usuario.id,
          },
        })
      }

      await crearAsientosDeLiquidacion(tx, {
        empleadoId: empleado.id,
        liquidacionId: creada.id,
        usuarioId: usuario.id,
        asientos: asientos.map((asiento) => ({
          libro: asiento.libro,
          monto: asiento.monto,
          concepto: conceptoDeAsiento(
            asiento.tipo,
            formatearPeriodo(periodo),
            esComplementaria ? contexto.proximaSecuencia : null,
            preparada.rotulo,
          ),
        })),
      })

      await auditar(
        {
          usuarioId: usuario.id,
          entidad: 'liquidacion',
          entidadId: creada.id,
          accion: esComplementaria ? 'CONFIRMAR_COMPLEMENTARIA' : 'CONFIRMAR_LIQUIDACION',
          datosDespues: {
            periodo: formatearPeriodo(periodo),
            tipo: datos.tipo,
            secuencia: contexto.proximaSecuencia,
            totalAPagar: resultado.totalAPagar.toFixed(2),
          },
        },
        tx,
      )

      return creada
    })

    log({ entidadId: liquidacion.id })
    revalidatePath('/empleados')
    revalidatePath(`/empleados/${empleado.id}`)

    return exito(
      { id: liquidacion.id, secuencia: liquidacion.secuencia },
      esComplementaria
        ? `Complementaria #${liquidacion.secuencia} de ${nombreDelPeriodo(datos.tipo, periodo)} confirmada.`
        : `Liquidación de ${nombreDelPeriodo(datos.tipo, periodo)} confirmada.`,
    )
  })
}

/**
 * §7.6 — anular una liquidación confirmada **no pagada**: las cuotas vuelven a `PENDIENTE` y
 * el movimiento de cuenta corriente se revierte con un contra-asiento. Nunca se borra nada.
 */
export async function anularLiquidacionConfirmada(entrada: unknown) {
  return ejecutar('liquidaciones.anular', async (log) => {
    const datos = validar(esquemaAnular, entrada)

    const liquidacion = await prisma.liquidacion.findUnique({
      where: { id: datos.liquidacionId },
      include: {
        movimientos: true,
        lineas: { select: { codigo: true } },
      },
    })
    if (!liquidacion) throw new ErrorNegocio('No se encontró la liquidación.')

    const { usuario, empleado } = await exigirEdicion(liquidacion.empleadoId)
    log({ usuarioId: usuario.id, entidad: 'liquidacion', entidadId: liquidacion.id })

    if (liquidacion.estado !== 'CONFIRMADA') {
      throw new ErrorNegocio('Solo se puede anular una liquidación confirmada.')
    }

    // §7.6.1 — si está pagada, el único camino es la complementaria.
    // Un pago anulado (él y su contra-asiento) no cuenta: la liquidación vuelve a estar sin pagar.
    const pagosAnulados = new Set(liquidacion.movimientos.map((m) => m.reversaDeId))
    const pagada = liquidacion.movimientos.some(
      (m) => m.tipo === 'PAGO' && !m.reversaDeId && !pagosAnulados.has(m.id),
    )
    if (pagada) {
      throw new ErrorNegocio(
        'La liquidación ya fue pagada: no se puede anular. Generá una liquidación complementaria por la diferencia.',
      )
    }

    // Solo se puede anular la última secuencia vigente del período.
    const posterior = await prisma.liquidacion.findFirst({
      where: {
        empleadoId: liquidacion.empleadoId,
        periodo: liquidacion.periodo,
        tipo: liquidacion.tipo,
        secuencia: { gt: liquidacion.secuencia },
        estado: { not: 'ANULADA' },
      },
      select: { secuencia: true },
    })
    if (posterior) {
      throw new ErrorNegocio(
        `Hay una liquidación posterior (#${posterior.secuencia}) para el mismo período: anulá primero esa.`,
      )
    }

    await prisma.$transaction(async (tx) => {
      await tx.liquidacion.update({
        where: { id: liquidacion.id },
        data: {
          estado: 'ANULADA',
          // Libera la clave del índice único parcial de §4.14.
          ukVigente: null,
          anuladaEn: new Date(),
          anuladaPor: usuario.id,
          modificadoPor: usuario.id,
        },
      })

      // Vuelven a PENDIENTE exactamente las cuotas que **esta** liquidación aplicó; las que
      // aplicó una secuencia anterior del mismo período quedan como están (§7.6.1).
      await tx.planPago.updateMany({
        where: { liquidacionAplicadaId: liquidacion.id, estado: 'APLICADA' },
        data: { estado: 'PENDIENTE', liquidacionAplicadaId: null, modificadoPor: usuario.id },
      })

      // Contra-asiento por cada movimiento que nació de esta liquidación y sigue vigente.
      const yaRevertidos = new Set(
        liquidacion.movimientos.map((m) => m.reversaDeId).filter(Boolean) as string[],
      )

      for (const movimiento of liquidacion.movimientos) {
        if (movimiento.tipo !== 'LIQUIDACION') continue
        if (movimiento.reversaDeId) continue
        if (yaRevertidos.has(movimiento.id)) continue

        await tx.cuentaCorriente.create({
          data: {
            empleadoId: liquidacion.empleadoId,
            fecha: hoy(),
            tipo: 'LIQUIDACION',
            libro: movimiento.libro,
            debe: movimiento.haber,
            haber: movimiento.debe,
            concepto: `Anulación: ${movimiento.concepto}`,
            liquidacionId: liquidacion.id,
            reversaDeId: movimiento.id,
            creadoPor: usuario.id,
            modificadoPor: usuario.id,
          },
        })
      }

      await auditar(
        {
          usuarioId: usuario.id,
          entidad: 'liquidacion',
          entidadId: liquidacion.id,
          accion: 'ANULAR_LIQUIDACION',
          datosAntes: {
            periodo: formatearPeriodo(liquidacion.periodo),
            secuencia: liquidacion.secuencia,
            totalAPagar: liquidacion.totalAPagar.toString(),
          },
        },
        tx,
      )
    })

    revalidatePath('/empleados')
    revalidatePath(`/empleados/${empleado.id}`)
    return exito(undefined, `Se anuló la liquidación de ${formatearPeriodo(liquidacion.periodo)}.`)
  })
}
