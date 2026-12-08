import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { LocateFixed, MapPin } from 'lucide-react'
import { DomEvent } from 'leaflet'
import { useMap } from 'react-leaflet'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { isInServiceArea } from '@/config/map'
import { MapFlyTo, ServiceMap, UserLocationMarker } from '@/features/map/components/ServiceMap'
import { useGeolocation } from '@/hooks/useGeolocation'
import type { GeoPoint } from '@/types/geo'

function ManualDestinationControl({ active, disabled, onPick }: {
  active: boolean
  disabled: boolean
  onPick: (point: GeoPoint) => void
}) {
  const map = useMap()
  const controls = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (controls.current) DomEvent.disableClickPropagation(controls.current)
  }, [])
  useEffect(() => {
    if (active) map.getContainer().focus()
  }, [active, map])
  return (
    <div ref={controls} className="absolute top-2 right-2 z-[450]">
      {active && <Button variant="outline" size="sm" className="min-h-11 px-2 sm:px-3" disabled={disabled}
        onClick={() => { const center = map.getCenter(); onPick({ lat: center.lat, lng: center.lng }) }}>
        Marcar el centro del mapa
      </Button>}
    </div>
  )
}

export function ServiceDestinationMap({ point, onPick, disabled = false }: {
  point: GeoPoint | null
  onPick: (point: GeoPoint | null) => void
  disabled?: boolean
}) {
  const [initial] = useState(point)
  const [mode, setMode] = useState<'device' | 'manual' | null>(null)
  const [mapError, setMapError] = useState('')
  const { state, request } = useGeolocation({ maximumAge: 0, enableHighAccuracy: true })
  const fromDevice = mode === 'device' && state.status === 'granted' && isInServiceArea(state.point) ? state.point : null
  const error = mode === 'device' && ('message' in state ? state.message
    : state.status === 'granted' && !fromDevice ? 'Tu ubicación está fuera del área metropolitana admitida. Puedes marcar el destino en el mapa.' : '')
  const gpsPending = mode === 'device' && state.status === 'requesting'
  const acceptReading = useEffectEvent((reading: GeoPoint) => {
    if (!disabled) onPick(reading)
  })
  useEffect(() => {
    if (fromDevice) acceptReading(fromDevice)
  }, [fromDevice])

  function choosePoint(next: GeoPoint) {
    if (disabled) return
    setMode('manual')
    if (!isInServiceArea(next)) {
      onPick(null)
      setMapError('Marca el destino dentro del área metropolitana de Santa Cruz de la Sierra.')
      return
    }
    setMapError('')
    onPick(next)
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" leftIcon={LocateFixed} isLoading={gpsPending} loadingText="Buscando ubicación…" disabled={disabled}
          onClick={() => { onPick(null); setMapError(''); setMode('device'); request() }}>
          Usar mi ubicación actual
        </Button>
        <Button variant="outline" leftIcon={MapPin} aria-pressed={mode === 'manual'} disabled={disabled}
          onClick={() => { setMapError(''); setMode('manual') }}>Marcar en el mapa</Button>
      </div>
      {error && <Alert tone="info">{error}</Alert>}
      {mapError && <Alert>{mapError}</Alert>}
      {fromDevice && state.status === 'granted' && state.accuracy > 100 && (
        <Alert tone="info">La ubicación del dispositivo tiene poca precisión. Revisa el marcador y ajústalo antes de confirmar.</Alert>
      )}
      <p className="text-label text-ink-muted">Toca el mapa para marcar o ajustar el lugar. Con el teclado, mueve el mapa con las flechas y elige Marcar el centro.</p>
      <ServiceMap label="Mapa para marcar el destino del servicio" className="h-72 sm:h-96" scrollWheelZoom={false} minZoom={10}
        center={initial ?? undefined} onMapClick={disabled ? undefined : choosePoint}>
        <MapFlyTo point={fromDevice} zoom={16} />
        {point && <UserLocationMarker point={point} />}
        <ManualDestinationControl active={mode === 'manual'} disabled={disabled} onPick={choosePoint} />
      </ServiceMap>
    </div>
  )
}
