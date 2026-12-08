import { useRef, useState, type ChangeEvent } from 'react'
import { Camera, Upload } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { verificationService } from '@/services/verification.service'
import type { IdentityDocument } from '@/types/profile'
import { IMAGE_MIME_TYPES, validateUploadFile } from '@/utils/files'
import { PrivateFilePreview } from './PrivateFilePreview'

const SIDES = {
  id_front: { title: 'Parte delantera del carnet', hint: 'Muestra el carnet completo y asegúrate de que se pueda leer.' },
  id_back: { title: 'Parte trasera del carnet', hint: 'Evita los reflejos y muestra toda la parte trasera.' },
}
type Side = keyof typeof SIDES

function DocumentSlot({ userId, kind, document, onSaved, beginOperation }: {
  userId: string
  kind: Side
  document?: IdentityDocument
  onSaved: (document: IdentityDocument) => void
  beginOperation: () => (() => void) | null
}) {
  const input = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { title, hint } = SIDES[kind]

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file || busy) return
    const invalid = validateUploadFile(file, IMAGE_MIME_TYPES)
    if (invalid) { setError(invalid); return }
    const end = beginOperation()
    if (!end) return
    setBusy(true)
    setError('')
    try {
      onSaved(await verificationService.uploadIdentityDocument(userId, kind, file, document))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo subir la imagen. Selecciónala de nuevo para reintentar.')
    } finally {
      setBusy(false)
      end()
    }
  }

  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-4">
      <div>
        <h3 className="text-body font-semibold text-ink">{title}</h3>
        <p id={`hint-${kind}`} className="text-label text-ink-muted">{hint}</p>
      </div>
      <p role="status" className="text-label font-semibold text-ink">{busy ? 'Subiendo fotografía…' : document ? 'Fotografía cargada' : 'Fotografía pendiente'}</p>
      {error && <Alert>{error}</Alert>}
      <input ref={input} type="file" accept={IMAGE_MIME_TYPES.join(',')} hidden disabled={busy} onChange={handleFile} />
      <input ref={camera} type="file" accept={IMAGE_MIME_TYPES.join(',')} capture="environment" hidden disabled={busy} onChange={handleFile} />
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" leftIcon={Upload} onClick={() => input.current?.click()} disabled={busy}
          aria-label={`${document ? 'Reemplazar' : 'Seleccionar foto de'} ${title.toLowerCase()}`} aria-describedby={`hint-${kind}`}>
          {document ? 'Reemplazar foto' : 'Seleccionar foto'}
        </Button>
        <Button variant="outline" leftIcon={Camera} onClick={() => camera.current?.click()} disabled={busy}
          aria-label={`Tomar foto de ${title.toLowerCase()}`}>Tomar foto</Button>
      </div>
      {document && <PrivateFilePreview key={document.storagePath} label={title} disabled={busy}
        load={() => verificationService.getIdentityDocumentUrl(document.storagePath)} />}
    </li>
  )
}

export function IdentityVerificationPanel({ userId, documents, onSaved, beginOperation }: {
  userId: string
  documents: IdentityDocument[]
  onSaved: (document: IdentityDocument) => void
  beginOperation: (kind: Side) => (() => void) | null
}) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {(['id_front', 'id_back'] as const).map((kind) => (
        <DocumentSlot key={kind} userId={userId} kind={kind} document={documents.find((item) => item.kind === kind)}
          onSaved={onSaved} beginOperation={() => beginOperation(kind)} />
      ))}
    </ul>
  )
}
