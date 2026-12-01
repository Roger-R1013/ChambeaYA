import { useRef, useState, type FormEvent } from 'react'
import { Check, Star } from 'lucide-react'
import { Link } from 'react-router'
import { Section } from '@/components/layout/Section'
import { Alert } from '@/components/ui/Alert'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { buttonStyles } from '@/components/ui/button.styles'
import { Card } from '@/components/ui/Card'
import { FormField } from '@/components/ui/FormField'
import { Textarea } from '@/components/ui/Textarea'
import { buildWorkerDetailPath } from '@/config/routes'
import { cn } from '@/lib/cn'
import { REVIEW_COMMENT_LIMIT, workerReviews } from '@/services/workerReviews.service'
import type { ServiceRequestDetail } from '@/types/serviceRequest'
import { requestSchedule } from './presentation'

function ConfirmCompletion({ requestId, onSaved }: { requestId: string; onSaved: () => void }) {
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inFlight = useRef(false)

  async function confirm() {
    if (inFlight.current) return
    inFlight.current = true
    setSaving(true)
    setError(null)
    try {
      await workerReviews.complete(requestId)
      onSaved()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo confirmar la finalización.')
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  return (
    <>
      <p className="text-label text-ink-muted">Confirma la finalización cuando el profesional haya terminado el trabajo.</p>
      {error && <Alert>{error}</Alert>}
      {confirming ? (
        <div className="flex flex-wrap gap-2">
          <Button leftIcon={Check} onClick={confirm} isLoading={saving} loadingText="Confirmando...">Confirmar finalización</Button>
          <Button variant="ghost" disabled={saving} onClick={() => { setConfirming(false); setError(null) }}>Volver</Button>
        </div>
      ) : (
        <Button className="self-start" onClick={() => setConfirming(true)}>Marcar trabajo como finalizado</Button>
      )}
    </>
  )
}

function ReviewForm({ request, onSaved }: { request: ServiceRequestDetail; onSaved: () => void }) {
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inFlight = useRef(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    inFlight.current = true
    setSaving(true)
    setError(null)
    try {
      await workerReviews.submit(request.id, rating, comment)
      onSaved()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo publicar la valoración.')
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex max-w-lg flex-col gap-4">
      <div className="flex items-center gap-3">
        <Avatar name={request.worker_name} src={request.worker_avatar_url ?? undefined} size="md" />
        <div className="min-w-0">
          <p className="wrap-break-word text-label font-semibold text-ink">{request.worker_name}</p>
          <p className="wrap-break-word text-caption text-ink-muted">
            {request.category_name} · {requestSchedule(request.requested_date, request.requested_time)}
          </p>
        </div>
      </div>
      <fieldset disabled={saving}>
        <legend className="mb-1 text-label text-ink">Tu calificación</legend>
        <div className="flex flex-wrap gap-1">
          {[1, 2, 3, 4, 5].map((value) => (
            <label key={value} className="cursor-pointer">
              <input type="radio" name="worker-rating" value={value} checked={value === rating}
                onChange={() => setRating(value)} className="peer sr-only" required />
              <span className="sr-only">{value} {value === 1 ? 'estrella' : 'estrellas'}</span>
              <span className="flex size-10 items-center justify-center rounded-md hover:bg-surface peer-focus-visible:ring-2 peer-focus-visible:ring-primary-600">
                <Star className={cn('size-6', value <= rating ? 'fill-accent-500 text-accent-500' : 'text-ink-subtle')} aria-hidden />
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <FormField id="worker-review-comment" label="Comentario opcional"
        hint="Se publicará en el perfil del profesional. Evita incluir datos personales.">
        {(control) => <Textarea {...control} rows={4} value={comment} maxLength={REVIEW_COMMENT_LIMIT}
          disabled={saving} onChange={(event) => setComment(event.target.value)} />}
      </FormField>
      {error && <Alert>{error}</Alert>}
      <Button type="submit" className="self-start" disabled={rating === 0} isLoading={saving} loadingText="Publicando...">
        Publicar valoración
      </Button>
    </form>
  )
}

export function ServiceCompletion({ request, onCompleted, onReviewed }: {
  request: ServiceRequestDetail
  onCompleted: () => void
  onReviewed: () => void
}) {
  if (request.status !== 'accepted' || request.journey_status !== 'arrived') return null

  return (
    <Card padding="lg">
      <Section id="service-completion" title={request.completed_at ? 'Valorar el servicio' : 'Finalización del servicio'}>
        {!request.completed_at ? <ConfirmCompletion requestId={request.id} onSaved={onCompleted} /> : (
          request.review_submitted ? (
            <>
              <p className="text-label text-ink-muted">Ya publicaste una valoración para este servicio.</p>
              <Link to={buildWorkerDetailPath(request.worker_id) + '#worker-reviews'}
                className={buttonStyles({ variant: 'secondary', className: 'self-start' })}>Ver reseñas del profesional</Link>
            </>
          ) : (
            <>
              <p className="text-label text-ink-muted">La valoración es voluntaria. Puedes publicarla ahora o volver más tarde.</p>
              <ReviewForm request={request} onSaved={onReviewed} />
            </>
          )
        )}
      </Section>
    </Card>
  )
}
