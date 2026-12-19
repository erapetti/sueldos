'use client'

/**
 * §8.1 y §8.2 — menú siempre visible: sidebar en desktop (>= 1024 px) y drawer con botón
 * hamburguesa en mobile. Las opciones de administrador solo se renderizan si `esAdmin`.
 *
 * Estética del componente "App Shell" del diseño "webapp": ítems en píldora, activo con
 * el acento suave, secciones rotuladas y drawer que entra deslizándose con la esquina
 * derecha redondeada.
 */
import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import {
  ArrowLeftRight,
  Banknote,
  CalendarDays,
  CalendarX,
  Clock,
  IdCard,
  Landmark,
  LogOut,
  Menu as MenuIcon,
  Percent,
  Receipt,
  TrendingUp,
  Users,
  UsersRound,
  Wallet,
  X,
} from 'lucide-react'
import { LISTADOS_DE_PERSONAL } from '@/constants/listados'
import { itemsDeMenu } from '@/constants/menuEmpleada'
import { useEmpleadaEnMenu } from './EmpleadaEnMenu'
import { cn } from '@/lib/utils'

type OpcionMenu = {
  etiqueta: string
  ruta: string
  icono: React.ComponentType<{ className?: string }>
  soloAdmin?: boolean
  /** "Salir" apunta al endpoint de oauth2-proxy, fuera del router de Next (§3.5). */
  externa?: boolean
}

const GENERALES: OpcionMenu[] = [
  { ...LISTADOS_DE_PERSONAL.MI_PERSONAL, icono: Users },
  { ...LISTADOS_DE_PERSONAL.TODO_EL_PERSONAL, icono: UsersRound },
]

const ADMINISTRACION: OpcionMenu[] = [
  { etiqueta: 'Costo boletos', ruta: '/admin/boletos', icono: Banknote, soloAdmin: true },
  { etiqueta: 'Aumento de sueldos', ruta: '/admin/aumento', icono: TrendingUp, soloAdmin: true },
  { etiqueta: 'Feriados', ruta: '/admin/feriados', icono: CalendarDays, soloAdmin: true },
  { etiqueta: 'Descuentos de BPS', ruta: '/admin/bps', icono: Percent, soloAdmin: true },
  { etiqueta: 'Usuarios', ruta: '/admin/usuarios', icono: Landmark, soloAdmin: true },
]

const SALIR: OpcionMenu = {
  etiqueta: 'Salir',
  ruta: '/oauth2/sign_out',
  icono: LogOut,
  externa: true,
}

/** `lg` = sidebar (ítems compactos); `drawer` = menú mobile (ítems más altos). */
type Tamano = 'lg' | 'drawer'

const MEDIDAS = {
  lg: {
    item: 'min-h-11 gap-3 px-3.5 py-2.5 text-sm',
    icono: 'size-[17px]',
  },
  drawer: {
    item: 'min-h-[54px] gap-3.5 px-4.5 py-3 text-[16.5px]',
    icono: 'size-[19px]',
  },
} satisfies Record<Tamano, { item: string; icono: string }>

function Rotulo({ children }: { children: React.ReactNode }) {
  return (
    <div className="px-3.5 pt-1 pb-2.5 text-[11px] tracking-[0.06em] text-muted-foreground-soft">
      {children}
    </div>
  )
}

function Opcion({
  opcion,
  tamano,
  alNavegar,
}: {
  opcion: OpcionMenu
  tamano: Tamano
  alNavegar?: () => void
}) {
  const ruta = usePathname()
  const Icono = opcion.icono
  const medidas = MEDIDAS[tamano]

  const activa =
    !opcion.externa &&
    (ruta === opcion.ruta || (opcion.ruta !== '/empleados' && ruta.startsWith(`${opcion.ruta}/`)))

  const clases = cn(
    'flex items-center rounded-full transition-colors',
    medidas.item,
    activa
      ? 'bg-primary-soft font-medium text-primary-ink'
      : 'text-foreground/75 hover:bg-accent hover:text-accent-foreground',
    opcion.externa && 'text-muted-foreground-soft',
  )

  const contenido = (
    <>
      <Icono className={cn('shrink-0 opacity-90', medidas.icono)} />
      {opcion.etiqueta}
    </>
  )

  if (opcion.externa) {
    return (
      <a href={opcion.ruta} className={clases} onClick={alNavegar}>
        {contenido}
      </a>
    )
  }

  return (
    <Link
      href={opcion.ruta}
      className={clases}
      onClick={alNavegar}
      aria-current={activa ? 'page' : undefined}
    >
      {contenido}
    </Link>
  )
}

