import type { SupabaseClient } from '@supabase/supabase-js'
import { requireSupabase } from '@/lib/supabase'
import type { PricingMode } from '@/types/profile'
import type { WorkerAvailability } from '@/types/worker'
import type { PublicWorkerReview } from '@/types/workerReview'

export type PublicWorkerRow = {
  id: string
  first_name: string
  last_initial: string | null
  avatar_url: string | null
  profession: string
  experience_years: number | null
  availability_status: WorkerAvailability
  is_verified: boolean
  category_ids: string[] | null
  pricing_mode: PricingMode | null
  base_rate_bob: number | string | null
  zone_name: string | null
  approx_lat: number | null
  approx_lng: number | null
  distance_km: number | null
}

export type WorkerDirectoryRow = PublicWorkerRow & {
  completed_services: number
  rating_count: number
  average_rating: number | null
  positive_percent: number | null
}

// Contratos de las RPC de las migraciones 0013 a 0015.
type WorkerRpcDatabase = {
  public: {
    Tables: Record<never, never>
    Views: Record<never, never>
    Functions: {
      search_workers: {
        Args: {
          p_query?: string | null
          p_category_id?: string | null
          p_lat?: number | null
          p_lng?: number | null
          p_radius_km?: number
          p_limit?: number
          p_include_busy?: boolean
        }
        Returns: PublicWorkerRow[]
      }
      browse_worker_directory: {
        Args: {
          p_query: string | null
          p_category_id: string | null
          p_lat: number | null
          p_lng: number | null
          p_radius_km: number
          p_city_only: boolean
          p_offset: number
        }
        Returns: { workers: WorkerDirectoryRow[]; category_counts: Record<string, number> | null; total: number }[]
      }
      get_public_worker: {
        Args: { p_worker_id: string; p_lat?: number | null; p_lng?: number | null }
        Returns: (PublicWorkerRow & { description: string; service_radius_km: number })[]
      }
      get_worker_reputation: {
        Args: { p_worker_ids: string[] }
        Returns: {
          worker_id: string
          completed_services: number
          rating_count: number
          average_rating: number | null
          positive_percent: number | null
        }[]
      }
      get_public_worker_reviews: {
        Args: { p_worker_id: string; p_before_at?: string | null; p_before_id?: string | null }
        Returns: PublicWorkerReview[]
      }
      complete_service_request: {
        Args: { p_request_id: string }
        Returns: undefined
      }
      submit_worker_review: {
        Args: { p_request_id: string; p_rating: number; p_comment?: string | null }
        Returns: undefined
      }
    }
  }
}

export function requireWorkerRpc(): Pick<SupabaseClient<WorkerRpcDatabase>, 'rpc'> {
  return requireSupabase()
}
