import { useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Link } from 'react-router'
import { buildServiceJourneyPath, buildServiceRequestPath, ROUTES } from '@/config/routes'
import { useAsyncData } from '@/hooks/useAsyncData'
import { NOTIFICATION_PREFERENCES_CHANGED, settingsService } from '@/services/settings.service'
import { useNotificationInbox } from './notificationContext'
import { validNotificationId, type NotificationItem } from './notifications'
import { NotificationGlyph } from './NotificationGlyph'

export function NotificationToast() {
  const inbox = useNotificationInbox()
  const userId = inbox?.sync.userId
  const [revision, setRevision] = useState(0)
  const load = useCallback((signal: AbortSignal) => userId ? settingsService.getNotifications(userId, signal) : Promise.resolve(null), [userId])
  const preferences = useAsyncData(load, { refreshKey: revision })
  const consumed = useRef<string[]>([])
  const [toast, setToast] = useState<NotificationItem | null>(null)

  useEffect(() => {
    function update() { setRevision((value) => value + 1) }
    window.addEventListener(NOTIFICATION_PREFERENCES_CHANGED, update)
    return () => window.removeEventListener(NOTIFICATION_PREFERENCES_CHANGED, update)
  }, [])

  useEffect(() => {
    if (!inbox?.enabled || !inbox.summary || inbox.loading || !inbox.sync.online || !preferences.data) return
    const { inserted } = inbox.sync
    const item = inbox.summary.recent.find((notice) => inserted.includes(notice.id) && !consumed.current.includes(notice.id)
      && !notice.read_at && notice.preference && preferences.data?.[notice.preference])
    if (!item) return
    const open = window.setTimeout(() => {
      consumed.current = [...consumed.current, ...inserted].slice(-40)
      setToast(item)
    }, 0)
    return () => window.clearTimeout(open)
  }, [inbox, preferences.data])

  useEffect(() => {
    if (!toast) return
    const close = window.setTimeout(() => setToast(null), 8_000)
    return () => window.clearTimeout(close)
  }, [toast])

  if (!toast || !inbox?.enabled || !inbox.sync.online) return null
  const id = validNotificationId(toast.resource_id) ? toast.resource_id : null
  const request = id && ['request', 'negotiation'].includes(toast.target)
  const journey = id && toast.target === 'journey'
  const link = request ? buildServiceRequestPath(id) : journey ? buildServiceJourneyPath(id) : ROUTES.notifications
  return <aside aria-label="Aviso reciente" className="fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 mx-auto flex w-auto max-w-sm items-start gap-3 rounded-lg border border-border bg-white p-3 shadow-lg md:right-6 md:bottom-6 md:left-auto md:mx-0">
    <NotificationGlyph item={toast} />
    <div className="min-w-0 flex-1">
      <p role="status" className="text-label font-semibold text-ink">{toast.title}</p>
      <Link to={link} className="inline-flex min-h-11 items-center text-label text-primary-800 underline"
        onClick={() => { setToast(null); if (request || journey) void inbox.read(toast).catch(() => undefined) }}>
        {request ? 'Ver solicitud' : journey ? 'Ver seguimiento' : 'Ver notificaciones'}
      </Link>
    </div>
    <button type="button" className="flex size-11 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-primary-50"
      aria-label="Cerrar aviso" onClick={() => setToast(null)}><X size={18} aria-hidden /></button>
  </aside>
}
