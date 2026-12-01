import { createElement, useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, Grid2X2 } from 'lucide-react'
import { buttonStyles } from '@/components/ui/button.styles'
import { getCategoryIcon } from '@/features/categories/categoryIcons'
import type { AsyncState } from '@/hooks/useAsyncData'
import { cn } from '@/lib/cn'
import type { Category } from '@/types/category'

interface MapCategorySelectProps {
  categories: AsyncState<Category[]>
  categoryId: string | null
  counts: Record<string, number> | null
  onChange: (id: string) => void
}

export function MapCategorySelect({ categories, categoryId, counts, onChange }: MapCategorySelectProps) {
  const [open, setOpen] = useState(false)
  const wrapper = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const selected = categories.data?.find((option) => option.id === categoryId)

  useEffect(() => {
    if (!open) return
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  return (
    <div ref={wrapper} className="relative min-w-0" onKeyDown={(event) => {
      if (event.key === 'Escape' && open) {
        event.stopPropagation()
        close()
      }
    }} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
    }}>
      <button ref={trigger} type="button" aria-controls={panelId} aria-expanded={open}
        className={buttonStyles({ variant: 'outline', size: 'sm', className: 'h-11 w-full gap-1 px-2 shadow-sm sm:gap-2 sm:px-3' })}
        onClick={() => setOpen(!open)}>
        {createElement(selected ? getCategoryIcon(selected.id) : Grid2X2, {
          className: 'size-4 shrink-0 text-primary-700', 'aria-hidden': true,
        })}
        <span className="min-w-0 wrap-anywhere whitespace-normal text-left leading-tight">
          {selected ? <>{selected.name}{counts && ` (${counts[selected.id] ?? 0})`}</> : 'Categorías'}
        </span>
        <ChevronDown className={cn('size-4 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      <div id={panelId} hidden={!open}
        className="absolute top-full left-0 z-20 mt-2 max-h-[min(calc(100cqh-7.75rem),25rem)] w-58 max-w-[calc(100vw-5rem)] overflow-y-auto overscroll-contain rounded-lg border border-border bg-white p-1.5 shadow-lg">
        <button type="button" aria-pressed={!categoryId}
          className="flex min-h-10 w-full items-center gap-2.5 rounded-md px-2 text-left text-label text-ink hover:bg-surface-muted aria-pressed:bg-primary-50 aria-pressed:font-semibold aria-pressed:text-primary-800"
          onClick={() => { onChange(''); close() }}>
          <Grid2X2 className="size-4 shrink-0 text-primary-700" aria-hidden /> Todos los servicios
        </button>
        {categories.status === 'loading' && <p className="p-2 text-label text-ink-muted" role="status">Cargando categorías…</p>}
        {categories.status === 'error' && <p className="p-2 text-label text-danger-700" role="alert">{categories.error.message}</p>}
        <ul aria-label="Categorías de servicios">
          {categories.data?.map((category) => {
            return (
              <li key={category.id}>
                <button type="button" aria-pressed={category.id === categoryId}
                  className="flex min-h-10 w-full items-center gap-2.5 rounded-md px-2 text-left text-label text-ink hover:bg-surface-muted aria-pressed:bg-primary-50 aria-pressed:font-semibold aria-pressed:text-primary-800"
                  onClick={() => { onChange(category.id); close() }}>
                  {createElement(getCategoryIcon(category.id), {
                    className: 'size-4 shrink-0 text-primary-700', 'aria-hidden': true,
                  })}
                  {category.name}
                  <span aria-hidden className="ml-auto rounded-full bg-surface-muted px-2 py-0.5 text-caption text-ink tabular-nums">
                    {counts ? counts[category.id] ?? 0 : '—'}
                  </span>
                  <span className="sr-only">{counts ? `${counts[category.id] ?? 0} profesionales` : 'Cantidad no disponible'}</span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
