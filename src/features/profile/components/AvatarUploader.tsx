import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Camera, Trash2 } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { Checkbox } from '@/components/ui/Checkbox'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { useAsyncData } from '@/hooks/useAsyncData'
import { profileService } from '@/services/profile.service'
import type { User } from '@/types/user'
import { IMAGE_MIME_TYPES, validateUploadFile } from '@/utils/files'
import { getFullName } from '@/utils/format'

type Status = { kind: 'idle' } | { kind: 'busy'; action: 'upload' | 'remove' } | { kind: 'error'; message: string } | { kind: 'success'; message: string }

export function AvatarUploader({ user }: { user: User }) {
  const { refreshProfile } = useAuth()
  const inputRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [pending, setPending] = useState<File | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [photoRevision, setPhotoRevision] = useState(0)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const fullName = getFullName(user)
  const worker = user.accountType === 'worker'
  const loadDraft = useCallback((signal: AbortSignal) => worker ? profileService.getPendingWorkerPhoto(signal) : Promise.resolve(null), [worker])
  const draft = useAsyncData(loadDraft, { refreshKey: photoRevision })
  const isBusy = status.kind === 'busy'

  // Libera la URL local de vista previa cuando cambia o se desmonta el componente.
  useEffect(() => {
    if (!preview) return
    return () => URL.revokeObjectURL(preview)
  }, [preview])

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    const invalid = validateUploadFile(file, IMAGE_MIME_TYPES)
    if (invalid) {
      setStatus({ kind: 'error', message: invalid })
      return
    }

    setPreview(URL.createObjectURL(file))
    if (worker) {
      setConfirmed(false)
      setPending(file)
      setStatus({ kind: 'idle' })
      return
    }
    await savePhoto(file)
  }

  async function savePhoto(file: File) {
    if (worker && !confirmed) return
    setStatus({ kind: 'busy', action: 'upload' })
    try {
      const result = await profileService.uploadAvatar(user.id, file, user.avatarUrl, worker && confirmed)
      await refreshProfile()
      if (result === 'staged') setPhotoRevision((revision) => revision + 1)
      setStatus({ kind: 'success', message: result === 'staged' ? 'Foto guardada en privado para revisión.' : 'Tu foto de perfil se actualizó correctamente.' })
    } catch (error) {
      setStatus({ kind: 'error', message: error instanceof Error ? error.message : 'No se pudo subir la foto.' })
    } finally {
      setPreview(null)
      setPending(null)
      setConfirmed(false)
    }
  }

  async function handleRemove() {
    setStatus({ kind: 'busy', action: 'remove' })
    try {
      await profileService.removeAvatar(user.id, user.avatarUrl)
      await refreshProfile()
      setStatus({ kind: 'success', message: 'Quitaste tu foto de perfil.' })
    } catch (error) {
      setStatus({ kind: 'error', message: error instanceof Error ? error.message : 'No se pudo quitar la foto.' })
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <h2 id="avatar-title" className="text-heading text-ink">
        Foto de perfil
      </h2>

      <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center sm:gap-5">
        <div className="relative">
          <Avatar name={fullName} src={preview ?? user.avatarUrl} size="xl" className={isBusy ? 'opacity-60' : undefined} />
          {isBusy && (
            <span className="absolute inset-0 flex items-center justify-center" aria-hidden>
              <span className="size-8 animate-spin rounded-full border-[3px] border-white border-t-primary-600" />
            </span>
          )}
        </div>

        <div className="flex w-full flex-col gap-3 sm:w-auto">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              ref={inputRef}
              id="avatar-file"
              type="file"
              accept={IMAGE_MIME_TYPES.join(',')}
              className="sr-only"
              onChange={handleFile}
              disabled={isBusy}
              tabIndex={-1}
              aria-hidden
            />
            <Button
              variant="secondary"
              leftIcon={Camera}
              onClick={() => inputRef.current?.click()}
              isLoading={status.kind === 'busy' && status.action === 'upload'}
              loadingText="Subiendo..."
              disabled={isBusy}
            >
              {user.avatarUrl ? 'Cambiar foto' : 'Subir foto'}
            </Button>
            {worker && <>
              <input ref={cameraRef} type="file" accept={IMAGE_MIME_TYPES.join(',')} capture="user" className="sr-only"
                onChange={handleFile} disabled={isBusy} tabIndex={-1} aria-hidden />
              <Button variant="outline" onClick={() => cameraRef.current?.click()} disabled={isBusy}>Tomar foto</Button>
            </>}
            {user.avatarUrl && !pending && (
              <Button
                variant="ghost"
                leftIcon={Trash2}
                onClick={handleRemove}
                isLoading={status.kind === 'busy' && status.action === 'remove'}
                loadingText="Quitando..."
                disabled={isBusy}
              >
                Quitar foto
              </Button>
            )}
          </div>
          <p className="text-caption text-ink-subtle">
            JPG, PNG o WEBP de hasta 5 MB. Elige una foto con tu rostro visible. Evita carnets, credenciales u otros documentos personales.
            {worker ? ' Guardaremos tu foto en privado hasta que se apruebe para el perfil público.' : ' La foto se verá en tu perfil.'}
          </p>
          {pending && <div className="flex flex-col gap-2">
            <Checkbox checked={confirmed} disabled={isBusy} onChange={(event) => setConfirmed(event.target.checked)}
              label="Confirmo que la foto muestra mi rostro y está libre de documentos personales." />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={!confirmed} isLoading={isBusy} onClick={() => savePhoto(pending)}>Guardar para revisión</Button>
              <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => { setPending(null); setPreview(null); setConfirmed(false) }}>Cancelar</Button>
            </div>
          </div>}
          {draft.data?.pending && <p className="text-caption text-ink-muted">Tienes una foto guardada en privado para revisión.{user.avatarUrl && ' Tu foto actual sigue visible.'}</p>}
          {draft.data?.correction && <Alert tone="info">El equipo solicitó otra foto. {draft.data.correction}</Alert>}
        </div>
      </div>

      {status.kind === 'error' && <Alert>{status.message}</Alert>}
      {status.kind === 'success' && <Alert tone="success">{status.message}</Alert>}
    </div>
  )
}
