import type { LatLngBoundsExpression } from 'leaflet'
import { DEFAULT_LOCATION } from '@/config/app'

/**
 * Configuración del mapa (Leaflet + OpenStreetMap).
 *
 * Los servidores públicos de teselas de OSM son adecuados para desarrollo y tráfico bajo.
 * Su política de uso (https://operations.osmfoundation.org/policies/tiles/)
 * restringe el uso intensivo o comercial. Antes de publicar, configurar VITE_MAP_TILE_URL y
 * VITE_MAP_TILE_ATTRIBUTION con un proveedor que ofrezca un plan adecuado.
 */
const env = import.meta.env as Record<string, string | undefined>

export const MAP_CONFIG = {
  /** Vista inicial centrada en la referencia de búsqueda predeterminada. */
  center: DEFAULT_LOCATION.point,
  zoom: 13,
  minZoom: 11,
  maxZoom: 18,
  tileUrl: env.VITE_MAP_TILE_URL?.trim() || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution:
    env.VITE_MAP_TILE_ATTRIBUTION?.trim() ||
    '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
} as const

/** Área metropolitana de Santa Cruz. Debe coincidir con `worker_locations_service_area` (migración 0007). */
export const SERVICE_AREA = { minLat: -18.3, maxLat: -17.2, minLng: -63.7, maxLng: -62.7 } as const

export const SERVICE_AREA_BOUNDS: LatLngBoundsExpression = [
  [SERVICE_AREA.minLat, SERVICE_AREA.minLng],
  [SERVICE_AREA.maxLat, SERVICE_AREA.maxLng],
]

export function isInServiceArea({ lat, lng }: { lat: number; lng: number }): boolean {
  return lat >= SERVICE_AREA.minLat && lat <= SERVICE_AREA.maxLat && lng >= SERVICE_AREA.minLng && lng <= SERVICE_AREA.maxLng
}

