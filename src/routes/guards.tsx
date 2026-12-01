import { Navigate, Outlet, useLocation } from 'react-router'
import { LoadingState } from '@/components/ui/LoadingState'
import { ROUTES } from '@/config/routes'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { readReturnPath, resolvePostAuthPath, safeReturnPath, withReturnPath } from '@/features/auth/utils/redirect'

/** Only for authenticated users; preserves the requested path for after login. */
export function RequireAuth() {
  const { user, isLoading } = useAuth()
  const location = useLocation()
  if (isLoading) return <LoadingState label="Cargando sesión..." />
  if (!user) {
    const next = safeReturnPath(location.pathname + location.search + location.hash) ?? readReturnPath(location.search)
    return <Navigate to={withReturnPath(ROUTES.login, next)} replace />
  }
  return <Outlet />
}

/** Forces account type selection before entering the app. */
export function RequireAccountType() {
  const { user } = useAuth()
  const { pathname, search, hash } = useLocation()
  if (user && !user.accountType) {
    return <Navigate to={resolvePostAuthPath(user, safeReturnPath(pathname + search + hash))} replace />
  }
  return <Outlet />
}

/**
 * Worker-only screens. UX guard only: the database (RLS + triggers) is what
 * actually prevents clients from creating or editing worker data.
 */
export function RequireWorker() {
  const { user } = useAuth()
  if (user?.accountType !== 'worker') return <Navigate to={ROUTES.profile} replace />
  return <Outlet />
}

/** Public-only screens (welcome/login/register) redirect signed-in users. */
export function GuestOnly() {
  const { user, isLoading } = useAuth()
  const { search } = useLocation()
  const from = readReturnPath(search)
  if (isLoading) return <LoadingState label="Cargando sesión..." />
  if (user) return <Navigate to={resolvePostAuthPath(user, from)} replace />
  return <Outlet />
}
