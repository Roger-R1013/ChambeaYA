import { useId } from 'react'
import { ChevronRight, MapPin, ShieldCheck } from 'lucide-react'
import { Avatar } from '@/components/ui/Avatar'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { cn } from '@/lib/cn'
import type { NearbyWorker } from '@/types/worker'
import { formatDistance, formatMoney, getFullName } from '@/utils/format'
import { AVAILABILITY_META } from '../availability'
import { Rating } from './Rating'

export interface WorkerCardProps {
  worker: NearbyWorker
  onViewProfile: (worker: NearbyWorker) => void
  onShowOnMap?: (worker: NearbyWorker) => void
  compact?: boolean
}

export function WorkerCard({ worker, onViewProfile, onShowOnMap, compact = false }: WorkerCardProps) {
  const fullName = getFullName(worker)
  const availability = AVAILABILITY_META[worker.availability]
  const titleId = useId()
  const reputation = worker.reputation

  return (
    <Card as="article" interactive padding="none" aria-labelledby={titleId} className="flex flex-col">
      <div className={cn('flex gap-3.5 p-4', compact && 'gap-2.5 p-3')}>
        <Avatar name={fullName} src={worker.avatarUrl} size={compact ? 'md' : 'lg'} status={availability.avatarStatus} />

        <div className="flex min-w-0 flex-1 flex-col">
          <div className={cn('flex items-start justify-between gap-2', compact && 'flex-wrap justify-start gap-x-2 gap-y-0.5')}>
            <h3 id={titleId} className={cn('truncate text-body font-semibold text-ink', compact && 'wrap-anywhere whitespace-normal')}>
              {fullName}
            </h3>
            <Badge tone={availability.tone} dot className="shrink-0">
              {availability.label}
            </Badge>
          </div>
          <p className={cn('truncate text-label font-normal text-ink-muted', compact && 'wrap-anywhere whitespace-normal')}>{worker.profession}</p>

          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-ink-muted">
            {reputation ? (
              <>
                <span>{reputation.completedServices} {reputation.completedServices === 1 ? 'servicio realizado' : 'servicios realizados'}</span>
                {reputation.averageRating === null
                  ? <span>Sin valoraciones todavía</span>
                  : <Rating value={reputation.averageRating} ratingCount={reputation.ratingCount} />}
                {compact && reputation.positivePercent !== null && <span>{reputation.positivePercent} % positivas</span>}
              </>
            ) : <span>Reputación no disponible</span>}
            {worker.isVerified && <Badge tone="success" icon={ShieldCheck}>Identidad verificada</Badge>}
          </div>

          {(worker.experienceYears !== null || worker.distanceKm !== null || worker.zoneName) && (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              {worker.experienceYears !== null && (
                <span className="text-caption text-ink-muted">
                  {worker.experienceYears === 1 ? '1 año' : `${worker.experienceYears} años`} de experiencia
                </span>
              )}
              {(worker.distanceKm !== null || worker.zoneName) && (
                <span className="inline-flex items-center gap-1 text-caption text-ink-muted">
                  <MapPin className="size-3.5 text-primary-600" strokeWidth={2} aria-hidden />
                  {worker.distanceKm === null ? worker.zoneName : (
                    <>
                      <span className="sr-only">Distancia aproximada: </span>
                      {formatDistance(worker.distanceKm)}
                    </>
                  )}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      <div className={cn('mt-auto flex items-center justify-between gap-3 border-t border-border/70 px-4 py-3', compact && 'flex-wrap gap-1 px-3 py-2')}>
        {worker.startingPrice && (
          <p className="flex flex-col">
            <span className="text-micro font-medium tracking-wide text-ink-subtle uppercase">Desde</span>
            <span className="text-heading leading-tight text-ink">{formatMoney(worker.startingPrice)}</span>
          </p>
        )}
        <div className="ml-auto flex flex-wrap justify-end gap-2">
          {onShowOnMap && (
            <Button variant="outline" size="sm" leftIcon={MapPin} disabled={!worker.location}
              className={compact ? 'min-h-11 px-2.5' : undefined} onClick={() => onShowOnMap(worker)}
              aria-label={worker.location ? `Ver a ${fullName} en el mapa` : 'Ubicación laboral pública no disponible'}>
              Ver en el mapa
            </Button>
          )}
          {onShowOnMap && !worker.location && <p className="w-full text-right text-caption text-ink-muted">Ubicación pública no disponible</p>}
          <Button
            variant={compact ? 'primary' : 'secondary'}
            size="sm"
            className={compact ? 'min-h-11 px-2.5' : undefined}
            rightIcon={ChevronRight}
            onClick={() => onViewProfile(worker)}
            aria-label={`Ver perfil de ${fullName}`}
          >
            Ver perfil
          </Button>
        </div>
      </div>
    </Card>
  )
}
