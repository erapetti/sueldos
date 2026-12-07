/**
 * §5.2 — resolución de una serie ya serializada para la pantalla. Las vigencias son `AAAA-MM-01`,
 * así que se comparan como texto.
 */

type ConVigencia = { fechaVigenciaISO: string }

/**
 * El registro vigente para ese mes. Para un mes anterior a toda la serie devuelve el más antiguo,
 * igual que el servidor al resolver el aporte para una fecha previa al ingreso.
 */
export function vigenteA<T extends ConVigencia>(serie: readonly T[], fechaVigencia: string): T | null {
  if (serie.length === 0) return null
  const ordenada = [...serie].sort((a, b) => a.fechaVigenciaISO.localeCompare(b.fechaVigenciaISO))
  const anteriores = ordenada.filter((r) => r.fechaVigenciaISO <= fechaVigencia)
  return anteriores.at(-1) ?? ordenada[0]!
}

/** El primer registro que rige después de ese mes, si lo hay: un cambio ya programado. */
export function proximoDespuesDe<T extends ConVigencia>(
  serie: readonly T[],
  fechaVigencia: string,
): T | null {
  const ordenada = [...serie].sort((a, b) => a.fechaVigenciaISO.localeCompare(b.fechaVigenciaISO))
  return ordenada.find((r) => r.fechaVigenciaISO > fechaVigencia) ?? null
}

/** `AAAA-MM-01` del mes en curso. */
export function mesEnCursoISO(ahora: Date = new Date()): string {
  const mes = String(ahora.getMonth() + 1).padStart(2, '0')
  return `${ahora.getFullYear()}-${mes}-01`
}