/** Íconos del menú personal, por clave de `itemsDeMenu`. */
const ICONOS_DE_EMPLEADA: Record<string, OpcionMenu['icono']> = {
  datos: IdCard,
  'horas-extras': Clock,
  faltas: CalendarX,
  liquidaciones: Receipt,
  cuenta: Wallet,
  movimientos: ArrowLeftRight,
}

/**
 * ¿El link `href` apunta a donde estás? Coincide la ruta —o cuelga de ella, como el detalle de
 * un préstamo— y, si el link lleva `?seccion=`, también la sección de la ficha.
 */
function apuntaAca(href: string, ruta: string, seccion: string | null): boolean {
  const url = new URL(href, 'http://x')
  const mismaRuta = ruta === url.pathname || ruta.startsWith(`${url.pathname}/`)
  if (!mismaRuta) return false
  const pedida = url.searchParams.get('seccion')
  return pedida ? pedida === seccion && ruta === url.pathname : true
}

/**
 * La sección de la empleada que se está mirando: su alias como rótulo y su menú personal, con
 * todas las subopciones a la vista. Es el mismo menú que la barra del encabezado
 * (`constants/menuEmpleada.ts`); acá se suma para poder saltar a una subopción en un clic.
 */
function SeccionEmpleada({ tamano, alNavegar }: { tamano: Tamano; alNavegar?: () => void }) {
  const empleada = useEmpleadaEnMenu()
  const ruta = usePathname()
  const seccion = useSearchParams().get('seccion')
  if (!empleada) return null

  const medidas = MEDIDAS[tamano]
  const items = itemsDeMenu(empleada.empleadoId, { esDueno: empleada.esDueno })

  return (
    <>
      <Rotulo>
        <span className="mt-3 block truncate">{empleada.alias}</span>
      </Rotulo>
      {items.map((item) => {
        const Icono = ICONOS_DE_EMPLEADA[item.clave]
        const subActiva = item.subitems?.find((sub) => apuntaAca(sub.href, ruta, seccion))
        const activa = !!subActiva || apuntaAca(item.href, ruta, seccion)
        return (
          <div key={item.clave} className="flex flex-col gap-0.5">
            <Link
              href={item.href}
              onClick={alNavegar}
              aria-current={activa && !subActiva ? 'page' : undefined}
              className={cn(
                'flex items-center rounded-full transition-colors',
                medidas.item,
                activa
                  ? 'bg-primary-soft font-medium text-primary-ink'
                  : 'text-foreground/75 hover:bg-accent hover:text-accent-foreground',
              )}
            >
              {Icono ? <Icono className={cn('shrink-0 opacity-90', medidas.icono)} /> : null}
              {item.etiqueta}
            </Link>
            {item.subitems?.map((sub) => {
              const esActiva = sub === subActiva
              return (
                <Link
                  key={sub.clave}
                  href={sub.href}
                  onClick={alNavegar}
                  aria-current={esActiva ? 'page' : undefined}
                  className={cn(
                    // Sangría hasta el texto del ítem padre: el ícono más su separación.
                    'flex items-center rounded-full transition-colors',
                    tamano === 'lg'
                      ? 'ml-[30px] min-h-9 px-3.5 py-1.5 text-[13px]'
                      : 'ml-[33px] min-h-11 px-4.5 py-2 text-[15px]',
                    esActiva
                      ? 'font-medium text-primary-ink'
                      : 'text-foreground/65 hover:bg-accent hover:text-accent-foreground',
                  )}
                >
                  {sub.etiqueta}
                </Link>
              )
            })}
          </div>
        )
      })}
    </>
  )
}

