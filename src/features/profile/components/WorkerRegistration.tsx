import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useBlocker, useLocation, useSearchParams } from 'react-router'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { LoadingState } from '@/components/ui/LoadingState'
import { ROUTES } from '@/config/routes'
import { correctionSections } from '@/features/admin/decisionTemplates'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { useAsyncData } from '@/hooks/useAsyncData'
import { professionalSecurity, type ProfessionalSecurityStatus } from '@/services/professionalSecurity.service'
import { profileService } from '@/services/profile.service'
import { verificationService } from '@/services/verification.service'
import type { IdentityDocument } from '@/types/profile'
import type { User } from '@/types/user'
import { useRegistrationAutosave } from '../hooks/useRegistrationAutosave'
import {
  canEditRegistration, createRegistrationDraft, getRegistrationChanges, getRegistrationRequirements, LOCATION_MAX_AGE, normalizePersonal, REGISTRATION_SECTIONS,
} from '../registrationDraft'
import { VERIFICATION_META } from '../verification'
import { AvatarUploader } from './AvatarUploader'
import { CertificatesManager } from './CertificatesManager'
import { IdentityVerificationPanel } from './IdentityVerificationPanel'
import { PrivateFaceCapture } from './PrivateFaceCapture'
import { ProfessionalPhoneVerification } from './ProfessionalPhoneVerification'
import { RegistrationIdentityFields, RegistrationPersonalFields, RegistrationProfessionalFields } from './RegistrationFields'
import { RegistrationAssistance, RegistrationLocation } from './RegistrationLocation'
import { RegistrationProgress, RegistrationReview, RegistrationSaveError } from './RegistrationReview'

type SectionKey = keyof typeof REGISTRATION_SECTIONS
type Activity = 'photo' | 'certificate' | 'location' | 'id_front' | 'id_back' | 'face' | 'assistance' | 'phone' | 'submit'
const LEGACY_STEPS: SectionKey[] = ['personal', 'professional', 'location', 'identity', 'face', 'review']

const SUBMISSION_SECTIONS: Record<string, SectionKey> = {
  professional_profile_incomplete: 'professional',
  identity_documents_incomplete: 'identity',
  registration_location_required: 'location',
  registration_location_imprecise: 'location',
  professional_phone_required: 'personal',
}

async function loadRegistration(userId: string, signal: AbortSignal) {
  const [profile, categories, documents, photo] = await Promise.all([
    profileService.getWorkerProfile(userId),
    profileService.listActiveCategories(),
    verificationService.listIdentityDocuments(userId),
    profileService.getPendingWorkerPhoto(signal),
  ])
  return { profile, categories, documents, photo }
}

function RegistrationSection({ section, children }: { section: SectionKey; children: ReactNode }) {
  const { id, title } = REGISTRATION_SECTIONS[section]
  return (
    <section id={id} aria-labelledby={`${id}-titulo`} tabIndex={-1}
      className={`flex min-w-0 scroll-mt-5 flex-col gap-5 px-4 py-6 outline-primary-500 focus-visible:outline-2 sm:px-7 sm:py-7 ${section === 'personal' ? '' : 'border-t border-border'}`}>
      <h2 id={`${id}-titulo`} className="text-heading font-semibold text-ink">{title}</h2>
      {children}
    </section>
  )
}

function RegistrationExitWarning({ pending }: { pending: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => pending &&
    (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search))
  const blocked = blocker.state === 'blocked'
  useEffect(() => {
    if (!pending) return
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [pending])
  useEffect(() => {
    if (!blocked) return
    const modal = dialog.current
    modal?.showModal()
    return () => modal?.close()
  }, [blocked])

  return (
    <dialog ref={dialog} aria-labelledby="registro-salir" onCancel={(event) => { event.preventDefault(); blocker.reset?.() }}
      className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md space-y-4 rounded-lg border border-border bg-white p-5 text-ink backdrop:bg-navy/60">
      <h2 id="registro-salir" className="text-heading">Tienes avances pendientes</h2>
      <p className="text-body text-ink-muted">Si sales ahora, podrías perder los cambios que el servidor aún no confirmó.</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => blocker.reset?.()}>Seguir en el registro</Button>
        <Button variant="outline" onClick={() => blocker.proceed?.()}>Salir del registro</Button>
      </div>
    </dialog>
  )
}

type Props = {
  user: User
  initialStatus: ProfessionalSecurityStatus
  onStateChange: (status: ProfessionalSecurityStatus, sent?: boolean) => void
}

