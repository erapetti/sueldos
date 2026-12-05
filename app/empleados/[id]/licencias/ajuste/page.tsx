/**
 * §4.15.1 — ajuste manual del saldo de días de licencia: la pantalla de la que hablaba §13.5.
 * El modelo ya tenía el tipo `AJUSTE`; es también por donde se cargan los saldos iniciales.
 */
import { notFound, redirect } from 'next/navigation'
import { accesoAEmpleado, empleadaDelMarco, exigirUsuario, puedeVer } from '@/lib/auth/guards'
import { listarLicencias } from '@/lib/consultas/movimientos'
import { FormularioAjusteLicencia } from './FormularioAjusteLicencia'

export const dynamic = 'force-dynamic'

export default async function PaginaAjusteLicencia({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  const usuario = await exigirUsuario()
  const acceso = await accesoAEmpleado(id, usuario)
  if (!acceso || !puedeVer(acceso.nivel)) notFound()

  const empleada = empleadaDelMarco(acceso)
  if (empleada.soloLectura) redirect(`/empleados/${id}/licencias`)

  return <FormularioAjusteLicencia empleada={empleada} saldoDias={(await listarLicencias(id)).saldoDias} />
}
