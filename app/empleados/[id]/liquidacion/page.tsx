/**
 * §7.6 — pantalla de cálculo de sueldo: desglose línea por línea del §6.2, selector de mes y
 * las acciones de confirmar, anular e imprimir.
 */
import { notFound, redirect } from 'next/navigation'
import {
  exigirUsuario,
  accesoAEmpleado,
  listadoDeOrigen,
  puedeEditar,
  puedeVer,
} from '@/lib/auth/guards'
import { calcularPeriodo } from '@/lib/liquidacion/datos'
import {
  asistenciaCambioDesdeLaLiquidada,
  calcularAguinaldoDelPeriodo,
} from '@/lib/liquidacion/aguinaldo'
import type { TotalesDeCierre } from '@/lib/calculo/cierre'
import type { LineaLiquidacion } from '@/lib/calculo/tipos'
import type { LiquidacionPrevia } from '@/lib/liquidacion/previas'
import { liquidacionGuardada } from '@/lib/liquidacion/guardada'
import { pagosDelPeriodo } from '@/lib/liquidacion/pagos'
import { estadoVisible, ultimaVigente } from '@/lib/liquidacion/estadoVisible'
import { listarLiquidaciones, totalPorPeriodo } from '@/lib/consultas/ficha'
import { ErrorDatosFaltantes } from '@/lib/calculo/errores'
import { aISO, aPeriodoISO } from '@/lib/format/dates'
import { periodoDePantalla } from '@/lib/consultas/periodoDePantalla'
import {
  anteriorPeriodo,
  consultaDePeriodo,
  mesEnRango,
  periodoValido,
  sePuedeConfirmar,
  siguientePeriodo,
  tipoDesdeUrl,
  vistaDesdeUrl,
  type PeriodoLiquidable,
  type TipoPeriodo,
} from '@/lib/calculo/periodos'
import { PantallaLiquidacion, type LineaVista } from './PantallaLiquidacion'
import { AvisoDatosFaltantes } from './AvisoDatosFaltantes'

export const dynamic = 'force-dynamic'

/**
 * Lo que dice el chip del navegador cuando la URL no pide una secuencia: el estado de la
 * última liquidación vigente del período. Un período sin ninguna —o con todas anuladas—
 * está sin confirmar.
 */
function estadoDelPeriodo(
  liquidaciones: {
    periodoISO: string
    tipo: string
    secuencia: number
    estado: string
    pago: 'SIN_PAGAR' | 'PARCIAL' | 'PAGADA'
  }[],
  periodoISO: string,
  tipo: TipoPeriodo,
) {
  return estadoVisible(ultimaVigente(liquidaciones, periodoISO, tipo))
}

