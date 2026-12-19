'use client'

/**
 * §4.3, §4.3.1, §4.4, §4.4.1 y §5.3 — alta de un nuevo registro de serie, siempre con el
 * `<SelectorVigencia>`.
 */
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { SelectorVigencia, vigenciaPorDefecto } from '@/components/dominio/SelectorVigencia'
import { CampoMonto } from '@/components/dominio/CampoMonto'
import { useAccion } from '@/hooks/useAccion'
import {
  registrarAporteBps,
  registrarCobraBoletos,
  registrarRegimen,
  registrarSalario,
  registrarValorHoraNegro,
} from '@/actions/series'
import { SEGUROS_SALUD } from '@/constants/segurosSalud'
import { NOMBRES_DIAS_CORTOS } from '@/lib/format/dates'
import { vigenteA } from '@/lib/series/vigencia'

type Tipo = 'SALARIO' | 'VALOR_HORA_NEGRO' | 'APORTE_BPS' | 'COBRA_BOLETOS' | 'REGIMEN'

const TITULOS: Record<Tipo, string> = {
  SALARIO: 'Nuevo salario',
  VALOR_HORA_NEGRO: 'Nuevo valor hora sin aportes',
  APORTE_BPS: 'Nuevo registro de aportes y pagos sin aportes',
  COBRA_BOLETOS: 'Nuevo «cobra boletos»',
  REGIMEN: 'Nuevo régimen horario',
}

const SIN_SEGURO = 'ninguno'

/** Lo que las dos series que se condicionan necesitan de la otra, resuelto por vigencia. */
type VigenciaDeRegimen = { fechaVigenciaISO: string; total: string }
export type VigenciaDeAporte = {
  fechaVigenciaISO: string
  aportaBps: boolean
  seguroSalud: string | null
  licenciaIncluyeHorasExtrasSinBps: boolean
  sinAportesGeneraVacacional: boolean
  sinAportesComplementoVacacional: boolean
  sinAportesGeneraAguinaldo: boolean
  aguinaldoIncluyeHorasExtrasSinBps: boolean
}

/** Un switch del registro de aportes, con lo que decide. */
function SwitchDeRegistro({
  id,
  etiqueta,
  ayuda,
  checked,
  onChange,
  disabled,
}: {
  id: string
  etiqueta: string
  ayuda: string
  checked: boolean
  onChange: (v: boolean) => void
  disabled: boolean
}) {
  return (
    <div className="flex items-start justify-between gap-3 p-3">
      <div>
        <Label htmlFor={id}>{etiqueta}</Label>
        <p className="text-sm text-muted-foreground">{ayuda}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </div>
  )
}

/** Switches que dependen unos de otros, en una sola caja para que se lean como un grupo. */
function CajaDeSwitches({ children }: { children: React.ReactNode }) {
  return <div className="divide-y rounded-md border">{children}</div>
}

