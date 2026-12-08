import { useCallback, useState } from 'react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { LoadingState } from '@/components/ui/LoadingState'
import { Textarea } from '@/components/ui/Textarea'
import { useAsyncData } from '@/hooks/useAsyncData'
import { portfolio } from '@/services/portfolio.service'
import { PortfolioGallery } from './PortfolioGallery'

export function PortfolioModeration({ report, onRemoved }: { report: string; onRemoved: () => void }) {
  const [open, setOpen] = useState(false)
  return <details onToggle={(event) => setOpen(event.currentTarget.open)} className="space-y-2">
    <summary className="cursor-pointer text-label font-semibold">Revisar trabajo reportado</summary>
    {open && <ReportedPost report={report} onRemoved={onRemoved} />}
  </details>
}

function ReportedPost({ report, onRemoved }: { report: string; onRemoved: () => void }) {
  const load = useCallback((signal: AbortSignal) => portfolio.reported(report, signal), [report])
  const [revision, setRevision] = useState(0)
  const result = useAsyncData(load, { refreshKey: revision })
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [cleanupError, setCleanupError] = useState(false)
  const post = result.data?.[0]

  async function clean() {
    try { await portfolio.cleanup(); setCleanupError(false); onRemoved() }
    catch { setCleanupError(true) }
  }

  async function remove() {
    if (!post || busy) return
    setError('')
    setBusy(true)
    try {
      await portfolio.moderate(report, post, reason.trim())
      setRevision((value) => value + 1)
      await clean()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo retirar la publicación.')
    } finally { setBusy(false) }
  }

  return <div className="max-w-xl space-y-2">
    {result.status === 'loading' && <LoadingState label="Cargando trabajo reportado…" />}
    {result.error && <><Alert>{result.error.message}</Alert>
      <Button size="sm" variant="outline" onClick={() => setRevision((value) => value + 1)}>Reintentar</Button></>}
    {result.status === 'success' && !post && <p className="text-caption text-ink-muted">La publicación ya no está disponible.</p>}
    {error && <Alert>{error}</Alert>}
    {cleanupError && <><Alert tone="info">Publicación retirada. Quedan archivos pendientes de limpiar.</Alert>
      <Button variant="outline" size="sm" onClick={clean}>Reintentar limpieza</Button></>}
    {post && <>
      <PortfolioGallery post={post} report={report} />
      <h4 className="text-label font-semibold wrap-anywhere">{post.title}</h4>
      {post.description && <p className="text-label wrap-anywhere whitespace-pre-wrap">{post.description}</p>}
      <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void remove() }}>
        <label className="block text-label font-semibold">Motivo para retirar la publicación
          <Textarea rows={2} minLength={10} maxLength={500} required value={reason} disabled={busy}
            onChange={(event) => setReason(event.target.value)} />
        </label>
        <Button variant="danger" size="sm" type="submit" disabled={reason.trim().length < 10} isLoading={busy}>Retirar del perfil</Button>
      </form>
    </>}
  </div>
}
