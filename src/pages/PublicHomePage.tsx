import { Navigate, useLocation } from 'react-router'
import { Alert } from '@/components/ui/Alert'
import { LoadingState } from '@/components/ui/LoadingState'
import { ROUTES } from '@/config/routes'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { resolvePostAuthPath } from '@/features/auth/utils/redirect'
import { legacyAccessEmailConfirmation, legacyPasswordRecovery } from '@/features/auth/utils/credentialCallback'
import { authRedirectErrorCode, isSignupConfirmation } from '@/lib/supabase'
import { HomePage } from './HomePage'

export function PublicHomePage() {
  const { user, isLoading } = useAuth()
  const { key, hash } = useLocation()
  const signupCallback = key === 'default' && isSignupConfirmation
  if (key === 'default' && legacyPasswordRecovery) return <Navigate to={ROUTES.resetPassword} replace />
  if (key === 'default' && legacyAccessEmailConfirmation) return <Navigate to={ROUTES.confirmAccessEmail} replace />
  if (signupCallback && isLoading) return <LoadingState label="Confirmando tu cuenta..." />
  if (signupCallback && user) return <Navigate to={resolvePostAuthPath(user)} replace />
  if (hash === '#nearby-services' && !signupCallback) return <Navigate to={ROUTES.services} replace />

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
