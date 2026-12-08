import { isInServiceArea } from '@/config/map'
import { RADIUS_MAX, RADIUS_MIN } from '@/features/profile/validation'
import type { GeoPoint } from '@/types/geo'

const GRID_DEGREES = 0.005
export const METERS_PER_KILOMETER = 1000
export const WORK_POINT_ACCURACY_METERS = 250

/** La cuadrícula coincide con la aplicada por worker_locations en Supabase. */
export function approximateWorkPoint(point: GeoPoint): GeoPoint | null {
  if (!isInServiceArea(point)) return null
  const snap = (value: number) => Number((Math.round(value / GRID_DEGREES) * GRID_DEGREES).toFixed(5))
  return { lat: snap(point.lat), lng: snap(point.lng) }
}

export function isWorkRadius(radiusKm: number) {
  return Number.isInteger(radiusKm) && radiusKm >= RADIUS_MIN && radiusKm <= RADIUS_MAX
}
