import { useEffect, useRef, useState } from 'react'
import { DomEvent, type Circle as LeafletCircle } from 'leaflet'
import { Circle, useMap } from 'react-leaflet'
import { LocateFixed, MapPin, Maximize } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { MAP_CONFIG } from '@/config/map'
import { MapPanTo, ServiceMap, UserLocationMarker } from '@/features/map/components/ServiceMap'
import { RADIUS_MAX, RADIUS_MIN } from '@/features/profile/validation'
import type { AsyncState } from '@/hooks/useAsyncData'
import { useGeolocation } from '@/hooks/useGeolocation'
import type { LocationSource, WorkSettings } from '@/services/availability.service'
import type { GeoPoint } from '@/types/geo'
import type { ServiceZone } from '@/types/profile'
import { approximateWorkPoint, isWorkRadius, METERS_PER_KILOMETER, WORK_POINT_ACCURACY_METERS } from '../workCoverage'

type Selection = { point: GeoPoint; source: LocationSource }
const QUICK_RADII = [3, 5, 10, 20, 30].filter(isWorkRadius)
const CIRCLE_STYLE = { color: '#039f9c', weight: 2, fillOpacity: 0.17 }

function MapCoverage({ selected, radiusKm, picking, saving, onSelect }: {
  selected: Selection | null
  radiusKm: number | null
  picking: boolean
  saving: boolean
  onSelect: (point: GeoPoint) => void
}) {
  const map = useMap()
  const circle = useRef<LeafletCircle>(null)
  const controls = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const panel = controls.current
    if (panel) DomEvent.disableClickPropagation(panel)
  }, [])
  useEffect(() => {
    if (picking) map.getContainer().focus()
  }, [map, picking])
  return (
    <>
      {selected && <>
        {radiusKm !== null && <Circle ref={circle} center={[selected.point.lat, selected.point.lng]} radius={radiusKm * METERS_PER_KILOMETER}
          pathOptions={CIRCLE_STYLE} interactive={false} />}
        <UserLocationMarker point={selected.point} />
        <MapPanTo point={selected.point} />
      </>}
      <div ref={controls} className="absolute right-2 top-2 z-[450] flex flex-col items-end gap-2">
        {picking && <Button variant="outline" size="sm" className="min-h-11 px-2 sm:px-3" disabled={saving}
          onClick={() => { const center = map.getCenter(); onSelect({ lat: center.lat, lng: center.lng }) }}>
          Marcar el centro del mapa
        </Button>}
        {selected && radiusKm !== null && <Button variant="outline" size="sm" className="min-h-11 px-2 sm:px-3" leftIcon={Maximize}
          onClick={() => { if (circle.current) map.fitBounds(circle.current.getBounds(), { padding: [24, 24], animate: false }) }}>
          Ver toda mi cobertura
        </Button>}
      </div>
    </>
  )
}

