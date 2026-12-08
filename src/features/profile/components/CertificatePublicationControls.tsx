import { useRef, useState } from 'react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Checkbox } from '@/components/ui/Checkbox'
import { certificatePublication, type Publication } from '@/services/certificatePublication.service'
import { IMAGE_MIME_TYPES } from '@/utils/files'
import { PrivateFilePreview } from './PrivateFilePreview'

const STATUS: Record<Publication['status'], string> = {
  pending: 'Autorizada por ti · pendiente de revisión',
  approved: 'Copia aprobada · el perfil debe estar visible para mostrarla',
  rejected: 'Copia con cambios pendientes',
  withdrawn: 'Autorización retirada',
}

export function CertificatePublicationControls({ workerId, documentId, current, disabled, onChanged, beginOperation }: {
  workerId: string; documentId: string; current?: Publication; disabled: boolean; onChanged: () => void
  beginOperation: () => (() => void) | null
}) {
  const [editing, setEditing] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [consent, setConsent] = useState(false)
  const [withdrawing, setWithdrawing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const version = useRef<string | null>(null)
  const active = current && current.status !== 'withdrawn' ? current : null

  async function run(operation: () => Promise<unknown>) {
    const end = beginOperation()
    if (!end) return
    setBusy(true)
    setError('')
    try {
      await operation()
      setEditing(false); setWithdrawing(false); setFile(null); setConsent(false)
      version.current = null
      onChanged()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo actualizar la autorización.')
    } finally { setBusy(false); end() }
  }

  return <div className="min-w-0 space-y-2 border-t border-border pt-3">
    <p className="text-label font-semibold">Publicación en el perfil</p>
    <p className="text-caption text-ink-muted">{current?.visible ? 'Visible en el perfil público' : current ? STATUS[current.status] : 'Privado · sin autorización'}</p>
    {current?.message && current.status !== 'withdrawn' && <Alert tone="info" className="whitespace-pre-wrap wrap-anywhere">{current.message}</Alert>}
    {error && <Alert>{error}</Alert>}
    {active && <PrivateFilePreview key={active.id} label="tu copia para publicación" buttonLabel="Ver copia"
      loadBlob={(signal) => certificatePublication.open({ scope: 'owner', versionId: active.id }, signal)} />}
    {withdrawing && active ? <div className="space-y-2">
      <p className="text-label">Al retirar tu autorización, la copia desaparecerá del perfil. Las personas que ya la descargaron pueden conservarla.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="danger" disabled={disabled && !busy} isLoading={busy} onClick={() => run(() => certificatePublication.withdraw(active.id))}>Confirmar retiro</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setWithdrawing(false)}>Cancelar</Button>
      </div>
    </div> : !editing && <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" disabled={disabled} onClick={() => setEditing(true)}>{active ? 'Presentar otra versión' : 'Preparar copia para publicar'}</Button>
      {active && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setWithdrawing(true)}>Dejar de mostrar en mi perfil</Button>}
    </div>}
    {editing && <div className="space-y-3">
      <p className="text-label text-ink-muted">Selecciona una copia preparada en JPG, PNG o WEBP de hasta 5 MB. Quita carnets, direcciones, firmas, códigos QR privados y datos personales. Puedes conservar el PDF como original privado.</p>
      {active && <p className="text-label text-ink-muted">Al enviar la nueva versión, se retirará la anterior. El equipo revisará la nueva copia.</p>}
      <label className="block text-label font-semibold">Copia para publicación
        <input className="block w-full py-2 text-caption" type="file" accept={IMAGE_MIME_TYPES.join(',')} disabled={disabled}
          onChange={(event) => { setFile(event.target.files?.[0] ?? null); setConsent(false); version.current = null }} />
      </label>
      <Checkbox label="Mostrar este documento en mi perfil público cuando esta copia sea aprobada" checked={consent} disabled={disabled}
        onChange={(event) => setConsent(event.target.checked)} />
      <p className="text-caption text-ink-muted">Cualquier visitante podrá consultar y guardar la copia publicada. Puedes retirar el permiso en cualquier momento.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!file || !consent || (disabled && !busy)} isLoading={busy} onClick={() => {
          if (!file) return
          version.current ??= crypto.randomUUID()
          const versionId = version.current
          void run(() => certificatePublication.submit({ workerId, documentId, file, versionId, expected: active?.id ?? null, consent }))
        }}>Autorizar y enviar a revisión</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setEditing(false); setFile(null); setConsent(false); version.current = null }}>Cancelar</Button>
      </div>
    </div>}
  </div>
}
