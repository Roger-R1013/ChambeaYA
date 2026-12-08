import { createContext, useContext } from 'react'
import type { NotificationItem, NotificationScope, NotificationSummary } from './notifications'

export interface NotificationSync {
  userId: string
  authenticated: boolean
  aal2: boolean
  online: boolean
  revision: number
  inserted: readonly string[]
  refresh: () => void
}

export interface NotificationInbox {
  scope: NotificationScope
  summary: NotificationSummary | null
  loading: boolean
  error: Error | null
  enabled: boolean
  pages: { get: (key: string) => NotificationItem[] | undefined; remember: (key: string, rows: NotificationItem[]) => void }
  sync: NotificationSync
  read: (item: NotificationItem) => Promise<void>
  readAll: () => Promise<number>
}

export const NotificationSyncContext = createContext<NotificationSync | null>(null)
export const NotificationInboxContext = createContext<NotificationInbox | null>(null)
export const useNotificationSync = () => useContext(NotificationSyncContext)
export const useNotificationInbox = () => useContext(NotificationInboxContext)
