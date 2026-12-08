import { useCallback, useRef, useState } from 'react'
import { Flag, Plus } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { LoadingState } from '@/components/ui/LoadingState'
import { Textarea } from '@/components/ui/Textarea'
import { WorkDialog } from '@/features/workers/components/WorkDialog'
import { useAsyncData } from '@/hooks/useAsyncData'
import { portfolio, type PortfolioPost } from '@/services/portfolio.service'
import { PortfolioEditor } from './PortfolioEditor'
import { PortfolioGallery } from './PortfolioGallery'

const dates = new Intl.DateTimeFormat('es-BO', { dateStyle: 'medium', timeZone: 'America/La_Paz' })

function PortfolioReport({ post, close }: { post: PortfolioPost; close: (reported?: boolean) => void }) {
  const [description, setDescription] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [id] = useState(() => crypto.randomUUID())

  async function send() {
    setBusy(true)
    setError('')
    try {
      await portfolio.report(id, post.id, description.trim())
      close(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo enviar el reporte.')
    } finally { setBusy(false) }
  }

  return <WorkDialog title="Reportar publicación" busy={busy} onDismiss={() => close()}>
    <p className="text-body wrap-anywhere">{post.title}</p>
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (!busy) void send() }}>
      <label className="block text-label font-semibold">Describe el contenido inapropiado
        <Textarea rows={4} required minLength={10} maxLength={1500} value={description} disabled={busy}
          onChange={(event) => setDescription(event.target.value)} />
      </label>
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={description.trim().length < 10} isLoading={busy}>Enviar reporte</Button>
        <Button variant="ghost" disabled={busy} onClick={() => close()}>Cancelar</Button>
      </div>
    </form>
  </WorkDialog>
}

export function PortfolioSection({ workerId, owner = false, canReport = false }: {
  workerId: string; owner?: boolean; canReport?: boolean
}) {
  const [refreshKey, setRefreshKey] = useState(0)
  const load = useCallback((signal: AbortSignal) => portfolio.list(workerId, signal), [workerId])
  const loadPermission = useCallback((signal: AbortSignal) => owner ? portfolio.canPublish(signal) : Promise.resolve(false), [owner])
  const posts = useAsyncData(load, { refreshKey })
  const permission = useAsyncData(loadPermission, { refreshKey })
  const [editor, setEditor] = useState<PortfolioPost | 'new' | null>(null)
  const [deleting, setDeleting] = useState<PortfolioPost | null>(null)
  const [reporting, setReporting] = useState<PortfolioPost | null>(null)
  const [reported, setReported] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [cleanupError, setCleanupError] = useState(false)
  const cleanupRunning = useRef(false)
  const rows = posts.data ?? []
  const refresh = () => setRefreshKey((value) => value + 1)

  async function cleanup() {
    if (cleanupRunning.current) return
    cleanupRunning.current = true
    try { await portfolio.cleanup(); setCleanupError(false) }
    catch { setCleanupError(true) }
    finally { cleanupRunning.current = false }
  }

  function saved() {
    setEditor(null)
    setDeleting(null)
    refresh()
    void cleanup()
  }

  async function remove() {
    if (!deleting || busy) return
    setBusy(true)
    setError('')
    try { await portfolio.remove(deleting); saved() }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'No se pudo eliminar la publicación.') }
    finally { setBusy(false) }
  }

  return <Card as="section" padding="md" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-heading">Trabajos realizados</h2>
      {owner && <Button size="sm" leftIcon={Plus} disabled={!permission.data || posts.status !== 'success' || rows.length >= 10}
        onClick={() => { setEditor('new'); void cleanup() }}>Añadir trabajo realizado</Button>}
    </div>
    {posts.status === 'loading' && <LoadingState label="Cargando trabajos realizados…" />}
    {(posts.status === 'error' || permission.status === 'error') && <div className="space-y-2">
      <Alert>{posts.error?.message ?? permission.error?.message}</Alert>
      <Button size="sm" variant="outline" onClick={refresh}>Reintentar</Button>
    </div>}
    {cleanupError && <div className="space-y-2">
      <Alert tone="info">Los cambios se guardaron. Hay archivos pendientes de limpiar.</Alert>
      <Button size="sm" variant="outline" onClick={cleanup}>Reintentar limpieza</Button>
    </div>}
    {owner && permission.status === 'success' && !permission.data &&
      <p className="text-label text-ink-muted">Completa la habilitación de tu perfil profesional para publicar.</p>}
    {owner && rows.length >= 10 && <p className="text-caption text-ink-muted">Llegaste al límite de 10 publicaciones.</p>}
    {posts.status === 'success' && !rows.length && <p className="text-body text-ink-muted">
      {owner ? 'Aún no has publicado fotos de tus trabajos.' : 'Este profesional todavía no ha publicado trabajos.'}
    </p>}
    {rows.length > 0 && <ul className="grid gap-3 sm:grid-cols-2">
      {rows.map((post) => <li key={post.id}>
        <Card as="article" padding="sm" className="space-y-2">
          <PortfolioGallery post={post} />
          <div className="min-w-0 space-y-1">
            <h3 className="text-label font-semibold wrap-anywhere">{post.title}</h3>
            <time dateTime={post.created_at} className="block text-caption text-ink-muted">{dates.format(new Date(post.created_at))}</time>
            {post.description && <p className="text-label wrap-anywhere whitespace-pre-wrap text-ink-muted">{post.description}</p>}
          </div>
          {owner && <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={!permission.data} onClick={() => setEditor(post)}>Editar</Button>
            <Button size="sm" variant="ghost" onClick={() => { setError(''); setDeleting(post) }}>Eliminar</Button>
          </div>}
          {canReport && (reported.includes(post.id)
            ? <p className="text-caption text-ink-muted" role="status">Reporte enviado.</p>
            : <Button size="sm" variant="ghost" leftIcon={Flag} onClick={() => setReporting(post)}>Reportar publicación</Button>)}
        </Card>
      </li>)}
    </ul>}
    {editor && <PortfolioEditor key={editor === 'new' ? 'new' : editor.id}
      post={editor === 'new' ? undefined : editor} onClose={() => setEditor(null)} onSaved={saved} />}
    {deleting && <WorkDialog title="Eliminar trabajo realizado" busy={busy} onDismiss={() => setDeleting(null)}>
      <p className="text-body wrap-anywhere">¿Eliminar «{deleting.title}» de tu perfil?</p>
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button variant="danger" isLoading={busy} onClick={remove}>Confirmar eliminación</Button>
        <Button variant="ghost" disabled={busy} onClick={() => setDeleting(null)}>Cancelar</Button>
      </div>
    </WorkDialog>}
    {reporting && <PortfolioReport post={reporting} close={(sent) => {
      if (sent) setReported((current) => [...current, reporting.id])
      setReporting(null)
    }} />}
  </Card>
}
