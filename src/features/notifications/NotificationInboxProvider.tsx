import { useCallback, useMemo, type ReactNode } from 'react'
import { NotificationInboxContext, useNotificationSync, type NotificationSync } from './notificationContext'
import { notificationsService, type NotificationItem, type NotificationScope } from './notifications'
import { useNotificationQuery } from './useNotificationQuery'

function Inbox({ scope, sync, children }: { scope: NotificationScope; sync: NotificationSync; children: ReactNode }) {
  const enabled = sync.authenticated && (scope === 'personal' || sync.aal2)
  const load = useCallback((signal: AbortSignal) => notificationsService.summary(scope, signal), [scope])
  const summary = useNotificationQuery(load, sync.revision, enabled, sync.online)
  const denied = scope === 'admin' && (summary.error as (Error & { code?: string }) | null)?.code === 'admin_aal2_required'
  const pages = useMemo(() => {
    const history = new Map<string, NotificationItem[]>()
    return {
      get: (key: string) => history.get(key),
      remember(key: string, rows: NotificationItem[]) {
        history.delete(key)
        history.set(key, rows)
        if (history.size > 5) history.delete(history.keys().next().value ?? '')
      },
    }
  }, [])

  return <NotificationInboxContext.Provider value={{ scope, summary: denied ? null : summary.data,
    loading: summary.loading, error: summary.error, enabled: enabled && !denied, sync, pages,
    async read(item) {
      if (item.read_at) return
      if (!await notificationsService.read(scope, item.id)) throw new Error('La notificación ya no está disponible.')
      sync.refresh()
    },
    async readAll() {
      const count = await notificationsService.readAll(scope)
      sync.refresh()
      return count
    },
  }}>{children}</NotificationInboxContext.Provider>
}

export function NotificationInboxProvider({ children, scope }: { children: ReactNode; scope: NotificationScope }) {
  const sync = useNotificationSync()
  if (!sync) return children
  return <Inbox key={`${scope}:${sync.userId}:${sync.authenticated && (scope === 'personal' || sync.aal2)}`} scope={scope} sync={sync}>{children}</Inbox>
}
