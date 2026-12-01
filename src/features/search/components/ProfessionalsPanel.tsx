import { useId } from 'react'
import { ChevronDown, MapPinOff, SearchX } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { LoadingState } from '@/components/ui/LoadingState'
import { WorkerCard } from '@/features/workers/components/WorkerCard'
import type { useDirectoryPages } from '@/features/search/useDirectoryPages'
import { cn } from '@/lib/cn'
import type { NearbyWorker } from '@/types/worker'

export type DirectoryScope = 'city' | 'zone'

interface ProfessionalsPanelProps {
  expanded: boolean
  onToggle: () => void
  scope: DirectoryScope
  onScopeChange: (scope: DirectoryScope) => void
  scopeSummary: string
  directory: ReturnType<typeof useDirectoryPages>
  localWorkerIds: ReadonlySet<string>
  selection?: NearbyWorker
  onClearSelection: () => void
  onViewProfile: (worker: NearbyWorker) => void
  onShowOnMap: (worker: NearbyWorker) => void
}

const SCOPES = [
  { id: 'city', label: 'Toda Santa Cruz' },
  { id: 'zone', label: 'Destacados de tu zona' },
] as const

export function ProfessionalsPanel({
  expanded, onToggle, scope, onScopeChange, scopeSummary, directory, localWorkerIds,
  selection, onClearSelection, onViewProfile, onShowOnMap,
}: ProfessionalsPanelProps) {
  const bodyId = useId()
  const workers = directory.data?.workers ?? []
  const featured = workers.filter((worker) => worker.availability === 'available' && (worker.reputation?.ratingCount ?? 0) > 0)
  const featuredIds = new Set(featured.map((worker) => worker.id))
  const others = workers.filter((worker) => !featuredIds.has(worker.id))

  function renderWorkers(group: NearbyWorker[]) {
    return (
      <ul className="flex flex-col gap-2.5">
        {group.map((worker) => (
          <li key={worker.id}>
            <WorkerCard worker={worker} compact onViewProfile={onViewProfile}
              onShowOnMap={localWorkerIds.has(worker.id) ? onShowOnMap : undefined} />
          </li>
        ))}
      </ul>
    )
  }

  return (
    <aside aria-label="Profesionales destacados" className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-white">
      <button type="button" aria-expanded={expanded} aria-controls={bodyId} onClick={onToggle}
        className="flex min-h-12 shrink-0 items-center justify-between gap-2 px-3 text-left text-heading text-ink focus-visible:outline-offset-[-3px] md:hidden">
        Profesionales destacados
        <ChevronDown className={cn('size-5 shrink-0 text-primary-700', !expanded && 'rotate-180')} aria-hidden />
      </button>
      <div id={bodyId} className={cn('min-h-0 flex-1 flex-col md:flex', expanded ? 'flex' : 'hidden')}>
        <div className="shrink-0 border-b border-border/70 px-2.5 pb-2 md:p-3">
          <h2 className="hidden text-heading text-ink md:block">Profesionales destacados</h2>
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-surface-muted p-1 md:mt-2" role="group" aria-label="Alcance de los destacados">
            {SCOPES.map(({ id, label }) => (
              <button key={id} type="button" aria-pressed={scope === id} onClick={() => onScopeChange(id)}
                className="min-h-11 rounded-md px-1 text-caption leading-tight font-semibold text-ink-muted hover:text-ink aria-pressed:bg-white aria-pressed:text-primary-800 aria-pressed:shadow-sm">
                {label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 wrap-anywhere text-caption text-ink-muted">{scopeSummary}</p>
        </div>
        <div key={selection?.id ?? scope} aria-busy={directory.isLoading} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-2.5 md:p-3">
          {selection ? (
            <div className="space-y-2.5">
              <h3 className="text-label font-semibold text-ink">Profesional seleccionado en el mapa</h3>
              <WorkerCard worker={selection} compact onViewProfile={onViewProfile} />
              <Button variant="secondary" size="sm" onClick={onClearSelection}>Ver todos los resultados</Button>
            </div>
          ) : (
            <>
              {directory.isLoading && !directory.data && <LoadingState label="Buscando profesionales…" />}
              {directory.error && <Alert>{directory.error}</Alert>}
              {directory.error && <Button variant="secondary" size="sm" onClick={directory.refresh}>Reintentar</Button>}
              {directory.data && workers.length === 0 && (
                <EmptyState icon={scope === 'zone' ? MapPinOff : SearchX}
                  title={scope === 'zone' ? 'Sin profesionales en este radio' : 'Sin profesionales en Santa Cruz de la Sierra'}
                  description={scope === 'zone' ? 'Prueba con otro radio o cambia los filtros.' : 'Prueba con otra categoría o cambia la búsqueda.'} />
              )}
              {featured.length > 0 && renderWorkers(featured)}
              {others.length > 0 && (
                <section className="space-y-2">
                  <h3 className="text-label font-semibold text-ink">Otros profesionales{scope === 'zone' ? ' de la zona' : ' de Santa Cruz'}</h3>
                  {featured.length === 0 && <p className="text-caption text-ink-muted">Aún no hay profesionales disponibles con valoraciones para estos filtros.</p>}
                  {renderWorkers(others)}
                </section>
              )}
              {directory.moreError && <Alert>{directory.moreError}</Alert>}
              {directory.hasMore && (
                <Button fullWidth variant="secondary" size="sm" disabled={directory.isLoading}
                  isLoading={directory.isLoadingMore} onClick={directory.loadMore}>Cargar más profesionales</Button>
              )}
            </>
          )}
        </div>
      </div>
    </aside>
  )
}
