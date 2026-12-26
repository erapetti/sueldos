/**
 * Las líneas de liquidación que producen los cálculos de licencia (`licenciaValor.ts`).
 *
 * Separadas del cálculo porque la forma de decirlo —rótulo, cantidad, valor unitario— es lo que
 * comparten las pantallas y lo que se persiste en `liquidacion_lineas` (§4.14), mientras que el
 * cálculo es lo que reutiliza el egreso. Las líneas no llevan `orden`: lo asigna quien arma la
 * liquidación completa.
 */
import Decimal from 'decimal.js'
import { formatearDias, formatearImporteUnitario, formatearNumero, redondearPesos } from '@/lib/format/money'
import { formatearDiaMes, formatearFecha } from '@/lib/format/dates'
import type {
  ComplementarioDeVacacional,
  RenglonDeHorasExtrasDeLicencia,
  RenglonDeVacacional,
  RenglonSinBps,
  SalarioVacacionalCalculado,
} from './licenciaValor'
import { lineaDeDescuentoBps } from './bps'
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

/**
 * « del 25/06 al 30/06»: de qué días es un renglón del salario vacacional, o nada si la licencia
 * tiene un solo tramo. Cada día se valoriza con el sueldo de su mes (§7.11), así que una licencia
 * que cruza un aumento —o un cambio de año de origen o del aporte— da un renglón por tramo, y
 * ahí el rango es lo único que los distingue. El año va entero solo si el rango lo cruza.
 */
function rotuloDeTramo(r: { desde: Date; hasta: Date }, variosTramos: boolean) {
  if (!variosTramos) return ''
  const mismoAnio = r.desde.getUTCFullYear() === r.hasta.getUTCFullYear()
  const fecha = mismoAnio ? formatearDiaMes : formatearFecha
  return ` del ${fecha(r.desde)} al ${fecha(r.hasta)}`
}

/** El promedio de horas extras es de un año de origen: el año va con él, no en el rótulo del tramo. */
const promedioDelAnio = (anio: number, horasMensuales: Decimal) =>
  `promedio ${anio}: ${formatearNumero(horasMensuales)} h por mes`

/**
 * §7.11 — los renglones del salario vacacional de un grupo, que explican de dónde sale el líquido
 * con la misma forma que el sueldo del mes:
 *
 *   Jornal: sueldo $ 30.808 / 30                6  $ 1.026,93   $ 6.162   ┐ solo con horas
 *   Horas extras de licencia (promedio 2025…)   6  $   320,57   $ 1.923   ┘ extras; no suman
 *   Jornal de licencia (6 días)                  6  $ 1.347,50   $ 8.085
 *   Aporte jubilatorio                        15 %  $ 8.085      −$ 1.213   ┐ los mismos renglones
 *   …                                                                      ┘ que en el mensual
 *   Salario vacacional (6 días)                  6  $ 1.063,17   $ 6.379   ← el líquido
 *
 * Con varios tramos cada rótulo lleva su rango de días (`rotuloDeTramo`), y la tabla cierra con
 * el subtotal de todos (`lineasDeSalarioVacacional`).
 *
 * El jornal de licencia es el bruto (`jornal(A) × días`) y suma; los descuentos restan, y el
 * salario vacacional es el subtotal que queda, informativo como la materia gravada. Así la
 * columna cierra: bruto − descuentos = líquido, y líquido + complementario = total. Los
 * descuentos no se pagan ni se retienen: son la cuenta que lleva al jornal líquido, porque el
 * salario vacacional no es materia gravada.
 *
 * Sin horas extras el jornal de licencia dice él mismo «sueldo $ X / 30». Sin descuentos —un
 * tramo sin aportes, que cobra el nominal— el bruto ya es lo que se paga, y su renglón es el del
 * salario vacacional.
 *
 * La parte de horas extras es la diferencia entre el bruto y la del sueldo, y no su propio
 * redondeo, para que los dos renglones informativos sumen exactamente el bruto.
 */
export function lineasDeRenglonVacacional(
  r: RenglonDeVacacional,
  variosTramos: boolean,
  tabla: LineaLiquidacion['tabla'],
): LineaSinOrden[] {
  const rotulo = rotuloDeTramo(r, variosTramos)
  const dias = formatearDias(r.dias)
  const porSueldo = `sueldo ${formatearImporteUnitario(r.salario)} / 30`
  const conHorasExtras = r.jornalHorasExtras.greaterThan(0)
  const porDia = (importe: Decimal) => (r.dias.isZero() ? null : importe.dividedBy(r.dias))
  const lineas: LineaSinOrden[] = []

  if (conHorasExtras) {
    const delSueldo = redondearPesos(r.jornalSalario.times(r.dias))
    lineas.push(
      {
        tabla,
        codigo: CODIGOS.SALARIO_VACACIONAL_JORNAL_SUELDO,
        descripcion: `Jornal${rotulo}: ${porSueldo}`,
        cantidad: r.dias,
        valorUnitario: r.jornalSalario,
        importe: delSueldo,
        signo: 0,
      },
      {
        tabla,
        codigo: CODIGOS.SALARIO_VACACIONAL_HORAS_EXTRAS,
        descripcion: `Horas extras de licencia${rotulo} (${promedioDelAnio(r.anioOrigen, r.horasMensuales)})`,
        cantidad: r.dias,
        valorUnitario: r.jornalHorasExtras,
        importe: r.bruto.minus(delSueldo),
        signo: 0,
      },
    )
  }

  const detalle = conHorasExtras ? '' : `: ${porSueldo}`
  if (r.descuentos.length === 0) {
    lineas.push({
      tabla,
      codigo: CODIGOS.SALARIO_VACACIONAL,
      descripcion: `Salario vacacional${rotulo} (${dias})${detalle}`,
      cantidad: r.dias,
      valorUnitario: porDia(r.liquido),
      importe: r.liquido,
      signo: 1,
    })
    return lineas
  }

  lineas.push(
    {
      tabla,
      codigo: CODIGOS.SALARIO_VACACIONAL_JORNAL,
      descripcion: `Jornal de licencia${rotulo} (${dias})${detalle}`,
      cantidad: r.dias,
      valorUnitario: r.jornalSalario.plus(r.jornalHorasExtras),
      importe: r.bruto,
      signo: 1,
    },
    ...r.descuentos.map((d) => lineaDeDescuentoBps(d, r.bruto, tabla)),
    {
      tabla,
      codigo: CODIGOS.SALARIO_VACACIONAL,
      descripcion: `Salario vacacional${rotulo} (${dias})`,
      cantidad: r.dias,
      valorUnitario: porDia(r.liquido),
      importe: r.liquido,
      signo: 0,
    },
  )
  return lineas
}

