import { Navigate, Outlet, useLocation } from 'react-router'
import { LoadingState } from '@/components/ui/LoadingState'
import { ROUTES } from '@/config/routes'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { readReturnPath, resolvePostAuthPath, safeReturnPath, withReturnPath } from '@/features/auth/utils/redirect'

/** Solo para usuarios autenticados. Conserva la ruta solicitada para volver después de iniciar sesión. */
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

/** Exige elegir el tipo de cuenta antes de acceder a la aplicación. */
export function RequireAccountType() {
  const { user } = useAuth()
  const { pathname, search, hash } = useLocation()
  if (user && !user.accountType) {
    return <Navigate to={resolvePostAuthPath(user, safeReturnPath(pathname + search + hash))} replace />
  }
  return <Outlet />
}

/**
 * Pantallas exclusivas para trabajadores. Este control solo actúa en la interfaz.
 * RLS y los disparadores de la base de datos impiden que los clientes creen o editen datos de trabajadores.
 */
export function RequireWorker() {
  const { user } = useAuth()
  if (user?.accountType !== 'worker') return <Navigate to={ROUTES.profile} replace />
  return <Outlet />
}

/** Las pantallas públicas de bienvenida, acceso y registro redirigen a quienes ya tienen sesión. */
export function GuestOnly() {
  const { user, isLoading } = useAuth()
  const { search } = useLocation()
  const from = readReturnPath(search)
  if (isLoading) return <LoadingState label="Cargando sesión..." />
  if (user) return <Navigate to={resolvePostAuthPath(user, from)} replace />
  return <Outlet />
}
