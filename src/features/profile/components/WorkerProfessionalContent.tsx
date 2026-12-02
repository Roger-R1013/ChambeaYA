import { Link } from 'react-router'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { LoadingState } from '@/components/ui/LoadingState'
import { ROUTES } from '@/config/routes'
import { useCatalogCategories, useServiceZones, useWorkerProfile } from '@/features/profile/hooks/useProfileData'
import { WorkerProfessionalForm } from './WorkerProfessionalForm'

export function WorkerProfessionalContent({ userId, registration = false }: { userId: string; registration?: boolean }) {
  const profileState = useWorkerProfile(userId)
  const categoriesState = useCatalogCategories()
  const zonesState = useServiceZones()

  if (profileState.status === 'loading' || categoriesState.status === 'loading' || zonesState.status === 'loading') {
    return <LoadingState label="Cargando tu perfil profesional..." />
  }

  if (profileState.status === 'error' || categoriesState.status === 'error' || zonesState.status === 'error') {
    const error = profileState.error ?? categoriesState.error ?? zonesState.error
    return (
      <div className="flex flex-col items-start gap-4">
        <Alert>{error?.message ?? 'No se pudo cargar la información.'}</Alert>
        <Button variant="secondary" onClick={() => window.location.reload()}>
          Reintentar
        </Button>
      </div>
    )
  }

  if (profileState.data.verificationStatus === 'pending' || profileState.data.verificationStatus === 'in_review') {
    return <Alert tone="info">El expediente está en revisión. Consulta su estado en{' '}
      <Link to={ROUTES.workerVerification} className="underline">Registro y verificación profesional</Link>.
    </Alert>
  }

  return (
    <WorkerProfessionalForm
      userId={userId}
      profile={profileState.data}
      categories={categoriesState.data}
      zones={zonesState.data}
      onSaved={profileState.reload}
      canConfigureLocation={!registration && profileState.data.verificationStatus === 'verified'}
    />
  )
}
