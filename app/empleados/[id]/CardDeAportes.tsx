'use client'

/**
 * «Aportes a BPS y pagos sin aportes» (§4.4.1, §7.7, §7.11): el aporte, el seguro de salud y los
 * switches que solo importan cuando no se aporta, juntos en un solo registro con vigencia —siempre
 * un día 1—. Una sola tabla de detalle y un solo formulario que los registra a la vez.
 */
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { ItemDeSerie } from '@/components/dominio/ItemDeSerie'
import { Tabla, type Columna } from '@/components/dominio/Tabla'
import { formatearFecha, parseFechaISO } from '@/lib/format/dates'
import { mesEnCursoISO, proximoDespuesDe, vigenteA } from '@/lib/series/vigencia'
import { FormularioSeries, type VigenciaDeAporte } from './FormularioSeries'

export type AporteBps = VigenciaDeAporte & {
  id: string
  fechaVigencia: string
  seguroSaludDescripcion: string | null
}

const SiNo = ({ valor }: { valor: boolean }) => (
  <Badge variant={valor ? 'secondary' : 'outline'}>{valor ? 'Sí' : 'No'}</Badge>
)

const COLUMNAS: Columna<AporteBps>[] = [
  { clave: 'vigencia', etiqueta: 'Vigente desde', className: 'tabular', celda: (a) => a.fechaVigencia },
  { clave: 'aporta', etiqueta: 'Aporta BPS', celda: (a) => <SiNo valor={a.aportaBps} /> },
  {
    clave: 'seguro',
    etiqueta: 'Seguro de salud',
    /*
      El texto del Anexo A y no el código: «15» no le dice nada a nadie. El código queda en el
      `title`. Los textos pasan los 200 caracteres, así que esta columna envuelve.
    */
    className: 'whitespace-normal',
    celda: (a) =>
      a.seguroSalud ? (
        <span title={`Código ${a.seguroSalud}`}>{a.seguroSaludDescripcion ?? a.seguroSalud}</span>
      ) : (
        // Sin aporte el seguro no tiene efecto, y el registro lo guarda en null.
        '—'
      ),
  },
  { clave: 'aguinaldo', etiqueta: 'Aguinaldo', celda: (a) => <SiNo valor={a.sinAportesGeneraAguinaldo} /> },
  {
    clave: 'horas-aguinaldo',
    etiqueta: (
      <>
        Horas extras
        <br />
        en aguinaldo
      </>
    ),
    celda: (a) => (
      <SiNo valor={(a.aportaBps || a.sinAportesGeneraAguinaldo) && a.aguinaldoIncluyeHorasExtrasSinBps} />
    ),
  },
  { clave: 'vacacional', etiqueta: 'Salario vacacional', celda: (a) => <SiNo valor={a.sinAportesGeneraVacacional} /> },
  {
    clave: 'complemento',
    etiqueta: 'Complemento',
    celda: (a) => <SiNo valor={a.sinAportesGeneraVacacional && a.sinAportesComplementoVacacional} />,
  },
  { clave: 'horas', etiqueta: (
      <>
        Horas extras
        <br />
        en licencia
      </>
    ), celda: (a) => <SiNo valor={a.licenciaIncluyeHorasExtrasSinBps} /> },
]

/** Una fila de lo vigente: qué es, qué decide, y su valor. */
function FilaDeValor({
  titulo,
  ayuda,
  valor,
}: {
  titulo: string
  ayuda?: string
  valor: React.ReactNode
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-2">
      <div>
        <p className="font-medium">{titulo}</p>
        {ayuda ? <p className="text-sm text-muted-foreground">{ayuda}</p> : null}
      </div>
      <div className="shrink-0 text-right text-sm">{valor}</div>
    </div>
  )
}

/** Solo lectura: para cambiarlo se agrega un valor con su vigencia. */
const Interruptor = ({ valor, etiqueta }: { valor: boolean; etiqueta: string }) => (
  <Switch checked={valor} disabled aria-label={etiqueta} aria-readonly />
)

