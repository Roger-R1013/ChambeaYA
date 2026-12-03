import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { LocateFixed } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Input'
import { LoadingState } from '@/components/ui/LoadingState'
import { Textarea } from '@/components/ui/Textarea'
import { ROUTES } from '@/config/routes'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { AvatarUploader } from '@/features/profile/components/AvatarUploader'
import { CertificatesManager } from '@/features/profile/components/CertificatesManager'
import { IdentityVerificationPanel } from '@/features/profile/components/IdentityVerificationPanel'
import { PersonalInfoForm } from '@/features/profile/components/PersonalInfoForm'
import { PrivateFaceCapture } from '@/features/profile/components/PrivateFaceCapture'
import { ProfessionalPhoneVerification } from '@/features/profile/components/ProfessionalPhoneVerification'
import { WorkerProfessionalContent } from '@/features/profile/components/WorkerProfessionalContent'
import { useIdentityDocuments } from '@/features/profile/hooks/useVerificationData'
import { useWorkerProfile } from '@/features/profile/hooks/useProfileData'
import { VERIFICATION_META } from '@/features/profile/verification'
import { useAsyncData } from '@/hooks/useAsyncData'
import { professionalSecurity } from '@/services/professionalSecurity.service'
import { profileService } from '@/services/profile.service'
import { verificationService } from '@/services/verification.service'
import type { User } from '@/types/user'

const STEPS = ['Datos y fotografía', 'Información profesional', 'Ubicación actual', 'Carnet de identidad', 'Captura facial', 'Revisión y envío']

function PhotoSummary({ user }: { user: User }) {
  const draft = useAsyncData(profileService.getPendingWorkerPhoto)
  const photo = draft.status === 'loading' ? 'Comprobando foto…' : draft.status === 'error' ? 'No se pudo comprobar la foto' :
    draft.data?.pending ? 'Foto guardada en privado para revisión' : user.avatarUrl ? 'Foto guardada' : 'Falta la foto'
  return <li>Datos y fotografía · {user.firstName} {user.lastName} · {photo}</li>
}

function getPosition() {
  return new Promise<GeolocationPosition>((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('Este navegador no ofrece geolocalización. Puedes solicitar asistencia.')); return }
    navigator.geolocation.getCurrentPosition(resolve, (error) => {
      if (error.code === error.PERMISSION_DENIED) reject(new Error('Habilita el permiso de ubicación en la configuración del navegador y vuelve a intentarlo.'))
      else if (error.code === error.TIMEOUT) reject(new Error('Se agotó el tiempo de espera. Acércate a un lugar despejado y reintenta.'))
      else reject(new Error('El dispositivo no pudo obtener una posición. Comprueba la señal y reintenta.'))
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 })
  })
}

