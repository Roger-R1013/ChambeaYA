import { useLocation } from 'react-router'
import { ROUTES } from '@/config/routes'
import { AuthPageHeader } from '@/features/auth/components/AuthPageHeader'
import { RegisterForm } from '@/features/auth/components/RegisterForm'
import { readReturnPath, workerProfileForRequest } from '@/features/auth/utils/redirect'

export function RegisterPage() {
  const { search } = useLocation()
  const professional = workerProfileForRequest(readReturnPath(search))
  return (
    <div className="animate-fade-up">
      <AuthPageHeader
        eyebrow="Paso 1 de 2"
        title="Crea tu cuenta"
        description="Comienza a utilizar ChambeaYA! y conecta con nuevas oportunidades."
        backTo={professional ?? ROUTES.publicHome}
      />
      <RegisterForm />
    </div>
  )
}
