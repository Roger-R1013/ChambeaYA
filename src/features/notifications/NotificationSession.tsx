import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { RealtimeChannel, Session } from '@supabase/supabase-js'
import { useLocation } from 'react-router'
import { ROUTES } from '@/config/routes'
import { supabase } from '@/lib/supabase'
import type { AccountType } from '@/types/user'
import { NotificationSyncContext } from './notificationContext'
import { NotificationInboxProvider } from './NotificationInboxProvider'
import { NotificationToast } from './NotificationToast'
import { ApprovalWelcome } from './ApprovalWelcome'

function hasSecondFactor(token: string) {
  try {
    const payload = token.split('.')[1] ?? ''
    return (JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { aal?: string }).aal === 'aal2'
  } catch { return false }
}

export function NotificationSession({ userId, accountType, children }: { userId: string; accountType: AccountType | null; children: ReactNode }) {
  const { pathname } = useLocation()
  const sensitiveScreen = [ROUTES.recoverPassword, ROUTES.resetPassword, ROUTES.confirmAccessEmail].some((path) => pathname === path || pathname === `${path}/`)
  const [state, setState] = useState({ authenticated: false, aal2: false, online: navigator.onLine, revision: 0, inserted: [] as string[] })
  const refresh = useCallback(() => setState((previous) => ({ ...previous, revision: previous.revision + 1 })), [])

  useEffect(() => {
    const client = supabase
    if (!client) return
    let active = true
    let connected = false
    let channel: RealtimeChannel | null = null
    let timer: number | undefined
    let authTimer: number | undefined
    let lastToken: string | undefined
    let verified = false
    const pending = new Set<string>()

    function flush() {
      if (!active || !verified) return
      const inserted = [...pending]
      pending.clear()
      setState((previous) => ({ ...previous, online: navigator.onLine, revision: previous.revision + 1, inserted }))
    }

    function schedule() {
      if (timer !== undefined) return
      timer = window.setTimeout(() => { timer = undefined; flush() }, 180)
    }

    function close() {
      connected = false
      pending.clear()
      const previous = channel
      channel = null
      if (previous) void client?.removeChannel(previous)
    }

    function connect(session: Session) {
      if (!active || !verified || session.access_token !== lastToken || channel || !client) return
      const current = client.channel(`notifications:${userId}:${crypto.randomUUID()}`)
      channel = current
      current.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `recipient_id=eq.${userId}` }, (event) => {
        if (!active || channel !== current || !verified) return
        const id = event.new.id
        if (connected && navigator.onLine && document.visibilityState === 'visible' && typeof id === 'string') {
          pending.add(id)
          if (pending.size > 12) pending.delete(pending.values().next().value ?? '')
        }
        schedule()
      }).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'notifications', filter: `recipient_id=eq.${userId}` }, () => {
        if (active && channel === current) schedule()
      }).subscribe((status) => {
        if (!active || channel !== current) return
        connected = status === 'SUBSCRIBED'
        pending.clear()
        if (connected) schedule()
      })
    }

    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      if (!active) return
      if (authTimer !== undefined) window.clearTimeout(authTimer)
      if (!session || session.user.id !== userId) {
        verified = false
        lastToken = undefined
        close()
        setState((previous) => ({ ...previous, authenticated: false, aal2: false, inserted: [] }))
        return
      }
      verified = true
      const changed = session.access_token !== lastToken
      lastToken = session.access_token
      const aal2 = hasSecondFactor(lastToken)
      setState((previous) => ({ ...previous, authenticated: true, aal2 }))
      // También actualiza Realtime después de comprobar MFA. El SDK no propaga ese evento por sí solo.
      authTimer = window.setTimeout(() => {
        if (!active || session.access_token !== lastToken) return
        const prepare = changed ? client.realtime.setAuth() : Promise.resolve()
        void prepare.catch(() => undefined).then(() => { connect(session); if (changed) schedule() })
      }, 0)
    })

    function onOffline() {
      pending.clear()
      setState((previous) => ({ ...previous, online: false, inserted: [] }))
    }
    function catchUp() {
      if (document.visibilityState === 'visible') schedule()
    }
    window.addEventListener('online', catchUp)
    window.addEventListener('offline', onOffline)
    window.addEventListener('focus', catchUp)
    document.addEventListener('visibilitychange', catchUp)
    const reconciliation = window.setInterval(catchUp, 60_000)
    return () => {
      active = false
      subscription.unsubscribe()
      close()
      window.clearInterval(reconciliation)
      if (timer !== undefined) window.clearTimeout(timer)
      if (authTimer !== undefined) window.clearTimeout(authTimer)
      window.removeEventListener('online', catchUp)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('focus', catchUp)
      document.removeEventListener('visibilitychange', catchUp)
    }
  }, [userId])

  return <NotificationSyncContext.Provider value={{ ...state, userId, refresh }}>
    <NotificationInboxProvider scope="personal">
      {children}
      {accountType && !sensitiveScreen && <><NotificationToast /><ApprovalWelcome worker={accountType === 'worker'} /></>}
    </NotificationInboxProvider>
  </NotificationSyncContext.Provider>
}
