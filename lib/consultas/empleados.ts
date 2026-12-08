/**
 * §8.3, §8.7 y §11 — listados de empleados.
 *
 * Los dos listados se resuelven en **una única consulta** cada uno, sin N+1. El estado
 * derivado (§4.2.3), que depende de las liquidaciones de dos períodos y de los pagos
 * vinculados, se calcula en esa misma consulta, no con una consulta por fila ni en el
 * cliente.
 */
import 'server-only'
import { Prisma } from '@/lib/db/generated/client'
import { prisma } from '@/lib/db/prisma'
import type { EstadoEmpleado } from '@/lib/calculo/estado'
import { DIA_UMBRAL_LIQUIDACION, ultimoAguinaldoVencido } from '@/lib/calculo/estado'
import { aISO, dia, hoy, primerDiaDelMes, sumarMeses } from '@/lib/format/dates'
import type { NivelAcceso } from '@/lib/auth/guards'

export type FilaEmpleado = {
  id: string
  alias: string
  nombreCompleto: string
  duenoId: string
  duenoNombre: string
  activo: boolean
  visible: boolean
  fechaIngreso: Date
  fechaEgreso: Date | null
  nivel: NivelAcceso
  estado: EstadoEmpleado
  /**
   * §4.2.3 — el mes que el estado reclama, como `AAAA-MM`, o `null` si no reclama nada. Va en
   * el enlace del chip: sin él la pantalla de liquidación abre en el mes que tenga en memoria
   * (§1.15), que no tiene por qué ser el que hay que resolver.
   */
  periodoDelEstado: string | null
  /**
   * De qué tipo es el período que el estado reclama: el ½ aguinaldo es un período más de la
   * secuencia (§7.7) y su enlace lleva `&tipo=aguinaldo`. `null` si no reclama nada.
   */
  tipoDelEstado: 'MENSUAL' | 'AGUINALDO' | null
  /** Con quiénes está compartido, para §8.7. */
  compartidoCon: string[]
}

type FilaCruda = {
  id: string
  alias: string
  nombre_completo: string
  dueno_id: string
  dueno_nombre: string
  activo: number
  visible: number
  fecha_ingreso: Date
  fecha_egreso: Date | null
  nivel: string
  estado: string
  periodo_estado: string | null
  tipo_estado: string | null
  /** Array JSON: se agrega en SQL para no hacer una consulta por fila. */
  compartido_con: string | string[] | null
}

/**
 * El driver puede devolver la columna JSON ya parseada o como texto, según el servidor. Se
 * contemplan las dos formas.
 */
function leerNombres(valor: string | string[] | null): string[] {
  if (!valor) return []
  const lista: unknown = typeof valor === 'string' ? JSON.parse(valor) : valor
  if (!Array.isArray(lista)) return []
  return lista
    .filter((n): n is string => typeof n === 'string')
    .sort((a, b) => a.localeCompare(b, 'es'))
}

function mapear(fila: FilaCruda): FilaEmpleado {
  return {
    id: fila.id,
    alias: fila.alias,
    nombreCompleto: fila.nombre_completo,
    duenoId: fila.dueno_id,
    duenoNombre: fila.dueno_nombre,
    activo: Boolean(fila.activo),
    visible: Boolean(fila.visible),
    fechaIngreso: fila.fecha_ingreso,
    fechaEgreso: fila.fecha_egreso,
    nivel: fila.nivel as NivelAcceso,
    estado: fila.estado as EstadoEmpleado,
    periodoDelEstado: fila.periodo_estado,
    tipoDelEstado: fila.tipo_estado === 'AGUINALDO' ? 'AGUINALDO' : fila.tipo_estado ? 'MENSUAL' : null,
    compartidoCon: leerNombres(fila.compartido_con),
  }
}

/**
 * Las dos condiciones de «falta liquidación» (§4.2.3), que miran M0 y M-1 y solo cuentan si el
 * empleado tuvo vínculo vigente en ese mes.
 *
 * Están acá afuera porque las usan dos columnas —el estado y el mes que hay que ir a
 * resolver— y tienen que decir lo mismo: si se separan, el chip diría «Falta liquidación» y
 * llevaría al mes equivocado.
 */
