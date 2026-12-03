import { useEffect, useId, useRef, useState } from 'react'
import { Maximize2, Minus, Plus, RotateCcw, RotateCw, X } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { adminService, type ReviewFile } from '@/services/admin.service'

type ImageSource = { url: string } | { file: ReviewFile }
export type ReviewImage = { id: string; label: string; source?: ImageSource }

export function IdentityReviewViewer({ images }: { images: ReviewImage[] }) {
  return <Card padding="lg" className="min-w-0 md:col-span-2">
    <h3 className="text-heading">Comparación visual de identidad</h3>
    <div className="mt-3 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4">
      {images.map((image) => <ReviewPreview key={image.id} image={image} />)}
    </div>
  </Card>
}

function ReviewPreview({ image }: { image: ReviewImage }) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ attempt: number; url?: string; error?: string }>()
  const [enlarged, setEnlarged] = useState(false)
  const file = image.source && 'file' in image.source ? image.source.file : undefined
  const current = result?.attempt === attempt ? result : undefined
  const publicUrl = image.source && 'url' in image.source ? image.source.url : undefined
  const url = current?.error ? undefined : publicUrl ?? current?.url

  useEffect(() => {
    if (!file) return
    const controller = new AbortController()
    let objectUrl: string | undefined
    void adminService.getReviewImage(file, controller.signal).then((blob) => {
      if (controller.signal.aborted) return
      objectUrl = URL.createObjectURL(blob)
      setResult({ attempt, url: objectUrl })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setResult({ attempt, error: error instanceof Error ? error.message : 'No se pudo cargar la imagen.' })
      }
    })
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [file, attempt])

  return <figure className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-2">
    <figcaption className="text-label font-semibold">{image.label}</figcaption>
    {url ? <button type="button" className="relative grid aspect-square w-full place-items-center rounded bg-surface-muted focus-visible:ring-2 focus-visible:ring-primary-600"
      aria-label={`Ampliar ${image.label.toLowerCase()}`} onClick={() => setEnlarged(true)}>
      <img key={attempt} src={url} alt={image.label} className="absolute inset-0 size-full object-contain" referrerPolicy="no-referrer"
        onError={() => setResult({ attempt, error: 'No se pudo mostrar la imagen. Puede estar dañada o usar un formato incompatible.' })} />
      <Maximize2 aria-hidden className="absolute right-2 bottom-2 size-7 rounded bg-white p-1.5 text-ink shadow" />
    </button> : <div className="grid min-h-32 flex-1 place-content-center gap-2 break-words rounded bg-surface-muted p-2 text-center text-caption text-ink-muted" aria-live="polite">
      <p>{current?.error ?? (file ? 'Cargando imagen privada…' : 'Imagen no disponible')}</p>
      {current?.error && <Button size="sm" variant="outline" onClick={() => setAttempt((value) => value + 1)}>Reintentar</Button>}
    </div>}
    {enlarged && url && <ImageDialog url={url} label={image.label} close={() => setEnlarged(false)} />}
  </figure>
}

function ImageDialog({ url, label, close }: { url: string; label: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  useEffect(() => {
    const element = dialog.current
    if (element && !element.open) element.showModal()
  }, [])

  const side = `calc(min(66dvh, 76vw, 34rem) * ${zoom})`
  return <dialog ref={dialog} aria-labelledby={titleId} onClose={close}
    className="m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-4xl overflow-hidden rounded-xl border border-border bg-surface p-0 text-ink shadow-xl backdrop:bg-black/60">
    <div className="flex max-h-[92dvh] flex-col gap-2 p-3 sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <h4 id={titleId} className="text-heading">{label}</h4>
        <Button size="sm" variant="outline" leftIcon={X} onClick={() => dialog.current?.close()}>Cerrar</Button>
      </div>
      <div role="group" aria-label="Controles de imagen" className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" leftIcon={Minus} aria-label="Reducir" disabled={zoom === 1} onClick={() => setZoom((value) => value - 0.5)} />
        <span className="text-caption" aria-live="polite">{zoom * 100}%</span>
        <Button size="sm" variant="outline" leftIcon={Plus} aria-label="Aumentar" disabled={zoom === 3} onClick={() => setZoom((value) => value + 0.5)} />
        <Button size="sm" variant="outline" leftIcon={RotateCcw} aria-label="Girar a la izquierda" onClick={() => setRotation((value) => value - 90)} />
        <Button size="sm" variant="outline" leftIcon={RotateCw} aria-label="Girar a la derecha" onClick={() => setRotation((value) => value + 90)} />
        <Button size="sm" variant="ghost" onClick={() => { setZoom(1); setRotation(0) }}>Restablecer</Button>
      </div>
      <div className="min-h-0 min-w-0 overflow-auto rounded bg-surface-muted" tabIndex={0} aria-label="Área de imagen ampliada" role="region">
        <img alt={label} src={url} referrerPolicy="no-referrer" className="mx-auto block max-w-none object-contain"
          style={{ width: side, height: side, transform: `rotate(${rotation}deg)` }} />
      </div>
    </div>
  </dialog>
}
