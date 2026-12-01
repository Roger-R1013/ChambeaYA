import { useLocation } from 'react-router'
import { ROUTES } from '@/config/routes'
import { AuthPageHeader } from '@/features/auth/components/AuthPageHeader'
import { LoginForm } from '@/features/auth/components/LoginForm'
import { readReturnPath, workerProfileForRequest } from '@/features/auth/utils/redirect'

export function LoginPage() {
  const { search } = useLocation()
  const professional = workerProfileForRequest(readReturnPath(search))
  return (
    <div className="animate-fade-up">
      <AuthPageHeader
        title="Bienvenido de nuevo"
        description={professional
          ? 'Inicia sesión con tu cuenta de cliente para continuar la solicitud.'
          : 'Ingresa a tu cuenta para encontrar servicios cerca de ti.'}
        backTo={professional ?? ROUTES.publicHome}
      />
      <LoginForm />
    </div>
  )
}
