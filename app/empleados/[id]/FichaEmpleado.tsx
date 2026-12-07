'use client'

/**
 * §8.4 — ficha del empleado. La licencia se fue a `Movimientos/Licencias` (§7.11).
 */
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Badge } from '@/components/ui/badge'
import { Tabla, type Columna } from '@/components/dominio/Tabla'
import { cn } from '@/lib/utils'
import { FormularioSeries } from './FormularioSeries'
import { MovimientosEmpleado } from '@/components/dominio/MovimientosEmpleado'
import { ItemSubmenu, SubmenuSeccion } from '@/components/dominio/SubmenuSeccion'
import { FormularioDatos } from './FormularioDatos'
import { CardDeAportes, type AporteBps } from './CardDeAportes'
import { ItemDeSerie } from '@/components/dominio/ItemDeSerie'
import { Switch } from '@/components/ui/switch'
import { mesEnCursoISO, vigenteA } from '@/lib/series/vigencia'
import { PanelCompartir } from './PanelCompartir'
import {
  formatearImporte,
  formatearImporteEntero,
  todosEnteros,
} from '@/lib/format/money'
import { NOMBRES_DIAS_CORTOS, formatearPeriodo, parseFechaISO } from '@/lib/format/dates'
import { ETIQUETA_LIBRO } from '@/constants/etiquetas'
import type { ListadoDePersonal } from '@/constants/listados'
import {
  EncabezadoEmpleada,
  EstadosEmpleada,
} from '@/components/dominio/EncabezadoEmpleada'

type Salario = {
  id: string
  fechaVigencia: string
  fechaVigenciaISO: string
  salario: string
  horasSemanales: string
  valorHora: string
  origen: string
}

type ValorHoraNegro = {
  id: string
  fechaVigencia: string
  fechaVigenciaISO: string
  valor: string
  origen: string
}

type CobraBoletos = {
  id: string
  fechaVigencia: string
  fechaVigenciaISO: string
  cobraBoletos: boolean
}

type Regimen = {
  id: string
  fechaVigencia: string
  fechaVigenciaISO: string
  dias: string[]
  total: string
}

export type FichaProps = {
  empleadoId: string
  seccionInicial: string
  /** El ítem de «Salario» que llega desplegado (`?item=`), p. ej. `aportes` desde el diálogo de licencia. */
  itemInicial?: string
  soloLectura: boolean
  esDueno: boolean
  comoAdministrador: boolean
  /** De qué listado se vino, para el breadcrumb del encabezado. */
  listadoDeOrigen: ListadoDePersonal
  duenoNombre: string
  empleado: {
    alias: string
    nombreCompleto: string
    banco: string | null
    cuenta: string | null
    fechaIngreso: string
    fechaEgreso: string | null
    celular: string | null
    direccion: string | null
    cedula: string | null
    activo: boolean
    visible: boolean
  }
  salarios: Salario[]
  valoresHoraNegro: ValorHoraNegro[]
  aportesBps: AporteBps[]
  cobraBoletos: CobraBoletos[]
  regimenes: Regimen[]
  /** §4.9 — un listado por libro, con su propio saldo. Solo los que tienen movimientos. */
  librosDeCuenta: {
    libro: 'FORMAL' | 'INFORMAL'
    movimientos: {
      id: string
      fecha: string
      tipo: string
      concepto: string
      debe: string
      haber: string
      saldoAcumulado: string
      esReversa: boolean
    }[]
    saldo: string
  }[]
  /** La suma de los saldos de los dos libros. */
  saldo: string
  mesesSinLiquidar: string[]
  cuotas: { id: string; fecha: string; fechaISO: string; monto: string; estado: string }[]
  liquidaciones: {
    id: string
    periodo: string
    periodoISO: string
    tipo: string
    secuencia: number
    estado: string
    totalAPagar: string
    pago: 'SIN_PAGAR' | 'PARCIAL' | 'PAGADA'
  }[]
  totalesPorPeriodo: Record<string, string>
  permisos: { usuarioId: string; nombre: string; email: string; permiso: string }[]
}

/** Las cuatro secciones que cuelgan de «Datos», en el orden en que se muestran. */
const SUBMENU_DATOS = [
  { clave: 'datos', etiqueta: 'Generales' },
  { clave: 'salario', etiqueta: 'Salario' },
  { clave: 'regimen', etiqueta: 'Régimen' },
  { clave: 'compartido', etiqueta: 'Compartido con' },
] as const

