/**
 * Las líneas de liquidación que producen los cálculos de licencia (`licenciaValor.ts`).
 *
 * Separadas del cálculo porque la forma de decirlo —rótulo, cantidad, valor unitario— es lo que
 * comparten las pantallas y lo que se persiste en `liquidacion_lineas` (§4.14), mientras que el
 * cálculo es lo que reutiliza el egreso. Las líneas no llevan `orden`: lo asigna quien arma la
 * liquidación completa.
 */
import type Decimal from 'decimal.js'
import { formatearDias, formatearImporte, formatearNumero } from '@/lib/format/money'
import { formatearFecha } from '@/lib/format/dates'
import type {
  ComplementarioDeVacacional,
  RenglonDeHorasExtrasDeLicencia,
  RenglonDeVacacional,
  RenglonSinBps,
  SalarioVacacionalCalculado,
} from './licenciaValor'
import { CODIGOS, type LineaLiquidacion } from './tipos'

export type LineaSinOrden = Omit<LineaLiquidacion, 'orden'>

const promedio = (horasMensuales: Decimal) => `promedio ${formatearNumero(horasMensuales)} h por mes`

/** §6.2 paso 3.2 — «Horas extras de licencia 2025 (promedio 30,00 h por mes)»: materia gravada, tabla formal. */
export function lineaDeHorasExtrasDeLicencia(
  r: RenglonDeHorasExtrasDeLicencia,
  tabla: LineaLiquidacion['tabla'],
): LineaSinOrden {
  return {
    tabla,
    codigo: CODIGOS.HORAS_EXTRAS_LICENCIA,
    descripcion: `Horas extras de licencia ${r.anioOrigen} (${promedio(r.horasMensuales)})`,
    cantidad: r.dias,
    valorUnitario: r.jornal,
    importe: r.importe,
    signo: 1,
  }
}

/** §6.2 paso 1.1 — la misma, de las horas sin BPS, en la tabla informal. */
export function lineaDeHorasExtrasSinBpsDeLicencia(
  r: RenglonDeHorasExtrasDeLicencia,
  tabla: LineaLiquidacion['tabla'],
): LineaSinOrden {
  return {
    tabla,
    codigo: CODIGOS.HORAS_EXTRAS_SIN_BPS_LICENCIA,
    descripcion: `Horas extras sin BPS de licencia ${r.anioOrigen} (${promedio(r.horasMensuales)})`,
    cantidad: r.dias,
    valorUnitario: r.jornal,
    importe: r.importe,
    signo: 1,
  }
}

function rotuloDeTramo(r: { anioOrigen: number; desde: Date; hasta: Date; dias: Decimal }, variosGrupos: boolean) {
  // Con un solo grupo por año alcanza con el año; si el valor hora cambió en el medio, se dice de qué días es cada uno.
  return variosGrupos
    ? `${r.anioOrigen}, del ${formatearFecha(r.desde)} al ${formatearFecha(r.hasta)}`
    : `${r.anioOrigen}`
}

function repetidos(renglones: readonly { anioOrigen: number }[]): Set<number> {
  const vistos = new Set<number>()
  const repetidos = new Set<number>()
  for (const r of renglones) (vistos.has(r.anioOrigen) ? repetidos : vistos).add(r.anioOrigen)
  return repetidos
}

/**
 * §7.11 — el renglón del salario vacacional de un grupo: el **líquido**, sin líneas de descuento
 * (el salario vacacional no es materia gravada). El rótulo dice el año de origen y los días; el
 * cálculo completo —jornal, descuentos, líquido— lo muestra el diálogo con `RenglonDeVacacional`.
 */
export function lineaDeSalarioVacacional(
  r: RenglonDeVacacional,
  variosGrupos: boolean,
  tabla: LineaLiquidacion['tabla'],
): LineaSinOrden {
  return {
    tabla,
    codigo: CODIGOS.SALARIO_VACACIONAL,
    descripcion: `Salario vacacional ${rotuloDeTramo(r, variosGrupos)} (${formatearDias(r.dias)})`,
    cantidad: r.dias,
    valorUnitario: r.dias.isZero() ? null : r.liquido.dividedBy(r.dias),
    importe: r.liquido,
    signo: 1,
  }
}

/** §7.11 — «Salario vacacional por horas extras sin BPS 2025»: tabla informal, sin descuentos. */
export function lineaDeSalarioVacacionalSinBps(r: RenglonSinBps, variosGrupos: boolean): LineaSinOrden {
  return {
    tabla: 'INFORMAL',
    codigo: CODIGOS.SALARIO_VACACIONAL_SIN_BPS,
    descripcion: `Salario vacacional por horas extras sin BPS ${rotuloDeTramo(r, variosGrupos)} (${promedio(r.horasMensuales)})`,
    cantidad: r.dias,
    valorUnitario: r.jornal,
    importe: r.importe,
    signo: 1,
  }
}

/**
 * §7.11 — «Salario vacacional complementario (convenio 19/04/2016)»: el 15 % de los años de origen
 * 2016 o posteriores, en su propia línea y no multiplicando el vacacional por 1,15, para que se
 * vea en la liquidación y en la hoja impresa. La cantidad es la base y el valor unitario, el 15 %.
 */
export function lineaDeSalarioVacacionalComplementario(c: ComplementarioDeVacacional): LineaSinOrden {
  return {
    tabla: c.tabla,
    codigo: CODIGOS.SALARIO_VACACIONAL_COMPLEMENTARIO,
    descripcion: `Salario vacacional complementario (convenio 19/04/2016): ${formatearNumero(c.porcentaje)} % de ${formatearImporte(c.base)}`,
    cantidad: null,
    valorUnitario: null,
    importe: c.importe,
    signo: 1,
  }
}

/** Todas las líneas del salario vacacional, la formal primero y la informal después, y su total por tabla. */
export function lineasDeSalarioVacacional(c: SalarioVacacionalCalculado): LineaSinOrden[] {
  const variosFormal = repetidos(c.renglones)
  const variosInformal = repetidos(c.sinBps)
  const lineas: LineaSinOrden[] = [
    ...c.renglones.map((r) => lineaDeSalarioVacacional(r, variosFormal.has(r.anioOrigen), r.tabla)),
    ...c.sinBps.map((r) => lineaDeSalarioVacacionalSinBps(r, variosInformal.has(r.anioOrigen))),
    ...c.complementarios.map(lineaDeSalarioVacacionalComplementario),
  ]
  const total = (tabla: LineaLiquidacion['tabla'], importe: Decimal): LineaSinOrden => ({
    tabla,
    codigo: CODIGOS.TOTAL,
    descripcion: 'Total a pagar',
    cantidad: null,
    valorUnitario: null,
    importe,
    signo: 0,
    destacada: true,
  })
  // Cada tabla con alguna línea cierra en su total. Sin aportes todo cae en la informal: una sola.
  const formal = c.renglones.some((r) => r.tabla === 'FORMAL')
  const informal = c.sinBps.length > 0 || c.renglones.some((r) => r.tabla === 'INFORMAL')
  if (formal) lineas.push(total('FORMAL', c.totalFormal))
  if (informal) lineas.push(total('INFORMAL', c.totalInformal))
  return lineas
}
