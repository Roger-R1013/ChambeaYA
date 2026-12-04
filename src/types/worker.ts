import type { GeoPoint } from './geo'
import type { PricingMode } from './profile'
import type { WorkerReputation } from './workerReview'

/** Refleja `public.availability_status`. */
export type WorkerAvailability = 'available' | 'busy' | 'offline'

export type CurrencyCode = 'BOB'

export interface Money {
  amount: number
  currency: CurrencyCode
}

/**
 * Datos públicos de un trabajador según las RPC `search_workers` y
 * `get_public_worker`. La respuesta excluye datos privados, como teléfono,
 * correo, documentos, notas de revisión o ubicación exacta.
 */
export interface Worker {
  id: string
  firstName: string
  /** Solo se muestra la inicial, por ejemplo, "M.". */
  lastName: string
  avatarUrl?: string
  profession: string
  experienceYears: number | null
  availability: WorkerAvailability
  /** Identidad revisada y aprobada por el equipo de ChambeaYA!. */
  isVerified: boolean
  categoryIds: string[]
  pricingMode: PricingMode | null
  /** Tarifa de referencia ("desde"). Solo para per_hour o per_job. */
  startingPrice: Money | null
  zoneName: string | null
  reputation: WorkerReputation | null
}

/**
 * Trabajador con los datos calculados para quien consulta. La base de datos
 * genera el punto aproximado con una cuadrícula de unos 550 m y un desplazamiento fijo.
 */
export interface NearbyWorker extends Worker {
  location: GeoPoint | null
  /** Distancia desde la referencia de búsqueda al punto aproximado. null si no hay origen. */
  distanceKm: number | null
}

export interface WorkerDetail extends NearbyWorker {
  description: string
  serviceRadiusKm: number
}

export interface WorkerSearchParams {
  query?: string
  categoryId?: string | null
  origin?: GeoPoint | null
  /** Incluye a los trabajadores ocupados. Se excluye siempre a los desconectados. */
  includeBusy?: boolean
  radiusKm?: number
  limit?: number
}