function Opciones({
  esAdmin,
  tamano,
  alNavegar,
}: {
  esAdmin: boolean
  tamano: Tamano
  alNavegar?: () => void
}) {
  return (
    <nav
      className={cn('flex flex-col gap-0.5', tamano === 'lg' ? 'p-3.5 pt-4.5' : 'px-3.5 py-2.5')}
      aria-label="Menú principal"
    >
      <Rotulo>Espacio de trabajo</Rotulo>
      {GENERALES.map((opcion) => (
        <Opcion key={opcion.ruta} opcion={opcion} tamano={tamano} alNavegar={alNavegar} />
      ))}

      {/* `useSearchParams` pide un borde de Suspense para no frenar el render del layout. */}
      <Suspense fallback={null}>
        <SeccionEmpleada tamano={tamano} alNavegar={alNavegar} />
      </Suspense>

      {esAdmin ? (
        <>
          <Rotulo>
            <span className="mt-3 block">Administración</span>
          </Rotulo>
          {ADMINISTRACION.map((opcion) => (
            <Opcion key={opcion.ruta} opcion={opcion} tamano={tamano} alNavegar={alNavegar} />
          ))}
        </>
      ) : null}
    </nav>
  )
}

export function MenuLateral({ esAdmin }: { esAdmin: boolean }) {
  return (
    <aside className="hidden w-64 shrink-0 border-r bg-card lg:block no-print">
      {/* Con la sección de la empleada el menú puede pasar el alto de la pantalla: scrollea solo. */}
      <div className="sticky top-[62px] max-h-[calc(100dvh-62px)] overflow-y-auto">
        <Opciones esAdmin={esAdmin} tamano="lg" />
        <div className="mx-3.5 mt-0.5 mb-4.5 border-t pt-3.5">
          <Opcion opcion={SALIR} tamano="lg" />
        </div>
      </div>
    </aside>
  )
}

export function MenuMobile({ esAdmin, email }: { esAdmin: boolean; email: string }) {
  const [abierto, setAbierto] = useState(false)

  useEffect(() => {
    function alEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') setAbierto(false)
    }
    document.addEventListener('keydown', alEscape)
    return () => document.removeEventListener('keydown', alEscape)
  }, [])

  return (
    <div className="lg:hidden no-print">
      <button
        type="button"
        onClick={() => setAbierto(true)}
        aria-label="Abrir el menú"
        aria-expanded={abierto}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-accent"
      >
        <MenuIcon className="size-5" />
      </button>

      {/* Scrim y drawer quedan montados para poder animar la entrada, como en el diseño. */}
      <button
        type="button"
        tabIndex={abierto ? 0 : -1}
        aria-label="Cerrar el menú"
        onClick={() => setAbierto(false)}
        className={cn(
          'fixed inset-0 z-50 bg-[#26241f]/40 backdrop-blur-[2px] transition-opacity duration-200',
          abierto ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
      />
      <aside
        inert={!abierto}
        aria-label="Menú principal"
        className={cn(
          'fixed inset-y-0 left-0 z-60 flex w-[296px] max-w-[86vw] flex-col rounded-r-[32px] bg-card shadow-drawer',
          'transition-transform duration-300 ease-[cubic-bezier(.32,.72,0,1)]',
          abierto ? 'translate-x-0' : '-translate-x-[104%]',
        )}
      >
        <div className="flex h-[62px] shrink-0 items-center gap-2.5 pr-2.5 pl-5.5">
          <span aria-hidden className="size-5 shrink-0 rounded-full rounded-bl-[4px] bg-primary" />
          <span className="font-serif text-[19px] leading-none">Menú</span>
          <button
            type="button"
            onClick={() => setAbierto(false)}
            aria-label="Cerrar el menú"
            className="ml-auto inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent"
          >
            <X className="size-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          <Opciones esAdmin={esAdmin} tamano="drawer" alNavegar={() => setAbierto(false)} />
        </div>

        <div className="shrink-0 border-t px-3.5 pt-2.5 pb-4.5">
          <Opcion opcion={SALIR} tamano="drawer" alNavegar={() => setAbierto(false)} />
          <div className="truncate px-4.5 pt-2 text-xs text-muted-foreground-soft">{email}</div>
        </div>
      </aside>
    </div>
  )
}