export default function WorkZoneEditor({ settings, zones, saving, error, onSave, onCancel }: {
  settings: WorkSettings
  zones: AsyncState<ServiceZone[]>
  saving: boolean
  error: string
  onSave: (selection: Selection, radiusKm: number, zoneId: string | null) => void
  onCancel: () => void
}) {
  const { state: geolocation, request } = useGeolocation({ maximumAge: 0, enableHighAccuracy: true })
  const [point, setPoint] = useState<Selection | null>(settings.location)
  const [picking, setPicking] = useState(false)
  const [useDevice, setUseDevice] = useState(false)
  const [radius, setRadius] = useState(String(settings.radiusKm))
  const [zoneId, setZoneId] = useState(settings.zoneId ?? '')
  const [selectionError, setSelectionError] = useState('')
  const radiusKm = Number(radius)
  const validRadius = isWorkRadius(radiusKm)
  const fromDevice = geolocation.status === 'granted' ? approximateWorkPoint(geolocation.point) : null
  const goodAccuracy = geolocation.status === 'granted' && geolocation.accuracy <= WORK_POINT_ACCURACY_METERS
  const selected: Selection | null = useDevice && fromDevice && goodAccuracy
    ? { point: fromDevice, source: 'device' }
    : point
  const gpsError = useDevice && ('message' in geolocation ? geolocation.message
    : geolocation.status === 'granted' && !fromDevice ? 'La ubicación está fuera del área metropolitana admitida.'
    : geolocation.status === 'granted' && !goodAccuracy ? 'La ubicación tiene poca precisión. Intenta de nuevo o marca un punto en el mapa.' : '')
  const zoneOptions = zones.data ?? []
  const validZone = !zoneId || zoneOptions.some((zone) => zone.id === zoneId)
  const locating = useDevice && geolocation.status === 'requesting'

  function selectPoint(latLng: GeoPoint) {
    if (!picking || saving) return
    const approximate = approximateWorkPoint(latLng)
    if (!approximate) { setSelectionError('Elige un punto dentro del área metropolitana de Santa Cruz de la Sierra.'); return }
    setPoint({ point: approximate, source: 'manual' })
    setUseDevice(false)
    setSelectionError('')
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <p className="text-body text-ink-muted">Elige desde dónde ofreces tus servicios. Guardaremos un punto aproximado cuando confirmes.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" leftIcon={LocateFixed} isLoading={locating} loadingText="Buscando ubicación…" disabled={saving}
          onClick={() => { setPoint(selected); setUseDevice(true); setPicking(false); setSelectionError(''); request() }}>Usar mi ubicación actual</Button>
        <Button variant="outline" leftIcon={MapPin} aria-pressed={picking} disabled={saving}
          onClick={() => { setPoint(selected); setUseDevice(false); setPicking(true); setSelectionError('') }}>Marcar en el mapa</Button>
      </div>
      {selectionError && <Alert>{selectionError}</Alert>}
      {gpsError && <Alert>{gpsError}</Alert>}
      <p className="text-label text-ink-muted" role="status">{picking
        ? 'Toca un punto del mapa o usa las flechas y marca el centro. Puedes ajustar el punto antes de guardar.'
        : selected
          ? selected.source === 'device' ? 'Punto aproximado del dispositivo seleccionado. Puedes ajustarlo en el mapa.' : 'Punto elegido en el mapa. Puedes moverlo antes de guardar.'
          : 'El mapa comienza en Santa Cruz de la Sierra. Todavía no has elegido un punto.'}</p>
      <ServiceMap label="Mapa de tu zona y radio de trabajo" className="h-64 sm:h-80" minZoom={8} scrollWheelZoom={false}
        center={settings.location?.point ?? MAP_CONFIG.center} onMapClick={picking && !saving ? selectPoint : undefined}>
        <MapCoverage selected={selected} radiusKm={validRadius ? radiusKm : null} picking={picking} saving={saving} onSelect={selectPoint} />
      </ServiceMap>
      <FormField id="work-zone-catalog" label="Nombre de tu zona (opcional)"
        hint="El catálogo identifica la zona y se usa para el listado de toda la ciudad." error={zones.status === 'error'
          ? 'No se pudo consultar el catálogo de zonas.' : zones.status === 'success' && !validZone ? 'Elige una zona vigente o deja el nombre sin especificar.' : undefined}>
        {(control) => <Select {...control} value={zoneId} disabled={saving || zones.status === 'loading'} onChange={(event) => setZoneId(event.target.value)}>
          <option value="">Sin especificar</option>
          {!validZone && <option value={zoneId}>{zones.status === 'loading' ? 'Consultando zona guardada…' : 'Zona anterior'}</option>}
          {zoneOptions.map((zone) => <option key={zone.id} value={zone.id}>{zone.name}</option>)}
        </Select>}
      </FormField>
      <fieldset className="min-w-0 space-y-3 border-t border-border pt-3" disabled={saving}>
        <legend className="text-body font-semibold text-ink">¿Hasta dónde puedes trabajar?</legend>
        <p className="text-label text-ink-muted">Selecciona la distancia máxima desde tu zona de trabajo. El círculo representa el área aproximada en línea recta.</p>
        <label htmlFor="work-radius-slider" className="text-label font-semibold text-ink">
          {validRadius ? `Radio de cobertura: ${radiusKm} km` : 'Selecciona un radio de cobertura'}
        </label>
        <input id="work-radius-slider" type="range" className="block h-11 w-full accent-primary-700" min={RADIUS_MIN}
          max={RADIUS_MAX} step={1} value={validRadius ? radiusKm : RADIUS_MIN} aria-valuetext={`${validRadius ? radiusKm : RADIUS_MIN} kilómetros`}
          onChange={(event) => setRadius(event.target.value)} />
        <div className="flex flex-wrap gap-2">
          {QUICK_RADII.map((km) => <Button key={km} variant={radiusKm === km ? 'secondary' : 'outline'} size="sm"
            className="min-h-11" aria-pressed={radiusKm === km} onClick={() => setRadius(String(km))}>{km} km</Button>)}
        </div>
        <FormField id="work-radius-number" label="Distancia en kilómetros" className="max-w-60"
          error={validRadius ? undefined : `Ingresa un número entero entre ${RADIUS_MIN} y ${RADIUS_MAX} km.`}>
          {(control) => <Input {...control} type="number" inputMode="numeric" value={radius} min={RADIUS_MIN} max={RADIUS_MAX}
            step={1} onChange={(event) => setRadius(event.target.value)} />}
        </FormField>
      </fieldset>
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button isLoading={saving} loadingText="Guardando zona…" disabled={!selected || !validRadius || !validZone || locating}
          onClick={() => {
            if (selected && validRadius && validZone) onSave(selected, radiusKm, zoneId || null)
          }}>
          Confirmar zona de trabajo
        </Button>
        <Button variant="outline" disabled={saving} onClick={onCancel}>Cancelar</Button>
      </div>
    </div>
  )
}
