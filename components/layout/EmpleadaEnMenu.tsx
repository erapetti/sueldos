'use client'

/**
 * La empleada que se está mirando, para la sección de la empleada del menú lateral.
 *
 * El menú vive en el layout raíz, que no sabe en qué empleada estás: lo sabe el layout de
 * `app/empleados/[id]`, que ya resolvió el permiso. Ese layout dibuja un `RegistrarEmpleadaEnMenu`
 * y el menú la lee de acá. Al salir de la empleada el registro se desmonta y la sección
 * desaparece sola.
 */
import { createContext, useContext, useEffect, useState } from 'react'

export type EmpleadaEnMenu = {
  empleadoId: string
  alias: string
  /** «Compartido con» es solo del dueño: a cualquier otro la ficha le da 404. */
  esDueno: boolean
}

type Contexto = {
  empleada: EmpleadaEnMenu | null
  registrar: (empleada: EmpleadaEnMenu | null) => void
}

const ContextoEmpleada = createContext<Contexto>({ empleada: null, registrar: () => {} })

export function ProveedorEmpleadaEnMenu({ children }: { children: React.ReactNode }) {
  const [empleada, registrar] = useState<EmpleadaEnMenu | null>(null)
  return (
    <ContextoEmpleada.Provider value={{ empleada, registrar }}>
      {children}
    </ContextoEmpleada.Provider>
  )
}

export function useEmpleadaEnMenu(): EmpleadaEnMenu | null {
  return useContext(ContextoEmpleada).empleada
}

/** No dibuja nada: anota la empleada mientras está montado. */
export function RegistrarEmpleadaEnMenu({ empleadoId, alias, esDueno }: EmpleadaEnMenu) {
  const { registrar } = useContext(ContextoEmpleada)
  useEffect(() => {
    registrar({ empleadoId, alias, esDueno })
    return () => registrar(null)
  }, [registrar, empleadoId, alias, esDueno])
  return null
}