export default async function PaginaLiquidacion({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{
    periodo?: string
    tipo?: string
    liquidacion?: string
    vista?: string
  }>
}) {
  const { id } = await params
  const {
    periodo: periodoTexto,
    tipo: tipoTexto,
    liquidacion: liquidacionTexto,
    vista: vistaTexto,
  } = await searchParams

  const usuario = await exigirUsuario()
  const acceso = await accesoAEmpleado(id, usuario)
  if (!acceso || !puedeVer(acceso.nivel)) notFound()

  // §7.6 — la vista «Lista» de esta misma pantalla.
  const liquidacionesDeLaEmpleada = await listarLiquidaciones(id)
  const totalesPorPeriodo = Object.fromEntries(totalPorPeriodo(liquidacionesDeLaEmpleada))

  // El mes lo resuelve el pedido de la URL, la memoria de la navegación o el atraso de
  // liquidaciones, en ese orden, y siempre dentro del rango de la empleada (§6.10 — no hay
  // meses futuros).
  const { periodo, rango } = await periodoDePantalla(acceso.empleado, periodoTexto)

  // §7.7 — el aguinaldo es un período más de la secuencia, no una pantalla aparte. Una URL
  // armada a mano con un aguinaldo fuera de junio o diciembre cae al mensual de ese mes.
  const pedidoTipo = tipoDesdeUrl(tipoTexto)
  const actual: PeriodoLiquidable = periodoValido({ periodo, tipo: pedidoTipo })
    ? { periodo, tipo: pedidoTipo }
    : { periodo, tipo: 'MENSUAL' }

  /**
   * Las dos flechas miran el mismo rango que las planillas: del mes de ingreso al de egreso,
   * sin pasar del mes en curso (§6.10 — no hay períodos futuros).
   *
   * La de atrás pedía antes que existiera una liquidación anterior, y eso dejaba encerrada
   * justamente a la empleada con el mes atrasado: sin liquidaciones previas no había forma de
   * llegar al mes que faltaba liquidar. Ahora se puede recorrer toda la historia de la
   * empleada, esté liquidada o no.
   *
   * Las dos miran el **período siguiente de la secuencia** y no el mes: desde el mensual de
   * mayo se avanza al aguinaldo de junio —el mes que sigue— y desde el mensual de diciembre
   * no, porque el que sigue es enero del año que viene.
   */
  const puedeRetroceder = mesEnRango(anteriorPeriodo(actual).periodo, rango)
  const puedeAvanzar = mesEnRango(siguientePeriodo(actual).periodo, rango)

  /**
   * §7.6 — con qué cara abre la pantalla, y qué le pidió la URL.
   *
   * La vista es estado del componente, como en las planillas, así que el parámetro solo fija
   * el valor inicial; `pedido` es lo que le deja ver al cliente que el pedido cambió, para
   * que el enlace de la Lista abra el detalle en vez de dejar la Lista puesta.
   */
  // §7.5 — el diálogo de pago que se abre desde el chip topea la fecha contra el vínculo.
  const vinculo = {
    fechaIngreso: aISO(acceso.empleado.fechaIngreso),
    fechaEgreso: acceso.empleado.fechaEgreso ? aISO(acceso.empleado.fechaEgreso) : null,
  }

  const vista = vistaDesdeUrl(vistaTexto)
  const pedido = `${aPeriodoISO(periodo)}|${actual.tipo}|${liquidacionTexto ?? ''}|${vistaTexto ?? ''}`

  const comunes = {
    empleadoId: id,
    alias: acceso.empleado.alias,
    nombreCompleto: acceso.empleado.nombreCompleto,
    listadoDeOrigen: listadoDeOrigen(acceso.nivel),
    periodo: aPeriodoISO(periodo),
    puedeEditar: puedeEditar(acceso.nivel),
    vista,
    pedido,
  }

  const delNavegador = {
    liquidaciones: liquidacionesDeLaEmpleada,
    totalesPorPeriodo,
    puedeRetroceder,
    puedeAvanzar,
  }

  /*
    §7.6.1 — la URL puede pedir **una** liquidación del período por su id, que es a donde
    llevan las filas de la Lista. Se muestra tal como quedó guardada, sin recalcular nada.

    Un id que no corresponde —el de otro mes, el de otra empleada, uno inventado— vuelve al listado, que es
    donde se ve qué liquidaciones hay.
  */
  if (liquidacionTexto !== undefined) {
    /*
      §7.11 — el salario vacacional no es un período de la secuencia, así que solo se abre así,
      por su id. El navegador queda en el mensual de ese mes —las flechas recorren la secuencia
      desde ahí—, pero la fila que se busca y se dibuja es la del vacacional.
    */
    const vacacional = tipoTexto === 'vacacional'
    const guardada = await liquidacionGuardada(
      id,
      periodo,
      vacacional ? 'SALARIO_VACACIONAL' : actual.tipo,
      liquidacionTexto,
    )

    if (!guardada) {
      redirect(`/empleados/${id}/liquidacion?${consultaDePeriodo(actual)}&vista=lista`)
    }

    // §7.5 — el pie, acotado a esta liquidación: es de la única de la que habla la pantalla.
    const pagos = await pagosDelPeriodo(
      id,
      periodo,
      vacacional ? 'SALARIO_VACACIONAL' : actual.tipo,
      guardada.id,
    )

    return (
      <PantallaLiquidacion
        {...comunes}
        {...delNavegador}
        tipo={actual.tipo}
        salarioVacacional={vacacional}
        aguinaldoInformalIncluido={guardada.sinAportesGeneraAguinaldo ?? undefined}
        estado={guardada.estado}
        mostrada={{
          id: guardada.id,
          secuencia: guardada.secuencia,
          previas: guardada.previas,
          confirmadaEn: guardada.confirmadaEn,
          anulable: guardada.anulable,
          motivoNoAnulable: guardada.motivoNoAnulable,
        }}
        pagos={pagos}
        lineas={guardada.lineas}
        valorHoraCalculado={guardada.valorHoraCalculado}
        horasSemanales={guardada.horasSemanales}
        totalRecalculado={guardada.totalRecalculado}
        totalYaLiquidado={guardada.totalYaLiquidado}
        totalAPagar={guardada.totalAPagar}
        porLibro={guardada.porLibro}
        avisos={guardada.avisos}
        cedula={acceso.empleado.cedula}
        vinculo={vinculo}
        // El período entero no entra en juego: lo que se mira es una liquidación sola.
        previas={[]}
        puedeConfirmar={false}
      />
    )
  }

  const estado = estadoDelPeriodo(liquidacionesDeLaEmpleada, aISO(periodo), actual.tipo)

  /**
   * §7.6 — la liquidación del mes recién se puede confirmar desde el día 23 (§4.2.3). Se
   * resuelve acá y no en la pantalla porque depende de qué día es hoy: calculado en el
   * cliente, el primer dibujado no coincidiría con el del servidor.
   */
  const puedeConfirmar = sePuedeConfirmar(periodo, undefined, actual.tipo)

  /*
    Lo que la pantalla necesita de cada tipo, en una forma común: las líneas y los totales son
    los mismos, y lo que cambia es de dónde sale el valor hora y las horas del encabezado —el
    aguinaldo no los tiene— y la nota de la parte informal, que es solo del aguinaldo.
  */
  type Calculo = {
    resultado: TotalesDeCierre & { lineas: LineaLiquidacion[]; avisos: string[] }
    liquidacionesPrevias: LiquidacionPrevia[]
    valorHoraCalculado: string
    horasSemanales: string | null
    aguinaldoInformalIncluido?: boolean
    asistenciaCambio?: boolean
  }

  let calculo: Calculo
  try {
    if (actual.tipo === 'AGUINALDO') {
      const { contexto, resultado } = await calcularAguinaldoDelPeriodo(id, periodo)
      calculo = {
        resultado,
        liquidacionesPrevias: contexto.liquidacionesPrevias,
        valorHoraCalculado: '0',
        horasSemanales: null,
        aguinaldoInformalIncluido: contexto.sinAportesGeneraAguinaldo,
      }
    } else {
      const { contexto, resultado } = await calcularPeriodo(id, periodo)
      calculo = {
        resultado,
        liquidacionesPrevias: contexto.liquidacionesPrevias,
        valorHoraCalculado: resultado.valorHoraCalculado.toFixed(2),
        // §5.2 — las del registro de salario vigente en el período, no las de hoy.
        horasSemanales: contexto.entrada.salario?.horasSemanales.toString() ?? null,
        asistenciaCambio: await asistenciaCambioDesdeLaLiquidada(
          id,
          periodo,
          contexto.entrada.faltas,
        ),
      }
    }
  } catch (e) {
    if (e instanceof ErrorDatosFaltantes) {
      // §6.8 — no se muestran números parciales: solo el cartel con lo que falta.
      return (
        <AvisoDatosFaltantes
          {...comunes}
          {...delNavegador}
          tipo={actual.tipo}
          faltantes={e.faltantes}
          estado={estado}
        />
      )
    }
    throw e
  }

  const { resultado } = calculo

  const lineas: LineaVista[] = resultado.lineas.map((l) => ({
    orden: l.orden,
    tabla: l.tabla,
    codigo: l.codigo,
    descripcion: l.descripcion,
    cantidad: l.cantidad ? l.cantidad.toString() : null,
    valorUnitario: l.valorUnitario ? l.valorUnitario.toFixed(2) : null,
    importe: l.importe.toFixed(2),
    signo: l.signo,
    destacada: Boolean(l.destacada),
  }))

  const previas = calculo.liquidacionesPrevias
    .filter((l) => l.confirmadaEn !== null)
    .map((l) => ({
      id: l.id,
      secuencia: l.secuencia,
      totalAPagar: l.totalAPagar.toFixed(2),
      pago: l.pago.estado,
      faltan: l.pago.faltan,
      confirmadaEn: l.confirmadaEn ? l.confirmadaEn.toISOString() : null,
      pagadaEn: l.pagadaEn ? aISO(l.pagadaEn) : null,
    }))

  return (
    <PantallaLiquidacion
      {...comunes}
      {...delNavegador}
      tipo={actual.tipo}
      aguinaldoInformalIncluido={calculo.aguinaldoInformalIncluido}
      asistenciaCambio={calculo.asistenciaCambio}
      estado={estado}
      // Sin secuencia en la URL se mira el período entero, no una liquidación concreta.
      mostrada={null}
      lineas={lineas}
      valorHoraCalculado={calculo.valorHoraCalculado}
      horasSemanales={calculo.horasSemanales}
      totalRecalculado={resultado.totalRecalculado.toFixed(2)}
      totalYaLiquidado={resultado.totalYaLiquidado.toFixed(2)}
      totalAPagar={resultado.totalAPagar.toFixed(2)}
      porLibro={{
        FORMAL: {
          recalculado: resultado.totalRecalculadoFormal.toFixed(2),
          yaLiquidado: resultado.totalYaLiquidadoFormal.toFixed(2),
          aPagar: resultado.totalAPagarFormal.toFixed(2),
        },
        INFORMAL: {
          recalculado: resultado.totalRecalculadoInformal.toFixed(2),
          yaLiquidado: resultado.totalYaLiquidadoInformal.toFixed(2),
          aPagar: resultado.totalAPagarInformal.toFixed(2),
        },
      }}
      avisos={resultado.avisos}
      // §7.5 — en el borrador van los pagos de **todo** el período: puede tener varias.
      pagos={await pagosDelPeriodo(id, periodo, actual.tipo)}
      cedula={acceso.empleado.cedula}
      vinculo={vinculo}
      previas={previas}
      // Un semestre sin nada que genere aguinaldo no tiene qué confirmar (§7.7, caso 80).
      puedeConfirmar={puedeConfirmar && lineas.length > 0}
    />
  )
}
