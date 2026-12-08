import 'leaflet/dist/leaflet.css'
import { useEffect, useState, type ReactNode } from 'react'
import { CircleMarker, MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet'
import { LoaderCircle, MapPinOff } from 'lucide-react'
import { MAP_CONFIG, SERVICE_AREA_BOUNDS } from '@/config/map'
import { cn } from '@/lib/cn'
import type { GeoPoint } from '@/types/geo'

type TileStatus = 'loading' | 'ready' | 'error'

export interface ServiceMapProps {
  /** Nombre accesible de la región del mapa. */
  label: string
  center?: GeoPoint
  zoom?: number
  minZoom?: number
  scrollWheelZoom?: boolean
  className?: string
  restrictToServiceArea?: boolean
  children?: ReactNode
  onMapClick?: (point: GeoPoint) => void
}

function ClickHandler({ onClick }: { onClick: (point: GeoPoint) => void }) {
  useMapEvents({ click: (event) => onClick({ lat: event.latlng.lat, lng: event.latlng.lng }) })
  return null
}

/** Mantiene las dimensiones de Leaflet sincronizadas al cambiar el tamaño del contenedor o mostrarlo en una pestaña móvil. */
function ResizeSync() {
  const map = useMap()
  useEffect(() => {
    const container = map.getContainer()
    const observer = new ResizeObserver(() => map.invalidateSize())
    observer.observe(container)
    return () => observer.disconnect()
  }, [map])
  return null
}

/**
 * Mapa base de Santa Cruz de la Sierra (Leaflet y teselas de OpenStreetMap).
 * Muestra estados de carga y error y mantiene visible la atribución de OSM.
 */
export function ServiceMap({
  label,
  center = MAP_CONFIG.center,
  zoom = MAP_CONFIG.zoom,
  minZoom = MAP_CONFIG.minZoom,
  scrollWheelZoom = true,
  className,
  restrictToServiceArea = true,
  children,
  onMapClick,
}: ServiceMapProps) {
  const [tiles, setTiles] = useState<TileStatus>('loading')

  return (
    <div
      role="region"
      aria-label={label}
      className={cn('relative isolate overflow-hidden rounded-lg border border-border/70 bg-surface-muted', className)}
    >
      <MapContainer
        center={[center.lat, center.lng]}
        zoom={zoom}
        minZoom={minZoom}
        maxZoom={MAP_CONFIG.maxZoom}
        maxBounds={restrictToServiceArea ? SERVICE_AREA_BOUNDS : undefined}
        maxBoundsViscosity={0.8}
        scrollWheelZoom={scrollWheelZoom}
        className="size-full"
      >
        <TileLayer
          url={MAP_CONFIG.tileUrl}
          attribution={MAP_CONFIG.attribution}
          maxZoom={MAP_CONFIG.maxZoom}
          eventHandlers={{
            tileload: () => setTiles('ready'),
            tileerror: () => setTiles((current) => (current === 'ready' ? current : 'error')),
          }}
        />
        <ResizeSync />
        {onMapClick && <ClickHandler onClick={onMapClick} />}
        {children}
      </MapContainer>

      {tiles === 'loading' && (
        <div className="pointer-events-none absolute inset-0 z-[500] flex items-center justify-center bg-surface-muted/70" role="status">
          <span className="flex items-center gap-2 rounded-full bg-white px-3 py-1.5 text-caption text-ink-muted shadow-sm">
            <LoaderCircle className="size-4 animate-spin text-primary-600" strokeWidth={2} aria-hidden />
            Cargando mapa...
          </span>
        </div>
      )}
      {tiles === 'error' && (
        <div className="pointer-events-none absolute top-3 right-3 left-14 z-[500] flex items-start gap-2 rounded-md bg-white p-3 text-caption text-ink-muted shadow-md" role="alert">
          <MapPinOff className="mt-0.5 size-4 shrink-0 text-danger-600" strokeWidth={2} aria-hidden />
          <p>No se pudo cargar el mapa. Revisa tu conexión a internet.</p>
        </div>
      )}
    </div>
  )
}

/** Desplaza suavemente la vista cuando cambia `point`. */
export function MapFlyTo({ point, zoom }: { point: GeoPoint | null; zoom?: number }) {
  const map = useMap()
  useEffect(() => {
    if (!point) return
    const { lat, lng } = point
    const targetZoom = zoom ?? Math.max(map.getZoom(), 14)
    if (map.getCenter().equals([lat, lng]) && map.getZoom() === targetZoom) return
    map.flyTo([lat, lng], targetZoom, { duration: 0.6 })
  }, [map, point, zoom])
  return null
}

/** Muestra el marcador seleccionado sin alterar el nivel de zoom. */
export function MapPanTo({ point }: { point: GeoPoint }) {
  const map = useMap()
  const { lat, lng } = point
  useEffect(() => {
    map.panInside([lat, lng], { paddingTopLeft: [60, 36], paddingBottomRight: [36, 36] })
  }, [map, lat, lng])
  return null
}

/** Ajusta la vista para abarcar los puntos cada vez que cambia el conjunto. */
export function FitToPoints({ points }: { points: GeoPoint[] }) {
  const map = useMap()
  const key = points.map((point) => `${point.lat.toFixed(4)},${point.lng.toFixed(4)}`).join('|')
  useEffect(() => {
    if (!key) return
    const latLngs = key.split('|').map((pair) => pair.split(',').map(Number) as [number, number])
    if (latLngs.length === 1) map.flyTo(latLngs[0] ?? map.getCenter(), Math.max(map.getZoom(), 14), { duration: 0.6 })
    else map.flyToBounds(latLngs, { padding: [48, 48], maxZoom: 15, duration: 0.6 })
  }, [map, key])
  return null
}

/** Posición personal del visitante, visible únicamente para él. */
export function UserLocationMarker({ point }: { point: GeoPoint }) {
  return (
    <CircleMarker
      center={[point.lat, point.lng]}
      radius={8}
      interactive={false}
      pathOptions={{ color: '#ffffff', weight: 3, fillColor: '#039F9C', fillOpacity: 1 }}
    />
  )
}

