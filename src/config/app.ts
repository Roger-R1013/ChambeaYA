import type { GeoPoint } from '@/types/geo'

export const APP_CONFIG = {
  name: 'ChambeaYA!',
  tagline: 'Servicios cerca de ti',
  /** Latencia de red simulada para servicios de prueba. */
  mockLatencyMs: 600,
} as const

/**
 * Centro predeterminado del mapa y referencia de búsqueda cuando no hay coordenadas del visitante.
 * Santa Cruz de la Sierra, Bolivia.
 */
export const DEFAULT_LOCATION: { label: string; point: GeoPoint } = {
  label: 'Santa Cruz de la Sierra',
  point: { lat: -17.7833, lng: -63.1821 },
}

export const STORAGE_KEYS = {
  session: 'chambeaya.session',
  users: 'chambeaya.users',
} as const
