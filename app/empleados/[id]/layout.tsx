/**
 * Layout de todas las pantallas de una empleada. Solo le cuenta al menú lateral en qué empleada
 * estás, para que dibuje su sección con el alias y el menú personal.
 *
 * Resuelve el permiso con el mismo `accesoAEmpleado` que cada página: si no la podés ver, la
 * página da 404 y el menú no dice ni el alias.
 */
import { accesoAEmpleado, esDueno, puedeVer } from '@/lib/auth/guards'
import { usuarioActual } from '@/lib/auth/currentUser'
import { RegistrarEmpleadaEnMenu } from '@/components/layout/EmpleadaEnMenu'

export default async function LayoutEmpleada({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const usuario = await usuarioActual()
  const acceso = usuario ? await accesoAEmpleado(id, usuario) : null
  const visible = acceso && puedeVer(acceso.nivel)

  return (
    <>
      {visible ? (
        <RegistrarEmpleadaEnMenu
          empleadoId={id}
          alias={acceso.empleado.alias}
          esDueno={esDueno(acceso.nivel)}
        />
      ) : null}
      {children}
    </>
  )
}
