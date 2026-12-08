import { useCallback, useState } from 'react'
import { LocateFixed, SearchX } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { DirectoryScopeControl, type DirectoryScope } from '@/features/search/components/DirectoryScopeControl'
import { useDirectoryPages, type DirectoryLoader } from '@/features/search/useDirectoryPages'
import { useGeolocation } from '@/hooks/useGeolocation'
import { SEARCH_DEFAULT_RADIUS_KM, workersService } from '@/services/workers.service'
import type { NearbyWorker } from '@/types/worker'
import { WorkerCard } from './WorkerCard'
import { WorkerCardSkeleton } from './WorkerCardSkeleton'

const GRID = 'grid gap-4 sm:grid-cols-2 xl:grid-cols-3'

export function FeaturedWorkers({ categoryId, onViewProfile }: {
  categoryId: string | null
  onViewProfile: (worker: NearbyWorker) => void
}) {
  const [scope, setScope] = useState<DirectoryScope>('city')
  const { state: location, request } = useGeolocation({ autoIfGranted: scope === 'zone' })
  const point = 'point' in location ? location.point : null
  const lat = point?.lat
  const lng = point?.lng
  const hasOrigin = lat !== undefined && lng !== undefined && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
  const load = useCallback<DirectoryLoader>((offset, signal) => workersService.browse(
    scope === 'zone' && lat !== undefined && lng !== undefined
      ? { scope, categoryId, origin: { lat, lng }, radiusKm: SEARCH_DEFAULT_RADIUS_KM }
      : { scope: 'city', categoryId }, offset, signal,
  ), [scope, categoryId, lat, lng])
  const enabled = scope === 'city' || hasOrigin
  const directory = useDirectoryPages(enabled ? load : null, null, enabled)
  const workers = directory.data?.workers ?? []
  const featured = workers.filter(isFeatured)
  const available = workers.filter((worker) => !isFeatured(worker))
  const showCity = () => setScope('city')

  function renderGroup(title: string, group: NearbyWorker[]) {
    if (!group.length) return null
    return <div className="space-y-2">
      <h3 className="text-label font-semibold text-ink">{title}</h3>
      <ul className={GRID}>
        {group.map((worker) => <li key={worker.id}><WorkerCard worker={worker} onViewProfile={onViewProfile} /></li>)}
      </ul>
    </div>
  }

  return <div className="space-y-4" aria-busy={directory.isLoading}>
    <div className="max-w-sm"><DirectoryScopeControl scope={scope} onChange={setScope} /></div>
    {!enabled && <div className="space-y-3">
      <p className="text-body text-ink-muted">{'message' in location ? location.message : 'Usa tu ubicación para encontrar profesionales que cubren tu zona.'}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" leftIcon={LocateFixed} onClick={request}
          isLoading={location.status === 'requesting'}>Usar mi ubicación</Button>
        <Button variant="outline" onClick={showCity}>Explorar toda Santa Cruz</Button>
      </div>
    </div>}
    {directory.isLoading && !directory.data && <div className={GRID} aria-label="Cargando profesionales">
      {Array.from({ length: 3 }, (_, index) => <WorkerCardSkeleton key={index} />)}
    </div>}
    {directory.error && <div className="space-y-2">
      <Alert>{directory.error}</Alert>
      <Button variant="outline" onClick={directory.refresh}>Reintentar consulta</Button>
    </div>}
    {!directory.isLoading && directory.data && !workers.length && <div className="space-y-2">
      <EmptyState icon={SearchX} title="No encontramos profesionales"
        description={scope === 'city' ? 'Actualmente no hay profesionales que cumplan los filtros seleccionados.'
          : 'Por ahora no encontramos profesionales cerca de tu ubicación. Puedes explorar toda Santa Cruz.'} />
      {scope === 'zone' && <Button variant="outline" onClick={showCity}>Explorar toda Santa Cruz</Button>}
    </div>}
    {renderGroup('Destacados por sus valoraciones', featured)}
    {renderGroup(featured.length ? 'Otros profesionales' : 'Resultados', available)}
    {directory.moreError && <Alert>{directory.moreError}</Alert>}
    {directory.hasMore && <Button variant="outline" onClick={directory.loadMore}
      disabled={directory.isLoading} isLoading={directory.isLoadingMore}>Cargar más profesionales</Button>}
  </div>
}

function isFeatured(worker: NearbyWorker) {
  return worker.availability === 'available' && (worker.reputation?.ratingCount ?? 0) > 0
}
