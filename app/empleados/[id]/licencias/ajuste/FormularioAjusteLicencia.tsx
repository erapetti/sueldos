'use client'

/**
 * §4.15.1 — formulario del ajuste manual del saldo de licencia.
 *
 * Los días llevan signo —positivo suma al saldo, negativo lo resta— y admiten dos decimales (un
 * saldo inicial puede ser 10,08). La fecha importa: un ajuste a favor cuenta como generado en el
 * año anterior al de su fecha, que es lo que decide de qué año se consumen esos días (§4.15.5).
 */
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { CampoTexto } from '@/components/dominio/CampoMonto'
import { SelectorFecha } from '@/components/dominio/SelectorFecha'
import {
  MarcoDeMovimientos,
  type EmpleadaDelMarco,
} from '@/components/dominio/MarcoDeMovimientos'
import { useAccion } from '@/hooks/useAccion'
import { ajustarSaldoLicencia } from '@/actions/licencias'
import { aISO, hoy } from '@/lib/format/dates'
import { formatearDiasDeLicencia } from '@/lib/format/money'

export function FormularioAjusteLicencia({
  empleada,
  saldoDias,
}: {
  empleada: EmpleadaDelMarco
  saldoDias: string
}) {
  const router = useRouter()
  const { ejecutar, enviando, campos } = useAccion<undefined>()

  const [dias, setDias] = useState('')
  const [fecha, setFecha] = useState<string | null>(aISO(hoy()))
  const [concepto, setConcepto] = useState('')

  const volver = `/empleados/${empleada.id}/licencias`

  function guardar() {
    ejecutar(() => ajustarSaldoLicencia({ empleadoId: empleada.id, dias, fecha, concepto }), {
      onExito: () => {
        router.push(volver)
        router.refresh()
      },
    })
  }

  return (
    <MarcoDeMovimientos empleada={empleada} activo="licencia">
      <form
        className="max-w-xl space-y-4 rounded-lg border p-4"
        onSubmit={(e) => {
          e.preventDefault()
          guardar()
        }}
      >
        <div>
          <h2 className="text-lg font-semibold">Ajustar el saldo de licencia</h2>
          <p className="text-sm text-muted-foreground">
            Saldo actual de {empleada.alias}: {formatearDiasDeLicencia(saldoDias)}. Un número
            positivo suma días y uno negativo los resta.
          </p>
        </div>

        <CampoTexto
          id="ajuste-dias"
          etiqueta="Días (con signo)"
          valor={dias}
          onChange={setDias}
          error={campos.dias}
          disabled={enviando}
          placeholder="10,08 o -2"
          maxLength={8}
        />

        <div className="space-y-1.5">
          <Label htmlFor="ajuste-fecha">Fecha</Label>
          <SelectorFecha
            id="ajuste-fecha"
            valor={fecha}
            onChange={setFecha}
            minimo={empleada.vinculo.fechaIngreso}
            maximo={aISO(hoy())}
            disabled={enviando}
            aria-label="Fecha del ajuste"
          />
          <p className="text-sm text-muted-foreground">
            Los días a favor cuentan como generados en el año anterior al de esta fecha.
          </p>
          {campos.fecha ? <p className="text-sm text-destructive">{campos.fecha}</p> : null}
        </div>

        <CampoTexto
          id="ajuste-concepto"
          etiqueta="Concepto"
          valor={concepto}
          onChange={setConcepto}
          error={campos.concepto}
          disabled={enviando}
          placeholder="Saldo inicial, corrección…"
          maxLength={255}
        />

        <div className="flex justify-end gap-2">
          <Button asChild variant="outline">
            <Link href={volver}>Cancelar</Link>
          </Button>
          <Button type="submit" disabled={enviando}>
            {enviando ? 'Guardando…' : 'Guardar ajuste'}
          </Button>
        </div>
      </form>
    </MarcoDeMovimientos>
  )
}
