import { useEffect, useId, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Images, LoaderCircle, X } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { WorkDialog } from '@/features/workers/components/WorkDialog'
import { portfolio, type PortfolioPost } from '@/services/portfolio.service'

export function PortfolioPhoto({ id, alt, report, className, lazy = false, onDark = false }: {
  id: string; alt: string; report?: string; className: string; lazy?: boolean; onDark?: boolean
}) {
  const container = useRef<HTMLDivElement>(null)
  const [enabled, setEnabled] = useState(!lazy)
  const [url, setUrl] = useState<string>()
  const [error, setError] = useState(false)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    if (enabled || !container.current) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) setEnabled(true)
    }, { rootMargin: '160px' })
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [enabled])

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let objectUrl: string | undefined
    void portfolio.open(id, controller.signal, report).then((blob) => {
      if (controller.signal.aborted) return
      objectUrl = URL.createObjectURL(blob)
      setUrl(objectUrl)
    }).catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [enabled, id, report, revision])

  return <div ref={container} className={className}>
    {url && !error ? <img alt={alt} src={url} className="size-full" onError={() => setError(true)} />
      : <div className={`flex size-full min-h-16 flex-col items-center justify-center gap-1 text-caption ${onDark ? 'text-white/85' : 'text-ink-muted'}`}>
        {onDark && !error ? <LoaderCircle className="size-6 animate-spin" aria-hidden /> : <Images className="size-6" aria-hidden />}
        {error && <p>Foto no disponible</p>}
        {error && !lazy && <Button size="sm" variant={onDark ? 'inverse' : 'ghost'} onClick={() => { setUrl(undefined); setError(false); setRevision(revision + 1) }}>Reintentar</Button>}
        {!error && enabled && <span role="status" className={onDark ? undefined : 'sr-only'}>Cargando fotografía…</span>}
      </div>}
  </div>
}

const viewerControl = 'grid size-11 shrink-0 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20 focus-visible:outline-white'

function FullscreenViewer({ title, pictureId, total, current, onChange, onClose }: {
  title: string; pictureId: string; total: number; current: number; onChange: (index: number) => void; onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const swipeStart = useRef<{ x: number; y: number } | null>(null)
  const titleId = useId()

  useEffect(() => {
    const modal = dialog.current
    if (!modal) return
    modal.showModal()
    const body = document.body
    const overflow = body.style.overflow
    body.style.overflow = 'hidden'
    return () => {
      body.style.overflow = overflow
      modal.close()
    }
  }, [])

  function move(step: number) {
    if (total > 1) onChange((current + step + total) % total)
  }

  return <dialog ref={dialog} aria-labelledby={titleId}
    className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden overscroll-none border-0 bg-black text-white backdrop:bg-black"
    onCancel={(event) => { event.preventDefault(); onClose() }}
    onKeyDown={(event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        move(event.key === 'ArrowLeft' ? -1 : 1)
      }
    }}>
    <div className="grid h-full grid-rows-[auto_minmax(0,1fr)_auto]">
      <header className="flex min-w-0 items-center justify-between gap-3 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 sm:px-5">
        <h2 id={titleId} className="min-w-0 truncate text-label font-semibold sm:text-heading">{title}</h2>
        <button type="button" className={viewerControl} aria-label="Cerrar visor" onClick={onClose}><X className="size-5" aria-hidden /></button>
      </header>
      <div className="min-h-0 min-w-0 touch-pinch-zoom"
        onTouchStart={(event) => {
          const point = event.touches[0]
          swipeStart.current = event.touches.length === 1 && point ? { x: point.clientX, y: point.clientY } : null
        }}
        onTouchCancel={() => { swipeStart.current = null }}
        onTouchEnd={(event) => {
          const start = swipeStart.current
          const end = event.changedTouches[0]
          swipeStart.current = null
          if (!start || !end || event.touches.length > 0) return
          const dx = end.clientX - start.x
          const dy = end.clientY - start.y
          if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.5) move(dx < 0 ? 1 : -1)
        }}>
        <PortfolioPhoto key={pictureId} id={pictureId} alt={`${title}, foto ${current + 1}`}
          className="size-full overflow-hidden [&>img]:object-contain" onDark />
      </div>
      <footer className="flex min-h-12 items-center justify-center gap-4 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {total > 1 && <button type="button" className={viewerControl} aria-label="Foto anterior" onClick={() => move(-1)}>
          <ChevronLeft className="size-6" aria-hidden />
        </button>}
        <span className="min-w-16 text-center text-label tabular-nums" role="status">{current + 1} de {total}</span>
        {total > 1 && <button type="button" className={viewerControl} aria-label="Foto siguiente" onClick={() => move(1)}>
          <ChevronRight className="size-6" aria-hidden />
        </button>}
      </footer>
    </div>
  </dialog>
}

export function PortfolioGallery({ post, report, compact = false }: { post: PortfolioPost; report?: string; compact?: boolean }) {
  const [current, setCurrent] = useState<number | null>(null)
  const total = post.photos.length
  const cover = post.photos[0]
  const pictureId = current === null ? undefined : post.photos[current]

  if (!cover) return null
  return <>
    <button type="button" onClick={() => setCurrent(0)} aria-label={`Ver fotos de ${post.title}`}
      className={`relative block w-full overflow-hidden bg-surface-muted text-left ${compact ? 'focus-visible:outline-offset-[-3px]' : 'rounded-md'}`}>
      <PortfolioPhoto key={cover} id={cover} alt="" report={report}
        className={compact ? 'aspect-8/5 w-full [&>img]:object-cover' : 'aspect-4/3 w-full object-cover'} lazy />
      {total > 1 && <span className="absolute right-2 bottom-2 flex items-center gap-1 rounded-full bg-navy px-2.5 py-1 text-caption text-white">
        <Images className="size-4" aria-hidden />{total}
      </span>}
    </button>
    {current !== null && pictureId && (compact
      ? <FullscreenViewer title={post.title} pictureId={pictureId} total={total}
        current={current} onChange={setCurrent} onClose={() => setCurrent(null)} />
      : <WorkDialog title={post.title} onDismiss={() => setCurrent(null)} wide>
      <PortfolioPhoto key={pictureId} id={pictureId} alt={`${post.title}, foto ${current + 1}`} report={report}
        className="h-[min(54dvh,32rem)] w-full overflow-hidden rounded-md bg-surface-muted object-contain" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        {total > 1 && <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" leftIcon={ChevronLeft} disabled={current === 0}
            onClick={() => setCurrent(current - 1)}>Anterior</Button>
          <span aria-live="polite" className="text-caption">{current + 1} de {total}</span>
          <Button size="sm" variant="outline" rightIcon={ChevronRight} disabled={current + 1 === total}
            onClick={() => setCurrent(current + 1)}>Siguiente</Button>
        </div>}
        <Button size="sm" variant="ghost" onClick={() => setCurrent(null)}>Cerrar visor</Button>
      </div>
    </WorkDialog>)}
  </>
}
