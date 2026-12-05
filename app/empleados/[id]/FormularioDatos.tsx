'use client'

/**
 * §8.4 punto 1 — todos los campos de §4.2, editables si el usuario tiene permiso.
 *
 * El aporte a BPS y el seguro de salud **no** están acá: son una serie con fecha de vigencia
 * (§4.4.1) y se cargan en «Datos › Salario», con el `<SelectorVigencia>` como el resto.
 */
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { CampoTexto } from '@/components/dominio/CampoMonto'
import { DialogoDeAccion } from '@/components/dominio/DialogoDeAccion'
import { SelectorFecha } from '@/components/dominio/SelectorFecha'
import { useAccion } from '@/hooks/useAccion'
import {
  actualizarEmpleado,
  darDeBajaEmpleado,
  reactivarEmpleado,
} from '@/actions/empleados'
import { aISO, hoy } from '@/lib/format/dates'

export function FormularioDatos({
  empleadoId,
  valores,
  soloLectura,
  esDueno,
}: {
  empleadoId: string
  valores: {
    alias: string
    nombreCompleto: string
    banco: string | null
    cuenta: string | null
    fechaIngreso: string
    fechaEgreso: string | null
    celular: string | null
    direccion: string | null
    cedula: string | null
    licenciaIncluyeHorasExtrasSinBps: boolean
    sinAportesGeneraSalarioVacacional: boolean
    sinAportesGeneraAguinaldo: boolean
    activo: boolean
  }
  soloLectura: boolean
  esDueno: boolean
}) {
  const router = useRouter()
  const guardado = useAccion<undefined>()
  const baja = useAccion<undefined>()

  const [datos, setDatos] = useState({
    alias: valores.alias,
    nombreCompleto: valores.nombreCompleto,
    banco: valores.banco ?? '',
    cuenta: valores.cuenta ?? '',
    fechaIngreso: valores.fechaIngreso as string | null,
    celular: valores.celular ?? '',
    direccion: valores.direccion ?? '',
    cedula: valores.cedula ?? '',
    licenciaIncluyeHorasExtrasSinBps: valores.licenciaIncluyeHorasExtrasSinBps,
    sinAportesGeneraSalarioVacacional: valores.sinAportesGeneraSalarioVacacional,
    sinAportesGeneraAguinaldo: valores.sinAportesGeneraAguinaldo,
  })

  const [dialogoBaja, setDialogoBaja] = useState(false)
  const [fechaEgreso, setFechaEgreso] = useState<string | null>(aISO(hoy()))

  function cambiar<K extends keyof typeof datos>(clave: K, valor: (typeof datos)[K]) {
    setDatos((previos) => ({ ...previos, [clave]: valor }))
  }

  function guardar() {
    guardado.ejecutar(() => actualizarEmpleado(empleadoId, datos), {
      exito: 'Datos guardados.',
      onExito: () => router.refresh(),
    })
  }

  const campos = guardado.campos
  const deshabilitado = soloLectura || guardado.enviando

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <CampoTexto
          id="alias"
          etiqueta="Alias"
          valor={datos.alias}
          onChange={(v) => cambiar('alias', v)}
          error={campos.alias}
          disabled={deshabilitado}
          maxLength={40}
          ayuda="Se usa en títulos, selectores y listados."
        />
        <CampoTexto
          id="nombre-completo"
          etiqueta="Nombre completo"
          valor={datos.nombreCompleto}
          onChange={(v) => cambiar('nombreCompleto', v)}
          error={campos.nombreCompleto}
          disabled={deshabilitado}
          maxLength={120}
        />
        <CampoTexto
          id="banco"
          etiqueta="Banco"
          valor={datos.banco}
          onChange={(v) => cambiar('banco', v)}
          error={campos.banco}
          disabled={deshabilitado}
          ayuda="Opcional."
        />
        <CampoTexto
          id="cuenta"
          etiqueta="Cuenta"
          valor={datos.cuenta}
          onChange={(v) => cambiar('cuenta', v)}
          error={campos.cuenta}
          disabled={deshabilitado}
          maxLength={32}
          ayuda="Opcional. Alfanumérica, hasta 32 caracteres. Se admite guion para cuenta-subcuenta."
        />

        <div className="space-y-1.5">
          <Label htmlFor="fecha-ingreso">Fecha de ingreso</Label>
          <SelectorFecha
            id="fecha-ingreso"
            valor={datos.fechaIngreso}
            onChange={(v) => cambiar('fechaIngreso', v)}
            maximo={aISO(hoy())}
            disabled={deshabilitado}
            aria-label="Fecha de ingreso"
          />
          {campos.fechaIngreso ? (
            <p className="text-sm text-destructive">{campos.fechaIngreso}</p>
          ) : null}
        </div>

        <CampoTexto
          id="cedula"
          etiqueta="Cédula"
          valor={datos.cedula}
          onChange={(v) => cambiar('cedula', v)}
          error={campos.cedula}
          disabled={deshabilitado}
          ayuda="Opcional. Se valida el dígito verificador."
        />
        <CampoTexto
          id="celular"
          etiqueta="Celular"
          valor={datos.celular}
          onChange={(v) => cambiar('celular', v)}
          error={campos.celular}
          disabled={deshabilitado}
        />
        <CampoTexto
          id="direccion"
          etiqueta="Dirección"
          valor={datos.direccion}
          onChange={(v) => cambiar('direccion', v)}
          error={campos.direccion}
          disabled={deshabilitado}
        />

        {/* §4.2, §7.11 — a elección por empleado: las horas extras sin BPS pagan también los días de licencia. */}
        <div className="flex items-start justify-between gap-3 rounded-md border p-3 sm:col-span-2">
          <div>
            <Label htmlFor="licencia-sin-bps">Horas extras sin BPS en la licencia</Label>
            <p className="text-sm text-muted-foreground">
              Si están activadas, el jornal de licencia y el salario vacacional suman también el
              promedio de las horas extras sin BPS, en la tabla informal.
            </p>
          </div>
          <Switch
            id="licencia-sin-bps"
            checked={datos.licenciaIncluyeHorasExtrasSinBps}
            onCheckedChange={(v) => cambiar('licenciaIncluyeHorasExtrasSinBps', v)}
            disabled={deshabilitado}
          />
        </div>

        {/* §7.11, §7.13 — a elección por empleado: quien no aporta cobra igual el salario vacacional, en la tabla informal. */}
        <div className="flex items-start justify-between gap-3 rounded-md border p-3 sm:col-span-2">
          <div>
            <Label htmlFor="sin-aportes-vacacional">Salario vacacional sin aportes</Label>
            <p className="text-sm text-muted-foreground">
              Si no aporta al BPS en el mes de la licencia, se le paga igual el salario vacacional,
              en la tabla informal y sin descuentos. Apagado, la licencia descuenta sus días y no
              genera salario vacacional.
            </p>
          </div>
          <Switch
            id="sin-aportes-vacacional"
            checked={datos.sinAportesGeneraSalarioVacacional}
            onCheckedChange={(v) => cambiar('sinAportesGeneraSalarioVacacional', v)}
            disabled={deshabilitado}
          />
        </div>

        {/* §4.2, §7.7 — a elección por empleado: el trabajo pagado sin aportes también genera aguinaldo, en la tabla informal. */}
        <div className="flex items-start justify-between gap-3 rounded-md border p-3 sm:col-span-2">
          <div>
            <Label htmlFor="sin-aportes-aguinaldo">Aguinaldo sin aportes</Label>
            <p className="text-sm text-muted-foreground">
              Si está activado, las horas extras sin BPS —y el sueldo de los meses en que no
              aporta— generan aguinaldo en la tabla informal, sin descuentos ni prima por
              presentismo. Apagado, el aguinaldo solo lleva la parte con aportes.
            </p>
          </div>
          <Switch
            id="sin-aportes-aguinaldo"
            checked={datos.sinAportesGeneraAguinaldo}
            onCheckedChange={(v) => cambiar('sinAportesGeneraAguinaldo', v)}
            disabled={deshabilitado}
          />
        </div>
      </div>

      {!soloLectura ? (
        <div className="flex flex-wrap gap-2">
          <Button onClick={guardar} disabled={guardado.enviando}>
            {guardado.enviando ? 'Guardando…' : 'Guardar cambios'}
          </Button>

          {esDueno ? (
            valores.activo ? (
              <Button variant="outline" onClick={() => setDialogoBaja(true)}>
                Dar de baja
              </Button>
            ) : (
              <Button
                variant="outline"
                onClick={() =>
                  baja.ejecutar(() => reactivarEmpleado(empleadoId), {
                    onExito: () => router.refresh(),
                  })
                }
                disabled={baja.enviando}
              >
                Reactivar
              </Button>
            )
          ) : null}
        </div>
      ) : null}

      {/* La baja cierra el vínculo laboral: el acento va en «Cancelar». */}
      <DialogoDeAccion
        abierto={dialogoBaja}
        onCerrar={() => setDialogoBaja(false)}
        titulo={`Dar de baja a ${valores.alias}`}
        descripcion="No se borra nada. La empleada sigue apareciendo en el listado con su estado hasta que lo ocultes, y queda excluido del aumento masivo de sueldos."
        etiquetaConfirmar="Dar de baja"
        onConfirmar={() =>
          baja.ejecutar(() => darDeBajaEmpleado({ empleadoId, fechaEgreso }), {
            onExito: () => {
              setDialogoBaja(false)
              router.refresh()
            },
          })
        }
        enviando={baja.enviando}
        peligrosa
      >
        <div className="space-y-1.5">
          <Label htmlFor="fecha-egreso">Fecha de egreso</Label>
          <SelectorFecha
            id="fecha-egreso"
            valor={fechaEgreso}
            onChange={setFechaEgreso}
            minimo={valores.fechaIngreso}
            disabled={baja.enviando}
            aria-label="Fecha de egreso"
          />
          {baja.campos.fechaEgreso ? (
            <p className="text-sm text-destructive">{baja.campos.fechaEgreso}</p>
          ) : null}
        </div>
      </DialogoDeAccion>
    </div>
  )
}
