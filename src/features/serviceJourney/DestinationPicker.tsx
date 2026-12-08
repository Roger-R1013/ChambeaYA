import { useRef, useState, type FormEvent } from 'react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { Input } from '@/components/ui/Input'
import { ServiceDestinationMap } from '@/features/serviceRequests/ServiceDestinationMap'
import { serviceJourney } from '@/services/serviceJourney.service'
import type { GeoPoint } from '@/types/geo'
import type { JourneySnapshot } from '@/types/serviceJourney'

/** Selector posterior a la aceptación para las contrataciones del flujo anterior. */
export function DestinationPicker({ id, destination, onSave, onCancel }: {
  id: string
  destination: NonNullable<JourneySnapshot['destination']>
  onSave: () => void
  onCancel: () => void
}) {
  const [point, setPoint] = useState<GeoPoint | null>(() => destination.lat !== null && destination.lng !== null
    ? { lat: destination.lat, lng: destination.lng } : null)
  const [reference, setReference] = useState(destination.reference ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef(false)

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current || !point) return
    inFlight.current = true
    setSaving(true)
    setError('')
    try {
      await serviceJourney.setDestination(id, point, reference.trim())
      onSave()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar el destino.')
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  return (
    <form onSubmit={confirm} className="flex flex-col gap-4">
      <p className="wrap-break-word text-body text-ink-muted">Dirección indicada en la solicitud: {destination.address}</p>
      <ServiceDestinationMap point={point} onPick={setPoint} disabled={saving} />
      <FormField id="journey-reference" label="Referencia para encontrar el lugar (opcional)">
        {(control) => <Input {...control} value={reference} maxLength={300} disabled={saving} onChange={(event) => setReference(event.target.value)} />}
      </FormField>
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!point} isLoading={saving}>Confirmar ubicación</Button>
        <Button variant="outline" disabled={saving} onClick={onCancel}>Cancelar</Button>
      </div>
    </form>
  )
}
