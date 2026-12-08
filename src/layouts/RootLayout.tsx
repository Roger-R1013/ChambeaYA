import { Outlet, ScrollRestoration } from 'react-router'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { NotificationSession } from '@/features/notifications/NotificationSession'

export function RootLayout() {
  const { user } = useAuth()
  return (
    <>
      <ScrollRestoration />
      {user ? <NotificationSession key={user.id} userId={user.id} accountType={user.accountType}><Outlet /></NotificationSession> : <Outlet />}
    </>
  )
}