/** §7.11 — «Salario vacacional por horas extras sin BPS (promedio 2025: …)»: tabla informal, sin descuentos. */
export function lineaDeSalarioVacacionalSinBps(r: RenglonSinBps, variosTramos: boolean): LineaSinOrden {
  return {
    tabla: 'INFORMAL',
    codigo: CODIGOS.SALARIO_VACACIONAL_SIN_BPS,
    descripcion: `Salario vacacional por horas extras sin BPS${rotuloDeTramo(r, variosTramos)} (${promedioDelAnio(r.anioOrigen, r.horasMensuales)})`,
    cantidad: r.dias,
    valorUnitario: r.jornal,
    importe: r.importe,
    signo: 1,
  }
}

/**
 * §7.11 — «Salario vacacional complementario (convenio 19/04/2016)»: el 15 % de los años de origen
 * 2016 o posteriores, en su propia línea y no multiplicando el vacacional por 1,15, para que se
 * vea en la liquidación y en la hoja impresa. Va en columnas como un descuento: el porcentaje en
 * la cantidad, la base en el valor unitario y el importe.
 */
export function lineaDeSalarioVacacionalComplementario(c: ComplementarioDeVacacional): LineaSinOrden {
  return {
    tabla: c.tabla,
    codigo: CODIGOS.SALARIO_VACACIONAL_COMPLEMENTARIO,
    descripcion: 'Salario vacacional complementario (convenio 19/04/2016)',
    cantidad: c.porcentaje,
    valorUnitario: c.base,
    importe: c.importe,
    signo: 1,
  }
}

/**
 * Todas las líneas del salario vacacional, tabla por tabla: los renglones de cada tramo, el de las
 * horas extras sin BPS y, si la tabla junta más de uno, el subtotal de todos; después el
 * complementario y el total de cada tabla.
 *
 * El subtotal es la suma de los salarios vacacionales de la tabla, con signo 0 —como el subtotal
 * del sueldo—, y explica la base del 15 %. Es la misma cifra salvo que algún año de origen no lo
 * lleve (anterior a 2016) o que las horas sin BPS tengan el complemento apagado: el renglón del
 * complementario dice su propia base.
 */
export function lineasDeSalarioVacacional(c: SalarioVacacionalCalculado): LineaSinOrden[] {
  const variosTramos = c.renglones.length > 1 || c.sinBps.length > 1
  const lineas: LineaSinOrden[] = []
  for (const tabla of ['FORMAL', 'INFORMAL'] as const) {
    const renglones = c.renglones.filter((r) => r.tabla === tabla)
    const sinBps = tabla === 'INFORMAL' ? c.sinBps : []
    if (renglones.length + sinBps.length === 0) continue
    lineas.push(
      ...renglones.flatMap((r) => lineasDeRenglonVacacional(r, variosTramos, tabla)),
      ...sinBps.map((r) => lineaDeSalarioVacacionalSinBps(r, variosTramos)),
    )
    if (renglones.length + sinBps.length > 1) {
      const dias = renglones.reduce((acc, r) => acc.plus(r.dias), new Decimal(0))
      lineas.push({
        tabla,
        codigo: CODIGOS.SUBTOTAL,
        descripcion: renglones.length > 0 ? `Salario vacacional (${formatearDias(dias)})` : 'Salario vacacional',
        cantidad: null,
        valorUnitario: null,
        importe: [...renglones.map((r) => r.liquido), ...sinBps.map((r) => r.importe)].reduce(
          (acc, v) => acc.plus(v),
          new Decimal(0),
        ),
        signo: 0,
        destacada: true,
      })
    }
    lineas.push(...c.complementarios.filter((x) => x.tabla === tabla).map(lineaDeSalarioVacacionalComplementario))
    lineas.push({
      tabla,
      codigo: CODIGOS.TOTAL,
      descripcion: 'Total a pagar',
      cantidad: null,
      valorUnitario: null,
      importe: tabla === 'FORMAL' ? c.totalFormal : c.totalInformal,
      signo: 0,
      destacada: true,
    })
  }
  return lineas
}
