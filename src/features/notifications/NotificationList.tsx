import { useRef, useState } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { useNavigate } from 'react-router'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/cn'
import type { NotificationInbox } from './notificationContext'
import { notificationDestination, notificationTimestamp, relativeNotificationTime, type NotificationItem } from './notifications'
import { NotificationGlyph } from './NotificationGlyph'

export function NotificationRow({ item, inbox, onOpen, compact }: {
  item: NotificationItem; inbox: NotificationInbox; onOpen?: () => void; compact?: boolean
}) {
  const navigate = useNavigate()
  const inFlight = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const unread = item.read_at === null
  const fullDate = notificationTimestamp.format(new Date(item.created_at))

  async function act(open: boolean) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      const destination = open ? await notificationDestination(item) : null
      await inbox.read(item)
      if (destination) { onOpen?.(); void navigate(destination) }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos abrir la notificación.')
    } finally { inFlight.current = false; setBusy(false) }
  }

  return <li className={cn('min-w-0 break-words border-b border-border px-2 py-1 last:border-0 sm:px-3', unread && 'bg-primary-50/75')}>
    <button type="button" className="flex min-h-11 w-full items-start gap-3 rounded-md p-2 text-left hover:bg-primary-50" disabled={busy} onClick={() => act(true)}>
      <NotificationGlyph item={item} />
      <span className="min-w-0 flex-1 space-y-1">
        <span className="block text-label font-semibold text-ink">{item.title}</span>
        <span className={cn('block whitespace-pre-wrap wrap-anywhere text-label text-ink-muted', compact && 'line-clamp-2')}>{item.message}</span>
        <span className="flex flex-wrap gap-x-2 text-caption text-ink-muted">
          <time dateTime={item.created_at} title={fullDate}>
            {relativeNotificationTime(item.created_at)}
            <span className="sr-only"> · {fullDate}</span>
          </time>
          {unread && <span className="font-semibold text-primary-800">Sin leer</span>}
        </span>
      </span>
      <ChevronRight size={17} className="mt-1 shrink-0 text-ink-muted" aria-hidden />
    </button>
    {unread && !compact && <Button size="sm" type="button" variant="ghost" leftIcon={Check} className="mb-1 ml-11 min-h-11" isLoading={busy}
      aria-label={`Marcar como leída: ${item.title}`} onClick={() => act(false)}>Marcar como leída</Button>}
    {error && <Alert>{error}</Alert>}
  </li>
}

export function MarkAllNotifications({ inbox }: { inbox: NotificationInbox }) {
  const inFlight = useRef(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ message: string; error: boolean } | null>(null)
  if (!inbox.summary && !result) return null
  return <div className="min-w-0 space-y-2">
    <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={!inbox.summary?.unread || !inbox.sync.online || !inbox.enabled}
      isLoading={busy} onClick={async () => {
        if (inFlight.current) return
        inFlight.current = true
        setBusy(true); setResult(null)
        try {
          const count = await inbox.readAll()
          setResult({ error: false, message: count === 1 ? 'Se marcó una notificación como leída.' : `Se marcaron ${count} notificaciones como leídas.` })
        } catch (cause) {
          setResult({ error: true, message: cause instanceof Error ? cause.message : 'No pudimos actualizar la lectura.' })
        } finally { inFlight.current = false; setBusy(false) }
      }}>Marcar todas como leídas</Button>
    {result && <Alert tone={result.error ? 'error' : 'success'}>{result.message}</Alert>}
  </div>
}
