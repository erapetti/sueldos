'use client'

/**
 * §7.11 — registrar una licencia.
 *
 * Muestra en vivo los días hábiles con su desglose (§4.15.3), el saldo de días antes y
 * después, y el salario vacacional que se va a generar con su cálculo a la vista.
 */
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { SelectorFecha } from './SelectorFecha'
import { DialogoDeAccion } from './DialogoDeAccion'
import type { DialogoNovedadProps } from './DialogoPagoAdicional'
import { useAccion } from '@/hooks/useAccion'
import { cn } from '@/lib/utils'
import { previsualizarLicencia, proponerFechaHasta, registrarLicencia } from '@/actions/licencias'
import { MINIMO_DIAS_FRACCIONADA, type ResumenDeLicencia } from '@/lib/calculo/licenciaResumen'
import { aISO, formatearFecha, hoy, parseFechaISO } from '@/lib/format/dates'
import {
  formatearDias,
  formatearDiasDeLicencia,
  formatearDiasHabiles,
  formatearImporte,
  formatearNumero,
} from '@/lib/format/money'

/**
 * Las tres celdas de Desde / Hasta / Cantidad: en pantalla ancha cada una ocupa las tres filas
 * de la grilla y las toma con `subgrid` (ver el comentario de la grilla); en angosta se apilan.
 * Los espacios entre rótulo, campo y error van como márgenes y no como `gap`, para que la fila
 * del error no deje un hueco cuando está vacía.
 */
const COLUMNA = 'space-y-1.5 sm:row-span-3 sm:grid sm:grid-rows-subgrid sm:space-y-0'
const ROTULO = 'sm:mb-1.5 sm:self-end'
const ERROR = 'sm:mt-1.5'

/**
 * El cuerpo se monta solo mientras el diálogo está abierto: así el formulario arranca limpio
 * en cada apertura, sin un efecto que lo resetee.
 */
/** §7.7, §7.11 — los switches del pago sin aportes se cambian en el ítem de aportes de «Salario». */
const ENLACE_APORTES = (empleadoId: string) => `/empleados/${empleadoId}?seccion=salario&item=aportes`

export function DialogoLicencia(props: DialogoNovedadProps & { saldoDias: string }) {
  return props.abierto ? <Cuerpo {...props} /> : null
}

function Aviso({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-md border border-warn/35 bg-warn-soft px-3 py-2 text-warn-ink">
      {children}
    </p>
  )
}