export function FormularioSeries({
  tipo,
  empleadoId,
  regimenes = [],
  aportesBps = [],
  onAbrir,
  onCerrar,
  onGuardado,
}: {
  tipo: Tipo
  empleadoId: string
  /** Solo las usan `APORTE_BPS` y `REGIMEN`, que son las dos series que se condicionan. */
  regimenes?: readonly VigenciaDeRegimen[]
  aportesBps?: readonly VigenciaDeAporte[]
  /** Se llama al abrir el formulario: la ficha pliega los otros ítems para dejar uno solo a la vista. */
  onAbrir?: () => void
  /** Se llama al cerrarlo, por «Cancelar» o porque se guardó. */
  onCerrar?: () => void
  onGuardado: () => void
}) {
  const { ejecutar, enviando, campos } = useAccion<undefined>()

  const [abierto, setAbierto] = useState(false)
  const cerrar = () => {
    setAbierto(false)
    onCerrar?.()
  }
  const [fechaVigencia, setFechaVigencia] = useState(vigenciaPorDefecto())
  const [reemplazar, setReemplazar] = useState(false)

  const [salario, setSalario] = useState('')
  const [horasSemanales, setHorasSemanales] = useState('')
  const [valor, setValor] = useState('')
  /*
    El registro de aportes arranca precargado con lo vigente, porque se agrega un cambio y no un
    registro desde cero: cambiar solo el aguinaldo no debería obligar a releer el resto.
  */
  const vigenteAlAbrir = vigenteA(aportesBps, vigenciaPorDefecto())
  const [aportaBps, setAportaBps] = useState(vigenteAlAbrir?.aportaBps ?? true)
  const [cobraBoletos, setCobraBoletos] = useState(true)
  const [seguroSalud, setSeguroSalud] = useState(vigenteAlAbrir?.seguroSalud ?? SIN_SEGURO)
  const [horasSinBps, setHorasSinBps] = useState(vigenteAlAbrir?.licenciaIncluyeHorasExtrasSinBps ?? false)
  const [vacacionalSinAportes, setVacacionalSinAportes] = useState(
    vigenteAlAbrir && !vigenteAlAbrir.aportaBps ? vigenteAlAbrir.sinAportesGeneraVacacional : false,
  )
  // El complemento no se fuerza con aporte (decide el 15 % de las horas sin BPS): arranca en lo vigente.
  const [complementoSinAportes, setComplementoSinAportes] = useState(
    vigenteAlAbrir?.sinAportesComplementoVacacional ?? false,
  )
  const [aguinaldoSinAportes, setAguinaldoSinAportes] = useState(
    vigenteAlAbrir && !vigenteAlAbrir.aportaBps ? vigenteAlAbrir.sinAportesGeneraAguinaldo : false,
  )
  const [horasAguinaldo, setHorasAguinaldo] = useState(
    vigenteAlAbrir?.aguinaldoIncluyeHorasExtrasSinBps ?? false,
  )
  const [dias, setDias] = useState<string[]>(['', '', '', '', '', '', ''])

  const sumaRegimen = dias.reduce((a, d) => a + Number(d || 0), 0)

  /**
   * **Aportar al BPS exige un régimen con horas.** Con el régimen vigente a esa fecha en cero
   * el interruptor se muestra apagado y deshabilitado —la mecánica del §1.7.4—, para que se
   * lea el efecto; al cargarle un régimen con horas se habilita solo.
   *
   * Es una ayuda de la pantalla y se resuelve al mes de la vigencia elegida. El control está
   * en `actions/series.ts`, que además mira los meses siguientes: apagar el aporte desde el
   * mes que viene no habilita un régimen vacío este mes (§1.7.3).
   */
  const regimenVigente = vigenteA(regimenes, fechaVigencia)
  const sinRegimen = regimenVigente !== null && Number(regimenVigente.total) === 0

  const aporteVigente = vigenteA(aportesBps, fechaVigencia)
  const sumaEnCero = sumaRegimen === 0
  const regimenChocaConElAporte = sumaEnCero && (aporteVigente?.aportaBps ?? false)

  const aportaBpsEfectivo = sinRegimen ? false : aportaBps

  /*
    §7.7, §7.11 — con aporte, vacacional y aguinaldo rigen siempre: se muestran encendidos y
    fijos. Sin aporte hay que encenderlos a propósito. El complemento depende del vacacional (es
    un porcentaje de él): mientras el vacacional esté apagado, se muestra apagado y deshabilitado.
    Con aporte queda habilitado, porque decide el 15 % de las horas extras sin BPS, que es
    informal. El servidor no valida la dependencia, el cálculo hace el AND.
  */
  const vacacionalEfectivo = aportaBpsEfectivo || vacacionalSinAportes
  const complementoEfectivo = vacacionalEfectivo && complementoSinAportes
  const aguinaldoEfectivo = aportaBpsEfectivo || aguinaldoSinAportes
  // Las horas extras del aguinaldo dependen del aguinaldo, igual que el complemento del vacacional.
  const horasAguinaldoEfectivo = aguinaldoEfectivo && horasAguinaldo

  function guardar() {
    const comun = { empleadoId, fechaVigencia, reemplazar }

    const accion =
      tipo === 'SALARIO'
        ? () =>
            registrarSalario({
              ...comun,
              salario,
              horasSemanales: Number(horasSemanales.replace(',', '.')),
            })
        : tipo === 'VALOR_HORA_NEGRO'
          ? () => registrarValorHoraNegro({ ...comun, valor })
          : tipo === 'APORTE_BPS'
            ? () =>
                registrarAporteBps({
                  ...comun,
                  aportaBps: aportaBpsEfectivo,
                  seguroSalud: seguroSalud === SIN_SEGURO ? null : seguroSalud,
                  licenciaIncluyeHorasExtrasSinBps: horasSinBps,
                  sinAportesGeneraVacacional: vacacionalEfectivo,
                  sinAportesComplementoVacacional: complementoEfectivo,
                  sinAportesGeneraAguinaldo: aguinaldoEfectivo,
                  aguinaldoIncluyeHorasExtrasSinBps: horasAguinaldoEfectivo,
                })
            : tipo === 'COBRA_BOLETOS'
              ? () => registrarCobraBoletos({ ...comun, cobraBoletos })
              : () =>
                  registrarRegimen({
                    ...comun,
                    lunes: Number(dias[0] || 0),
                    martes: Number(dias[1] || 0),
                    miercoles: Number(dias[2] || 0),
                    jueves: Number(dias[3] || 0),
                    viernes: Number(dias[4] || 0),
                    sabado: Number(dias[5] || 0),
                    domingo: Number(dias[6] || 0),
                  })

    ejecutar(accion, {
      exito: 'Registro guardado.',
      duracionAviso: 14_000,
      onExito: () => {
        cerrar()
        setReemplazar(false)
        onGuardado()
      },
    })
  }

  if (!abierto) {
    return (
      <Button
        variant="outline"
        onClick={() => {
          setAbierto(true)
          onAbrir?.()
        }}
      >
        {TITULOS[tipo]}
      </Button>
    )
  }

  return (
    <div className="space-y-4 rounded-card bg-card shadow-soft border px-[22px] py-5">
      <h3 className="font-medium">{TITULOS[tipo]}</h3>

      {tipo === 'SALARIO' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <CampoMonto
            id="serie-salario"
            etiqueta="Salario mensual nominal"
            valor={salario}
            onChange={setSalario}
            error={campos.salario}
            disabled={enviando}
          />
          <div className="space-y-1.5">
            <Label htmlFor="serie-horas">Horas semanales</Label>
            <Input
              id="serie-horas"
              value={horasSemanales}
              onChange={(e) => setHorasSemanales(e.target.value)}
              inputMode="decimal"
              disabled={enviando}
              className="tabular"
            />
            {campos.horasSemanales ? (
              <p className="text-sm text-destructive">{campos.horasSemanales}</p>
            ) : null}
          </div>
        </div>
      ) : null}

      {tipo === 'VALOR_HORA_NEGRO' ? (
        <CampoMonto
          id="serie-vhn"
          etiqueta="Valor hora"
          valor={valor}
          onChange={setValor}
          error={campos.valor}
          disabled={enviando}
        />
      ) : null}

      {/*
        §4.4.1 — el aporte y el seguro se cargan juntos porque son un solo registro: el seguro
        solo tiene efecto si se aporta (§4.2), así que con el switch apagado se deshabilita.
      */}
      {tipo === 'APORTE_BPS' ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <Label htmlFor="serie-aporta-bps">Aporta BPS</Label>
              <p className="text-sm text-muted-foreground">
                {sinRegimen
                  ? 'El régimen horario vigente desde ese mes no tiene horas, así que no puede aportar. Cargale un régimen con horas y se habilita.'
                  : 'Si se apaga, no se le aplica ningún descuento de BPS desde ese mes.'}
              </p>
            </div>
            <Switch
              id="serie-aporta-bps"
              checked={aportaBpsEfectivo}
              onCheckedChange={setAportaBps}
              disabled={enviando || sinRegimen}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="serie-seguro-salud">Seguro de salud</Label>
            <Select
              value={seguroSalud}
              onValueChange={setSeguroSalud}
              disabled={enviando || !aportaBpsEfectivo}
            >
              <SelectTrigger id="serie-seguro-salud">
                <SelectValue placeholder="Sin seguro" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={SIN_SEGURO}>Sin seguro</SelectItem>
                {SEGUROS_SALUD.map((s) => (
                  <SelectItem key={s.codigo} value={s.codigo}>
                    {s.codigo} — {s.descripcion}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!aportaBpsEfectivo ? (
              <p className="text-sm text-muted-foreground">
                Sin aporte al BPS el seguro de salud no tiene efecto.
              </p>
            ) : null}
          </div>

          <CajaDeSwitches>
            <SwitchDeRegistro
              id="serie-aguinaldo"
              etiqueta="Aguinaldo sin aportes"
              ayuda="Con aportes se paga siempre. Sin aportes, el sueldo de los meses sin aporte genera aguinaldo en la tabla informal, sin descuentos ni prima por presentismo."
              checked={aguinaldoEfectivo}
              onChange={setAguinaldoSinAportes}
              disabled={enviando || aportaBpsEfectivo}
            />
            <SwitchDeRegistro
              id="serie-horas-aguinaldo"
              etiqueta="Horas extras sin aportes se consideran para el Aguinaldo sin aportes"
              ayuda="Suma las horas extras sin BPS de cada mes del semestre al aguinaldo, en la tabla informal. Solo si el aguinaldo está encendido."
              checked={horasAguinaldoEfectivo}
              onChange={setHorasAguinaldo}
              disabled={enviando || !aguinaldoEfectivo}
            />
          </CajaDeSwitches>
          <CajaDeSwitches>
            <SwitchDeRegistro
              id="serie-vacacional"
              etiqueta="Salario vacacional sin aportes"
              ayuda="Con aportes se paga siempre. Sin aportes se paga solo si está encendido, en la tabla informal y sin descuentos."
              checked={vacacionalEfectivo}
              onChange={setVacacionalSinAportes}
              disabled={enviando || aportaBpsEfectivo}
            />
            <SwitchDeRegistro
              id="serie-complemento"
              etiqueta="Complemento del salario vacacional sin aportes"
              ayuda="El 15 % del convenio de 2016 sobre lo que se paga sin aportes, en la tabla informal: el salario vacacional sin aportes y el de las horas extras sin aportes. Sobre lo que se paga con aportes va siempre."
              checked={complementoEfectivo}
              onChange={setComplementoSinAportes}
              disabled={enviando || !vacacionalEfectivo}
            />
          </CajaDeSwitches>
          <CajaDeSwitches>
            <SwitchDeRegistro
              id="serie-horas-licencia"
              etiqueta="Horas extras sin aportes se consideran para el salario de licencia sin aportes"
              ayuda="Suma al jornal de licencia y al salario vacacional el promedio de las horas extras sin BPS, en la tabla informal. La fecha de vigencia se refiere a cuándo se hicieron las horas extras, no a cuándo se toma la licencia."
              checked={horasSinBps}
              onChange={setHorasSinBps}
              disabled={enviando}
            />
          </CajaDeSwitches>
        </div>
      ) : null}

      {tipo === 'COBRA_BOLETOS' ? (
        <div className="flex items-center justify-between rounded-md border p-3">
          <div>
            <Label htmlFor="serie-cobra-boletos">Cobra boletos</Label>
            <p className="text-sm text-muted-foreground">
              Si se apaga, la liquidación no lleva línea de boletos desde ese mes.
            </p>
          </div>
          <Switch
            id="serie-cobra-boletos"
            checked={cobraBoletos}
            onCheckedChange={setCobraBoletos}
            disabled={enviando}
          />
        </div>
      ) : null}

      {tipo === 'REGIMEN' ? (
        <div className="space-y-2">
          <Label>Horas por día</Label>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
            {NOMBRES_DIAS_CORTOS.map((nombre, i) => (
              <div key={nombre} className="space-y-1">
                <Label htmlFor={`dia-${i}`} className="text-xs text-muted-foreground">
                  {nombre}
                </Label>
                <Input
                  id={`dia-${i}`}
                  value={dias[i]}
                  onChange={(e) =>
                    setDias((previos) => previos.map((d, j) => (j === i ? e.target.value : d)))
                  }
                  inputMode="decimal"
                  disabled={enviando}
                  className="tabular"
                />
              </div>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            Suma: <span className="font-medium tabular">{sumaRegimen} h</span>. Tiene que coincidir
            con las horas semanales del salario vigente a esa fecha, que van en cero si el
            régimen queda vacío.
          </p>
          {regimenChocaConElAporte ? (
            <p className="text-sm text-destructive">
              Desde ese mes la empleada aporta al BPS, así que el régimen no puede quedar sin
              horas. Registrá primero que deja de aportar.
            </p>
          ) : null}
        </div>
      ) : null}

      <SelectorVigencia
        valor={fechaVigencia}
        onChange={setFechaVigencia}
        disabled={enviando}
      />

      {campos._ ? <p className="text-sm text-destructive">{campos._}</p> : null}

      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
        <input
          type="checkbox"
          className="size-5"
          checked={reemplazar}
          onChange={(e) => setReemplazar(e.target.checked)}
          disabled={enviando}
        />
        Reemplazar si ya existe un valor vigente desde ese mes
      </label>

      <div className="flex gap-2">
        <Button variant="outline" onClick={cerrar} disabled={enviando}>
          Cancelar
        </Button>
        <Button onClick={guardar} disabled={enviando}>
          {enviando ? 'Guardando…' : 'Guardar'}
        </Button>
      </div>
    </div>
  )
}
