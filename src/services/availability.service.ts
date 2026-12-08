import { approximateWorkPoint, isWorkRadius } from '@/features/workers/workCoverage'
import { securityRpc } from '@/services/professionalSecurity.service'
import type { GeoPoint } from '@/types/geo'
import type { WorkerAvailability } from '@/types/worker'

export type LocationSource = 'device' | 'manual'
export type WorkIssue = 'approval' | 'restricted' | 'profile' | 'location' | 'coverage'

export interface SharedLocation {
  point: GeoPoint
  source: LocationSource
  updatedAt: string
}

export interface WorkSettings {
  availability: WorkerAvailability
  issue: WorkIssue | null
  radiusKm: number
  zoneId: string | null
  location: SharedLocation | null
}

export const availabilityService = {
  async getSettings(signal: AbortSignal): Promise<WorkSettings> {
    const settings = await securityRpc<WorkSettings | null>('my_worker_work_settings', {}, signal)
    if (!settings) throw new Error('No encontramos tu configuración profesional.')
    return settings
  },

  setAvailability(availability: WorkerAvailability): Promise<WorkSettings> {
    return securityRpc('set_worker_availability', { p_availability: availability })
  },

  saveLocation(point: GeoPoint, source: LocationSource, radiusKm: number, zoneId: string | null): Promise<WorkSettings> {
    const approximate = approximateWorkPoint(point)
    if (!approximate || !isWorkRadius(radiusKm)) throw new Error('Comprueba el punto elegido y el radio de cobertura.')
    return securityRpc('save_worker_work_zone', {
      p_lat: approximate.lat, p_lng: approximate.lng, p_source: source, p_radius_km: radiusKm, p_zone_id: zoneId,
    })
  },

  clearLocation(): Promise<WorkSettings> {
    return securityRpc('clear_worker_work_zone')
  },
}
