import { Avatar } from '@/components/ui/Avatar'
import { Card } from '@/components/ui/Card'
import { formatReferencePrice } from '@/features/profile/pricing'
import { AVAILABILITY_META } from '@/features/workers/availability'
import { Rating } from '@/features/workers/components/Rating'
import type { WorkerDetail } from '@/types/worker'
import { getFullName } from '@/utils/format'

export function RequestWorkerCard({ worker, specialty }: { worker: WorkerDetail; specialty?: string }) {
  const name = getFullName(worker)
  const reputation = worker.reputation
  const price = formatReferencePrice(worker.pricingMode, worker.startingPrice?.amount ?? null)

  return (
    <Card as="section" aria-label="Profesional seleccionado" className="flex min-w-0 items-start gap-4">
      <Avatar name={name} src={worker.avatarUrl} size="lg" className="shrink-0" />
      <div className="min-w-0 space-y-1">
        <h2 className="text-heading wrap-anywhere text-ink">{name}</h2>
        <p className="text-body wrap-anywhere text-ink-muted">{[worker.profession, specialty].filter(Boolean).join(' · ')}</p>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-label text-ink-muted">
          <span>{AVAILABILITY_META[worker.availability].label}</span>
          {worker.isVerified && <span>Perfil aprobado</span>}
          {price && <span>Precio orientativo {price}</span>}
        </div>
        {reputation && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-label text-ink-muted">
            {reputation.averageRating !== null && reputation.ratingCount > 0
              ? <Rating value={reputation.averageRating} ratingCount={reputation.ratingCount} />
              : <span>Sin valoraciones todavía</span>}
            <span>{reputation.completedServices} {reputation.completedServices === 1 ? 'servicio completado' : 'servicios completados'}</span>
          </div>
        )}
      </div>
    </Card>
  )
}
