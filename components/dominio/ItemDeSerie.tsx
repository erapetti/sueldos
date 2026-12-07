'use client'

/**
 * Un ítem de «Datos › Salario»: lo que rige hoy, a la vista, y un caret que despliega el detalle
 * —la tabla de vigencias y el formulario para agregar un valor—.
 *
 * **No es un acordeón**: cada ítem se abre y se cierra por su cuenta, así se pueden tener a la
 * vista los detalles de más de uno. Quien lo usa lleva la cuenta de cuáles están abiertos (es lo
 * que le permite plegar los demás cuando se abre un formulario).
 *
 * El detalle plegado **sigue montado, solo oculto**: así lo que se estaba tipeando en el
 * formulario no se pierde al plegar el ítem.
 */
import { useId, type ReactNode } from 'react'
import { ChevronDownIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export function ItemDeSerie({
  titulo,
  descripcion,
  valorActual,
  resumen,
  abierto,
  onAbiertoChange,
  children,
}: {
  titulo: string
  /** Qué decide este valor y desde cuándo rige. */
  descripcion?: ReactNode
  /** Lo vigente hoy, a la derecha del título. */
  valorActual?: ReactNode
  /** Debajo del encabezado y siempre visible: para el ítem que agrupa varios valores. */
  resumen?: ReactNode
  abierto: boolean
  onAbiertoChange: (abierto: boolean) => void
  /** El detalle: tabla de vigencias y formulario de alta. */
  children: ReactNode
}) {
  const idDetalle = useId()
  const idBoton = useId()

  return (
    <section className="rounded-card border bg-card px-[22px] py-4 shadow-soft">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          {/* El título nombra al botón que despliega el detalle: tocarlo lo abre y lo cierra. */}
          <label htmlFor={idBoton} className="block cursor-pointer text-[20px]">
            {titulo}
          </label>
          {descripcion ? <div className="text-sm text-muted-foreground">{descripcion}</div> : null}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {valorActual ? <div className="text-right text-sm">{valorActual}</div> : null}
          <button
            id={idBoton}
            type="button"
            aria-expanded={abierto}
            aria-controls={idDetalle}
            aria-label={`${abierto ? 'Ocultar' : 'Mostrar'} el detalle de ${titulo}`}
            onClick={() => onAbiertoChange(!abierto)}
            className="inline-flex size-9 items-center justify-center rounded-md border hover:bg-muted"
          >
            <ChevronDownIcon
              aria-hidden
              className={cn('size-4 transition-transform', abierto && 'rotate-180')}
            />
          </button>
        </div>
      </div>

      {resumen ? <div className="mt-3">{resumen}</div> : null}

      <div id={idDetalle} hidden={!abierto} className="mt-4 space-y-3 border-t pt-4">
        {children}
      </div>
    </section>
  )
}
