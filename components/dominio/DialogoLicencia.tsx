'use client'

/**
 * §7.11 — registrar una licencia.
 *
 * Muestra en vivo los días hábiles con su desglose (§4.15.3), el saldo de días antes y
 * después, y el salario vacacional que se va a generar con su cálculo a la vista.
 */
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { SelectorFecha } from './SelectorFecha'
import { DialogoDeAccion } from './DialogoDeAccion'
import type { DialogoNovedadProps } from './DialogoPagoAdicional'
import { useAccion } from '@/hooks/useAccion'
import { previsualizarLicencia, proponerFechaHasta, registrarLicencia } from '@/actions/licencias'
import { MINIMO_DIAS_FRACCIONADA, type ResumenDeLicencia } from '@/lib/calculo/licenciaResumen'
import { aISO, formatearFecha, hoy, parseFechaISO } from '@/lib/format/dates'
import {
  formatearDias,
  formatearDiasHabiles,
  formatearImporte,
  formatearNumero,
} from '@/lib/format/money'

/**
 * El cuerpo se monta solo mientras el diálogo está abierto: así el formulario arranca limpio
 * en cada apertura, sin un efecto que lo resetee.
 */
export function DialogoLicencia(props: DialogoNovedadProps) {
  return props.abierto ? <Cuerpo {...props} /> : null
}

function Aviso({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-md border border-warn/35 bg-warn-soft px-3 py-2 text-warn-ink">
      {children}
    </p>
  )
}

function Cuerpo({ onCerrar, empleadoId, alias, vinculo }: DialogoNovedadProps) {
  const router = useRouter()
  const { ejecutar, enviando, campos } = useAccion<{ licenciaId: string }>()

  const [desde, setDesde] = useState<string | null>(aISO(hoy()))
  const [hasta, setHasta] = useState<string | null>(aISO(hoy()))
  const [cantidad, setCantidad] = useState('')
  const [nota, setNota] = useState('')
  const [previa, setPrevia] = useState<ResumenDeLicencia | null>(null)
  const [errorPrevia, setErrorPrevia] = useState<string | null>(null)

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

  /** §4.15.3 — la cantidad de días propone la fecha hasta, contando desde la fecha desde. */
  async function cambiarCantidad(texto: string) {
    setCantidad(texto)
    const n = Number(texto)
    if (!desde || !Number.isInteger(n) || n < 1) return
    const r = await proponerFechaHasta(empleadoId, desde, n)
    if (r.ok) setHasta(r.datos.fechaHasta)
  }

  const saldoQuedaNegativo = previa ? Number(previa.saldoDespues) < 0 : false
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
        */}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="licencia-desde">Desde</Label>
            <SelectorFecha
              id="licencia-desde"
              valor={desde}
              onChange={(f) => {
                setDesde(f)
                setCantidad('')
              }}
              minimo={vinculo.fechaIngreso}
              maximo={vinculo.fechaEgreso}
              disabled={enviando}
              aria-label="Primer día de la licencia"
            />
            {campos.fechaDesde ? (
              <p className="text-sm text-destructive">{campos.fechaDesde}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="licencia-hasta">Hasta</Label>
            <SelectorFecha
              id="licencia-hasta"
              valor={hasta}
              onChange={(f) => {
                setHasta(f)
                setCantidad('')
              }}
              minimo={desde ?? vinculo.fechaIngreso}
              maximo={vinculo.fechaEgreso}
              disabled={enviando}
              aria-label="Último día de la licencia"
            />
            {campos.fechaHasta ? (
              <p className="text-sm text-destructive">{campos.fechaHasta}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="licencia-dias">O cantidad de días</Label>
            <Input
              id="licencia-dias"
              inputMode="numeric"
              value={cantidad}
              onChange={(e) => void cambiarCantidad(e.target.value)}
              disabled={enviando}
              placeholder="20"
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
              Saldo de licencia: {formatearDias(previa.saldoAntes)} →{' '}
              <span className={saldoQuedaNegativo ? 'font-medium text-destructive' : 'font-medium'}>
                {formatearDias(previa.saldoDespues)}
              </span>
            </p>

            {saldoQuedaNegativo ? (
              <Aviso>El saldo de licencia queda en −{Math.abs(Number(previa.saldoDespues))} días. Se puede guardar igual.</Aviso>
            ) : null}

            {/* §4.15.5 — de qué año son los días, y qué horas extras promedio trae cada año. */}
            <div className="border-t pt-3">
              <p className="font-medium">Días por año de origen</p>
              <ul className="mt-1 text-muted-foreground">
                {previa.tramos.map((t) => (
                  <li key={t.anioOrigen}>
                    {t.anioOrigen}: {formatearDias(t.dias)}
                    {t.adelantado ? ' (licencia adelantada)' : ''}
                    {Number(t.horasMensuales) > 0
                      ? ` — promedio ${formatearNumero(t.horasMensuales)} h extras por mes`
                      : ''}
                    {previa.incluirHorasSinBps && Number(t.horasMensualesSinBps) > 0
                      ? ` + ${formatearNumero(t.horasMensualesSinBps)} h sin BPS`
                      : ''}
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-muted-foreground">
                Las horas extras sin BPS {previa.incluirHorasSinBps ? 'están incluidas' : 'no están incluidas'}{' '}
                en la licencia ({' '}
                <Link className="underline" href={`/empleados/${empleadoId}?seccion=datos`}>
                  cambiarlo en los datos del empleado
                </Link>
                ).
              </p>
            </div>

            <div className="border-t pt-3">
              {v ? (
                <>
                  <p className="font-medium">
                    {previa.aportaBps
                      ? `Salario vacacional: ${formatearImporte(v.totalFormal)}${
                          Number(v.totalInformal) > 0
                            ? ` + ${formatearImporte(v.totalInformal)} informal`
                            : ''
                        }`
                      : `Salario vacacional (informal): ${formatearImporte(v.totalInformal)}`}
                  </p>
                  {!previa.aportaBps ? (
                    <p className="text-muted-foreground">
                      En el mes de inicio la empleada no aporta al BPS, pero tiene encendido el
                      salario vacacional sin aportes ({' '}
                      <Link className="underline" href={`/empleados/${empleadoId}?seccion=datos`}>
                        cambiarlo en los datos del empleado
                      </Link>
                      ).
                    </p>
                  ) : null}
                  <ul className="mt-1 space-y-1 text-muted-foreground">
                    {v.renglones.map((r) => (
                      <li key={`${r.anioOrigen}-${r.desde}`}>
                        {r.anioOrigen}: jornal {formatearImporte(r.jornalSalario)}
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
                  </ul>
                  <p className="mt-1 text-muted-foreground">
                    Sin descuentos: el salario vacacional ya se calcula sobre el jornal líquido.
                  </p>
                </>
              ) : (
                <p className="text-muted-foreground">
                  En el mes de inicio la empleada no aporta al BPS: la licencia descuenta sus días
                  pero no genera salario vacacional (
                  <Link className="underline" href={`/empleados/${empleadoId}?seccion=datos`}>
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
