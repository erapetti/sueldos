/**
 * §7.6.1 — las liquidaciones vigentes anteriores de un (empleado, período, tipo) y lo que ya
 * liquidaron **por libro**. Es lo que necesita cualquier tipo de liquidación para cerrar contra
 * lo ya pagado: la mensual y el aguinaldo, y después la de egreso.
 */
import 'server-only'
import Decimal from 'decimal.js'
import type { TipoLiquidacion } from '@/lib/db/generated/client'
import { prisma } from '@/lib/db/prisma'
import { aDecimal, type DecimalPrisma } from '@/lib/db/mapeo'
import type { EstadoDePago } from '@/lib/calculo/cuentaCorriente'
import { INCLUIR_PAGOS, pagoDeLiquidacion, ultimoPago, type FilaConPagos } from './pago'

export type LiquidacionPrevia = {
  id: string
  secuencia: number
  totalAPagar: Decimal
  /** §4.14 — qué libros de esta liquidación ya se pagaron. */
  pago: EstadoDePago
  confirmadaEn: Date | null
  /** Cuándo se terminó de cobrar, o `null` si no cobró ningún libro. */
  pagadaEn: Date | null
}

export type PreviasDelPeriodo = {
  /** Secuencia que le tocaría a una liquidación nueva de este período (§4.14). */
  proximaSecuencia: number
  liquidacionesPrevias: LiquidacionPrevia[]
  totalYaLiquidadoFormal: Decimal
  totalYaLiquidadoInformal: Decimal
}

/** Lo que se lee de cada fila: lo de `FilaConPagos` más lo que identifica a la liquidación. */
type FilaPrevia = FilaConPagos & {
  id: string
  secuencia: number
  estado: string
  totalAPagar: DecimalPrisma
  confirmadaEn: Date | null
}

/** Arma lo de arriba a partir de las filas ya leídas (`INCLUIR_PAGOS`), de la más vieja a la más nueva. */
export function resumirPrevias(previas: readonly FilaPrevia[]): PreviasDelPeriodo {
  // §7.6.1 — solo cuentan las confirmadas; un borrador todavía no liquidó nada.
  const confirmadas = previas.filter((l) => l.estado === 'CONFIRMADA')
  const yaLiquidado = (columna: 'totalAPagarFormal' | 'totalAPagarInformal') =>
    confirmadas.reduce((acc, l) => acc.plus(aDecimal(l[columna])), new Decimal(0))

  return {
    proximaSecuencia: previas.length + 1,
    liquidacionesPrevias: previas.map((l) => ({
      id: l.id,
      secuencia: l.secuencia,
      totalAPagar: aDecimal(l.totalAPagar),
      pago: pagoDeLiquidacion(l),
      confirmadaEn: l.confirmadaEn,
      pagadaEn: ultimoPago(l),
    })),
    totalYaLiquidadoFormal: yaLiquidado('totalAPagarFormal'),
    totalYaLiquidadoInformal: yaLiquidado('totalAPagarInformal'),
  }
}

export async function previasDelPeriodo(
  empleadoId: string,
  periodo: Date,
  tipo: TipoLiquidacion,
): Promise<PreviasDelPeriodo> {
  const previas = await prisma.liquidacion.findMany({
    where: { empleadoId, periodo, tipo, estado: { not: 'ANULADA' } },
    orderBy: { secuencia: 'asc' },
    include: INCLUIR_PAGOS,
  })
  return resumirPrevias(previas)
}
