import { Check, Layers, LoaderCircle, LocateFixed, RefreshCw, X } from 'lucide-react'
import { IconButton } from '@/components/ui/IconButton'
import { VECTOR_STYLES, type VectorStyle } from '@/features/map/vectorStyles'
import { useMapDropdown } from '@/features/search/useMapDropdown'

interface MobileMapControlsProps {
  style: VectorStyle
  onStyleChange: (style: VectorStyle) => void
  locating: boolean
  onLocate: () => void
  refreshing: boolean
  refreshDisabled: boolean
  onRefresh: () => void
  reference: string
  results: string
  onOpenResults: () => void
  onClearFilters?: () => void
}

const ACTION_CLASS = 'rounded-full text-primary-800'

export function MobileMapControls({
  style, onStyleChange, locating, onLocate, refreshing, refreshDisabled, onRefresh,
  reference, results, onOpenResults, onClearFilters,
}: MobileMapControlsProps) {
  const { open, setOpen, wrapper, trigger, panelId, close } = useMapDropdown()

  return (
    <div className="md:hidden">
      <div className="search-map-tools pointer-events-none absolute right-2 bottom-6 z-10 flex flex-col gap-1">
        <IconButton icon={locating ? LoaderCircle : LocateFixed} variant="soft" label="Usar mi ubicación"
          aria-busy={locating} aria-disabled={locating} className={`${ACTION_CLASS} pointer-events-auto ${locating ? 'motion-safe:[&>svg]:animate-spin' : ''}`}
          onClick={() => { if (!locating) onLocate() }} />
        <IconButton icon={RefreshCw} variant="soft" label="Actualizar resultados" aria-busy={refreshing}
          aria-disabled={refreshDisabled} className={`${ACTION_CLASS} pointer-events-auto ${refreshing ? 'motion-safe:[&>svg]:animate-spin' : ''}`}
          onClick={() => { if (!refreshDisabled) onRefresh() }} />
        <div ref={wrapper} className="pointer-events-auto relative" onKeyDown={(event) => {
          if (event.key === 'Escape' && open) {
            event.stopPropagation()
            close()
          }
        }} onBlur={(event) => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
        }}>
          <button ref={trigger} type="button" aria-expanded={open} aria-controls={panelId} aria-label="Estilo del mapa"
            className={`${ACTION_CLASS} flex size-11 items-center justify-center bg-white shadow-xs ring-1 ring-border aria-expanded:bg-primary-50`}
            onClick={() => setOpen(!open)}>
            <Layers className="size-5" aria-hidden />
          </button>
          <ul id={panelId} hidden={!open} aria-label="Estilos cartográficos"
            className="search-map-layers absolute right-full bottom-0 mr-1.5 max-h-[min(10rem,calc(100cqh-2rem))] w-34 overflow-y-auto overscroll-contain rounded-lg border border-border bg-white p-1 shadow-lg">
            {Object.entries(VECTOR_STYLES).map(([id, option]) => (
              <li key={id}>
                <button type="button" aria-pressed={style === id}
                  className="flex min-h-11 w-full items-center justify-between gap-1 rounded-md px-2 text-left text-label text-ink aria-pressed:bg-primary-50 aria-pressed:text-primary-800"
                  onClick={() => { onStyleChange(id as VectorStyle); close() }}>
                  {option.label}
                  {style === id && <Check className="size-4 shrink-0" aria-hidden />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="search-map-summary pointer-events-none absolute bottom-6 left-2 z-10 flex flex-col items-start">
        <div className="flex items-center">
          <button type="button" onClick={onOpenResults} aria-label={`Resultados de la zona. ${results}`}
            className="pointer-events-auto flex min-h-11 items-center rounded-sm font-semibold text-primary-800">
            <span className="rounded-full bg-white px-2.5 py-1 text-caption tabular-nums shadow-sm" aria-live="polite">{results}</span>
          </button>
          {onClearFilters && <IconButton icon={X} label="Quitar filtros" onClick={onClearFilters}
            className="pointer-events-auto rounded-full text-primary-800 [&>svg]:size-6 [&>svg]:rounded-full [&>svg]:bg-white [&>svg]:p-0.5 [&>svg]:shadow-sm" />}
        </div>
        <p role="status" className="max-w-43 rounded-sm bg-white/90 px-1.5 py-0.5 text-xs leading-tight text-ink-muted">
          {reference}
        </p>
      </div>
    </div>
  )
}
