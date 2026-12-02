import { useRef, useState, type ChangeEvent } from 'react'
import { Camera, CheckCircle2, Eye, IdCard, RefreshCw, Upload, UserRound, type LucideIcon } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/LoadingState'
import { verificationService } from '@/services/verification.service'
import type { IdentityDocument, IdentityDocumentKind } from '@/types/profile'
import { IMAGE_MIME_TYPES, validateUploadFile } from '@/utils/files'
import { useIdentityDocuments } from '../hooks/useVerificationData'
import { openPrivateFile } from '../openPrivateFile'


const KIND_META: Record<IdentityDocumentKind, { title: string; hint: string; icon: LucideIcon; capture: 'user' | 'environment' }> = {
  id_front: {
    title: 'Anverso del documento',
    hint: 'Carnet de identidad por delante, completo y legible.',
    icon: IdCard,
    capture: 'environment',
  },
  id_back: {
    title: 'Reverso del documento',
    hint: 'Carnet de identidad por detrás, sin reflejos.',
    icon: IdCard,
    capture: 'environment',
  },
  selfie: {
    title: 'Selfie',
    hint: 'Tu rostro de frente, con buena luz y sin lentes oscuros.',
    icon: UserRound,
    capture: 'user',
  },
}

function DocumentSlot({
  userId,
  kind,
  document,
  editable,
  onChanged,
}: {
  userId: string
  kind: IdentityDocumentKind
  document?: IdentityDocument
  editable: boolean
  onChanged: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<'upload' | 'open' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const meta = KIND_META[kind]
  const Icon = meta.icon

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const invalid = validateUploadFile(file, IMAGE_MIME_TYPES)
    if (invalid) {
      setError(invalid)
      return
    }
    setError(null)
    setBusy('upload')
    try {
      await verificationService.uploadIdentityDocument(userId, kind, file, document)
      onChanged()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo subir la imagen.')
    } finally {
      setBusy(null)
    }
  }

  async function handleOpen() {
    if (!document) return
    setError(null)
    setBusy('open')
    try {
      await openPrivateFile(() => verificationService.getIdentityDocumentUrl(document.storagePath))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo abrir la imagen.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border/70 bg-white p-4 shadow-xs">
      <div className="flex items-start gap-3">
        <span
          className={
            document
              ? 'flex size-10 shrink-0 items-center justify-center rounded-md bg-success-50 text-success-700'
              : 'flex size-10 shrink-0 items-center justify-center rounded-md bg-surface-muted text-ink-subtle'
          }
        >
          {document ? <CheckCircle2 className="size-5" strokeWidth={2} aria-hidden /> : <Icon className="size-5" strokeWidth={2} aria-hidden />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-label font-semibold text-ink">{meta.title}</p>
          <p className="text-caption text-ink-muted">{meta.hint}</p>
        </div>
        <Badge tone={document ? 'success' : 'neutral'}>{document ? 'Cargado' : 'Pendiente'}</Badge>
      </div>

      {error && <Alert>{error}</Alert>}

      <div className="flex flex-wrap gap-2">
        <input
          ref={inputRef}
          id={`identity-${kind}`}
          type="file"
          accept={IMAGE_MIME_TYPES.join(',')}
          capture={meta.capture}
          className="sr-only"
          onChange={handleFile}
          disabled={!editable || busy !== null}
          tabIndex={-1}
          aria-hidden
        />
        {editable && (
          <Button
            variant={document ? 'outline' : 'secondary'}
            size="sm"
            leftIcon={document ? RefreshCw : kind === 'selfie' ? Camera : Upload}
            onClick={() => inputRef.current?.click()}
            isLoading={busy === 'upload'}
            loadingText="Subiendo..."
            disabled={busy !== null}
            aria-label={`${document ? 'Reemplazar' : 'Subir'} ${meta.title.toLowerCase()}`}
          >
            {document ? 'Reemplazar' : kind === 'selfie' ? 'Tomar o subir selfie' : 'Subir imagen'}
          </Button>
        )}
        {document && (
          <Button variant="ghost" size="sm" leftIcon={Eye} onClick={handleOpen} isLoading={busy === 'open'} disabled={busy !== null}>
            Ver
          </Button>
        )}
      </div>
    </li>
  )
}

export function IdentityVerificationPanel({ userId }: { userId: string }) {
  const state = useIdentityDocuments(userId)
  if (state.status === 'loading') return <Skeleton className="h-24 w-full" />
  if (state.status === 'error') return <Alert>{state.error.message}</Alert>
  const documents = state.data ?? []
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {(['id_front', 'id_back'] as const).map((kind) => (
        <DocumentSlot key={kind} userId={userId} kind={kind} editable
          document={documents.find((item) => item.kind === kind)} onChanged={state.reload} />
      ))}
    </ul>
  )
}
