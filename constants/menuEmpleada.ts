/**
 * El menú de una empleada: sus seis opciones y las subopciones de «Datos» y «Movimientos».
 *
 * Vive en un solo lugar porque se dibuja en tres: la barra del encabezado de la empleada
 * (`EncabezadoEmpleada`), los submenús de segundo nivel (la ficha y `MovimientosEmpleado`) y la
 * sección de la empleada en el menú lateral (`components/layout/Menu.tsx`). Si cada uno tuviera
 * su lista, agregar una opción en uno y olvidarse del otro sería cuestión de tiempo.
 *
 * Es un módulo puro, sin JSX ni `'use client'`: lo importan tanto componentes de servidor como
 * de cliente.
 */

/** Una subopción: un link a una sección de la ficha o a una pantalla propia. */
export type SubitemMenu = {
  clave: string
  etiqueta: string
  href: string
}

/** Una opción del menú. `subitems` solo en las que tienen submenú. */
export type ItemMenu = SubitemMenu & {
  subitems?: SubitemMenu[]
}

/** Las cuatro secciones que cuelgan de «Datos», en el orden en que se muestran. */
export const SUBMENU_DATOS = [
  { clave: 'datos', etiqueta: 'Generales' },
  { clave: 'salario', etiqueta: 'Salario' },
  { clave: 'regimen', etiqueta: 'Régimen' },
  { clave: 'compartido', etiqueta: 'Compartido con' },
] as const

/**
 * Las subopciones de «Datos». «Compartido con» es solo del dueño: a cualquier otro la ficha le
 * da 404, así que tampoco se ofrece.
 */
export function submenuDeDatos(empleadoId: string, esDueno: boolean): SubitemMenu[] {
  return SUBMENU_DATOS.filter((sub) => sub.clave !== 'compartido' || esDueno).map((sub) => ({
    clave: sub.clave,
    etiqueta: sub.etiqueta,
    href: `/empleados/${empleadoId}?seccion=${sub.clave}`,
  }))
}

/**
 * Las subopciones de «Movimientos»: los que se cargan de a uno, cada uno con su listado. Horas
 * trabajadas, inasistencias y liquidaciones tienen su opción propia y no se repiten acá.
 */
export function submenuDeMovimientos(empleadoId: string): SubitemMenu[] {
  const base = `/empleados/${empleadoId}`
  return [
    { clave: 'prestamo', etiqueta: 'Préstamos', href: `${base}/prestamos` },
    { clave: 'pago-adicional', etiqueta: 'Pagos adicionales', href: `${base}/pagos-adicionales` },
    { clave: 'licencia', etiqueta: 'Licencias', href: `${base}/licencias` },
    { clave: 'pago-bancario', etiqueta: 'Pagos bancarios', href: `${base}/pagos-bancarios` },
  ]
}

/**
 * Las opciones del menú. Las tres pantallas con selector de mes se llevan el mes puesto: pasar de
 * inasistencias a horas trabajadas no cambia de mes, y el botón «atrás» del navegador vuelve al
 * que se estaba mirando y no al que diga la cookie en ese momento.
 *
 * Sin `periodo` —la ficha, que no tiene selector, y el menú lateral— los enlaces van pelados y
 * cada pantalla resuelve el mes por su cuenta.
 *
 * La clave de «Horas trabajadas» sigue siendo `horas-extras`, igual que su ruta: cambió el
 * nombre, no la pantalla, y así no se rompen los favoritos.
 */
export function itemsDeMenu(
  empleadoId: string,
  opciones: { periodo?: string; esDueno?: boolean } = {},
): ItemMenu[] {
  const base = `/empleados/${empleadoId}`
  const mes = opciones.periodo ? `?periodo=${opciones.periodo}` : ''
  return [
    {
      clave: 'datos',
      etiqueta: 'Datos',
      href: `${base}?seccion=datos`,
      subitems: submenuDeDatos(empleadoId, opciones.esDueno ?? false),
    },
    { clave: 'horas-extras', etiqueta: 'Horas trabajadas', href: `${base}/horas-extras${mes}` },
    { clave: 'faltas', etiqueta: 'Inasistencias', href: `${base}/faltas${mes}` },
    { clave: 'liquidaciones', etiqueta: 'Liquidaciones', href: `${base}/liquidacion${mes}` },
    { clave: 'cuenta', etiqueta: 'Cuenta corriente', href: `${base}?seccion=cuenta` },
    {
      clave: 'movimientos',
      etiqueta: 'Movimientos',
      href: `${base}?seccion=movimientos`,
      subitems: submenuDeMovimientos(empleadoId),
    },
  ]
}
