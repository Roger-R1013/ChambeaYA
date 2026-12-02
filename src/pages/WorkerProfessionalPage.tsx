import { PageHeader } from '@/components/layout/PageHeader'
import { Link } from 'react-router'
import { Section } from '@/components/layout/Section'
import { Alert } from '@/components/ui/Alert'
import { Card } from '@/components/ui/Card'
import { ROUTES } from '@/config/routes'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { WorkerProfessionalContent } from '@/features/profile/components/WorkerProfessionalContent'
import { useWorkerProfile } from '@/features/profile/hooks/useProfileData'
import { WorkerAvailabilitySettings } from '@/features/workers/components/WorkerAvailabilitySettings'

export function WorkerProfessionalPage() {
  const { user } = useAuth()
  if (!user) return null
  return <WorkerProfessionalScreen userId={user.id} />
}

function WorkerProfessionalScreen({ userId }: { userId: string }) {
  const profile = useWorkerProfile(userId)

  return (
    <div className="container-app pt-6 md:pt-8">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <PageHeader
          title="Perfil profesional"
          description="Esta información ayuda a los clientes a encontrarte. Tu teléfono y tu dirección no se muestran públicamente."
          backTo={ROUTES.profile}
        />
        <Card as="section" padding="lg">
          <WorkerProfessionalContent userId={userId} />
        </Card>
        <Card padding="lg">
          <Section id="worker-availability" title="Disponibilidad y ubicación">
            {profile.data?.verificationStatus === 'verified' ? <WorkerAvailabilitySettings userId={userId} /> : (
              <Alert tone="info">Podrás configurar tu zona y disponibilidad después de la aprobación.{' '}
                <Link to={ROUTES.workerVerification} className="underline">Registro y verificación profesional</Link>
              </Alert>
            )}
          </Section>
        </Card>
      </div>
    </div>
  )
}
