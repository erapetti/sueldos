/**
 * §6.2, §7.6.1 — el cierre común de toda liquidación: cada tabla con líneas termina en su
 * «Total a pagar», y lo que se paga en cada libro es su total recalculado menos lo ya liquidado
 * **de ese libro**.
 *
 * Lo usan la mensual y el aguinaldo, y lo usará la liquidación de egreso: lo único que cambia
 * entre ellas es qué líneas produce cada una.
 */
import Decimal from 'decimal.js'
import { CODIGOS, type LineaLiquidacion, type Libro } from './tipos'

export type LineaSinOrden = Omit<LineaLiquidacion, 'orden'>

export type TotalesDeCierre = {
  totalRecalculadoFormal: Decimal
  totalRecalculadoInformal: Decimal
  totalRecalculado: Decimal
  totalYaLiquidadoFormal: Decimal
  totalYaLiquidadoInformal: Decimal
  totalYaLiquidado: Decimal
  totalAPagarFormal: Decimal
  totalAPagarInformal: Decimal
  totalAPagar: Decimal
}

/**
 * Suma **con signo** las líneas de cada tabla (las de signo 0 son informativas), agrega el
 * «Total a pagar» de cada tabla que tenga alguna línea y numera las líneas: primero la tabla
 * formal y después la informal. Es el orden de presentación y el que se persiste (§4.14).
 */
export function cerrarTablas(
  lineas: readonly LineaSinOrden[],
  yaLiquidado: { formal: Decimal; informal: Decimal },
): { lineas: LineaLiquidacion[]; totales: TotalesDeCierre } {
  const sumarTabla = (tabla: Libro) =>
    lineas
      .filter((l) => l.tabla === tabla)
      .reduce((acc, l) => acc.plus(l.importe.times(l.signo)), new Decimal(0))

  const totalRecalculadoFormal = sumarTabla('FORMAL')
  const totalRecalculadoInformal = sumarTabla('INFORMAL')

  const conTotales: LineaSinOrden[] = [...lineas]
  for (const tabla of ['FORMAL', 'INFORMAL'] as const) {
    if (!lineas.some((l) => l.tabla === tabla)) continue
    conTotales.push({
      tabla,
      codigo: CODIGOS.TOTAL,
      descripcion: 'Total a pagar',
      cantidad: null,
      valorUnitario: null,
      importe: tabla === 'FORMAL' ? totalRecalculadoFormal : totalRecalculadoInformal,
      signo: 0,
      destacada: true,
    })
  }

  const ordenadas: LineaLiquidacion[] = [
    ...conTotales.filter((l) => l.tabla === 'FORMAL'),
    ...conTotales.filter((l) => l.tabla === 'INFORMAL'),
  ].map((linea, i) => ({ ...linea, orden: i + 1 }))

  const totalAPagarFormal = totalRecalculadoFormal.minus(yaLiquidado.formal)
  const totalAPagarInformal = totalRecalculadoInformal.minus(yaLiquidado.informal)

  return {
    lineas: ordenadas,
    totales: {
      totalRecalculadoFormal,
      totalRecalculadoInformal,
      totalRecalculado: totalRecalculadoFormal.plus(totalRecalculadoInformal),
      totalYaLiquidadoFormal: yaLiquidado.formal,
      totalYaLiquidadoInformal: yaLiquidado.informal,
      totalYaLiquidado: yaLiquidado.formal.plus(yaLiquidado.informal),
      totalAPagarFormal,
      totalAPagarInformal,
      totalAPagar: totalAPagarFormal.plus(totalAPagarInformal),
    },
  }
}
