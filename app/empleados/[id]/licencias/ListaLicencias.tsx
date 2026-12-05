'use client'

/**
 * §7.11 — el estado de cuenta de días de licencia, con el alta arriba.
 *
 * **Es una sola tabla y no dos.** Lo que la ficha mostraba como el libro de días y «Períodos
 * gozados» por separado es la misma información: cada asiento `GOCE` *es* una licencia gozada,
 * así que el período y el salario vacacional que generó (§7.11) van en su propia fila.
 *
 * **Ordenada por fecha**, como cualquier libro, con el saldo corriendo en ese orden. Los días
 * generados no están guardados: son filas calculadas del libro, una por año civil cerrado
 * (§4.15.4), y el año en curso se informa aparte como «en generación».
 *
 * **Ninguna fila lleva a un detalle**, por decisión del dueño del proyecto: la pantalla es el
 * saldo, la tabla y el alta. Lo único que se hace sobre una fila es **borrar** la licencia, y
 * solo si su salario vacacional no tiene ningún pago (§7.11).
 */

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { SlidersHorizontal, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DialogoDeAccion } from '@/components/dominio/DialogoDeAccion'
import { useAccion } from '@/hooks/useAccion'
import { borrarLicencia } from '@/actions/licencias'
import { BotonAgregar } from '@/components/dominio/BotonAgregar'
import { DialogoLicencia } from '@/components/dominio/DialogoLicencia'
import {
  MarcoDeMovimientos,
  type EmpleadaDelMarco,
} from '@/components/dominio/MarcoDeMovimientos'
import {
  ListadoDeMovimientos,
  type ColumnaListado,
} from '@/components/dominio/ListadoDeMovimientos'
import { cn } from '@/lib/utils'
import { formatearDias, formatearDiasDeLicencia, formatearImporte } from '@/lib/format/money'
import type { FilaLicencia, LibroDeLicencia } from '@/lib/consultas/movimientos'

/**
 * El botón de borrar de una fila de goce, con su confirmación. Apagado, con el motivo en el
 * tooltip, si el salario vacacional ya tiene un pago (§7.11).
 */
function BorrarLicencia({ fila }: { fila: FilaLicencia }) {
  const router = useRouter()
  const { ejecutar, enviando } = useAccion<undefined>()
  const [abierto, setAbierto] = useState(false)
  const periodo = fila.periodo
  if (!periodo) return null

  function confirmar() {
    ejecutar(() => borrarLicencia(periodo!.licenciaId), {
      onExito: () => {
        setAbierto(false)
        router.refresh()
      },
    })
  }

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Borrar la licencia del ${periodo.desde} al ${periodo.hasta}`}
        title={periodo.borrable ? 'Borrar la licencia' : 'El salario vacacional ya tiene un pago'}
        disabled={!periodo.borrable}
        onClick={() => setAbierto(true)}
      >
        <Trash2 className="size-4" />
      </Button>
      <DialogoDeAccion
        abierto={abierto}
        onCerrar={() => setAbierto(false)}
        titulo="¿Borrar esta licencia?"
        descripcion={`La licencia del ${periodo.desde} al ${periodo.hasta} deja de existir: los ${formatearDias(periodo.diasHabiles)} vuelven al saldo${
          periodo.salarioVacacional ? ' y se borra su salario vacacional con sus asientos' : ''
        }. Si su mes ya tiene una liquidación confirmada, esa liquidación no se recalcula. No se puede deshacer.`}
        etiquetaConfirmar="Borrar la licencia"
        etiquetaEnviando="Borrando…"
        onConfirmar={confirmar}
        enviando={enviando}
        peligrosa
      />
    </>
  )
}

/** Los días de una columna del libro: en blanco cuando ese asiento no mueve ese lado. */
function dias(valor: string): string {
  return Number(valor) > 0 ? formatearDiasDeLicencia(valor) : ''
}

export function ListaLicencias({
  empleada,
  libro,
}: {
  empleada: EmpleadaDelMarco
  libro: LibroDeLicencia
}) {
  // El refresh tras el alta lo hace el propio diálogo, que ya llama a `router.refresh()`.
  const [alta, setAlta] = useState(false)

  const columnas: ColumnaListado<FilaLicencia>[] = [
    { clave: 'fecha', etiqueta: 'Fecha', className: 'tabular', celda: (f) => f.fecha },
    { clave: 'concepto', etiqueta: 'Concepto', celda: (f) => f.concepto },
    {
      clave: 'consumidos',
      etiqueta: 'Consumidos',
      numerica: true,
      celda: (f) => dias(f.debe),
    },
    { clave: 'generados', etiqueta: 'Generados', numerica: true, celda: (f) => dias(f.haber) },
    {
      clave: 'saldo',
      etiqueta: 'Saldo',
      numerica: true,
      celda: (f) => (
        <span className={Number(f.saldoAcumulado) < 0 ? 'text-destructive' : undefined}>
          {formatearDiasDeLicencia(f.saldoAcumulado)}
        </span>
      ),
    },
    {
      clave: 'vacacional',
      etiqueta: 'Salario vacacional',
      numerica: true,
      desde: 'sm',
      celda: (f) =>
        f.periodo?.salarioVacacional ? (
          <>
            {formatearImporte(f.periodo.salarioVacacional)}
            {f.periodo.liquidacionAnulada ? (
              <span className="ml-1 text-muted-foreground">(anulada)</span>
            ) : null}
          </>
        ) : null,
    },
    {
      clave: 'acciones',
      etiqueta: <span className="sr-only">Acciones</span>,
      derecha: true,
      celda: (f) => (f.periodo && !empleada.soloLectura ? <BorrarLicencia fila={f} /> : null),
    },
  ]

  return (
    <MarcoDeMovimientos empleada={empleada} activo="licencia">
      <ListadoDeMovimientos
        titulo="Licencias"
        accion={
          empleada.soloLectura ? null : (
            <BotonAgregar onClick={() => setAlta(true)}>Nueva licencia</BotonAgregar>
          )
        }
        resumen={
          <div className="flex flex-wrap items-baseline gap-3">
            <span className="text-sm text-muted-foreground">Saldo de días</span>
            <span
              className={cn(
                'text-2xl font-semibold tabular',
                Number(libro.saldoDias) < 0 && 'text-destructive',
              )}
            >
              {formatearDiasDeLicencia(libro.saldoDias)}
            </span>
            {empleada.soloLectura ? null : (
              <Badge asChild variant="outline">
                <Link href={`/empleados/${empleada.id}/licencias/ajuste`}>
                  <SlidersHorizontal aria-hidden />
                  Ajustar saldo
                </Link>
              </Badge>
            )}
          </div>
        }
        columnas={columnas}
        filas={libro.filas}
        vacio="Todavía no hay movimientos de licencia."
      />

      {libro.enGeneracion ? (
        <p className="text-sm text-muted-foreground">
          En generación en {libro.enGeneracion.anio}: {formatearDiasDeLicencia(libro.enGeneracion.dias)} (
          {libro.enGeneracion.diasConVinculo} días de vínculo). Se suman al saldo cuando cierra el
          año.
        </p>
      ) : null}

      <DialogoLicencia
        abierto={alta}
        onCerrar={() => setAlta(false)}
        empleadoId={empleada.id}
        alias={empleada.alias}
        vinculo={empleada.vinculo}
        saldoDias={libro.saldoDias}
      />
    </MarcoDeMovimientos>
  )
}