function condicionesDeEstado(m0: string, m1: string, diaDeHoy: number, aguinaldo: string) {
  const mesIngreso = Prisma.sql`DATE_FORMAT(e.fecha_ingreso, '%Y-%m-01')`
  const mesEgreso = Prisma.sql`DATE_FORMAT(e.fecha_egreso, '%Y-%m-01')`

  const vinculoM0 = Prisma.sql`
    (${m0} >= ${mesIngreso} AND (e.fecha_egreso IS NULL OR ${m0} <= ${mesEgreso}))`
  const vinculoM1 = Prisma.sql`
    (${m1} >= ${mesIngreso} AND (e.fecha_egreso IS NULL OR ${m1} <= ${mesEgreso}))`

  /*
    §7.7 — el último aguinaldo cuyo aviso ya corrió, si le corresponde a la empleada y no está
    confirmado. Le corresponde si empezó antes de su mes —sin meses en el semestre no hay base— y
    no egresó antes: ese va en la liquidación final (§7.13). Y si tiene algo que liquidar: aporta
    en el mes del aguinaldo o tiene encendido `sin_aportes_genera_aguinaldo` en ese mes (es un
    valor de la serie del aporte, y con aporte se guarda encendido); sin eso el semestre no genera
    aguinaldo y no habría nada que confirmar.
  */
  const generaAguinaldo = Prisma.sql`EXISTS (
    SELECT 1 FROM empleado_aporte_bps a
    WHERE a.empleado_id = e.id
      AND (a.aporta_bps = TRUE OR a.sin_aportes_genera_aguinaldo = TRUE)
      AND a.fecha_vigencia = (
        SELECT MAX(a2.fecha_vigencia) FROM empleado_aporte_bps a2
        WHERE a2.empleado_id = e.id AND a2.fecha_vigencia <= ${aguinaldo}
      )
  )`

  return {
    faltaAguinaldo: Prisma.sql`
      (${mesIngreso} < ${aguinaldo}
        AND (e.fecha_egreso IS NULL OR ${mesEgreso} >= ${aguinaldo})
        AND ${generaAguinaldo}
        AND COALESCE(liq.tiene_aguinaldo, 0) = 0)`,
    faltaM0: Prisma.sql`
      (${diaDeHoy} >= ${DIA_UMBRAL_LIQUIDACION} AND ${vinculoM0} AND COALESCE(liq.tiene_m0, 0) = 0)`,
    faltaM1: Prisma.sql`
      (${vinculoM1} AND COALESCE(liq.tiene_m1, 0) = 0)`,
  }
}

/**
 * Estado derivado (§4.2.3), resuelto en SQL.
 *
 * El orden de la tabla es normativo: `falta_pago` gana sobre `falta_liquidacion`, y esta
 * sobre `Baja`.
 */
function sqlEstado(cond: ReturnType<typeof condicionesDeEstado>) {
  return Prisma.sql`
    CASE
      WHEN liq.hay_impaga = 1 THEN 'FALTA_PAGAR'
      WHEN ${cond.faltaM0} OR ${cond.faltaM1} OR ${cond.faltaAguinaldo} THEN 'FALTA_LIQUIDACION'
      WHEN e.fecha_egreso IS NOT NULL THEN 'BAJA'
      ELSE 'ACTIVO'
    END`
}

/**
 * §4.2.3 — el mes que el estado manda a resolver, en el mismo orden que el estado: la
 * liquidación impaga **más vieja**, o el más viejo de los dos meses que falta liquidar. Es el
 * que hay que atacar primero en los dos casos.
 *
 * Va como texto `AAAA-MM` porque termina en un `?periodo=` de la URL, y las tres ramas se
 * formatean igual para que la columna no cambie de tipo según la fila.
 */
function sqlPeriodoDelEstado(
  m0: string,
  m1: string,
  aguinaldo: string,
  cond: ReturnType<typeof condicionesDeEstado>,
) {
  return Prisma.sql`
    CASE
      WHEN liq.hay_impaga = 1 THEN LEFT(liq.impago_clave, 7)
      WHEN ${cond.faltaM1} THEN DATE_FORMAT(${m1}, '%Y-%m')
      WHEN ${cond.faltaM0} THEN DATE_FORMAT(${m0}, '%Y-%m')
      WHEN ${cond.faltaAguinaldo} THEN DATE_FORMAT(${aguinaldo}, '%Y-%m')
      ELSE NULL
    END`
}

