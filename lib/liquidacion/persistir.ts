/**
 * Persistencia común de una liquidación confirmada y de sus asientos en la cuenta corriente (§4.9, §4.14).
 *
 * La usan todos los tipos de liquidación: la mensual, el salario vacacional de una licencia (§7.11)
 * y, cuando se implemente, la de egreso (§7.13). Lo único que cambia entre ellos es el cálculo que
 * produce `lineas` y `totales`; escribirlas es siempre lo mismo y vive acá una sola vez.
 *
 * Las funciones reciben el cliente de la transacción: el que llama decide qué más entra en ella.
 */
import 'server-only'
import type Decimal from 'decimal.js'
import type { Prisma, TipoLiquidacion } from '@/lib/db/generated/client'
import { aColumnaImporte } from '@/lib/db/mapeo'
import { hoy } from '@/lib/format/dates'
import type { Libro, LineaLiquidacion } from '@/lib/calculo/tipos'

export type TotalesDeLiquidacion = {
  totalRecalculado: Decimal
  totalYaLiquidado: Decimal
  totalAPagar: Decimal
  totalRecalculadoFormal: Decimal
  totalRecalculadoInformal: Decimal
  totalAPagarFormal: Decimal
  totalAPagarInformal: Decimal
}

/** Crea la liquidación en estado `CONFIRMADA`, con sus líneas y su snapshot (§4.14). */
export async function crearLiquidacionConfirmada(
  tx: Prisma.TransactionClient,
  datos: {
    empleadoId: string
    periodo: Date
    tipo: TipoLiquidacion
    secuencia: number
    usuarioId: string
    totales: TotalesDeLiquidacion
    snapshot: Prisma.InputJsonValue
    lineas: readonly LineaLiquidacion[]
  },
) {
  const { totales } = datos
  return tx.liquidacion.create({
    data: {
      empleadoId: datos.empleadoId,
      periodo: datos.periodo,
      tipo: datos.tipo,
      secuencia: datos.secuencia,
      estado: 'CONFIRMADA',
      totalRecalculado: aColumnaImporte(totales.totalRecalculado),
      totalYaLiquidado: aColumnaImporte(totales.totalYaLiquidado),
      totalAPagar: aColumnaImporte(totales.totalAPagar),
      totalRecalculadoFormal: aColumnaImporte(totales.totalRecalculadoFormal),
      totalRecalculadoInformal: aColumnaImporte(totales.totalRecalculadoInformal),
      totalAPagarFormal: aColumnaImporte(totales.totalAPagarFormal),
      totalAPagarInformal: aColumnaImporte(totales.totalAPagarInformal),
      snapshot: datos.snapshot,
      ukVigente: 1,
      confirmadaEn: new Date(),
      confirmadaPor: datos.usuarioId,
      creadoPor: datos.usuarioId,
      modificadoPor: datos.usuarioId,
      lineas: {
        create: datos.lineas.map((l) => ({
          orden: l.orden,
          tabla: l.tabla,
          codigo: l.codigo,
          descripcion: l.descripcion,
          cantidad: l.cantidad ? l.cantidad.toDecimalPlaces(4).toString() : null,
          valorUnitario: l.valorUnitario ? l.valorUnitario.toDecimalPlaces(4).toString() : null,
          importe: aColumnaImporte(l.importe),
          signo: l.signo,
        })),
      },
    },
  })
}

export type AsientoAGuardar = {
  libro: Libro
  /** Con signo: positivo va al haber, negativo al debe. */
  monto: Decimal
  concepto: string
}

/**
 * Inserta los asientos `LIQUIDACION` de una liquidación (§4.9). Cada uno lleva su propio instante
 * de creación, un milisegundo después del anterior: la cuenta se ordena por fecha y creación, y
 * con el mismo instante el sueldo y su plan de pagos podrían salir en cualquier orden.
 */
export async function crearAsientosDeLiquidacion(
  tx: Prisma.TransactionClient,
  datos: {
    empleadoId: string
    liquidacionId: string
    usuarioId: string
    asientos: readonly AsientoAGuardar[]
  },
) {
  const instante = Date.now()
  for (const [i, asiento] of datos.asientos.entries()) {
    await tx.cuentaCorriente.create({
      data: {
        empleadoId: datos.empleadoId,
        fecha: hoy(),
        tipo: 'LIQUIDACION',
        libro: asiento.libro,
        debe: asiento.monto.isNegative() ? aColumnaImporte(asiento.monto.abs()) : '0',
        haber: asiento.monto.isNegative() ? '0' : aColumnaImporte(asiento.monto),
        concepto: asiento.concepto,
        liquidacionId: datos.liquidacionId,
        creadoEn: new Date(instante + i),
        creadoPor: datos.usuarioId,
        modificadoPor: datos.usuarioId,
      },
    })
  }
}
