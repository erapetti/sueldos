'use client'

/**
 * §6.8 — si falta un dato obligatorio, la pantalla de cálculo no muestra números parciales:
 * muestra un cartel indicando exactamente qué falta y un enlace para cargarlo.
 *
 * El cartel **conserva el navegador de períodos** y el conmutador Lista / Detalle: al recorrer
 * hacia atrás una historia con un aguinaldo al que le faltan datos, el cartel era un callejón
 * sin salida —desaparecían las flechas— y había que volver a mano por la URL.
 */
import Link from 'next/link'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { DatoFaltante } from '@/lib/calculo/errores'
import { parsePeriodo } from '@/lib/format/dates'
import { type TipoPeriodo, type VistaDeLiquidacion } from '@/lib/calculo/periodos'
import { EncabezadoEmpleada } from '@/components/dominio/EncabezadoEmpleada'
import { useModoLista } from '@/hooks/useModoLista'
import type { EstadoVisible } from '@/lib/liquidacion/estadoVisible'
import { ListaLiquidaciones, type FilaLiquidacion } from './ListaLiquidaciones'
import { NavegadorDePeriodo } from './NavegadorDePeriodo'
import type { ListadoDePersonal } from '@/constants/listados'

export function AvisoDatosFaltantes({
  empleadoId,
  alias,
  nombreCompleto,
  listadoDeOrigen,
  periodo,
  tipo = 'MENSUAL',
  faltantes,
  estado,
  liquidaciones,
  totalesPorPeriodo,
  puedeRetroceder,
  puedeAvanzar,
  vista,
  pedido,
}: {
  empleadoId: string
  alias: string
  nombreCompleto: string
  listadoDeOrigen: ListadoDePersonal
  periodo: string
  /** §7.7 — el ½ aguinaldo también puede quedarse sin datos: le faltan meses por liquidar. */
  tipo?: TipoPeriodo
  faltantes: DatoFaltante[]
  /** Lo que el navegador necesita para seguir andando: son los mismos de la pantalla. */
  estado: EstadoVisible
  liquidaciones: FilaLiquidacion[]
  totalesPorPeriodo: Record<string, string>
  puedeRetroceder: boolean
  puedeAvanzar: boolean
  vista: VistaDeLiquidacion | null
  pedido: string
}) {
  const [modoLista, setModoLista] = useModoLista(vista, pedido)

  return (
    <div className="space-y-5">
      {/* El mismo encabezado y menú que el resto de las pantallas de la empleada. */}
      <EncabezadoEmpleada
        empleadoId={empleadoId}
        alias={alias}
        nombreCompleto={nombreCompleto}
        activa="liquidaciones"
        listadoDeOrigen={listadoDeOrigen}
        periodo={periodo}
      />

      <NavegadorDePeriodo
        empleadoId={empleadoId}
        actual={{ periodo: parsePeriodo(periodo), tipo }}
        estado={estado}
        puedeRetroceder={puedeRetroceder}
        puedeAvanzar={puedeAvanzar}
        modoLista={modoLista}
        onModoLista={setModoLista}
      />

      {modoLista ? (
        <ListaLiquidaciones
          empleadoId={empleadoId}
          liquidaciones={liquidaciones}
          totalesPorPeriodo={totalesPorPeriodo}
          alAbrir={() => setModoLista(false)}
        />
      ) : (
      <div className="rounded-card border border-destructive/40 bg-destructive/5 px-[22px] py-5">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
          <div className="space-y-3">
            <div>
              <h2 className="text-[20px] text-destructive">
                No se puede calcular la liquidación
              </h2>
              <p className="text-sm text-muted-foreground">
                Faltan datos obligatorios. Cargalos y volvé a esta pantalla.
              </p>
            </div>

            <ul className="space-y-2">
              {faltantes.map((faltante) => (
                <li key={faltante.mensaje} className="flex flex-wrap items-center gap-2 text-sm">
                  <span>{faltante.mensaje}.</span>
                  <Button asChild size="sm" variant="outline">
                    <Link
                      href={
                        faltante.destino.startsWith('/')
                          ? faltante.destino
                          : `/empleados/${empleadoId}?seccion=${faltante.destino}`
                      }
                    >
                      {faltante.codigo === 'LIQUIDACION_MENSUAL' ? 'Liquidarlo' : 'Cargarlo'}
                    </Link>
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
      )}
    </div>
  )
}
