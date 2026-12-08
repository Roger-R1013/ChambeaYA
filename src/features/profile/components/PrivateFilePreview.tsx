import { useEffect, useRef, useState } from 'react'
import { Eye } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { openPrivateFile } from '../openPrivateFile'

type Source = { load: () => Promise<string>; pdf?: boolean; loadBlob?: never }
  | { loadBlob: (signal: AbortSignal) => Promise<Blob>; load?: never; pdf?: never }

export function PrivateFilePreview({ load, loadBlob, label, pdf = false, disabled, buttonLabel, onOpened }: Source & {
  label: string; disabled?: boolean; buttonLabel?: string; onOpened?: () => void
}) {
  const [url, setUrl] = useState<string>()
  const [downloadPdf, setDownloadPdf] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)

  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (url?.startsWith('blob:')) return () => URL.revokeObjectURL(url)
  }, [url])

  async function open() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    try {
      if (loadBlob) {
        const blob = await loadBlob(controller.signal)
        if (!controller.signal.aborted) {
          setDownloadPdf(blob.type === 'application/octet-stream')
          setUrl(URL.createObjectURL(blob))
        }
      } else if (pdf) await openPrivateFile(load)
      else setUrl(await load())
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'No se pudo abrir el archivo.')
    } finally {
      request.current = null
      setBusy(false)
    }
  }

  return (
    <div className="min-w-0 space-y-2">
      <Button variant="outline" leftIcon={Eye} isLoading={busy} disabled={disabled}
        aria-label={url ? `Ocultar vista previa de ${label}` : `Ver ${label}`}
        aria-expanded={pdf ? undefined : Boolean(url)} onClick={url ? () => setUrl(undefined) : open}>
        {url ? 'Cerrar documento' : buttonLabel ?? (pdf ? 'Ver PDF' : 'Vista previa')}
      </Button>
      {url && !downloadPdf && <img src={url} alt={label} referrerPolicy="no-referrer" className="max-h-64 w-full rounded-md bg-surface-muted object-contain"
        onLoad={onOpened}
        onError={() => { setUrl(undefined); setError('No se pudo mostrar la imagen. Vuelve a abrir la vista previa.') }} />}
      {url && downloadPdf && <a href={url} download="certificado.pdf" onClick={onOpened}
        className="inline-flex min-h-11 items-center text-label text-primary-800 underline">Descargar PDF</a>}
      {url && loadBlob && !downloadPdf && <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-label text-primary-800 underline">Abrir imagen en tamaño completo</a>}
      {error && <Alert>{error}</Alert>}
    </div>
  )
}
