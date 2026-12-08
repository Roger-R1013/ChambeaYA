import { useCallback, useMemo, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { LocateFixed, RefreshCw } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { IconButton } from '@/components/ui/IconButton'
import { Select } from '@/components/ui/Select'
import { DEFAULT_LOCATION } from '@/config/app'
import { buildWorkerDetailPath } from '@/config/routes'
import { useCategories } from '@/features/categories/hooks/useCategories'
import { VectorMap, type VectorMarker } from '@/features/map/components/VectorMap'
import { VectorStyleControl } from '@/features/map/components/VectorStyleControl'
import type { VectorStyle } from '@/features/map/vectorStyles'
import { MapCategorySelect } from '@/features/search/components/MapCategorySelect'
import { MobileMapControls } from '@/features/search/components/MobileMapControls'
import { ProfessionalsPanel } from '@/features/search/components/ProfessionalsPanel'
import type { DirectoryScope } from '@/features/search/components/DirectoryScopeControl'
import { SearchBar } from '@/features/search/components/SearchBar'
import type { SearchSheetPosition } from '@/features/search/components/SearchSheetHandle'
import { useDirectoryPages, type DirectoryLoader } from '@/features/search/useDirectoryPages'
import { SEARCH_MOBILE_MEDIA } from '@/features/search/useSearchViewport'
import { useGeolocation } from '@/hooks/useGeolocation'
import {
  SEARCH_DEFAULT_RADIUS_KM,
  SEARCH_MAX_RADIUS_KM,
  SEARCH_MIN_RADIUS_KM,
  WORKER_SEARCH_QUERY_MAX_LENGTH,
  workersService,
} from '@/services/workers.service'
import type { NearbyWorker } from '@/types/worker'
import { getFullName, getInitials } from '@/utils/format'
import '@/features/search/search-mobile.css'

const RADIUS_OPTIONS = Array.from(
  { length: SEARCH_MAX_RADIUS_KM - SEARCH_MIN_RADIUS_KM + 1 },
  (_, index) => SEARCH_MIN_RADIUS_KM + index,
)
const NO_WORKERS: NearbyWorker[] = []

export function SearchPage() {
  const { pathname, search, hash } = useLocation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const categories = useCategories()
  const { state: geolocation, request: requestLocation } = useGeolocation()
  const [mapStyle, setMapStyle] = useState<VectorStyle>('liberty')
  const [scope, setScope] = useState<DirectoryScope>('zone')
  const [sheetPosition, setSheetPosition] = useState<SearchSheetPosition>('collapsed')
  const [selection, setSelection] = useState<{
    id: string; loader: DirectoryLoader; reveal: boolean
  } | null>(null)

  const query = (searchParams.get('q') ?? '').trim().slice(0, WORKER_SEARCH_QUERY_MAX_LENGTH)
  const categoryId = searchParams.get('category')?.trim() || null
  const requestedRadius = Number(searchParams.get('radius'))
  const radiusKm = RADIUS_OPTIONS.includes(requestedRadius) ? requestedRadius : SEARCH_DEFAULT_RADIUS_KM
  const category = categories.data?.find((item) => item.id === categoryId)
  const viewerPoint = 'point' in geolocation ? geolocation.point : null
  const { lat, lng } = viewerPoint ?? DEFAULT_LOCATION.point
  const reference = viewerPoint ? 'Tu ubicación' : `Centro de ${DEFAULT_LOCATION.label}`
  const geolocationMessage = 'message' in geolocation ? geolocation.message : null

  const loadLocal = useCallback<DirectoryLoader>((offset, signal) =>
    workersService.browse({ scope: 'zone', query, categoryId, radiusKm, origin: { lat, lng } }, offset, signal),
  [query, categoryId, radiusKm, lat, lng])
  const loadCity = useCallback<DirectoryLoader>((offset, signal) =>
    workersService.browse({ scope: 'city', query, categoryId }, offset, signal), [query, categoryId])
  // Las páginas de resultados de ciudad se conservan en caché al cambiar de alcance. Se recargan cuando la vista de ciudad visible las necesita.
  const zone = useDirectoryPages(loadLocal, JSON.stringify([query, lat, lng, radiusKm]), true)
  const city = useDirectoryPages(scope === 'city' ? loadCity : null, null, scope === 'city')
  const localWorkers = zone.data?.workers ?? NO_WORKERS
  const localById = useMemo(() => new Map(localWorkers.map((worker) => [worker.id, worker])), [localWorkers])
  const selectedWorker = selection?.loader === loadLocal ? localById.get(selection.id)
    : scope === 'city' && selection?.loader === loadCity ? city.data?.workers.find((worker) => worker.id === selection.id) : undefined
  const selectedId = selectedWorker?.id
  const temporaryWorker = selectedWorker && !localById.has(selectedWorker.id) ? selectedWorker : undefined
  const selectedLat = selectedWorker?.location?.lat
  const selectedLng = selectedWorker?.location?.lng
  const reveal = useMemo(() => selection?.reveal && selectedLat !== undefined && selectedLng !== undefined
    ? { lat: selectedLat, lng: selectedLng } : undefined, [selection, selectedLat, selectedLng])
  const focus = useMemo(() => ({ point: viewerPoint ?? DEFAULT_LOCATION.point, zoom: viewerPoint ? 14 : 13 }), [viewerPoint])

  const markers = useMemo(() => {
    const workerMarkers: VectorMarker[] = (temporaryWorker ? [...localWorkers, temporaryWorker] : localWorkers).flatMap((worker) => {
      if (!worker.location) return []
      const name = getFullName(worker)
      return [{
        id: worker.id, kind: 'worker', point: worker.location, label: `${name}, ${worker.profession}`,
        text: getInitials(name), avatar: worker.avatarUrl,
        selected: worker.id === selectedId, available: worker.availability === 'available',
      }]
    })
    if (viewerPoint) workerMarkers.push({ id: 'viewer', kind: 'viewer', point: viewerPoint, label: 'Tu ubicación' })
    return workerMarkers
  }, [localWorkers, selectedId, temporaryWorker, viewerPoint])

  const onMarkerSelect = useCallback((id: string) => {
    setSelection({ id, loader: id === temporaryWorker?.id ? loadCity : loadLocal, reveal: !window.matchMedia(SEARCH_MOBILE_MEDIA).matches })
    setSheetPosition((position) => position === 'collapsed' ? 'middle' : position)
  }, [loadCity, loadLocal, temporaryWorker?.id])

  function updateFilters(changes: Partial<Record<'q' | 'category' | 'radius', string>>) {
    const next = new URLSearchParams(searchParams)
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    if (next.toString() !== searchParams.toString()) {
      navigate({ pathname, search: next.toString(), hash }, { preventScrollReset: true })
    }
  }

  function changeScope(next: DirectoryScope) {
    setSelection(null)
    setScope(next)
  }

  function locate() {
    setSheetPosition('collapsed')
    requestLocation()
  }

  function refreshResults() {
    zone.refresh()
    if (scope === 'city') city.refresh()
  }

  function openLocalResults() {
    changeScope('zone')
    setSheetPosition((position) => position === 'collapsed' ? 'middle' : position)
  }

  function clearFilters() {
    updateFilters({ q: '', category: '' })
  }

  const refreshing = zone.isLoading || (scope === 'city' && city.isLoading)
  const refreshDisabled = refreshing || zone.isLoadingMore || (scope === 'city' && city.isLoadingMore)

  const localStatus = zone.data
    ? `${zone.data.total} ${zone.data.total === 1 ? 'resultado' : 'resultados'}`
    : zone.isLoading ? 'Buscando…' : 'Ver resultados'
  const scopeSummary = [
    scope === 'city' ? DEFAULT_LOCATION.label : `${reference} · ${radiusKm} km`,
    category?.name,
    query,
  ].filter(Boolean).join(' · ')

  return (
    <div className="search-workspace grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] gap-2 pt-2 pr-[max(0.5rem,env(safe-area-inset-right))] pb-2 pl-[max(0.5rem,env(safe-area-inset-left))] md:grid-cols-[minmax(0,1fr)_minmax(17rem,24%)] md:grid-rows-1 lg:gap-3 lg:p-3">
      <div id="search-map" className="min-h-0 min-w-0 [container-type:size]">
        <h1 id="search-map-title" className="sr-only">Buscar profesionales</h1>
        <VectorMap label="Mapa de servicios" className="search-map size-full max-md:rounded-none max-md:border-0" style={mapStyle}
          focus={focus} reveal={reveal} centerReveal revealZoom={15} markers={markers} onSelect={onMarkerSelect}
          noticeClassName="search-map-notice top-auto right-3 bottom-[4.5rem] max-w-sm" controlsBeforeMap>
          <div className="search-map-primary pointer-events-none absolute top-2 right-13 left-2 z-10 flex max-w-lg flex-col gap-1.5 md:top-3 md:right-12 md:left-3">
            <SearchBar key={query} compact id="search-page-input" defaultValue={query}
              maxLength={WORKER_SEARCH_QUERY_MAX_LENGTH} className="pointer-events-auto"
              onSearch={(value) => updateFilters({ q: value })} />
            <div className="search-map-filters pointer-events-auto z-10 grid w-fit max-w-full grid-cols-[minmax(0,auto)_auto_auto] items-center gap-1.5">
              <MapCategorySelect categories={categories} categoryId={categoryId} counts={zone.counts}
                onChange={(id) => updateFilters({ category: id })} />
              <Select aria-label="Radio de búsqueda" title="Radio de búsqueda" className="h-11 pl-2 pr-8 text-base [&+svg]:right-2 [&+svg]:size-4"
                value={radiusKm} onChange={(event) => updateFilters({ radius: event.target.value })}>
                {RADIUS_OPTIONS.map((radius) => <option key={radius} value={radius}>{radius} km</option>)}
              </Select>
              <Button variant="outline" size="sm" aria-label="Usar mi ubicación" title="Usar mi ubicación"
                leftIcon={LocateFixed} className="h-11 min-w-11 gap-0 px-2 shadow-sm max-md:hidden sm:gap-1.5 sm:px-3 [&>span]:hidden sm:[&>span]:inline"
                isLoading={geolocation.status === 'requesting'} onClick={locate}>
                Usar mi ubicación
              </Button>
            </div>

            <div className="hidden flex-wrap items-center gap-1.5 md:flex">
              <p className="rounded-md bg-white/95 px-2 py-1.5 text-caption text-ink-muted shadow-sm" role="status">
                {reference}
              </p>
              {(query || categoryId) && (
                <Button variant="inverse" size="sm" className="pointer-events-auto min-h-11 px-2.5"
                  onClick={clearFilters}>Quitar filtros</Button>
              )}
            </div>
            {(geolocationMessage || zone.error) && (
              <div className="search-map-messages contents">
                {geolocationMessage && <Alert tone="info" className="py-1.5 max-md:px-2 max-md:text-caption">{geolocationMessage}</Alert>}
                {zone.error && <Alert className="py-1.5 max-md:px-2 max-md:text-caption">{zone.error}</Alert>}
              </div>
            )}
          </div>

          <div className="pointer-events-none absolute right-2 bottom-6 left-2 z-10 hidden flex-wrap items-end justify-between gap-1.5 md:right-3 md:left-3 md:flex">
            <div className="pointer-events-auto">
              <VectorStyleControl value={mapStyle} onChange={setMapStyle} className="h-11 text-base md:text-label" />
            </div>
            <div className="pointer-events-auto flex items-center gap-1.5">
              <IconButton icon={RefreshCw} variant="soft" label="Actualizar resultados"
                disabled={refreshDisabled} onClick={refreshResults} />
              <Button variant="inverse" size="sm" className="h-11 px-2.5" onClick={openLocalResults}>{localStatus}</Button>
            </div>
          </div>
          <MobileMapControls style={mapStyle} onStyleChange={setMapStyle}
            locating={geolocation.status === 'requesting'} onLocate={locate}
            refreshing={refreshing} refreshDisabled={refreshDisabled} onRefresh={refreshResults}
            reference={reference} results={localStatus} onOpenResults={openLocalResults}
            onClearFilters={query || categoryId ? clearFilters : undefined} />
        </VectorMap>
      </div>

      <ProfessionalsPanel position={sheetPosition} onPositionChange={setSheetPosition}
        scope={scope} onScopeChange={changeScope} scopeSummary={scopeSummary}
        directory={scope === 'zone' ? zone : city}
        selection={selectedWorker} outsideMapResults={Boolean(temporaryWorker)} onClearSelection={() => setSelection(null)}
        onViewProfile={(worker) => navigate(buildWorkerDetailPath(worker.id, pathname + search + hash))}
        onShowOnMap={(worker) => {
          if (!worker.location) return
          setSelection({ id: worker.id, loader: scope === 'city' ? loadCity : loadLocal, reveal: true })
          setSheetPosition('middle')
        }} />
    </div>
  )
}