export function WorkerRegistration(props: Props) {
  const id = props.user.id
  const load = useCallback((signal: AbortSignal) => loadRegistration(id, signal), [id])
  const [retry, setRetry] = useState(0)
  const state = useAsyncData(load, { refreshKey: retry })
  if (state.status === 'loading') return <LoadingState label="Cargando tus avances…" />
  if (state.status === 'error') return <div className="flex flex-col items-start gap-3">
    <Alert>{state.error.message}</Alert>
    <Button variant="outline" onClick={() => setRetry((value) => value + 1)}>Reintentar</Button>
  </div>
  return <RegistrationEditor {...props} initial={state.data} />
}

function RegistrationEditor({ user, initialStatus, initial, onStateChange }: Props & { initial: Awaited<ReturnType<typeof loadRegistration>> }) {
  const { refreshProfile } = useAuth()
  const [status, setStatus] = useState(initialStatus)
  const [documents, setDocuments] = useState(initial.documents)
  const [photo, setPhoto] = useState(initial.photo)
  const [catalog, setCatalog] = useState(initial.categories)
  const [phoneStatus, setPhoneStatus] = useState({ number: user.phone.slice(-8), verified: initialStatus.phone_verified })
  const [pending, setPending] = useState({ photo: false, face: false, certificate: false })
  const [activities, setActivities] = useState<Activity[]>([])
  const [submitError, setSubmitError] = useState('')
  const [requirementSection, setRequirementSection] = useState<SectionKey>()
  const [now, setNow] = useState(Date.now)
  const [online, setOnline] = useState(() => navigator.onLine)
  const operations = useRef(new Set<Activity>())
  const autosave = useRegistrationAutosave(user.id, createRegistrationDraft(user, initial.profile), {
    onPersonalSaved: async () => { await refreshProfile().catch(() => undefined) },
    onIdentitySaved: () => setStatus((previous) => ({ ...previous, document_registered: true })),
  })
  const activeCategories = new Set(catalog.map((item) => item.id))
  const phonePending = normalizePersonal(autosave.draft.personal).phone !== normalizePersonal(autosave.confirmed.personal).phone
  const phoneVerified = phoneStatus.verified && phoneStatus.number === autosave.confirmed.personal.phone.slice(-8)
  const requirements = getRegistrationRequirements({
    draft: autosave.draft, confirmed: autosave.confirmed, status: { ...status, phone_verified: phoneVerified && !phonePending },
    documents, hasPhoto: !pending.photo && Boolean(photo?.pending || user.avatarUrl), activeCategories, now,
  }).map((item) => item.section === 'face' && pending.face ? { ...item, complete: false } : item)
  const busy = activities.some((key) => key !== 'submit')
  const submitting = activities.includes('submit')
  const pendingCapture = pending.photo || pending.face
  const saveErrors = autosave.errors && Object.keys(autosave.errors).length > 0
  const saveMessage = !online ? 'Sin conexión. Vuelve a intentarlo cuando recuperes la conexión.'
    : submitting ? 'Comprobando el expediente…'
    : autosave.saving ? 'Guardando cambios…'
    : busy ? 'Hay una operación en curso.'
    : saveErrors ? 'No se pudieron guardar los cambios. Revisa la sección indicada.'
    : autosave.dirty ? 'Tienes cambios pendientes de guardar.'
    : autosave.hasSaved ? 'Cambios guardados.'
    : 'Guardaremos tus cambios válidos automáticamente.'

  useEffect(() => {
    const updateConnection = () => setOnline(navigator.onLine)
    window.addEventListener('online', updateConnection)
    window.addEventListener('offline', updateConnection)
    return () => {
      window.removeEventListener('online', updateConnection)
      window.removeEventListener('offline', updateConnection)
    }
  }, [])

  const expiration = status.location?.received_at
  useEffect(() => {
    if (!expiration) return
    const remaining = Date.parse(expiration) + LOCATION_MAX_AGE - Date.now()
    if (remaining <= 0) return
    const timer = window.setTimeout(() => setNow(Date.now()), remaining + 10)
    return () => window.clearTimeout(timer)
  }, [expiration])

  const [params] = useSearchParams()
  const { hash } = useLocation()
  const legacySection = LEGACY_STEPS[Number(params.get('paso')) - 1]
  useEffect(() => {
    const id = hash.slice(1) || (legacySection && REGISTRATION_SECTIONS[legacySection].id)
    if (!id) return
    const frame = window.requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }))
    return () => window.cancelAnimationFrame(frame)
  }, [hash, legacySection])

  function begin(key: Activity) {
    const active = operations.current
    if (active.has(key) || active.has('submit') || (key === 'submit' && active.size)) return null
    active.add(key)
    setActivities([...active])
    return () => {
      active.delete(key)
      setActivities([...active])
    }
  }

  const photoPending = useCallback((value: boolean) => setPending((current) => ({ ...current, photo: value })), [])
  const facePending = useCallback((value: boolean) => setPending((current) => ({ ...current, face: value })), [])
  const certificatePending = useCallback((value: boolean) => setPending((current) => ({ ...current, certificate: value })), [])
  const retrySave = () => { void autosave.flush({ retry: true }) }

  function saveDocument(file: IdentityDocument) {
    setDocuments((previous) => [...previous.filter((item) => item.kind !== file.kind), file])
    if (file.kind === 'selfie') setStatus((previous) => ({ ...previous, face_recorded: true, face_notice_accepted: true }))
  }

  async function updatePhoneStatus() {
    const fresh = await professionalSecurity.status(new AbortController().signal)
    if (!fresh) throw new Error('No se pudo comprobar el estado de tu celular.')
    setPhoneStatus({ number: autosave.confirmed.personal.phone.slice(-8), verified: fresh.phone_verified })
    setStatus((previous) => ({ ...previous, phone_required: fresh.phone_required }))
  }

  async function submit() {
    if (pendingCapture) return
    const end = begin('submit')
    if (!end) return
    setSubmitError('')
    setRequirementSection(undefined)
    try {
      if (!await autosave.flush()) {
        setSubmitError('Reintenta el guardado de los cambios antes de enviar tu perfil.')
        return
      }
      const { signal } = new AbortController()
      const [freshStatus, evidence, freshUser] = await Promise.all([
        professionalSecurity.status(signal), loadRegistration(user.id, signal), refreshProfile(),
      ])
      if (!freshStatus || !freshUser) throw new Error('No se pudo comprobar tu registro. Vuelve a intentarlo.')
      if (!canEditRegistration(freshStatus)) {
        onStateChange(freshStatus, freshStatus.status === 'pending' || freshStatus.status === 'in_review')
        return
      }
      const serverDraft = createRegistrationDraft(freshUser, evidence.profile)
      const externallyChanged = getRegistrationChanges(serverDraft, autosave.getConfirmed())
      const current = autosave.reconcile(serverDraft)
      setStatus(freshStatus)
      setDocuments(evidence.documents)
      setPhoto(evidence.photo)
      setCatalog(evidence.categories)
      setPhoneStatus({ number: freshUser.phone.slice(-8), verified: freshStatus.phone_verified })
      setNow(Date.now())

      if (externallyChanged.hasPersonalChanges || externallyChanged.hasProfessionalChanges) {
        setSubmitError('Los datos guardados cambiaron. Revisa la información actualizada antes de enviar.')
        return
      }
      const missing = getRegistrationRequirements({
        draft: current, confirmed: serverDraft, status: freshStatus, documents: evidence.documents,
        hasPhoto: Boolean(evidence.photo?.pending || freshUser.avatarUrl),
        activeCategories: new Set(evidence.categories.map((category) => category.id)), now: Date.now(),
      }).find((requirement) => !requirement.complete)
      if (missing) {
        setSubmitError(`Completa este requisito antes de enviar. ${missing.label}.`)
        setRequirementSection(missing.section)
        return
      }
      const result = await verificationService.submitIdentityVerification()
      onStateChange({ ...freshStatus, status: result }, true)
    } catch (cause) {
      setSubmitError(cause instanceof Error ? cause.message : 'No se pudo enviar tu perfil. Vuelve a intentarlo.')
      if (cause instanceof Error && 'code' in cause && typeof cause.code === 'string') setRequirementSection(SUBMISSION_SECTIONS[cause.code])
    } finally {
      end()
    }
  }

  return (
    <>
      <PageHeader title="Crea tu perfil profesional"
        description="Completa tu información para comenzar a ofrecer tus servicios en ChambeaYA!." backTo={ROUTES.profile} />
      <Card padding="lg" className="space-y-4 rounded-lg">
        <div>
          <p className="text-body font-semibold text-ink">{VERIFICATION_META[status.status].label}</p>
          <p className="text-label text-ink-muted">{VERIFICATION_META[status.status].description}</p>
        </div>
        {status.note && <Alert tone="info" className="whitespace-pre-wrap wrap-anywhere">{status.note}</Alert>}
        {status.status === 'corrections' && <div className="flex flex-wrap gap-x-4">
          {correctionSections(status.reason_codes ?? []).map((key) => {
            const section = key === 'photo' ? REGISTRATION_SECTIONS.personal : REGISTRATION_SECTIONS[key]
            return <a key={key} href={`#${section.id}`} className="inline-flex min-h-11 items-center text-label text-primary-800 underline">
              {key === 'photo' ? 'Actualizar fotografía' : section.title}
            </a>
          })}
        </div>}
        <RegistrationProgress complete={requirements.filter((item) => item.complete).length} total={requirements.length} saveMessage={saveMessage} />
      </Card>
      <Card padding="none" className="rounded-lg">
        <fieldset disabled={submitting} className="min-w-0">
          <legend className="sr-only">Datos y comprobaciones de tu registro profesional</legend>
          <RegistrationSection section="personal">
            <RegistrationPersonalFields values={autosave.draft.personal} email={user.email} onChange={(value) => autosave.update('personal', value)} />
            <RegistrationSaveError error={autosave.errors?.personal} retry={retrySave} />
            <AvatarUploader user={user} registration={{ photo, beginOperation: () => begin('photo'), onPendingChange: photoPending,
              onStaged: () => setPhoto({ pending: true, correction: null, message: null }) }} />
            {phonePending
              ? <p className="text-label text-ink-muted">Podrás confirmar tu celular cuando el número se haya guardado.</p>
              : <ProfessionalPhoneVerification key={autosave.confirmed.personal.phone} phone={autosave.confirmed.personal.phone}
                  verified={phoneVerified} beginOperation={() => begin('phone')} onSaved={updatePhoneStatus} />}
          </RegistrationSection>
          <RegistrationSection section="professional">
            <RegistrationProfessionalFields values={autosave.draft.professional} selected={autosave.draft.categories} categories={catalog}
              onChange={(value) => autosave.update('professional', value)} onCategoriesChange={(ids) => autosave.update('categories', ids)} />
            <RegistrationSaveError error={autosave.errors?.professional} retry={retrySave} />
          </RegistrationSection>
          <RegistrationSection section="certificates">
            <CertificatesManager userId={user.id} heading={false} beginOperation={() => begin('certificate')} onPendingChange={certificatePending} />
          </RegistrationSection>
          <RegistrationSection section="location">
            <RegistrationLocation status={status} now={now} beginOperation={() => begin('location')}
              onSaved={(location) => { setStatus((previous) => ({ ...previous, location })); setNow(Date.now()) }} />
          </RegistrationSection>
          <RegistrationSection section="identity">
            <RegistrationIdentityFields values={autosave.draft.identity} registered={status.document_registered}
              onChange={(value) => autosave.update('identity', value)} onEditing={autosave.setIdentityEditing} />
            <RegistrationSaveError error={autosave.errors?.identity} retry={retrySave} />
            <p className="text-body text-ink-muted">Tu carnet de identidad es privado. Solo el personal autorizado de ChambeaYA! podrá consultarlo durante la revisión de seguridad.</p>
            <IdentityVerificationPanel userId={user.id} documents={documents} beginOperation={begin} onSaved={saveDocument} />
          </RegistrationSection>
          <RegistrationSection section="face">
            <PrivateFaceCapture userId={user.id} recorded={status.face_recorded} previous={documents.find((file) => file.kind === 'selfie')}
              beginOperation={() => begin('face')} onPendingChange={facePending} onSaved={saveDocument} />
            {status.face_exception && <Alert tone="info">El equipo autorizó una alternativa a la captura facial.</Alert>}
          </RegistrationSection>
        </fieldset>
        <RegistrationSection section="review">
          <RegistrationReview requirements={requirements} error={submitError} submitting={submitting} working={busy}
            pendingCapture={pendingCapture} onSubmit={submit} />
          {requirementSection && <a className="w-fit text-label text-primary-800 underline focus-visible:outline-2"
            href={`#${REGISTRATION_SECTIONS[requirementSection].id}`}>Ir a «{REGISTRATION_SECTIONS[requirementSection].title}»</a>}
          <RegistrationAssistance requested={status.assistance_requested} disabled={submitting} beginOperation={() => begin('assistance')}
            onSaved={() => setStatus((previous) => ({ ...previous, assistance_requested: true }))} />
        </RegistrationSection>
      </Card>
      <RegistrationExitWarning pending={autosave.dirty || autosave.saving || busy || submitting || pendingCapture || pending.certificate} />
    </>
  )
}
