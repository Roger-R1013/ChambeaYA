import { useCallback, useId, useState } from 'react'
import { Bell } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { LoadingState } from '@/components/ui/LoadingState'
import { Select } from '@/components/ui/Select'
import { useNotificationInbox, type NotificationInbox } from './notificationContext'
import { MarkAllNotifications, NotificationRow } from './NotificationList'
import { notificationCategories, notificationDay, notificationsService, type NotificationCategory, type NotificationItem } from './notifications'
import { useNotificationQuery } from './useNotificationQuery'

const PAGE_SIZE = 20
const PERSONAL_CATEGORIES = ['account', 'requests', 'services', 'security'] as const
const WORKER_CATEGORIES = ['account', 'documents', 'requests', 'services', 'security'] as const
const ADMIN_CATEGORIES = ['cases', 'documents', 'reports', 'alerts'] as const

function Center({ inbox, worker }: { inbox: NotificationInbox; worker: boolean }) {
  const filterId = useId()
  const [unread, setUnread] = useState(false)
  const [category, setCategory] = useState<NotificationCategory | null>(null)
  const [cursors, setCursors] = useState<NotificationItem[]>([])
  const cursor = cursors.at(-1) ?? null
  const { scope, sync, pages } = inbox
  const categories = (scope === 'admin' ? ADMIN_CATEGORIES : worker ? WORKER_CATEGORIES : PERSONAL_CATEGORIES)
    .filter((key) => key === category || inbox.summary?.categories.includes(key))
  const pageKey = `${unread}:${category ?? ''}:${cursor?.id ?? ''}`
  const load = useCallback(async (signal: AbortSignal) => {
    const rows = await notificationsService.list(scope, unread, category, cursor, signal)
    if (!signal.aborted) pages.remember(pageKey, rows)
    return rows
  }, [scope, unread, category, cursor, pages, pageKey])
  const history = useNotificationQuery(load, sync.revision, inbox.enabled, sync.online)
  const rows = history.data ?? (inbox.enabled && !sync.online ? pages.get(pageKey) : undefined)
  const groups = new Map<string, NotificationItem[]>()
  for (const item of rows?.slice(0, PAGE_SIZE) ?? []) {
    const day = notificationDay(item.created_at)
    const list = groups.get(day)
    if (list) list.push(item)
    else groups.set(day, [item])
  }
  const next = rows && rows.length > PAGE_SIZE ? rows[PAGE_SIZE - 1] : null
  const error = history.error ?? inbox.error

  return <div className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por lectura">
        {([false, true] as const).map((value) => <Button key={String(value)} type="button" className="min-h-11" size="sm"
          aria-pressed={unread === value} variant={unread === value ? 'primary' : 'outline'} onClick={() => { setUnread(value); setCursors([]) }}>
          {value ? 'No leídas' : 'Todas'}
        </Button>)}
      </div>
      <MarkAllNotifications inbox={inbox} />
    </div>
    {categories.length > 0 && <div className="max-w-xs space-y-1">
      <label htmlFor={filterId} className="text-label font-semibold text-ink">Categoría</label>
      <Select id={filterId} value={category ?? ''} onChange={(event) => { setCategory((event.target.value || null) as typeof category); setCursors([]) }}>
        <option value="">Todas las categorías</option>
        {categories.map((key) => <option key={key} value={key}>{notificationCategories[key].label}</option>)}
      </Select>
    </div>}
    {!sync.online && <Alert tone="info">Sin conexión. Puedes leer el historial que ya está cargado.</Alert>}
    {error && <div className="space-y-2"><Alert>{error.message}</Alert><Button size="sm" variant="outline" onClick={sync.refresh}>Reintentar</Button></div>}
    {(history.loading || (!inbox.enabled && sync.online && !error)) && !history.data && <LoadingState label="Cargando notificaciones…" />}
    {rows && rows.length === 0 && <Card padding="none"><EmptyState icon={Bell}
      title={unread ? 'No hay notificaciones sin leer' : 'Aún no tienes notificaciones'}
      description={category ? 'Puedes cambiar la categoría para consultar otras novedades.' : 'Las novedades de tu cuenta aparecerán aquí.'} /></Card>}
    {[...groups].map(([day, items]) => <Card as="section" key={day} padding="none" className="min-w-0 overflow-hidden">
      <h3 className="border-b border-border px-4 py-2 text-label font-semibold text-ink">{day}</h3>
      <ul>{items.map((item) => <NotificationRow key={item.id} inbox={inbox} item={item} />)}</ul>
    </Card>)}
    {(cursors.length > 0 || next) && <nav className="flex flex-wrap items-center gap-2" aria-label="Páginas del historial">
      <Button size="sm" variant="outline" disabled={!sync.online || !cursors.length || history.loading} onClick={() => setCursors((items) => items.slice(0, -1))}>Anterior</Button>
      <span className="text-caption text-ink-muted" aria-live="polite">Página {cursors.length + 1}</span>
      <Button size="sm" variant="outline" disabled={!sync.online || !next || history.loading} onClick={() => { if (next) setCursors((items) => [...items, next]) }}>Siguiente</Button>
    </nav>}
  </div>
}

export function NotificationsCenter({ worker = false }: { worker?: boolean }) {
  const inbox = useNotificationInbox()
  if (!inbox) return null
  return <Center key={`${inbox.scope}:${inbox.sync.userId}:${inbox.enabled}`} inbox={inbox} worker={worker} />
}