/**
 * De qué tipo es ese período: el de la impaga más vieja, o el aguinaldo cuando es lo único que
 * falta. Las mensuales se resuelven antes que el aguinaldo, que las necesita confirmadas.
 */
function sqlTipoDelEstado(cond: ReturnType<typeof condicionesDeEstado>) {
  return Prisma.sql`
    CASE
      WHEN liq.hay_impaga = 1 THEN SUBSTRING(liq.impago_clave, 11)
      WHEN ${cond.faltaM1} OR ${cond.faltaM0} THEN 'MENSUAL'
      WHEN ${cond.faltaAguinaldo} THEN 'AGUINALDO'
      ELSE NULL
    END`
}

/**
 * Subconsulta agregada de liquidaciones por empleado: si hay liquidación confirmada de M0 y
 * de M-1, y si queda algo por pagar.
 *
 * §4.9 — «impaga» se mira **libro por libro**, igual que `estadoDePago`: una liquidación con el
 * sueldo formal ya transferido y las horas en negro pendientes sigue debiendo algo, así que la
 * empleada tiene que seguir apareciendo en «Falta pagar». Cuentan solo los libros con importe
 * positivo: una diferencia negativa se compensa contra el saldo de su libro, no con un pago.
 */
function sqlLiquidaciones(m0: string, m1: string, aguinaldo: string) {
  return Prisma.sql`
    SELECT
      l.empleado_id,
      MAX(CASE WHEN l.tipo = 'MENSUAL' AND l.periodo = ${m0} THEN 1 ELSE 0 END) AS tiene_m0,
      MAX(CASE WHEN l.tipo = 'MENSUAL' AND l.periodo = ${m1} THEN 1 ELSE 0 END) AS tiene_m1,
      -- §7.7 — el último aguinaldo vencido, confirmado.
      MAX(CASE WHEN l.tipo = 'AGUINALDO' AND l.periodo = ${aguinaldo} THEN 1 ELSE 0 END) AS tiene_aguinaldo,
      MAX(
        CASE
          WHEN l.total_a_pagar_formal > 0 AND COALESCE(pagos.pago_formal, 0) = 0 THEN 1
          WHEN l.total_a_pagar_informal > 0 AND COALESCE(pagos.pago_informal, 0) = 0 THEN 1
          ELSE 0
        END
      ) AS hay_impaga,
      -- La impaga más vieja, que es la que hay que ir a cobrar primero: AAAA-MM-DD seguido de su
      -- tipo, para que el enlace del chip abra el mensual o el aguinaldo de ese mes.
      MIN(
        CASE
          WHEN l.total_a_pagar_formal > 0 AND COALESCE(pagos.pago_formal, 0) = 0
            THEN CONCAT(DATE_FORMAT(l.periodo, '%Y-%m-%d'), l.tipo)
          WHEN l.total_a_pagar_informal > 0 AND COALESCE(pagos.pago_informal, 0) = 0
            THEN CONCAT(DATE_FORMAT(l.periodo, '%Y-%m-%d'), l.tipo)
        END
      ) AS impago_clave
    FROM liquidaciones l
    LEFT JOIN (
      SELECT
        liquidacion_id,
        MAX(libro = 'FORMAL')   AS pago_formal,
        MAX(libro = 'INFORMAL') AS pago_informal
      FROM cuenta_corriente
      WHERE tipo = 'PAGO' AND liquidacion_id IS NOT NULL
        -- un pago anulado y su contra-asiento no cuentan (§4.9)
        AND reversa_de_id IS NULL
        AND id NOT IN (SELECT reversa_de_id FROM cuenta_corriente WHERE reversa_de_id IS NOT NULL)
      GROUP BY liquidacion_id
    ) pagos ON pagos.liquidacion_id = l.id
    WHERE l.estado = 'CONFIRMADA'
    GROUP BY l.empleado_id`
}

/** Nombres de los usuarios con los que está compartido cada empleado, como array JSON. */
const SQL_COMPARTIDOS = Prisma.sql`
  SELECT
    p.empleado_id,
    JSON_ARRAYAGG(COALESCE(u.nombre, u.email)) AS nombres
  FROM empleado_permisos p
  JOIN usuarios u ON u.id = p.usuario_id
  GROUP BY p.empleado_id`

/**
 * §8.3 — empleados propios y compartidos con el usuario, **con `visible = true`**, en una
 * sola página ordenados por alias. Para un administrador el contenido es el mismo que para
 * cualquier usuario: los ajenos se ven en §8.7.
 */
