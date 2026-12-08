import { useCallback } from 'react'
import { Link } from 'react-router'
import { Alert } from '@/components/ui/Alert'
import { buttonStyles } from '@/components/ui/button.styles'
import { Card } from '@/components/ui/Card'
import { LoadingState } from '@/components/ui/LoadingState'
import { ROUTES } from '@/config/routes'
import { useAsyncData, type AsyncState } from '@/hooks/useAsyncData'
import type { ProfessionalSecurityStatus } from '@/services/professionalSecurity.service'
import { profileService } from '@/services/profile.service'
import { verificationService } from '@/services/verification.service'
import type { CatalogCategory, VerificationStatus, WorkerProfile } from '@/types/profile'
import type { User } from '@/types/user'
import { createRegistrationDraft, getRegistrationRequirements, REGISTRATION_SECTIONS } from '../registrationDraft'

const ACCOUNT: Record<VerificationStatus, { title: string; message: string; action: string }> = {
  unverified: {
    title: 'Tu cuenta aún no está habilitada', message: 'Completa tu registro profesional para comenzar a recibir solicitudes de clientes.',
    action: 'Habilitar mi cuenta',
  },
  pending: {
    title: 'Tu solicitud fue recibida', message: 'Nuestro equipo revisará tu información y documentación antes de habilitar tu cuenta.',
    action: 'Consultar mi solicitud',
  },
  in_review: {
    title: 'Tu cuenta está en revisión', message: 'Estamos comprobando tu información. Consulta el estado de tu solicitud para conocer los avances.',
    action: 'Consultar mi solicitud',
  },
  corrections: {
    title: 'Necesitas corregir tu información', message: 'Revisa la observación del equipo y actualiza los datos indicados.',
    action: 'Corregir mi información',
  },
  rejected: {
    title: 'Tu solicitud no fue aprobada', message: 'Consulta el estado del expediente y las acciones disponibles.',
    action: 'Consultar mi solicitud',
  },
  verified: {
    title: 'Tu cuenta está habilitada', message: 'Tu identidad y tu perfil profesional fueron aprobados. Desde aquí puedes configurar tu disponibilidad y zona de trabajo.',
    action: '',
  },
}
const RESTRICTED = {
  title: 'Tu cuenta tiene una restricción',
  message: 'Tu cuenta está suspendida. Puedes consultar el expediente o solicitar una revisión al equipo.',
  action: 'Consultar mi cuenta',
}

export function WorkerAccountStatus({ user, security, profile, categories }: {
  user: User
  security: AsyncState<ProfessionalSecurityStatus | null>
  profile?: WorkerProfile
  categories?: CatalogCategory[]
}) {
  const status = security.data
  const account = status ? (status.suspended ? RESTRICTED : ACCOUNT[status.status]) : null
  const canResume = status?.status === 'unverified' && !status.suspended

  return (
    <Card as="section" aria-labelledby="worker-account-title" className="space-y-3">
      <h2 id="worker-account-title" className="text-heading text-ink">Estado de tu cuenta</h2>
      {security.status === 'loading' ? <LoadingState label="Consultando tu cuenta…" />
        : !status || !account ? <Alert>{security.error?.message ?? 'No pudimos consultar tu expediente profesional.'}</Alert>
        : canResume && profile && categories ? <RegistrationStatus user={user} status={status} profile={profile} categories={categories} />
        : (
          <div className="space-y-3">
            <p className="text-body font-semibold text-ink">{account.title}</p>
            <p className="text-body text-ink-muted">{account.message}</p>
            {status.note && <Alert tone="info" className="whitespace-pre-wrap wrap-anywhere">{status.note}</Alert>}
            {account.action && <Link to={ROUTES.workerVerification} className={buttonStyles({ variant: 'outline' })}>{account.action}</Link>}
          </div>
        )}
    </Card>
  )
}

function RegistrationStatus({ user, status, profile, categories }: {
  user: User
  status: ProfessionalSecurityStatus
  profile: WorkerProfile
  categories: CatalogCategory[]
}) {
  const userId = user.id
  const load = useCallback(async (signal: AbortSignal) => {
    const [photo, documents] = await Promise.all([
      profileService.getPendingWorkerPhoto(signal), verificationService.listIdentityDocuments(userId),
    ])
    return { photo, documents, checkedAt: Date.now() }
  }, [userId])
  const evidence = useAsyncData(load)
  const draft = createRegistrationDraft(user, profile)
  const started = Boolean(status.draft_id || profile.profession || profile.description || profile.experienceYears !== null ||
    profile.pricingMode || profile.categoryIds.length || user.avatarUrl || evidence.data?.photo?.pending || evidence.data?.documents.length)
  const requirements = evidence.data && getRegistrationRequirements({
    draft, confirmed: draft, status, documents: evidence.data.documents,
    hasPhoto: Boolean(user.avatarUrl || evidence.data.photo?.pending),
    activeCategories: new Set(categories.map(({ id }) => id)), now: evidence.data.checkedAt,
  })
  const completed = requirements?.filter((item) => item.complete).length ?? 0
  const pending = requirements?.filter((item) => !item.complete) ?? []
  const account = ACCOUNT.unverified

  return (
    <div className="space-y-3">
      <p className="text-body font-semibold text-ink">{started ? 'Completa tu registro profesional' : account.title}</p>
      {started && requirements ? <>
        <label htmlFor="profile-registration-progress" className="text-label font-semibold text-ink">
          Progreso del registro · {Math.floor(completed * 100 / requirements.length)} %
        </label>
        <progress id="profile-registration-progress" value={completed} max={requirements.length}
          className="block h-2 w-full accent-primary-700" />
        {pending.length === 0 ? <p className="text-label text-ink-muted">Tu expediente está listo para enviarse.</p> :
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-label" aria-label="Requisitos pendientes">
            {pending.map((item) => <li key={item.label}>
              <Link to={`${ROUTES.workerVerification}#${REGISTRATION_SECTIONS[item.section].id}`}
                className="inline-flex min-h-11 items-center text-primary-800 underline underline-offset-4">{item.label}</Link>
            </li>)}
          </ul>}
      </> : <p className="text-body text-ink-muted">{account.message}</p>}
      {started && evidence.status === 'error' && <Alert tone="info">Consulta el registro para revisar los avances confirmados.</Alert>}
      <Link to={ROUTES.workerVerification} className={buttonStyles({ variant: 'primary' })}>
        {started ? 'Continuar mi registro' : account.action}
      </Link>
    </div>
  )
}
