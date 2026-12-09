import { useCallback, useState } from 'react'
import { Section } from '@/components/layout/Section'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { LoadingState } from '@/components/ui/LoadingState'
import { useAsyncData } from '@/hooks/useAsyncData'
import { workerReviews } from '@/services/workerReviews.service'
import type { WorkerReviewCursor } from '@/types/workerReview'
import { Rating } from './Rating'

const DATE = new Intl.DateTimeFormat('es-BO', { dateStyle: 'medium', timeZone: 'America/La_Paz' })
const PERCENT = new Intl.NumberFormat('es-BO', { style: 'percent', maximumFractionDigits: 1 })

export function WorkerReviewsSection({ workerId }: { workerId: string }) {
  const [cursors, setCursors] = useState<WorkerReviewCursor[]>([])
  const [reviewRefresh, setReviewRefresh] = useState(0)
  const [reputationRefresh, setReputationRefresh] = useState(0)
  const cursor = cursors.at(-1) ?? null
  const loadReputation = useCallback(async (signal: AbortSignal) => {
    const stats = await workerReviews.reputation([workerId], signal)
    return stats.get(workerId)
  }, [workerId])
  const loadReviews = useCallback((signal: AbortSignal) => workerReviews.list(workerId, cursor, signal), [workerId, cursor])
  const reputation = useAsyncData(loadReputation, { refreshKey: reputationRefresh })
  const pages = useAsyncData(loadReviews, { refreshKey: reviewRefresh })
  const stats = reputation.data
  const next = pages.data?.next

  return (
    <Card>
      <Section id="worker-reviews" title="Reputación y reseñas" className="gap-2.5">
        {reputation.status === 'loading' && <LoadingState label="Cargando reputación..." className="py-3" />}
        {reputation.status === 'error' && (
          <div className="flex flex-wrap items-center gap-2">
            <Alert>{reputation.error.message}</Alert>
            <Button variant="secondary" size="sm" onClick={() => setReputationRefresh((key) => key + 1)}>Reintentar</Button>
          </div>
        )}
        {stats && (
          <dl className="flex flex-wrap gap-x-4 gap-y-2 rounded-md bg-surface/70 p-2.5 text-caption">
            <div className="min-w-0 flex-1 basis-28">
              <dt className="text-ink-muted">Servicios realizados</dt>
              <dd className="text-label font-semibold text-ink">{stats.completedServices}</dd>
            </div>
            <div className="min-w-0 flex-1 basis-28">
              <dt className="text-ink-muted">Calificación promedio</dt>
              <dd>{stats.averageRating === null
                ? 'Sin valoraciones todavía'
                : <Rating value={stats.averageRating} ratingCount={stats.ratingCount} />}</dd>
            </div>
            <div className="min-w-0 flex-1 basis-28">
              <dt className="text-ink-muted">Valoraciones positivas</dt>
              <dd className="text-label font-semibold">{stats.positivePercent === null ? 'Sin valoraciones todavía' : PERCENT.format(stats.positivePercent / 100)}</dd>
            </div>
          </dl>
        )}

        {pages.status === 'loading' && <LoadingState label="Cargando reseñas..." className="py-3" />}
        {pages.status === 'error' && (
          <div className="flex flex-wrap items-center gap-2">
            <Alert>{pages.error.message}</Alert>
            <Button variant="secondary" size="sm" onClick={() => setReviewRefresh((key) => key + 1)}>Reintentar</Button>
          </div>
        )}
        {pages.data && (pages.data.reviews.length === 0 ? (
          <p className="text-label text-ink-muted">No hay reseñas publicadas.</p>
        ) : (
          <ul className="divide-y divide-border/70" aria-label="Reseñas de clientes">
            {pages.data.reviews.map((review) => (
              <li key={review.id} className="flex flex-col gap-1 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <p className="text-label font-semibold text-ink">
                    {review.author_initial ? 'Cliente ' + review.author_initial + '.' : 'Cliente de ChambeaYA!'}
                  </p>
                  <time dateTime={review.created_at} className="text-caption text-ink-subtle">
                    {DATE.format(new Date(review.created_at))}
                  </time>
                </div>
                <Rating value={review.rating} />
                {review.comment && <p className="wrap-break-word text-label whitespace-pre-wrap text-ink-muted">{review.comment}</p>}
              </li>
            ))}
          </ul>
        ))}
        {(cursors.length > 0 || next) && (
          <div className="flex flex-wrap gap-2">
            {cursors.length > 0 && <Button variant="secondary" size="sm" onClick={() => setCursors((items) => items.slice(0, -1))}>Página anterior</Button>}
            {next && <Button variant="secondary" size="sm" onClick={() => setCursors((items) => [...items, next])}>Más reseñas</Button>}
          </div>
        )}
      </Section>
    </Card>
  )
}
