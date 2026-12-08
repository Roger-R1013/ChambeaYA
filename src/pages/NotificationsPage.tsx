import { PageHeader } from '@/components/layout/PageHeader'
import { ROUTES } from '@/config/routes'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { NotificationsCenter } from '@/features/notifications/NotificationsCenter'

export function NotificationsPage() {
  const { user } = useAuth()
  return <div className="container-app pt-6 md:pt-8">
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <PageHeader title="Notificaciones" description="Consulta las novedades relacionadas con tu cuenta y tus servicios." backTo={ROUTES.home} />
      <NotificationsCenter worker={user?.accountType === 'worker'} />
    </div>
  </div>
}