function Cuerpo({
  onCerrar,
  empleadoId,
  alias,
  vinculo,
  saldoDias,
}: DialogoNovedadProps & { saldoDias: string }) {
  const router = useRouter()
  const { ejecutar, enviando, campos } = useAccion<{ licenciaId: string }>()

  /**
   * Se abre con la licencia que gasta todo el saldo (redondeado hacia arriba, como se muestra):
   * desde hoy, esa cantidad de días hábiles y la fecha hasta que les corresponde. Sin saldo a
   * favor arranca de hoy a hoy y la cantidad sale de las fechas.
   */
  const diasIniciales = Math.max(0, Math.ceil(Number(saldoDias)) || 0)

  const [desde, setDesde] = useState<string | null>(aISO(hoy()))
  const [hasta, setHasta] = useState<string | null>(diasIniciales > 0 ? null : aISO(hoy()))
  /** Lo que se tipeó en «cantidad de días»; `null` si la cantidad sale de las fechas. */
  const [escrita, setEscrita] = useState<string | null>(
    diasIniciales > 0 ? String(diasIniciales) : null,
  )
  const [nota, setNota] = useState('')
  const [previa, setPrevia] = useState<ResumenDeLicencia | null>(null)
  const [errorPrevia, setErrorPrevia] = useState<string | null>(null)
  /** Cuenta las propuestas de fecha hasta: solo vale la última, aunque lleguen desordenadas. */
  const propuesta = useRef(0)

  // La cantidad es la que se tipeó o, si se tocaron las fechas, los días hábiles del período.
  const cantidad = escrita ?? (previa ? String(Number(previa.diasHabiles)) : '')

  // El cálculo se hace en el servidor porque depende de los feriados, de las series y de las
  // horas extras de años anteriores. El setState va en el callback, no en el cuerpo del efecto.
  useEffect(() => {
    if (!desde || !hasta) return

    let vigente = true
    previsualizarLicencia(empleadoId, desde, hasta).then((r) => {
      if (!vigente) return
      if (r.ok) {
        setPrevia(r.datos)
        setErrorPrevia(null)
      } else {
        setPrevia(null)
        setErrorPrevia(r.error)
      }
    })
    return () => {
      vigente = false
    }
  }, [desde, hasta, empleadoId])

  // La fecha hasta inicial: la de `diasIniciales` días hábiles contados desde hoy.
  useEffect(() => {
    if (diasIniciales < 1) return
    const mia = ++propuesta.current
    const inicio = aISO(hoy())
    proponerFechaHasta(empleadoId, inicio, diasIniciales).then((r) => {
      if (mia !== propuesta.current) return
      setHasta(r.ok ? r.datos.fechaHasta : inicio)
    })
  }, [empleadoId, diasIniciales])

  /** §4.15.3 — la cantidad de días fija la fecha hasta, contando desde la fecha desde. */
  async function proponerHasta(inicio: string, n: number) {
    const mia = ++propuesta.current
    const r = await proponerFechaHasta(empleadoId, inicio, n)
    if (r.ok && mia === propuesta.current) setHasta(r.datos.fechaHasta)
  }

  function cambiarCantidad(texto: string) {
    setEscrita(texto)
    const n = Number(texto)
    if (desde && Number.isInteger(n) && n >= 1) void proponerHasta(desde, n)
  }

  /** Cambiar el inicio corre el fin, manteniendo la cantidad de días. */
  function cambiarDesde(f: string | null) {
    setDesde(f)
    if (!f) return
    const n = Number(cantidad)
    if (Number.isInteger(n) && n >= 1) {
      setEscrita(String(n))
      void proponerHasta(f, n)
    } else {
      propuesta.current += 1
      setEscrita(null)
      setHasta(f)
    }
  }

  /** Cambiar el fin recalcula la cantidad: sale de los días hábiles del período. */
  function cambiarHasta(f: string | null) {
    propuesta.current += 1
    setHasta(f)
    setEscrita(null)
  }

  const saldoQuedaNegativo = previa ? Math.ceil(Number(previa.saldoDespues)) < 0 : false
  const v = previa?.vacacional ?? null

  function guardar() {
    ejecutar(() => registrarLicencia({ empleadoId, fechaDesde: desde, fechaHasta: hasta, nota }), {
      onExito: () => {
        onCerrar()
        router.refresh()
      },
    })
  }

  return (
    <DialogoDeAccion
      abierto
      onCerrar={onCerrar}
      titulo="Registrar licencia"
      descripcion={`${alias} — los días de licencia no descuentan sueldo, pero sí boletos.`}
      etiquetaConfirmar="Registrar licencia"
      etiquetaEnviando="Guardando…"
      onConfirmar={guardar}
      enviando={enviando}
      confirmarDeshabilitado={!previa}
      amplio
    >
      <div className="space-y-4">
        {/*
          §4.15.2 — las dos puntas van adentro del vínculo: no se goza licencia antes de entrar
          ni después del cese. Con el egreso cargado el calendario no ofrece esos días, y si se
          fuerzan el servidor los rechaza.

          En pantalla ancha cada campo es una columna de una grilla de tres filas —rótulo,
          campo y error— que las tres columnas comparten con `subgrid`. Así, si «Cantidad de
          días hábiles» ocupa dos renglones, la fila de los rótulos crece para las tres y los
          campos siguen alineados. Los rótulos van abajo de su celda, pegados a su campo.
        */}
        <div className="grid gap-3 sm:grid-cols-3 sm:grid-rows-[auto_auto_auto] sm:gap-y-0">
          <div className={COLUMNA}>
            <Label className={ROTULO} htmlFor="licencia-desde">Desde</Label>
            <SelectorFecha
              id="licencia-desde"
              valor={desde}
              onChange={cambiarDesde}
              minimo={vinculo.fechaIngreso}
              maximo={vinculo.fechaEgreso}
              disabled={enviando}
              aria-label="Primer día de la licencia"
            />
            {campos.fechaDesde ? (
              <p className={cn(ERROR, 'text-sm text-destructive')}>{campos.fechaDesde}</p>
            ) : null}
          </div>

          <div className={COLUMNA}>
            <Label className={ROTULO} htmlFor="licencia-hasta">Hasta</Label>
            <SelectorFecha
              id="licencia-hasta"
              valor={hasta}
              onChange={cambiarHasta}
              minimo={desde ?? vinculo.fechaIngreso}
              maximo={vinculo.fechaEgreso}
              disabled={enviando}
              aria-label="Último día de la licencia"
            />
            {campos.fechaHasta ? (
              <p className={cn(ERROR, 'text-sm text-destructive')}>{campos.fechaHasta}</p>
            ) : null}
          </div>

          <div className={COLUMNA}>
            <Label className={ROTULO} htmlFor="licencia-dias">Cantidad de días hábiles</Label>
            <Input
              id="licencia-dias"
              inputMode="numeric"
              value={cantidad}
              onChange={(e) => cambiarCantidad(e.target.value)}
              disabled={enviando}
            />
          </div>
        </div>

        {errorPrevia ? (
          <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            {errorPrevia}
          </p>
        ) : null}

        {previa ? (
          <div className="space-y-3 rounded-md border p-3 text-sm">
            <p>
              <span className="font-medium">{previa.diasCorridos} días corridos</span>
              {' − '}
              {previa.domingos} domingos {' − '} {previa.feriados} feriados {' = '}
              <span className="font-medium">{formatearDiasHabiles(previa.diasHabiles)}</span>
            </p>

            {previa.comienzaEnDescanso ? (
              <Aviso>
                La licencia no puede comenzar en el día de descanso semanal. Se puede guardar igual.
              </Aviso>
            ) : null}
            {previa.fraccionamientoCorto ? (
              <Aviso>
                La licencia se puede fraccionar en períodos de al menos {MINIMO_DIAS_FRACCIONADA} días;
                este tiene {previa.diasHabiles}.
              </Aviso>
            ) : null}

            <p className="text-muted-foreground">
              Saldo de licencia: {formatearDiasDeLicencia(previa.saldoAntes)} →{' '}
              <span className={saldoQuedaNegativo ? 'font-medium text-destructive' : 'font-medium'}>
                {formatearDiasDeLicencia(previa.saldoDespues)}
              </span>
            </p>

            {saldoQuedaNegativo ? (
              <Aviso>El saldo de licencia queda en {formatearDiasDeLicencia(previa.saldoDespues)}. Se puede guardar igual.</Aviso>
            ) : null}

            {/* §4.15.5 — de qué año son los días, y qué horas extras promedio trae cada año. */}
            <div className="border-t pt-3">
              <p className="font-medium">Días por año de origen</p>
              <ul className="mt-1 text-muted-foreground">
                {previa.tramos.map((t) => (
                  <li key={t.anioOrigen}>
                    {t.anioOrigen}: {formatearDiasDeLicencia(t.dias)}
                    {t.adelantado ? ' (licencia adelantada)' : ''}
                    {Number(t.horasMensuales) > 0
                      ? ` — promedio ${formatearNumero(t.horasMensuales)} h extras por mes`
                      : ''}
                    {t.horasSinBpsIncluidas && Number(t.horasMensualesSinBps) > 0
                      ? ` + ${formatearNumero(t.horasMensualesSinBps)} h sin BPS`
                      : ''}
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-muted-foreground">
                Las horas extras sin BPS {previa.incluirHorasSinBps ? 'están incluidas' : 'no están incluidas'}{' '}
                en la licencia, según el valor vigente cuando se hicieron esas horas ({' '}
                <Link className="underline" href={ENLACE_APORTES(empleadoId)}>
                  cambiarlo en los datos del empleado
                </Link>
                ).
              </p>
            </div>

            <div className="border-t pt-3">
              {v ? (
                <>
                  <p className="font-medium">
                    {Number(v.totalFormal) > 0
                      ? `Salario vacacional: ${formatearImporte(v.totalFormal)}${
                          Number(v.totalInformal) > 0
                            ? ` + ${formatearImporte(v.totalInformal)} informal`
                            : ''
                        }`
                      : `Salario vacacional (informal): ${formatearImporte(v.totalInformal)}`}
                  </p>
                  {v.renglones.some((r) => r.tabla === 'INFORMAL') ? (
                    <p className="text-muted-foreground">
                      En parte de la licencia la empleada no aporta al BPS, pero tiene encendido el
                      salario vacacional sin aportes ({' '}
                      <Link className="underline" href={ENLACE_APORTES(empleadoId)}>
                        cambiarlo en los datos del empleado
                      </Link>
                      ).
                    </p>
                  ) : null}
                  {previa.sinVacacional.length > 0 ? (
                    <p className="text-muted-foreground">
                      No generan salario vacacional los días{' '}
                      {previa.sinVacacional
                        .map((t) => `del ${formatearFecha(parseFechaISO(t.desde))} al ${formatearFecha(parseFechaISO(t.hasta))}`)
                        .join(' y ')}
                      : no aporta al BPS en ese período ({' '}
                      <Link className="underline" href={ENLACE_APORTES(empleadoId)}>
                        activarlo en los datos del empleado
                      </Link>
                      ).
                    </p>
                  ) : null}
                  <ul className="mt-1 space-y-1 text-muted-foreground">
                    {v.renglones.map((r) => (
                      <li key={`${r.anioOrigen}-${r.desde}`}>
                        {r.anioOrigen}
                        {r.tabla === 'INFORMAL' && v.renglones.some((x) => x.tabla === 'FORMAL') ? ' (informal)' : ''}: jornal{' '}
                        {formatearImporte(r.jornalSalario)}
                        {Number(r.jornalHorasExtras) > 0
                          ? ` + ${formatearImporte(r.jornalHorasExtras)} de horas extras`
                          : ''}{' '}
                        × {formatearDias(r.dias)} = {formatearImporte(r.bruto)}
                        {r.descuentos.length > 0
                          ? `, menos ${r.descuentos
                              .map((d) => `${d.concepto} ${formatearImporte(d.importe)}`)
                              .join(', ')}`
                          : ''}{' '}
                        → <span className="font-medium text-foreground">{formatearImporte(r.liquido)}</span>
                        {r.desde !== r.hasta && v.renglones.filter((x) => x.anioOrigen === r.anioOrigen).length > 1
                          ? ` (del ${formatearFecha(parseFechaISO(r.desde))} al ${formatearFecha(parseFechaISO(r.hasta))})`
                          : ''}
                      </li>
                    ))}
                    {v.sinBps.map((r) => (
                      <li key={`sin-${r.anioOrigen}-${r.desde}`}>
                        Horas extras sin BPS {r.anioOrigen}: {formatearImporte(r.jornal)} ×{' '}
                        {formatearDias(r.dias)} ={' '}
                        <span className="font-medium text-foreground">{formatearImporte(r.importe)}</span>
                      </li>
                    ))}
                    {v.complementarios.map((c) => (
                      <li key={`comp-${c.tabla}`}>
                        Complementario (convenio 19/04/2016){c.tabla === 'INFORMAL' && v.complementarios.length > 1 ? ' informal' : ''}:{' '}
                        {formatearNumero(c.porcentaje)} % de {formatearImporte(c.base)} ={' '}
                        <span className="font-medium text-foreground">{formatearImporte(c.importe)}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-muted-foreground">
                    Sin descuentos: el salario vacacional ya se calcula sobre el jornal líquido.
                  </p>
                </>
              ) : (
                <p className="text-muted-foreground">
                  La empleada no aporta al BPS en este período: la licencia descuenta sus días
                  pero no genera salario vacacional (
                  <Link className="underline" href={ENLACE_APORTES(empleadoId)}>
                    activarlo en los datos del empleado
                  </Link>
                  ).
                </p>
              )}
            </div>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor="licencia-nota">Nota</Label>
          <Textarea
            id="licencia-nota"
            value={nota}
            onChange={(e) => setNota(e.target.value)}
            disabled={enviando}
            rows={2}
            maxLength={500}
          />
        </div>
      </div>
    </DialogoDeAccion>
  )
}
