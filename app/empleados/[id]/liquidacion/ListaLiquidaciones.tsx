'use client'

/**
 * §7.6 — vista «Lista» del cálculo de sueldo: el histórico de liquidaciones de la empleada.
 *
 * Estaba como pestaña de la ficha. Se movió acá porque es la otra cara de la misma pantalla:
 * la lista dice qué meses están cerrados y el detalle muestra uno. Desde una fila se salta al
 * detalle de ese período.
 */
import { EstadoLiquidacion } from '@/components/dominio/EstadoLiquidacion'
import { Tabla, type Columna } from '@/components/dominio/Tabla'
import { estadoVisible, ultimaVigente } from '@/lib/liquidacion/estadoVisible'
import { formatearImporte, formatearImporteEntero, todosEnteros } from '@/lib/format/money'
import { ETIQUETA_TIPO_LIQUIDACION } from '@/constants/etiquetas'

export type FilaLiquidacion = {
  id: string
  periodo: string
  periodoISO: string
  tipo: string
  secuencia: number
  estado: string
  totalAPagar: string
  /** §4.14 — el pago se mira libro por libro: puede faltar solo uno de los dos. */
  pago: 'SIN_PAGAR' | 'PARCIAL' | 'PAGADA'
  /** `dd/mm/aaaa` del día en que se creó, que es el día en que se confirmó. */
  creadaEn: string
  /** `dd/mm/aaaa` del día desde el que está en el estado en que está. */
  fechaDelEstado: string
}

export function ListaLiquidaciones({
  empleadoId,
  liquidaciones,
  totalesPorPeriodo,
  alAbrir,
}: {
  empleadoId: string
  liquidaciones: FilaLiquidacion[]
  /** Total del período agrupando secuencias (§7.6.1), por `periodoISO|tipo`. */
  totalesPorPeriodo: Record<string, string>
  /**
   * Pasa la pantalla a Detalle. Hace falta porque el enlace de la última secuencia del mes
   * puede ser la URL actual (se entró a ese mes, se pasó a Lista y se vuelve a él): `Link` no
   * navega, la URL no cambia y `useModoLista` no se entera de que se pidió `vista=detalle`.
   */
  alAbrir: () => void
}) {
  /**
   * A dónde lleva cada fila:
   *
   *  - **La última vigente del período no lleva el id**: abre el detalle del período, el mismo
   *    que se alcanza con las flechas, con el cálculo de hoy y la diferencia contra lo liquidado.
   *    Así las dos entradas muestran lo mismo.
   *  - **Las demás sí**: la #1 de un mes que ya tiene #2, o una anulada, solo se pueden ver tal
   *    como quedaron guardadas, y para eso hace falta el id. Va el id y no el número de secuencia
   *    porque la secuencia no identifica una fila: al anular la #1 y volver a confirmar quedan
   *    dos filas #1.
   *  - `vista=detalle`, porque la Lista y el Detalle son la misma pantalla y el conmutador es
   *    estado del componente: sin decirlo, el clic cambiaba el mes y dejaba la Lista puesta.
   *  - `tipo`, para que el aguinaldo abra su pantalla y no el mensual del mismo mes.
   *
   * El salario vacacional (§7.11) no tiene lugar en la secuencia de períodos ni un cálculo
   * del período que mostrar, así que su fila lleva **siempre** el id, sea o no la última del
   * mes: abre esa liquidación tal como quedó guardada. Sin el id caía en el mensual del mes.
   */
  const ultimas = new Set(
    liquidaciones
      .map((l) => ultimaVigente(liquidaciones, l.periodoISO, l.tipo)?.id)
      .filter((id): id is string => id !== undefined),
  )
  const detalleDe = (l: FilaLiquidacion) => {
    const partes = [`periodo=${l.periodoISO.slice(0, 7)}`]
    if (l.tipo === 'AGUINALDO') partes.push('tipo=aguinaldo')
    if (l.tipo === 'SALARIO_VACACIONAL') partes.push('tipo=vacacional', `liquidacion=${l.id}`)
    if (l.tipo === 'MENSUAL' && !ultimas.has(l.id)) partes.push(`liquidacion=${l.id}`)
    partes.push('vista=detalle')
    return `/empleados/${empleadoId}/liquidacion?${partes.join('&')}`
  }

  // §1.3 de las notas — el `,00` sobra si no hay centavos en ninguna de las dos columnas.
  const importe = todosEnteros([
    ...liquidaciones.map((l) => l.totalAPagar),
    ...Object.values(totalesPorPeriodo),
  ])
    ? formatearImporteEntero
    : formatearImporte

  const columnas: Columna<FilaLiquidacion>[] = [
    // El período es la puerta al detalle de ese mes, y con él toda la fila.
    // El número de secuencia va con el mes: la fila es **esa** liquidación del mes, y el chip
    // de más abajo habla de ella.
    {
      clave: 'periodo',
      etiqueta: 'Período',
      celda: (l) => (
        <>
          <span className="capitalize">{l.periodo}</span> #{l.secuencia}
        </>
      ),
    },
    { clave: 'tipo', etiqueta: 'Tipo', celda: (l) => ETIQUETA_TIPO_LIQUIDACION[l.tipo] ?? l.tipo },
    { clave: 'creada', etiqueta: 'Creada', className: 'tabular', celda: (l) => l.creadaEn },
    {
      clave: 'total',
      etiqueta: 'Total',
      numerica: true,
      celda: (l) => importe(l.totalAPagar),
    },
    {
      clave: 'total-periodo',
      etiqueta: 'Total del período',
      numerica: true,
      className: 'text-muted-foreground',
      celda: (l) => importe(totalesPorPeriodo[`${l.periodoISO}|${l.tipo}`] ?? '0'),
    },
    {
      clave: 'estado',
      etiqueta: 'Estado',
      celda: (l) => <EstadoLiquidacion estado={estadoVisible(l)} />,
    },
    /*
      La fecha del estado que muestra la columna de al lado: cuándo se anuló, cuándo se
      terminó de cobrar, o cuándo se confirmó si todavía no cobró nada. Va pegada al estado
      porque sola no significa nada: es la respuesta a «¿desde cuándo?».
    */
    { clave: 'fecha', etiqueta: 'Fecha', className: 'tabular', celda: (l) => l.fechaDelEstado },
  ]

  return (
    <Tabla
      columnas={columnas}
      filas={liquidaciones}
      hrefDetalle={detalleDe}
      alAbrir={alAbrir}
      claseDeFila={(l) => (l.estado === 'ANULADA' ? 'opacity-60' : undefined)}
      vacio="Todavía no hay liquidaciones confirmadas."
    />
  )
}
