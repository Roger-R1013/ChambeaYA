import { useState } from 'react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Checkbox } from '@/components/ui/Checkbox'
import { certificatePublication, type Publication } from '@/services/certificatePublication.service'

import { CERTIFICATE_PUBLICATION_NOTICE } from '../professionalDocuments'

export function CertificatePublicationControls({ documentId, current, canAuthorize, disabled, onChanged, beginOperation }: {
  documentId: string; current?: Publication; canAuthorize: boolean; disabled: boolean; onChanged: () => void
  beginOperation: () => (() => void) | null
}) {
  const [action, setAction] = useState<'authorize' | 'withdraw' | null>(null)
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = current?.status === 'approved' || current?.status === 'pending'

  async function run(operation: () => Promise<void>) {
    const end = beginOperation()
    if (!end) return
    setBusy(true)
    setError('')
    try {
      await operation()
      setAction(null)
      setConsent(false)
      onChanged()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo actualizar la autorización.')
    } finally { setBusy(false); end() }
  }

  return <div className="min-w-0 space-y-2 border-t border-border pt-3">
    {current?.status === 'pending' && <p className="text-caption text-ink-muted">Publicación autorizada · pendiente de revisión</p>}
    {current?.status === 'approved' && !current.visible && <p className="text-caption text-ink-muted">La publicación aparecerá cuando tu perfil esté visible.</p>}
    {current?.message && current.status !== 'withdrawn' && <Alert tone="info" className="whitespace-pre-wrap wrap-anywhere">{current.message}</Alert>}
    {error && <Alert>{error}</Alert>}
    {action === 'withdraw' && current && <div className="space-y-2">
      <p className="text-label">El documento dejará de estar accesible en tu perfil. Las personas que ya lo descargaron pueden conservarlo.</p>
      <Button size="sm" variant="danger" isLoading={busy} onClick={() => run(() => certificatePublication.withdraw(current.id))}>Confirmar retiro</Button>
    </div>}
    {action === 'authorize' && <div className="space-y-2">
      <p className="text-label text-ink-muted">{CERTIFICATE_PUBLICATION_NOTICE}</p>
      <Checkbox label="Autorizo la publicación de este documento" checked={consent} disabled={busy}
        onChange={(event) => setConsent(event.target.checked)} />
      <Button size="sm" disabled={!consent} isLoading={busy} onClick={() => run(() => certificatePublication.authorizeOriginal(documentId))}>Autorizar y enviar a revisión</Button>
    </div>}
    {action ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setAction(null); setConsent(false) }}>Cancelar</Button>
      : active ? <Button size="sm" variant="outline" disabled={disabled} onClick={() => setAction('withdraw')}>Retirar autorización</Button>
        : canAuthorize && <Button size="sm" variant="outline" disabled={disabled} onClick={() => setAction('authorize')}>Autorizar publicación</Button>}
  </div>
}