export function FichaEmpleado(props: FichaProps) {
  const router = useRouter()
  // La sección viene de la URL: el menú son links, no pestañas con estado.
  const seccion = props.seccionInicial
  const esDeDatos = SUBMENU_DATOS.some((sub) => sub.clave === seccion)

  /**
   * Los importes que se mueven se registran en pesos enteros, así que el `,00` sobra. Pero
   * puede haber movimientos viejos con centavos —no se migraron—, y ahí conviene mostrarlos:
   * si **todos** los montos de la pestaña son enteros se ocultan los decimales, y si alguno
   * tiene centavos se muestran en todos, para que la columna se lea pareja.
   */
  const importesDeCuenta = [
    props.saldo,
    ...props.librosDeCuenta.flatMap((l) => [
      l.saldo,
      ...l.movimientos.flatMap((m) => [m.debe, m.haber, m.saldoAcumulado]),
    ]),
    ...props.cuotas.map((c) => c.monto),
  ]
  const cuentaSinCentavos = todosEnteros(importesDeCuenta)
  const importeCuenta = cuentaSinCentavos ? formatearImporteEntero : formatearImporte

  /*
    Las tablas de los dos libros son tablas distintas, y cada una reparte el ancho según lo que
    tiene adentro: un saldo de «−$ 10.000» en una la hacía más ancha que la otra, y el espacio
    que sobra se repartía en proporción al contenido. Por eso las columnas de fecha e importes
    llevan un ancho fijo, el mismo en las dos, que alcanza para «−$ 100.000» —y para
    «−$ 100.000,00» cuando hay centavos—; el concepto absorbe el resto. El `1rem` es el relleno
    horizontal de la celda.
  */
  const anchoDeImporte = cuentaSinCentavos
    ? 'w-[calc(11ch+1rem)]'
    : 'w-[calc(14ch+1rem)]'
  const anchoDeFecha = 'w-[calc(10ch+1rem)]'

  /*
    Los ítems de «Salario» se despliegan todos a la vez, pero hay un solo formulario de alta a
    la vista: al abrir el de un ítem se pliegan los demás. Los plegados siguen montados, así que
    lo que se estaba tipeando en sus formularios no se pierde.
  */
  const [itemsAbiertos, setItemsAbiertos] = useState<ReadonlySet<string>>(
    new Set(props.itemInicial ? [props.itemInicial] : []),
  )
  // Los ítems cuyo formulario de alta está abierto, a la vista o no.
  const [formulariosAbiertos, setFormulariosAbiertos] = useState<ReadonlySet<string>>(new Set())
  const conClave = (previos: ReadonlySet<string>, clave: string, presente: boolean) => {
    const nuevos = new Set(previos)
    if (presente) nuevos.add(clave)
    else nuevos.delete(clave)
    return nuevos
  }
  const itemDeSerie = (clave: string) => ({
    abierto: itemsAbiertos.has(clave),
    onAbiertoChange: (abierto: boolean) =>
      // Desplegar un ítem con su formulario abierto pliega los demás: un solo «Guardar» a la vista.
      setItemsAbiertos((previos) =>
        abierto && formulariosAbiertos.has(clave) ? new Set([clave]) : conClave(previos, clave, abierto),
      ),
  })
  const formularioDe = (clave: string) => ({
    onAbrir: () => {
      setFormulariosAbiertos((previos) => conClave(previos, clave, true))
      setItemsAbiertos(new Set([clave]))
    },
    onCerrar: () => setFormulariosAbiertos((previos) => conClave(previos, clave, false)),
  })

  const mesEnCurso = mesEnCursoISO()
  const salarioActual = vigenteA(props.salarios, mesEnCurso)
  const valorHoraActual = vigenteA(props.valoresHoraNegro, mesEnCurso)
  // Mismo criterio en los ítems de «Salario»: el `,00` sobra si ningún importe del grupo tiene centavos.
  const importeDeSalario = todosEnteros([salarioActual?.salario, salarioActual?.valorHora])
    ? formatearImporteEntero
    : formatearImporte
  const importeDeValorHora = todosEnteros([valorHoraActual?.valor])
    ? formatearImporteEntero
    : formatearImporte
  const cobraBoletosActual = vigenteA(props.cobraBoletos, mesEnCurso)

  const columnasDeSalarios: Columna<Salario>[] = [
    { clave: 'vigencia', etiqueta: 'Vigente desde', className: 'tabular', celda: (s) => s.fechaVigencia },
    { clave: 'salario', etiqueta: 'Salario', numerica: true, celda: (s) => formatearImporte(s.salario) },
    { clave: 'horas', etiqueta: 'Horas semanales', numerica: true, celda: (s) => `${s.horasSemanales} h` },
    { clave: 'valor-hora', etiqueta: 'Valor hora calculado', numerica: true, celda: (s) => formatearImporte(s.valorHora) },
    {
      clave: 'origen',
      etiqueta: 'Origen',
      className: 'text-sm text-muted-foreground',
      celda: (s) => (s.origen === 'AUMENTO_MASIVO' ? 'Aumento masivo' : 'Manual'),
    },
  ]

  const columnasDeValorHora: Columna<ValorHoraNegro>[] = [
    { clave: 'vigencia', etiqueta: 'Vigente desde', className: 'tabular', celda: (v) => v.fechaVigencia },
    { clave: 'valor', etiqueta: 'Valor', numerica: true, celda: (v) => formatearImporte(v.valor) },
    {
      clave: 'origen',
      etiqueta: 'Origen',
      className: 'text-sm text-muted-foreground',
      celda: (v) => (v.origen === 'AUMENTO_MASIVO' ? 'Aumento masivo' : 'Manual'),
    },
  ]

  const columnasDeCobraBoletos: Columna<CobraBoletos>[] = [
    { clave: 'vigencia', etiqueta: 'Vigente desde', className: 'tabular', celda: (c) => c.fechaVigencia },
    {
      clave: 'cobra',
      etiqueta: 'Cobra boletos',
      celda: (c) => (
        <Badge variant={c.cobraBoletos ? 'secondary' : 'outline'}>
          {c.cobraBoletos ? 'Sí' : 'No'}
        </Badge>
      ),
    },
  ]

  const columnasDeRegimen: Columna<Regimen>[] = [
    { clave: 'vigencia', etiqueta: 'Vigente desde', className: 'tabular', celda: (r) => r.fechaVigencia },
    // Un día por columna, en el orden de la semana.
    ...NOMBRES_DIAS_CORTOS.map((dia, i) => ({
      clave: dia,
      etiqueta: dia,
      numerica: true,
      celda: (r: Regimen) => (Number(r.dias[i]) > 0 ? r.dias[i] : '—'),
    })),
    { clave: 'total', etiqueta: 'Total', numerica: true, className: 'font-medium', celda: (r) => `${r.total} h` },
  ]

  const columnasDeCuenta: Columna<
    FichaProps['librosDeCuenta'][number]['movimientos'][number]
  >[] = [
    { clave: 'fecha', etiqueta: 'Fecha', className: cn('tabular', anchoDeFecha), celda: (m) => m.fecha },
    { clave: 'concepto', etiqueta: 'Concepto', celda: (m) => m.concepto },
    { clave: 'debe', etiqueta: 'Debe', numerica: true, className: anchoDeImporte, celda: (m) => (Number(m.debe) > 0 ? importeCuenta(m.debe) : '') },
    { clave: 'haber', etiqueta: 'Haber', numerica: true, className: anchoDeImporte, celda: (m) => (Number(m.haber) > 0 ? importeCuenta(m.haber) : '') },
    {
      clave: 'saldo',
      etiqueta: 'Saldo',
      numerica: true,
      className: anchoDeImporte,
      celda: (m) => (
        <span className={cn(Number(m.saldoAcumulado) < 0 && 'text-destructive')}>
          {importeCuenta(m.saldoAcumulado)}
        </span>
      ),
    },
  ]

  const columnasDeCuotas: Columna<FichaProps['cuotas'][number]>[] = [
    {
      clave: 'liquidacion',
      etiqueta: 'Liquidación',
      celda: (c) => `Liquidación ${formatearPeriodo(parseFechaISO(c.fechaISO))}`,
    },
    { clave: 'monto', etiqueta: 'Monto', numerica: true, celda: (c) => importeCuenta(c.monto) },
    {
      clave: 'estado',
      etiqueta: 'Estado',
      celda: (c) => (
        <Badge variant={c.estado === 'APLICADA' ? 'secondary' : 'outline'}>
          {c.estado === 'APLICADA' ? 'Aplicada' : 'Pendiente'}
        </Badge>
      ),
    },
  ]

  return (
    <div className="space-y-5">
      <EncabezadoEmpleada
        empleadoId={props.empleadoId}
        alias={props.empleado.alias}
        nombreCompleto={props.empleado.nombreCompleto}
        activa={seccion}
        listadoDeOrigen={props.listadoDeOrigen}
        estados={
          <EstadosEmpleada
            empleadoId={props.empleadoId}
            activo={props.empleado.activo}
            visible={props.empleado.visible}
          />
        }
        aviso={
          props.comoAdministrador ? (
            <p className="rounded-md border border-warn/35 bg-warn-soft px-3 py-2 text-sm text-warn-ink">
              Estás viendo una empleada de {props.duenoNombre} como administradora. Para operarla
              tenés que compartírtelo desde «Todos los empleados».
            </p>
          ) : null
        }
      />

      <div className="space-y-4">

        {/* 1 — Datos */}
        {/*
          Submenú de Datos. Se muestra en las cuatro secciones y no solo en «Generales», así
          se puede saltar entre ellas sin volver atrás; el botón de la sección actual queda
          marcado. Estas cuatro no están en el menú de arriba para no dejarlo con diez ítems.
        */}
        {esDeDatos ? (
          <SubmenuSeccion etiqueta="Datos">
            {SUBMENU_DATOS.filter((sub) => sub.clave !== 'compartido' || props.esDueno).map(
              (sub) => (
                <ItemSubmenu
                  key={sub.clave}
                  activo={seccion === sub.clave}
                  href={`/empleados/${props.empleadoId}?seccion=${sub.clave}`}
                >
                  {sub.etiqueta}
                </ItemSubmenu>
              ),
            )}
          </SubmenuSeccion>
        ) : null}

        {seccion === 'datos' ? (
          <div>
            <div className="rounded-card border bg-card px-[22px] py-5 shadow-soft">
              <FormularioDatos
                empleadoId={props.empleadoId}
                valores={props.empleado}
                soloLectura={props.soloLectura}
                esDueno={props.esDueno}
              />
            </div>
          </div>
        ) : null}

        {/* 2 — Salario */}
        {/*
          Cada ítem muestra lo que rige hoy y un caret que despliega su detalle. No es un acordeón:
          se pueden tener abiertos varios a la vez.
        */}
        {seccion === 'salario' ? (
          <div className="space-y-4">
            <ItemDeSerie
              titulo="Salario y horas semanales"
              {...itemDeSerie('salario')}
              valorActual={
                salarioActual ? (
                  <>
                    {importeDeSalario(salarioActual.salario)} por {salarioActual.horasSemanales}{' '}
                    horas semanales, con valor hora {importeDeSalario(salarioActual.valorHora)}
                  </>
                ) : (
                  'Sin salario cargado'
                )
              }
            >
              <Tabla columnas={columnasDeSalarios} filas={props.salarios} />

              {!props.soloLectura ? (
                <FormularioSeries
                  tipo="SALARIO"
                  empleadoId={props.empleadoId}
                  {...formularioDe('salario')}
                  onGuardado={() => router.refresh()}
                />
              ) : null}
            </ItemDeSerie>

            <ItemDeSerie
              titulo="Valor hora sin aportes"
              {...itemDeSerie('valor-hora')}
              descripcion="Con el que se pagan las horas extras sin descuento de BPS."
              valorActual={
                valorHoraActual ? `Valor hora ${importeDeValorHora(valorHoraActual.valor)}` : 'Sin valor cargado'
              }
            >
              <Tabla columnas={columnasDeValorHora} filas={props.valoresHoraNegro} />

              {!props.soloLectura ? (
                <FormularioSeries
                  tipo="VALOR_HORA_NEGRO"
                  empleadoId={props.empleadoId}
                  {...formularioDe('valor-hora')}
                  onGuardado={() => router.refresh()}
                />
              ) : null}
            </ItemDeSerie>

            {/*
              §6.4 — «cobra boletos» es una serie por el mismo motivo que el aporte: cambiarlo rige
              desde un mes y no hacia atrás.
            */}
            <ItemDeSerie
              titulo="Cobra boletos"
              {...itemDeSerie('boletos')}
              descripcion="Decide si la liquidación lleva la línea de boletos del mes."
              valorActual={
                cobraBoletosActual ? (
                  <Switch checked={cobraBoletosActual.cobraBoletos} disabled aria-label="Cobra boletos" aria-readonly />
                ) : (
                  'Sin registro'
                )
              }
            >
              <Tabla columnas={columnasDeCobraBoletos} filas={props.cobraBoletos} />

              {!props.soloLectura ? (
                <FormularioSeries
                  tipo="COBRA_BOLETOS"
                  empleadoId={props.empleadoId}
                  {...formularioDe('boletos')}
                  onGuardado={() => router.refresh()}
                />
              ) : null}
            </ItemDeSerie>

            <CardDeAportes
              empleadoId={props.empleadoId}
              aportesBps={props.aportesBps}
              regimenes={props.regimenes}
              soloLectura={props.soloLectura}
              abierto={itemsAbiertos.has('aportes')}
              onAbiertoChange={itemDeSerie('aportes').onAbiertoChange}
              onAbrirFormulario={formularioDe('aportes').onAbrir}
              onCerrarFormulario={formularioDe('aportes').onCerrar}
              onGuardado={() => router.refresh()}
            />
          </div>
        ) : null}

        {/* 3 — Régimen */}
        {seccion === 'regimen' ? (
          <div className="space-y-4">
          <Tabla columnas={columnasDeRegimen} filas={props.regimenes} />

          {!props.soloLectura ? (
            <FormularioSeries
              tipo="REGIMEN"
              empleadoId={props.empleadoId}
              aportesBps={props.aportesBps}
              onGuardado={() => router.refresh()}
            />
          ) : null}
          </div>
        ) : null}

        {/*
          4 — Movimientos: el índice de las cuatro cosas que se cargan de a una. Se llamaba
          «Acciones» y era solo botonera; ahora cada una lleva a su listado, donde además se
          da de alta.
        */}
        {seccion === 'movimientos' ? (
          <MovimientosEmpleado
            empleadoId={props.empleadoId}
            alias={props.empleado.alias}
            puedeEditar={!props.soloLectura}
            dadoDeBaja={!props.empleado.activo}
            // Oculta se puede volver a mostrar siempre; ocultar, solo si está de baja
            // (§8.3), que es lo que resuelve el fallback a `dadoDeBaja`.
            mostrarVisibilidad={!props.empleado.visible}
            visible={props.empleado.visible}
          />
        ) : null}

        {/* 5 — Cuenta corriente */}
        {seccion === 'cuenta' ? (
          <div className="space-y-4">
          <div className="flex flex-wrap items-baseline gap-3">
            <span className="text-sm text-muted-foreground">
              {props.librosDeCuenta.length > 1 ? 'Saldo total' : 'Saldo'}
            </span>
            <span
              className={cn(
                'text-2xl font-semibold tabular',
                Number(props.saldo) < 0 && 'text-destructive',
              )}
            >
              {importeCuenta(props.saldo)}
            </span>
            <span className="text-sm text-muted-foreground">
              {Number(props.saldo) > 0
                ? 'la empresa le debe a la empleada'
                : Number(props.saldo) < 0
                  ? 'saldo pendiente de préstamos'
                  : 'al día'}
            </span>
          </div>

          {props.mesesSinLiquidar.length > 0 ? (
            <p className="rounded-md border border-warn/35 bg-warn-soft px-3 py-2 text-sm text-warn-ink">
              El saldo puede estar incompleto: faltan confirmar las liquidaciones de{' '}
              {props.mesesSinLiquidar.slice(0, 8).join(', ')}
              {props.mesesSinLiquidar.length > 8
                ? ` y ${props.mesesSinLiquidar.length - 8} meses más`
                : ''}
              .
            </p>
          ) : null}

          {/*
            §4.9 — un listado por libro, cada uno con su saldo. Con un solo libro no se rotula
            ni se repite el saldo: sería el mismo que el de arriba.
          */}
          {props.librosDeCuenta.length === 0 ? (
            <Tabla columnas={columnasDeCuenta} filas={[]} vacio="Todavía no hay movimientos." />
          ) : (
            props.librosDeCuenta.map((l) => (
              <section key={l.libro} className="space-y-2">
                {props.librosDeCuenta.length > 1 ? (
                  <div className="flex flex-wrap items-baseline justify-between gap-3">
                    <h2 className="text-[20px]">{ETIQUETA_LIBRO[l.libro]}</h2>
                    <span className="text-sm text-muted-foreground">
                      Saldo{' '}
                      <span
                        className={cn(
                          'font-semibold tabular',
                          Number(l.saldo) < 0 && 'text-destructive',
                        )}
                      >
                        {importeCuenta(l.saldo)}
                      </span>
                    </span>
                  </div>
                ) : null}
                <Tabla
                  columnas={columnasDeCuenta}
                  filas={l.movimientos}
                  claseDeFila={(m) => (m.esReversa ? 'text-muted-foreground' : undefined)}
                  vacio="Todavía no hay movimientos."
                />
              </section>
            ))
          )}

          {props.cuotas.length > 0 ? (
            <section className="space-y-2">
              <h2 className="text-[20px]">Plan de pagos</h2>
              <Tabla columnas={columnasDeCuotas} filas={props.cuotas} />
            </section>
          ) : null}
          </div>
        ) : null}

        {/* 8 — Compartido con */}
        {props.esDueno && seccion === 'compartido' ? (
          <div>
            <PanelCompartir
              empleadoId={props.empleadoId}
              permisos={props.permisos}
              onCambio={() => router.refresh()}
            />
          </div>
        ) : null}
      </div>
    </div>
  )
}
