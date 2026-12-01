import { Navigate, useLocation } from 'react-router'
import { Alert } from '@/components/ui/Alert'
import { LoadingState } from '@/components/ui/LoadingState'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { resolvePostAuthPath } from '@/features/auth/utils/redirect'
import { authRedirectErrorCode, isSignupConfirmation } from '@/lib/supabase'
import { HomePage } from './HomePage'

export function PublicHomePage() {
  const { user, isLoading } = useAuth()
  const { key } = useLocation()
  const signupCallback = key === 'default' && isSignupConfirmation
  if (signupCallback && isLoading) return <LoadingState label="Confirmando tu cuenta..." />
  if (signupCallback && user) return <Navigate to={resolvePostAuthPath(user)} replace />

  return (
    <>
      {(signupCallback || (key === 'default' && authRedirectErrorCode)) && (
        <div className="container-app pt-4">
          <Alert>No se pudo confirmar la cuenta. Revisa el enlace de tu correo e intenta iniciar sesión.</Alert>
        </div>
      )}
      <HomePage />
    </>
  )
}
