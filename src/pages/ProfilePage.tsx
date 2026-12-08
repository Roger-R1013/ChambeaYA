import type { ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { buttonStyles } from '@/components/ui/button.styles'
import { ROUTES } from '@/config/routes'
import { useAdminAccess } from '@/features/admin/useAdminAccess'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { resolvePostAuthPath } from '@/features/auth/utils/redirect'
import { PortfolioSection } from '@/features/portfolio/PortfolioSection'
import { ProfileHeader } from '@/features/profile/components/ProfileHeader'
import { ProfileInfoList } from '@/features/profile/components/ProfileInfoList'
import { ProfileMenu } from '@/features/profile/components/ProfileMenu'
import { WorkerAccountStatus } from '@/features/profile/components/WorkerAccountStatus'
import { WorkerProfessionalSummary } from '@/features/profile/components/WorkerProfessionalSummary'
import { useCatalogCategories, useWorkerProfile } from '@/features/profile/hooks/useProfileData'
import { WorkerAvailabilitySettings } from '@/features/workers/components/WorkerAvailabilitySettings'
import { WorkDialog } from '@/features/workers/components/WorkDialog'
import { useAsyncData } from '@/hooks/useAsyncData'
import { professionalSecurity, securityRpc } from '@/services/professionalSecurity.service'
import type { User } from '@/types/user'

const loadRestrictionMessage = (signal: AbortSignal) => securityRpc<string | null>('my_account_restriction_message', {}, signal)

function AccountRestrictionMessage() {
  const result = useAsyncData(loadRestrictionMessage)
  return result.data && <Alert tone="info" className="whitespace-pre-wrap wrap-anywhere">{result.data}</Alert>
}

export function ProfilePage() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const adminAccess = useAdminAccess(user?.id)

  if (!user) return null

  const isWorker = user.accountType === 'worker'

  async function handleLogout() {
    await logout()
    navigate(ROUTES.welcome, { replace: true })
  }

  const accountOptions = <>
    {isWorker && <ProfileInfoList user={user} />}
    <ProfileMenu
      onLogout={handleLogout}
      onEditProfile={() => navigate(ROUTES.profileEdit)}
      onSettings={() => navigate(ROUTES.settings)}
      onVerification={isWorker ? () => navigate(ROUTES.workerVerification) : undefined}
      onAdministration={adminAccess.data ? () => navigate(ROUTES.admin) : undefined}
    />
  </>

  return (
    <div className={`container-app flex flex-col gap-5 pt-4 md:pt-8 lg:grid lg:items-start lg:gap-6 ${isWorker
      ? 'lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]' : 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]'}`}>
      {isWorker ? <WorkerDashboard key={user.id} user={user} accountOptions={accountOptions} /> : <>
        <div className="lg:col-span-2"><ProfileHeader user={user} /></div>
        <div className="flex min-w-0 flex-col gap-5">
          <AccountRestrictionMessage key={user.id} />
          <ProfileInfoList user={user} />
        </div>
        {accountOptions}
      </>}
    </div>
  )
}

function WorkerDashboard({ user, accountOptions }: { user: User; accountOptions: ReactNode }) {
  const navigate = useNavigate()
  const { state } = useLocation()
  const navigationState: unknown = state
  const welcome = typeof navigationState === 'object' && navigationState !== null &&
    'workerWelcome' in navigationState && navigationState.workerWelcome === true
  const returnTo = welcome && 'returnTo' in navigationState && typeof navigationState.returnTo === 'string'
    ? navigationState.returnTo : undefined
  const destination = resolvePostAuthPath(user, returnTo)
  const continueExploring = () => navigate(destination.split(/[?#]/, 1)[0] === ROUTES.workerVerification ? ROUTES.home : destination, { replace: true })
  const profile = useWorkerProfile(user.id)
  const categories = useCatalogCategories()
  const security = useAsyncData(professionalSecurity.status)
  return (
    <>
      <div className="flex min-w-0 flex-col gap-4">
        <ProfileHeader user={user} compact />
        <WorkerAccountStatus user={user} security={security} profile={profile.data ?? undefined} categories={categories.data ?? undefined} />
        <WorkerAvailabilitySettings userId={user.id} />
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <WorkerProfessionalSummary state={profile} categories={categories.data ?? []} />
        {accountOptions}
      </div>
      <div className="min-w-0 lg:col-span-2"><PortfolioSection workerId={user.id} owner /></div>
      {welcome && <WorkDialog title="¡Bienvenido a ChambeaYA!" onDismiss={continueExploring}>
        <p className="text-body font-semibold text-ink">Cuenta de trabajador no habilitada</p>
        <p className="text-body text-ink-muted">Completa tu perfil profesional y verifica tu identidad para que los clientes puedan encontrarte y contratar tus servicios.</p>
        <ul className="list-disc space-y-1 pl-5 text-body text-ink-muted">
          <li>Completar la información profesional.</li>
          <li>Verificar la identidad y ubicación.</li>
          <li>Recibir la aprobación de nuestro equipo.</li>
        </ul>
        <div className="flex flex-wrap gap-2">
          <Link to={ROUTES.workerVerification} replace className={buttonStyles({ variant: 'primary' })}>Habilitar mi cuenta</Link>
          <Button variant="outline" onClick={continueExploring}>Más tarde</Button>
        </div>
      </WorkDialog>}
    </>
  )
}