export async function listarEmpleadosVisibles(usuarioId: string): Promise<FilaEmpleado[]> {
  const referencia = hoy()
  const m0 = aISO(primerDiaDelMes(referencia))
  const m1 = aISO(sumarMeses(primerDiaDelMes(referencia), -1))
  const aguinaldo = aISO(ultimoAguinaldoVencido(referencia))
  const condiciones = condicionesDeEstado(m0, m1, dia(referencia), aguinaldo)

  const filas = await prisma.$queryRaw<FilaCruda[]>`
    SELECT
      e.id,
      e.alias,
      e.nombre_completo,
      e.dueno_id,
      COALESCE(d.nombre, d.email) AS dueno_nombre,
      e.activo,
      e.visible,
      e.fecha_ingreso,
      e.fecha_egreso,
      CASE WHEN e.dueno_id = ${usuarioId} THEN 'DUENO' ELSE perm.permiso END AS nivel,
      ${sqlEstado(condiciones)} AS estado,
      ${sqlPeriodoDelEstado(m0, m1, aguinaldo, condiciones)} AS periodo_estado,
      ${sqlTipoDelEstado(condiciones)} AS tipo_estado,
      comp.nombres AS compartido_con
    FROM empleados e
    JOIN usuarios d ON d.id = e.dueno_id
    LEFT JOIN empleado_permisos perm ON perm.empleado_id = e.id AND perm.usuario_id = ${usuarioId}
    LEFT JOIN (${sqlLiquidaciones(m0, m1, aguinaldo)}) liq ON liq.empleado_id = e.id
    LEFT JOIN (${SQL_COMPARTIDOS}) comp ON comp.empleado_id = e.id
    WHERE e.visible = TRUE
      AND (e.dueno_id = ${usuarioId} OR perm.usuario_id IS NOT NULL)
    ORDER BY e.alias`

  return filas.map(mapear)
}

/**
 * §8.7 — todos los empleados accesibles, estén visibles o no.
 *
 *  - usuario común: los propios y los compartidos con él, incluidos los ocultos y los dados
 *    de baja;
 *  - administrador: además, todos los empleados del sistema.
 */
export async function listarTodosLosEmpleados(
  usuarioId: string,
  esAdmin: boolean,
): Promise<FilaEmpleado[]> {
  const referencia = hoy()
  const m0 = aISO(primerDiaDelMes(referencia))
  const m1 = aISO(sumarMeses(primerDiaDelMes(referencia), -1))
  const aguinaldo = aISO(ultimoAguinaldoVencido(referencia))
  const condiciones = condicionesDeEstado(m0, m1, dia(referencia), aguinaldo)

  // Un administrador ve todo; el resto, solo lo propio y lo compartido.
  const filtro = esAdmin
    ? Prisma.sql`TRUE`
    : Prisma.sql`(e.dueno_id = ${usuarioId} OR perm.usuario_id IS NOT NULL)`

  const filas = await prisma.$queryRaw<FilaCruda[]>`
    SELECT
      e.id,
      e.alias,
      e.nombre_completo,
      e.dueno_id,
      COALESCE(d.nombre, d.email) AS dueno_nombre,
      e.activo,
      e.visible,
      e.fecha_ingreso,
      e.fecha_egreso,
      CASE
        WHEN e.dueno_id = ${usuarioId} THEN 'DUENO'
        WHEN perm.permiso IS NOT NULL THEN perm.permiso
        ELSE 'ADMIN'
      END AS nivel,
      ${sqlEstado(condiciones)} AS estado,
      ${sqlPeriodoDelEstado(m0, m1, aguinaldo, condiciones)} AS periodo_estado,
      ${sqlTipoDelEstado(condiciones)} AS tipo_estado,
      comp.nombres AS compartido_con
    FROM empleados e
    JOIN usuarios d ON d.id = e.dueno_id
    LEFT JOIN empleado_permisos perm ON perm.empleado_id = e.id AND perm.usuario_id = ${usuarioId}
    LEFT JOIN (${sqlLiquidaciones(m0, m1, aguinaldo)}) liq ON liq.empleado_id = e.id
    LEFT JOIN (${SQL_COMPARTIDOS}) comp ON comp.empleado_id = e.id
    WHERE ${filtro}
    ORDER BY e.alias`

  return filas.map(mapear)
}