export function CardDeAportes({
  empleadoId,
  aportesBps,
  regimenes,
  soloLectura,
  abierto,
  onAbiertoChange,
  onAbrirFormulario,
  onCerrarFormulario,
  onGuardado,
}: {
  empleadoId: string
  aportesBps: AporteBps[]
  regimenes: { fechaVigenciaISO: string; total: string }[]
  soloLectura: boolean
  abierto: boolean
  onAbiertoChange: (abierto: boolean) => void
  onAbrirFormulario: () => void
  onCerrarFormulario: () => void
  onGuardado: () => void
}) {
  const mes = mesEnCursoISO()
  const actual = vigenteA(aportesBps, mes)
  const proximo = proximoDespuesDe(aportesBps, mes)
  const aporta = actual?.aportaBps ?? false

  return (
    <ItemDeSerie
      titulo="Aportes a BPS y pagos sin aportes"
      abierto={abierto}
      onAbiertoChange={onAbiertoChange}
      descripcion={
        <>
          Decide si la liquidación lleva descuentos de BPS y en qué libro de la cuenta corriente
          cae, y qué se le paga cuando no se aporta. Todos los valores rigen desde un mes
          y se registran juntos.
          {proximo ? (
            <>
              {' '}
              <span className="font-medium text-foreground">
                Cambio programado desde {formatearFecha(parseFechaISO(proximo.fechaVigenciaISO))}.
              </span>
            </>
          ) : null}
        </>
      }
      resumen={
        actual ? (
          <div className="divide-y">
            <FilaDeValor
              titulo="Aporte al BPS"
              ayuda="Decide si la liquidación lleva descuentos de BPS."
              valor={<Interruptor valor={actual.aportaBps} etiqueta="Aporte al BPS" />}
            />
            <FilaDeValor
              titulo="Seguro de salud"
              valor={
                !aporta
                  ? 'No corresponde'
                  : actual.seguroSalud
                    ? (actual.seguroSaludDescripcion ?? actual.seguroSalud)
                    : 'Sin seguro'
              }
            />
            <FilaDeValor
              titulo="Aguinaldo sin aportes"
              ayuda="Con aportes se paga siempre. Sin aportes, solo si está encendido (tabla informal)."
              valor={<Interruptor valor={actual.aportaBps || actual.sinAportesGeneraAguinaldo} etiqueta="Aguinaldo sin aportes" />}
            />
            <FilaDeValor
              titulo="Horas extras sin aportes se consideran para el Aguinaldo sin aportes"
              ayuda="Suma las horas extras sin BPS de cada mes del semestre al aguinaldo, en la tabla informal. Solo si el aguinaldo está encendido."
              valor={
                <Interruptor
                  valor={
                    (actual.aportaBps || actual.sinAportesGeneraAguinaldo) &&
                    actual.aguinaldoIncluyeHorasExtrasSinBps
                  }
                  etiqueta="Horas extras sin aportes se consideran para el Aguinaldo sin aportes"
                />
              }
            />
            <FilaDeValor
              titulo="Salario vacacional sin aportes"
              ayuda="Con aportes se paga siempre. Sin aportes, solo si está encendido (tabla informal)."
              valor={<Interruptor valor={actual.aportaBps || actual.sinAportesGeneraVacacional} etiqueta="Salario vacacional sin aportes" />}
            />
            <FilaDeValor
              titulo="Complemento del salario vacacional sin aportes"
              ayuda="El 15 % del convenio de 2016 sobre lo que se paga sin aportes, en la tabla informal. Sobre lo que se paga con aportes va siempre."
              valor={
                <Interruptor
                  valor={
                    (actual.aportaBps || actual.sinAportesGeneraVacacional) &&
                    actual.sinAportesComplementoVacacional
                  }
                  etiqueta="Complemento del salario vacacional sin aportes"
                />
              }
            />
            <FilaDeValor
              titulo="Horas extras sin aportes se consideran para el salario de licencia sin aportes"
              ayuda="Suma las horas extras sin BPS al jornal de licencia. La vigencia es la de cuándo se hicieron las horas, no la de la licencia."
              valor={
                <Interruptor
                  valor={actual.licenciaIncluyeHorasExtrasSinBps}
                  etiqueta="Horas extras sin aportes se consideran para el salario de licencia sin aportes"
                />
              }
            />
          </div>
        ) : (
          <p className="text-sm text-destructive">No hay ningún registro de aportes: hay que cargar uno.</p>
        )
      }
    >
      <Tabla columnas={COLUMNAS} filas={aportesBps} />

      {!soloLectura ? (
        <FormularioSeries
          tipo="APORTE_BPS"
          empleadoId={empleadoId}
          regimenes={regimenes}
          aportesBps={aportesBps}
          onAbrir={onAbrirFormulario}
          onCerrar={onCerrarFormulario}
          onGuardado={onGuardado}
        />
      ) : null}
    </ItemDeSerie>
  )
}
