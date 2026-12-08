import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Images } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { WorkDialog } from '@/features/workers/components/WorkDialog'
import { portfolio, type PortfolioPost } from '@/services/portfolio.service'

export function PortfolioPhoto({ id, alt, report, className, lazy = false }: {
  id: string; alt: string; report?: string; className: string; lazy?: boolean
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
    {url && !error ? <img alt={alt} src={url} className="size-full object-inherit" onError={() => setError(true)} />
      : <div className="flex size-full min-h-16 flex-col items-center justify-center gap-1 text-caption text-ink-muted">
        <Images className="size-6" aria-hidden />
        {error && <p>Foto no disponible</p>}
        {error && !lazy && <Button size="sm" variant="ghost" onClick={() => { setUrl(undefined); setError(false); setRevision(revision + 1) }}>Reintentar</Button>}
        {!error && enabled && <span role="status" className="sr-only">Cargando fotografía</span>}
      </div>}
  </div>
}

export function PortfolioGallery({ post, report }: { post: PortfolioPost; report?: string }) {
  const [current, setCurrent] = useState<number | null>(null)
  const total = post.photos.length
  const cover = post.photos[0]
  const pictureId = current === null ? undefined : post.photos[current]

  if (!cover) return null
  return <>
    <button type="button" onClick={() => setCurrent(0)} aria-label={`Ver fotos de ${post.title}`}
      className="relative block w-full overflow-hidden rounded-md bg-surface-muted text-left">
      <PortfolioPhoto key={cover} id={cover} alt="" report={report}
        className="aspect-4/3 w-full object-cover" lazy />
      {total > 1 && <span className="absolute right-2 bottom-2 flex items-center gap-1 rounded-full bg-navy px-2.5 py-1 text-caption text-white">
        <Images className="size-4" aria-hidden />{total}
      </span>}
    </button>
    {current !== null && pictureId && <WorkDialog title={post.title} onDismiss={() => setCurrent(null)} wide>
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
    </WorkDialog>}
  </>
}
