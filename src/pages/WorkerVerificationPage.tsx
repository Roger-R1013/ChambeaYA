import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { LoadingState } from '@/components/ui/LoadingState'
import { Textarea } from '@/components/ui/Textarea'
import { ROUTES } from '@/config/routes'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { CertificatesManager } from '@/features/profile/components/CertificatesManager'
import { ProfessionalPhoneVerification } from '@/features/profile/components/ProfessionalPhoneVerification'
import { WorkerRegistration } from '@/features/profile/components/WorkerRegistration'
import { canEditRegistration } from '@/features/profile/registrationDraft'
import { VERIFICATION_META } from '@/features/profile/verification'
import { useAsyncData } from '@/hooks/useAsyncData'
import { professionalSecurity, type ProfessionalSecurityStatus } from '@/services/professionalSecurity.service'
import type { User } from '@/types/user'

function ReviewStatus({ user, status, sent, onRefresh }: {
  user: User
  status: ProfessionalSecurityStatus
  sent: boolean
  onRefresh: (status: ProfessionalSecurityStatus) => void
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [statusError, setStatusError] = useState('')
  const [notice, setNotice] = useState('')
  const verified = status.status === 'verified'
  const meta = VERIFICATION_META[status.status]
  const { hash } = useLocation()
  useEffect(() => {
    if (!verified || hash !== '#certificados') return
    const frame = requestAnimationFrame(() => document.getElementById('certificados')?.scrollIntoView({ block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [hash, verified])

  async function refresh() {
    setRefreshing(true)
    setStatusError('')
    try {
      const fresh = await professionalSecurity.status(new AbortController().signal)
      if (!fresh) throw new Error('No se pudo consultar el estado del expediente.')
      onRefresh(fresh)
    } catch (cause) {
      setStatusError(cause instanceof Error ? cause.message : 'No se pudo actualizar el estado.')
    } finally {
      setRefreshing(false)
    }
  }

  async function requestReview() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await professionalSecurity.review(reason)
      setReason('')
      setNotice('Solicitud de revisión registrada.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo solicitar la revisión.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader title="Registro y verificación profesional" backTo={ROUTES.profile} />
      <Card padding="lg" className="flex flex-col gap-3">
        <h2 className="text-heading text-ink">{status.suspended ? 'Cuenta suspendida' : meta.label}</h2>
        {sent && <Alert tone="success">Recibimos tu solicitud profesional. Nuestro equipo revisará tu información y documentación antes de habilitar tu cuenta.</Alert>}
        <p className="text-body text-ink-muted">{status.suspended ? 'Puedes consultar tus servicios y acudir al equipo para solicitar una revisión.' : meta.description}</p>
        {status.note && <Alert tone="info" className="whitespace-pre-wrap wrap-anywhere">{status.note}</Alert>}
        {statusError && <Alert>{statusError}</Alert>}
        {!status.suspended && (status.status === 'pending' || status.status === 'in_review') &&
          <Button variant="outline" className="w-fit" isLoading={refreshing} onClick={refresh}>Actualizar estado</Button>}
        {verified && !status.suspended && <Link to={ROUTES.workerProfessional} className="w-fit text-label text-primary-800 underline">Administrar perfil, zona y disponibilidad</Link>}
      </Card>
      {verified && <Card id="certificados" className="scroll-mt-20" padding="lg"><CertificatesManager userId={user.id} /></Card>}
      {(verified || status.suspended) && <Card padding="lg" className="flex flex-col gap-4">
        {!status.suspended && <ProfessionalPhoneVerification key={user.phone} phone={user.phone} verified={status.phone_verified} onSaved={async () => {
          const fresh = await professionalSecurity.status(new AbortController().signal)
          if (!fresh) throw new Error('No se pudo comprobar el estado de tu celular.')
          onRefresh(fresh)
        }} />}
        <details><summary className="min-h-11 cursor-pointer py-2 text-label font-semibold">Solicitar una revisión de tus datos o de una decisión</summary>
          <Textarea aria-label="Motivo de la revisión" className="mt-2" value={reason} rows={3} maxLength={500} onChange={(event) => setReason(event.target.value)} />
          {error && <Alert>{error}</Alert>}
          {notice && <Alert tone="success">{notice}</Alert>}
          <Button variant="outline" className="mt-2" isLoading={busy} disabled={reason.trim().length < 10} onClick={requestReview}>Solicitar revisión</Button>
        </details>
      </Card>}
    </>
  )
}

function Verification({ user }: { user: User }) {
  const [retry, setRetry] = useState(0)
  const [current, setCurrent] = useState<{ status: ProfessionalSecurityStatus; sent: boolean }>()
  const state = useAsyncData(professionalSecurity.status, { refreshKey: retry })
  const status = current?.status ?? state.data
  if (state.status === 'loading') return <LoadingState label="Cargando registro profesional…" />
  if (!status) return <div className="flex flex-col items-start gap-3">
    <Alert>{state.error?.message ?? 'No encontramos tu perfil profesional.'}</Alert>
    <Button variant="outline" onClick={() => setRetry((value) => value + 1)}>Reintentar</Button>
  </div>
  return canEditRegistration(status)
    ? <WorkerRegistration user={user} initialStatus={status} onStateChange={(next, sent = false) => setCurrent({ status: next, sent })} />
    : <ReviewStatus user={user} status={status} sent={Boolean(current?.sent)}
        onRefresh={(next) => setCurrent({ status: next, sent: false })} />
}

export function WorkerVerificationPage() {
  const { user } = useAuth()
  if (!user) return null
  return (
    <div className="container-app pt-6 md:pt-8">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
        <Verification key={user.id} user={user} />
      </div>
    </div>
  )
}
