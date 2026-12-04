import { toDataError } from '@/features/auth/utils/authErrors'
import { requireWorkerRpc, type PublicWorkerRow } from '@/lib/workerRpc'
import { workerReviews } from '@/services/workerReviews.service'
import type { GeoPoint } from '@/types/geo'
import type { NearbyWorker, Worker, WorkerDetail, WorkerSearchParams } from '@/types/worker'
import type { WorkerReputation } from '@/types/workerReview'

/* --------------------------------------------------------------------------
   Directorio público de trabajadores. La interfaz consulta las RPC con
   SECURITY DEFINER para obtener un conjunto fijo de columnas públicas
   y la ubicación aproximada que calcula la base de datos.
   -------------------------------------------------------------------------- */

export const SEARCH_DEFAULT_RADIUS_KM = 15
// Coincide con los límites que aplica search_workers (migración 0007).
export const SEARCH_MIN_RADIUS_KM = 1
export const SEARCH_MAX_RADIUS_KM = 50
export const WORKER_SEARCH_QUERY_MAX_LENGTH = 60

export interface WorkerDirectoryPage {
  workers: NearbyWorker[]
  counts: Record<string, number> | null
  total: number
}

type DirectoryFilters = Pick<WorkerSearchParams, 'query' | 'categoryId'> & (
  | { scope: 'zone'; origin: GeoPoint; radiusKm: number }
  | { scope: 'city' }
)

function toWorker(row: PublicWorkerRow, reputation: WorkerReputation | null): Worker {
  const rate = row.base_rate_bob === null ? null : Number(row.base_rate_bob)
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_initial ?? '',
    avatarUrl: row.avatar_url ?? undefined,
    profession: row.profession,
    experienceYears: row.experience_years,
    availability: row.availability_status,
    isVerified: row.is_verified,
    categoryIds: row.category_ids ?? [],
    pricingMode: row.pricing_mode,
    startingPrice: rate !== null && Number.isFinite(rate) ? { amount: rate, currency: 'BOB' } : null,
    zoneName: row.zone_name,
    reputation,
  }
}

function toNearbyWorker(row: PublicWorkerRow, reputation: WorkerReputation | null = null): NearbyWorker {
  const lat = Number(row.approx_lat ?? NaN)
  const lng = Number(row.approx_lng ?? NaN)
  const distanceKm = Number(row.distance_km ?? NaN)
  return {
    ...toWorker(row, reputation),
    location: Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null,
    distanceKm: Number.isFinite(distanceKm) && distanceKm >= 0 ? distanceKm : null,
  }
}

export interface WorkersService {
  search(params: WorkerSearchParams, signal?: AbortSignal): Promise<NearbyWorker[]>
  browse(filters: DirectoryFilters, offset: number, signal: AbortSignal): Promise<WorkerDirectoryPage>
  getFeatured(origin: GeoPoint | null, signal?: AbortSignal): Promise<NearbyWorker[]>
  getById(id: string, origin: GeoPoint | null, signal?: AbortSignal): Promise<WorkerDetail | null>
}

export const workersService: WorkersService = {
  async search({ query, categoryId, origin, includeBusy = false, radiusKm = SEARCH_DEFAULT_RADIUS_KM, limit = 50 }, signal) {
    const request = requireWorkerRpc().rpc('search_workers', {
      p_query: query?.trim().slice(0, WORKER_SEARCH_QUERY_MAX_LENGTH) || null,
      p_category_id: categoryId || null,
      p_lat: origin?.lat ?? null,
      p_lng: origin?.lng ?? null,
      p_radius_km: radiusKm,
      p_limit: limit,
      p_include_busy: includeBusy,
    })
    const { data, error } = await (signal ? request.abortSignal(signal) : request)
    if (error) throw toDataError(error, 'No se pudo completar la búsqueda. Inténtalo de nuevo.')
    const rows = data ?? []
    const reputation = await workerReviews.reputation(rows.map((worker) => worker.id), signal).catch(() => null)
    return rows.map((row) => toNearbyWorker(row, reputation?.get(row.id) ?? null))
  },

  async browse(filters, offset, signal) {
    const { data, error } = await requireWorkerRpc().rpc('browse_worker_directory', {
      p_query: filters.query?.trim().slice(0, WORKER_SEARCH_QUERY_MAX_LENGTH) || null,
      p_category_id: filters.categoryId || null,
      p_lat: filters.scope === 'zone' ? filters.origin.lat : null,
      p_lng: filters.scope === 'zone' ? filters.origin.lng : null,
      p_radius_km: filters.scope === 'zone' ? filters.radiusKm : SEARCH_DEFAULT_RADIUS_KM,
      p_city_only: filters.scope === 'city',
      p_offset: offset,
    }).abortSignal(signal).single()
    if (error) throw toDataError(error, 'No se pudo consultar el directorio. Inténtalo de nuevo.')

    return {
      counts: data.category_counts,
      total: data.total,
      workers: data.workers.map((row) => toNearbyWorker(row, {
        completedServices: row.completed_services,
        ratingCount: row.rating_count,
        averageRating: row.average_rating,
        positivePercent: row.positive_percent,
      })),
    }
  },

  getFeatured(origin, signal) {
    return workersService.search({ origin, radiusKm: 25, limit: 6 }, signal)
  },

  async getById(id, origin, signal) {
    const request = requireWorkerRpc()
      .rpc('get_public_worker', { p_worker_id: id, p_lat: origin?.lat ?? null, p_lng: origin?.lng ?? null })
    const { data, error } = await (signal ? request.abortSignal(signal) : request).maybeSingle()
    if (error) {
      // Los UUID inválidos en la URL se tratan como un resultado «no encontrado».
      if (error.code === '22P02') return null
      throw toDataError(error, 'No se pudo cargar el perfil del profesional.')
    }
    if (!data) return null
    return { ...toNearbyWorker(data), description: data.description, serviceRadiusKm: data.service_radius_km }
  },
}
