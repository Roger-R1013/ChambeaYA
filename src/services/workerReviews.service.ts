import { toDataError } from '@/features/auth/utils/authErrors'
import { requireWorkerRpc } from '@/lib/workerRpc'
import type { PublicWorkerReview, WorkerReputation, WorkerReviewCursor } from '@/types/workerReview'

export const REVIEW_COMMENT_LIMIT = 1000
const PAGE_SIZE = 10

const MESSAGES: Record<string, string> = {
  journey_unavailable: 'Solo el cliente de una contratación confirmada puede realizar esta acción.',
  service_completion_denied: 'Solo la cuenta de cliente puede confirmar la finalización.',
  service_completion_requires_arrival: 'El profesional debe registrar su llegada antes de que puedas confirmar la finalización.',
  worker_review_ineligible: 'Solo el cliente puede valorar el trabajo después de confirmar su finalización.',
  worker_review_invalid: 'Elige de 1 a 5 estrellas y revisa la longitud del comentario.',
  worker_review_exists: 'Este servicio ya fue valorado. Actualiza el detalle para ver el estado.',
}

function reviewError(error: { message: string; code?: string }, fallback: string) {
  return Object.hasOwn(MESSAGES, error.message) ? new Error(MESSAGES[error.message]) : toDataError(error, fallback)
}

export const workerReviews = {
  async reputation(workerIds: string[], signal?: AbortSignal): Promise<Map<string, WorkerReputation>> {
    if (!workerIds.length) return new Map()
    const request = requireWorkerRpc().rpc('get_worker_reputation', { p_worker_ids: workerIds })
    const { data, error } = await (signal ? request.abortSignal(signal) : request)
    if (error) throw toDataError(error, 'No se pudo cargar la reputación de los profesionales.')
    return new Map((data ?? []).map((row) => [row.worker_id, {
      completedServices: row.completed_services,
      ratingCount: row.rating_count,
      averageRating: row.average_rating,
      positivePercent: row.positive_percent,
    }]))
  },

  async list(workerId: string, before: WorkerReviewCursor | null, signal: AbortSignal): Promise<{
    reviews: PublicWorkerReview[]
    next: WorkerReviewCursor | undefined
  }> {
    const { data, error } = await requireWorkerRpc().rpc('get_public_worker_reviews', {
      p_worker_id: workerId,
      p_before_at: before?.created_at ?? null,
      p_before_id: before?.id ?? null,
    }).abortSignal(signal)
    if (error) throw toDataError(error, 'No se pudieron cargar las reseñas.')
    const rows = data ?? []
    const reviews = rows.slice(0, PAGE_SIZE)
    return { reviews, next: rows.length > PAGE_SIZE ? reviews.at(-1) : undefined }
  },

  async complete(requestId: string): Promise<void> {
    const { error } = await requireWorkerRpc().rpc('complete_service_request', { p_request_id: requestId })
    if (error) throw reviewError(error, 'No se pudo confirmar la finalización.')
  },

  async submit(requestId: string, rating: number, comment: string): Promise<void> {
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error('Elige de 1 a 5 estrellas.')
    if (comment.length > REVIEW_COMMENT_LIMIT) throw new Error('El comentario admite hasta 1000 caracteres.')
    const { error } = await requireWorkerRpc().rpc('submit_worker_review', {
      p_request_id: requestId, p_rating: rating, p_comment: comment.trim() || null,
    })
    if (error) throw reviewError(error, 'No se pudo publicar la valoración.')
  },
}
