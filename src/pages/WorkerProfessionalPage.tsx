import { PageHeader } from '@/components/layout/PageHeader'
import { Link } from 'react-router'
import { buttonStyles } from '@/components/ui/button.styles'
import { Card } from '@/components/ui/Card'
import { ROUTES } from '@/config/routes'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { WorkerProfessionalContent } from '@/features/profile/components/WorkerProfessionalContent'

export function WorkerProfessionalPage() {
  const { user } = useAuth()
  if (!user) return null
  return <WorkerProfessionalScreen userId={user.id} />
}

function WorkerProfessionalScreen({ userId }: { userId: string }) {
  return (
    <div className="container-app pt-6 md:pt-8">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <PageHeader
          title="Perfil profesional"
          description="Esta información ayuda a los clientes a encontrarte. Tu teléfono y tu dirección no se muestran públicamente."
          backTo={ROUTES.profile}
        />
        <Card id="worker-availability" className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-body text-ink-muted">La disponibilidad y la zona de trabajo se gestionan desde tu perfil principal.</p>
          <Link to={`${ROUTES.profile}#worker-availability`} className={buttonStyles({ variant: 'outline' })}>Ir a mi perfil</Link>
        </Card>
        <Card as="section" padding="lg">
          <WorkerProfessionalContent userId={userId} />
        </Card>
      </div>
    </div>
  )
}