function Registration({ user }: { user: User }) {
  const [params, setParams] = useSearchParams()
  const active = Number(params.get('paso'))
  const step = Number.isInteger(active) && active >= 1 && active <= STEPS.length ? active : 1
  const [revision, setRevision] = useState(0)
  const [operation, setOperation] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [number, setNumber] = useState('')
  const [reason, setReason] = useState('')
  const [confirming, setConfirming] = useState(false)
  const state = useAsyncData(professionalSecurity.status, { refreshKey: revision })
  const profile = useWorkerProfile(user.id)
  const documents = useIdentityDocuments(user.id)
  const status = state.data
  const reload = () => setRevision((value) => value + 1)
  const action = async (name: string, callback: () => Promise<void>, message: string) => {
    if (operation) return
    setError('')
    setNotice('')
    setOperation(name)
    try {
      await callback()
      setNotice(message)
      reload()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar el avance.')
    } finally {
      setOperation('')
    }
  }
  const changeStep = (next: number) => {
    setNumber('')
    setConfirming(false)
    setError('')
    setNotice('')
    setParams({ paso: String(next) }, { replace: true })
  }

  if (state.status === 'loading') return <LoadingState label="Cargando registro profesional…" />
  if (state.status === 'error' || !status) return <Alert>{state.error?.message ?? 'No encontramos tu perfil profesional.'}</Alert>
  const editable = ['unverified', 'rejected', 'corrections'].includes(status.status) && !status.suspended

  return (
    <>
      <Card padding="lg" className="flex flex-col gap-3">
        <h2 className="text-heading text-ink">{status.suspended ? 'Cuenta suspendida' : VERIFICATION_META[status.status].label}</h2>
        <p className="text-label text-ink-muted">{status.suspended ? 'Puedes consultar tus servicios y acudir al equipo para solicitar una revisión.' : VERIFICATION_META[status.status].description}</p>
        {status.note && <Alert tone="info">{status.note}</Alert>}
        {status.status === 'verified' && !status.suspended && <Link to={ROUTES.workerProfessional} className="text-label text-primary-800 underline">Administrar perfil, zona y disponibilidad</Link>}
      </Card>
      {notice && <Alert tone="success">{notice}</Alert>}
      {error && <Alert>{error}</Alert>}
      {editable && (
        <Card padding="lg" className="flex flex-col gap-5">
          <nav aria-label="Etapas del registro" className="flex flex-wrap gap-2">
            {STEPS.map((label, index) => (
              <Button key={label} variant={index + 1 === step ? 'primary' : 'secondary'} size="sm"
                aria-current={index + 1 === step ? 'step' : undefined} disabled={Boolean(operation)}
                onClick={() => changeStep(index + 1)}>{index + 1}. {label}</Button>
            ))}
          </nav>
          {step === 1 && <><PersonalInfoForm user={user} /><AvatarUploader user={user} />
            <ProfessionalPhoneVerification key={user.phone} phone={user.phone} verified={status.phone_verified} onSaved={reload} /></>}
          {step === 2 && <><WorkerProfessionalContent userId={user.id} registration /><CertificatesManager userId={user.id} /></>}
          {step === 3 && <div className="flex flex-col items-start gap-3">
            <h2 className="text-heading text-ink">Verificación de ubicación por seguridad</h2>
            <p className="text-label text-ink-muted">Para completar el registro necesitamos una ubicación actual reportada por tu dispositivo. La ubicación exacta queda privada para el personal autorizado. Después de la aprobación podrás elegir tu zona y punto de trabajo.</p>
            {status.location && <Alert tone="info">Precisión reportada de {Math.round(status.location.accuracy_m)} m. {status.location.accuracy_m > 250 ? 'Repite la captura para mejorar la precisión.' : 'Ubicación recibida.'}</Alert>}
            {status.location_exception && <Alert tone="info">El equipo autorizó una excepción. Se registra como excepción de ubicación.</Alert>}
            <Button leftIcon={LocateFixed} isLoading={operation === 'location'} loadingText="Obteniendo ubicación…"
              onClick={() => action('location', async () => { await professionalSecurity.location(await getPosition()) }, 'Ubicación guardada de forma privada.')}>Usar mi ubicación actual</Button>
          </div>}
          {step === 4 && <>
            <form className="flex flex-col gap-2" onSubmit={(event) => {
              event.preventDefault()
              void action('identity', async () => { await professionalSecurity.document(number); setNumber('') }, 'Número de carnet guardado de forma protegida.')
            }}>
              <label htmlFor="registration-ci" className="text-label font-semibold">Número de carnet y complemento</label>
              <Input id="registration-ci" autoComplete="off" value={number} maxLength={40} onChange={(event) => setNumber(event.target.value)} />
              {status.document_registered && <p className="text-caption text-ink-muted">Ya hay un número guardado. Introduce otro solo si necesitas corregirlo.</p>}
              <Button type="submit" size="sm" className="self-start" disabled={!number.trim()} isLoading={operation === 'identity'}>Guardar número</Button>
            </form>
            <IdentityVerificationPanel userId={user.id} />
          </>}
          {step === 5 && <><PrivateFaceCapture userId={user.id} recorded={status.face_recorded} onSaved={reload} />
            {status.face_exception && <Alert tone="info">El equipo autorizó una alternativa a la captura facial. Se registra como excepción.</Alert>}</>}
          {step === 6 && <>
            <h2 className="text-heading text-ink">Comprueba tu expediente</h2>
            <ul className="space-y-2 text-label text-ink-muted">
              <PhotoSummary user={user} />
              <li>Información profesional · {profile.data?.profession ?? 'Falta el oficio'} · {profile.data?.categoryIds.length ?? 0} categorías</li>
              <li>Carnet · {status.document_registered ? 'Número guardado' : 'Falta el número'} · {documents.data?.filter((item) => item.kind !== 'selfie').length ?? 0} de 2 imágenes</li>
              <li>Ubicación · {status.location_exception ? 'Excepción autorizada' : status.location ? 'Captura presentada' : 'Pendiente'}</li>
              <li>Captura facial · {status.face_exception ? 'Excepción autorizada' : status.face_recorded ? 'Presentada para revisión manual' : 'Pendiente'}</li>
              <li>Teléfono · {status.phone_verified ? 'Confirmado' : 'Sin comprobar'}</li>
            </ul>
            {confirming ? <Button className="self-start" isLoading={operation === 'submit'}
              onClick={() => action('submit', async () => { await verificationService.submitIdentityVerification() }, 'Expediente enviado a revisión.')}>Confirmar envío</Button>
              : <Button className="self-start" onClick={() => setConfirming(true)}>Revisar y enviar</Button>}
          </>}
          {(step === 3 || step === 5 || step === 6) && (
            <details className="rounded-md border border-border p-3">
              <summary className="cursor-pointer text-label font-semibold">Solicitar asistencia</summary>
              {status.assistance_requested ? <p className="mt-2 text-label">Tu solicitud de asistencia ya se registró.</p> : (
                <div className="mt-2 flex flex-col gap-2">
                  <label htmlFor="registration-help" className="text-label">Describe la dificultad técnica, de accesibilidad o de revisión.</label>
                  <Textarea id="registration-help" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
                  <Button variant="secondary" className="self-start" disabled={reason.trim().length < 10} isLoading={operation === 'assistance'}
                    onClick={() => action('assistance', async () => { await professionalSecurity.assistance(reason); setReason('') }, 'Asistencia solicitada.')}>Enviar al equipo</Button>
                </div>
              )}
            </details>
          )}
          <p className="text-caption text-ink-muted">Guarda cada sección antes de avanzar. Puedes cerrar la sesión y volver al formulario más tarde.</p>
          <div className="flex justify-between gap-2">
            {step > 1 && <Button variant="outline" disabled={Boolean(operation)} onClick={() => changeStep(step - 1)}>Atrás</Button>}
            {step < STEPS.length && <Button variant="secondary" className="ml-auto" disabled={Boolean(operation)} onClick={() => changeStep(step + 1)}>Siguiente</Button>}
          </div>
        </Card>
      )}
      {!editable && status.status === 'verified' && <Card padding="lg"><CertificatesManager userId={user.id} /></Card>}
      {!editable && (status.status === 'verified' || status.suspended) && <Card padding="lg" className="flex flex-col gap-4">
        {!status.suspended && <ProfessionalPhoneVerification key={user.phone} phone={user.phone} verified={status.phone_verified} onSaved={reload} />}
        <details><summary className="cursor-pointer text-label font-semibold">Solicitar una revisión de tus datos o de una decisión</summary>
          <Textarea aria-label="Motivo de la revisión" className="mt-2" value={reason} rows={3} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          <Button size="sm" className="mt-2" isLoading={operation === 'review'} disabled={reason.trim().length < 10}
            onClick={() => action('review', async () => { await professionalSecurity.review(reason); setReason('') }, 'Solicitud de revisión registrada.')}>Solicitar revisión</Button>
        </details>
      </Card>}
    </>
  )
}

export function WorkerVerificationPage() {
  const { user } = useAuth()
  if (!user) return null
  return (
    <div className="container-app pt-6 md:pt-8">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
        <PageHeader title="Registro y verificación profesional" description="Completa tu expediente profesional. Puedes guardar avances y volver más tarde." backTo={ROUTES.profile} />
        <Registration key={user.id} user={user} />
      </div>
    </div>
  )
}
