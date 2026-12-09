import { useCallback, useMemo, useState } from 'react'
import { Circle, Polygon } from 'react-leaflet'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Checkbox } from '@/components/ui/Checkbox'
import { Input } from '@/components/ui/Input'
import { LoadingState } from '@/components/ui/LoadingState'
import { Select } from '@/components/ui/Select'
import { Textarea } from '@/components/ui/Textarea'
import { ServiceMap, UserLocationMarker } from '@/features/map/components/ServiceMap'
import { PortfolioModeration } from '@/features/portfolio/PortfolioModeration'
import { VERIFICATION_META } from '@/features/profile/verification'
import { useAsyncData } from '@/hooks/useAsyncData'
import { adminService } from '@/services/admin.service'
import { REPORT_REASONS, type ReportReason } from '@/services/interactionSafety.service'
import { securityRpc } from '@/services/professionalSecurity.service'
import type { GeoPoint } from '@/types/geo'
import type { IdentityDocumentKind, VerificationStatus } from '@/types/profile'
import { ReviewFileButton } from './ReviewActions'
import { IdentityReviewViewer, type ReviewImage } from './IdentityReviewViewer'
import { DecisionForm } from './DecisionForm'
import type { DecisionAction } from './decisionTemplates'
import { DecisionHistory } from './DecisionHistory'

type QueueRow = { worker_id: string; name: string; status: VerificationStatus; case_id: string | null; submitted_at: string | null; suspended: boolean; alerts: number }
type SecurityAlert = { id: string; kind: string; rule: string; level: string; details: { fence_id?: string; version?: number; check?: string; reason?: string }; created_at: string; resolved_at: string | null; resolution: string | null }
type AuditRow = { action: string; reason: string | null; created_at: string }
type AvatarProposal = { id: string; url: string | null; private_source: boolean; publishing: boolean }
type CaseFile = {
  worker_id: string; case_id: string | null; status: VerificationStatus; note: string | null; name: string; email: string | null;
  phone: string | null; phone_verified: boolean; created_at: string; photo: string | null; profession: string | null; description: string | null;
  experience_years: number | null; price: number | null; pricing_mode: string | null; zone: string | null; radius: number;
  availability: string; professional_location: GeoPoint | null; document_last_four: string | null; face_received: boolean;
  face_notice_at: string | null; face_captured_at: string | null; face_exception: string | null; location_exception: string | null;
  biometric: { provider: string; status: string; liveness: string | null; face: string | null } | null;
  assistance_reason: string | null; submitted_at: string | null; suspension_id: string | null; categories: string[];
  certificates: { id: string; title: string; status: VerificationStatus }[]; files: IdentityDocumentKind[];
  locations: (GeoPoint & { id: number; accuracy_m: number; captured_at: string; received_at: string; source: string; rules_evaluated: number })[];
  alerts: SecurityAlert[]; history: AuditRow[];
}
type FenceGeometry = { type: 'circle'; lat: number; lng: number; radius_m: number } | { type: 'polygon'; points: [number, number][] }
type Fence = { id: string; name: string; purpose: string; active: boolean; geometry: FenceGeometry; version: number; pending_alerts: number }
type Report = { id: string; reported_id: string; request_id: string | null; reason: ReportReason; description: string; status: string;
  note: string | null; created_at: string; has_evidence: boolean; preserve_evidence: boolean; reporter: string; reported: string;
  revision: string; suspension_id: string | null; portfolio_post_id: string | null }

const PAGE_SIZE = 25
const DASHBOARD = { pending: 'Pendientes', in_review: 'En revisión', corrections: 'Correcciones', approved: 'Aprobados', rejected: 'Rechazados',
  suspended: 'Suspensiones activas', geographic_alerts: 'Alertas geográficas', identity_alerts: 'Alertas de identidad' }
const FILE_LABELS = { id_front: 'Anverso del carnet', id_back: 'Reverso del carnet', selfie: 'Captura facial privada' }
const ALERT_NAMES: Record<string, string> = { geofence: 'Zona de revisión especial', location_accuracy: 'Precisión insuficiente',
  document_duplicate: 'Posible documento duplicado', assistance: 'Solicitud de asistencia', service_code_attempts: 'Intentos repetidos de código',
  sensitive_change: 'Cambio de datos verificados', sensitive_review: 'Solicitud de revisión', outside_service_area: 'Ubicación fuera del área metropolitana' }
const REVIEW_CHECKS = { photo: 'Foto y datos personales', photo_appropriate: 'La foto de perfil muestra el rostro y está libre de carnets y otros documentos personales',
  document: 'Carnet y número declarado', face: 'Comparación visual o excepción autorizada',
  professional: 'Información profesional', location: 'Ubicación, precisión o excepción autorizada' }
const REPORT_STATUS: Record<string, string> = { received: 'Recibido', reviewing: 'En revisión', needs_info: 'Requiere información', resolved: 'Resuelto', dismissed: 'Desestimado' }
const REPORT_DECISIONS = ['reviewing', 'needs_info', 'resolved', 'dismissed'] as const
const BIOMETRIC_STATUS: Record<string, string> = { in_progress: 'En proceso', completed: 'Completada', inconclusive: 'Inconclusa', technical_error: 'Error técnico' }
const BIOMETRIC_RESULT: Record<string, string> = { passed: 'aprobada por el proveedor', not_passed: 'no aprobada por el proveedor', inconclusive: 'inconclusa' }
const biometricLabel = (value: string | null) => value ? BIOMETRIC_RESULT[value] ?? 'pendiente' : 'pendiente'
const DATE = new Intl.DateTimeFormat('es-BO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/La_Paz' })
const date = (value: string | null) => value ? DATE.format(new Date(value)) : 'Sin registrar'
const overview = (signal: AbortSignal) => securityRpc<Record<keyof typeof DASHBOARD, number>>('admin_security_overview', {}, signal)
const loadFences = (signal: AbortSignal) => securityRpc<Fence[]>('admin_security_geofences', {}, signal)

function Pagination({ page, more, change }: { page: number; more: boolean; change: (page: number) => void }) {
  return (page > 0 || more) && <div className="flex gap-2">
    <Button size="sm" variant="outline" disabled={!page} onClick={() => change(page - 1)}>Anterior</Button>
    <Button size="sm" variant="outline" disabled={!more} onClick={() => change(page + 1)}>Siguiente</Button>
  </div>
}

export function SecurityCenter({ refreshKey, onReviewed, initialTab = 'cases', initialWorker }: {
  refreshKey: number; onReviewed: () => void; initialTab?: 'cases' | 'reports'; initialWorker?: string
}) {
  const [tab, setTab] = useState<'cases' | 'fences' | 'reports'>(initialTab)
  const metrics = useAsyncData(overview, { refreshKey })
  return <div className="flex flex-col gap-4">
    {metrics.status === 'error' && <Alert>{metrics.error.message}</Alert>}
    {metrics.data && <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
      {Object.entries(DASHBOARD).map(([id, label]) => <Card key={id} padding="sm">
        <dt className="text-caption text-ink-muted">{label}</dt><dd className="text-heading">{metrics.data[id as keyof typeof DASHBOARD]}</dd>
      </Card>)}
    </dl>}
    <div className="flex flex-wrap gap-2" role="group" aria-label="Centro de seguridad">
      <Button size="sm" variant={tab === 'cases' ? 'primary' : 'outline'} onClick={() => setTab('cases')}>Expedientes</Button>
      <Button size="sm" variant={tab === 'fences' ? 'primary' : 'outline'} onClick={() => setTab('fences')}>Geocercas</Button>
      <Button size="sm" variant={tab === 'reports' ? 'primary' : 'outline'} onClick={() => setTab('reports')}>Reportes</Button>
    </div>
    {tab === 'cases' && <CaseQueue refreshKey={refreshKey} onReviewed={onReviewed} initialWorker={initialWorker} />}
    {tab === 'fences' && <Geofences refreshKey={refreshKey} onReviewed={onReviewed} />}
    {tab === 'reports' && <Reports refreshKey={refreshKey} onReviewed={onReviewed} />}
  </div>
}

function CaseQueue({ refreshKey, onReviewed, initialWorker }: { refreshKey: number; onReviewed: () => void; initialWorker?: string }) {
  const [worker, setWorker] = useState<string | null>(initialWorker ?? null)
  const [page, setPage] = useState(0)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [since, setSince] = useState('')
  const [alertsOnly, setAlertsOnly] = useState(false)
  const load = useCallback((signal: AbortSignal) => securityRpc<QueueRow[]>('admin_security_queue', {
    p_query: query, p_status: status || null, p_since: since ? `${since}T00:00:00-04:00` : null, p_alerts_only: alertsOnly, p_offset: page * PAGE_SIZE,
  }, signal), [query, status, since, alertsOnly, page])
  const result = useAsyncData(load, { refreshKey, delayMs: 200 })

  if (worker) return <><Button variant="outline" size="sm" className="self-start" onClick={() => setWorker(null)}>Volver a la bandeja</Button>
    <ProfessionalCase key={worker} worker={worker} refreshKey={refreshKey} onReviewed={onReviewed} /></>
  return <div className="flex flex-col gap-3">
    <div className="grid gap-2 sm:grid-cols-3">
      <Input type="search" aria-label="Buscar trabajador" placeholder="Nombre del trabajador" value={query} maxLength={100} onChange={(e) => { setQuery(e.target.value); setPage(0) }} />
      <Select aria-label="Estado del expediente" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0) }}>
        <option value="">Todos los estados</option>{Object.entries(VERIFICATION_META).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}<option value="suspended">Suspendidos</option>
      </Select>
      <Input type="date" aria-label="Solicitudes desde" value={since} onChange={(e) => { setSince(e.target.value); setPage(0) }} />
    </div>
    <Checkbox label="Solo expedientes con alertas abiertas" checked={alertsOnly} onChange={(e) => { setAlertsOnly(e.target.checked); setPage(0) }} />
    {result.status === 'loading' && <LoadingState label="Cargando expedientes…" />}
    {result.status === 'error' && <Alert>{result.error.message}</Alert>}
    {result.data?.length === 0 && <p className="text-label text-ink-muted">Sin expedientes con estos filtros.</p>}
    <ul className="grid gap-2 sm:grid-cols-2">
      {result.data?.slice(0, PAGE_SIZE).map((row) => <li key={row.worker_id}><Card padding="md" className="flex flex-col gap-2">
        <h3 className="text-heading">{row.name}</h3>
        <p className="text-label text-ink-muted">{row.suspended ? 'Suspendido' : VERIFICATION_META[row.status].label} · {date(row.submitted_at)} · {row.alerts} alertas abiertas</p>
        <Button size="sm" variant="secondary" className="self-start" onClick={() => setWorker(row.worker_id)}>Abrir expediente</Button>
      </Card></li>)}
    </ul>
    <Pagination page={page} more={(result.data?.length ?? 0) > PAGE_SIZE} change={setPage} />
  </div>
}

function ProfessionalCase({ worker, refreshKey, onReviewed }: { worker: string; refreshKey: number; onReviewed: () => void }) {
  const load = useCallback(async (signal: AbortSignal) => {
    const [file, avatar] = await Promise.all([
      securityRpc<CaseFile | null>('admin_phase4_security_case', { p_worker: worker }, signal, 'Supabase no pudo cargar el expediente de identidad.'),
      securityRpc<AvatarProposal | null>('admin_pending_worker_avatar', { p_worker: worker }, signal, 'Supabase no pudo consultar la foto de perfil propuesta.'),
    ])
    return file ? { ...file, avatar } : null
  }, [worker])
  const result = useAsyncData(load, { refreshKey })
  const [showMap, setShowMap] = useState(false)
  const images = useMemo((): ReviewImage[] => {
    const dossier = result.data
    if (!dossier) return []
    const proposal = dossier.avatar
    const photo = { id: 'public', label: 'Foto pública actual', source: dossier.photo ? { url: dossier.photo } : undefined }
    const identity = (['id_front', 'selfie', 'id_back'] as const).map((kind) => ({ id: kind, label: FILE_LABELS[kind],
      source: dossier.case_id && dossier.files.includes(kind) ? { file: { workerId: worker, requestId: dossier.case_id, kind } } : undefined }))
    if (!proposal) return [photo, ...identity]
    const candidate: ReviewImage = { id: proposal.id, label: 'Foto de perfil propuesta',
      source: proposal.private_source ? { file: { photoId: proposal.id } } : proposal.url ? { url: proposal.url } : undefined }
    return dossier.photo ? [candidate, ...identity, photo] : [candidate, ...identity]
  }, [result.data, worker])
  if (result.status === 'loading') return <LoadingState label="Cargando expediente privado…" />
  if (result.status === 'error' || !result.data) return <Alert>{result.error?.message ?? 'Expediente no disponible.'}</Alert>
  const data = result.data
  const caseId = data.case_id
  const last = data.locations[0]
  return <div className="grid gap-3 md:grid-cols-2">
    <Card padding="lg" className="flex min-w-0 flex-col gap-2">
      <h3 className="text-heading">{data.name} · {VERIFICATION_META[data.status].label}</h3>
      <p className="wrap-anywhere text-label">{data.email ?? 'Correo sin registrar'} · {data.phone ?? 'Teléfono sin registrar'} · {data.phone_verified ? 'Confirmado' : 'Sin comprobar'}</p>
      <p className="text-caption text-ink-muted">Alta {date(data.created_at)} · Envío {date(data.submitted_at)}</p>
      {data.note && <Alert tone="info">{data.note}</Alert>}
      <p className="text-label font-semibold">{data.profession ?? 'Profesión sin registrar'}</p>
      <p className="wrap-anywhere text-label">{data.description}</p>
      <p className="text-label text-ink-muted">{data.categories.join(', ')} · {data.experience_years ?? '—'} años · {data.price ? `Bs ${data.price}` : 'Precio a convenir'}{data.pricing_mode ? ` (${data.pricing_mode})` : ''}</p>
      <p className="text-label"><strong>Ubicación profesional</strong> · {data.zone ?? 'Zona sin registrar'} · {data.radius} km · {data.availability}</p>
      {data.professional_location && <p className="text-caption text-ink-muted">Punto profesional aproximado {data.professional_location.lat}, {data.professional_location.lng}</p>}
    </Card>
    <Card padding="lg" className="flex flex-col gap-2">
      <h3 className="text-heading">Documentación y revisión facial</h3>
      <p className="text-label">Carnet protegido · {data.document_last_four ? `termina en ${data.document_last_four}` : 'Sin número registrado'}</p>
      <p className="text-label">{data.face_received ? `Captura presentada el ${date(data.face_captured_at)}` : 'Captura facial pendiente'} · Aviso aceptado {date(data.face_notice_at)}</p>
      <p className="text-label text-ink-muted">{data.biometric
        ? `${data.biometric.provider} · ${BIOMETRIC_STATUS[data.biometric.status] ?? 'Pendiente'} · Prueba de vida ${biometricLabel(data.biometric.liveness)} · Comparación ${biometricLabel(data.biometric.face)}`
        : 'Prueba de vida y comparación automática pendientes de proveedor.'} Revisa visualmente el carnet, la captura privada y la foto pública.</p>
      {data.face_exception && <p className="text-caption">Excepción facial · {data.face_exception}</p>}
      <h4 className="mt-2 text-label font-semibold">Certificados</h4>
      {data.certificates.length === 0 && <p className="text-caption text-ink-muted">Sin certificados presentados.</p>}
      {data.certificates.map((document) => <ReviewFileButton key={document.id} label={`${document.title} · ${VERIFICATION_META[document.status].label}`}
        getUrl={() => adminService.getFileUrl({ documentId: document.id })} />)}
    </Card>
    <IdentityReviewViewer images={images} />
    {data.avatar && <Card padding="lg" className="min-w-0 md:col-span-2">
      <AvatarReview key={data.avatar.id} avatar={data.avatar} onReviewed={onReviewed} />
    </Card>}
    <Card padding="lg" className="flex flex-col gap-3">
      <h3 className="text-heading">Ubicación de seguridad</h3>
      {data.location_exception && <Alert tone="info">Excepción autorizada · {data.location_exception}</Alert>}
      {!last && <p className="text-label text-ink-muted">Sin ubicación disponible. Puede tratarse de un expediente anterior, una captura pendiente o datos cuyo plazo terminó.</p>}
      {last && <><Button variant="outline" size="sm" className="self-start" onClick={() => setShowMap(!showMap)}>{showMap ? 'Ocultar mapa privado' : 'Mostrar mapa privado'}</Button>
        {showMap && <ServiceMap label="Ubicación privada reportada" center={last} restrictToServiceArea={false} className="h-52"><UserLocationMarker point={last} /></ServiceMap>}
        <ul className="max-h-52 space-y-2 overflow-y-auto">{data.locations.map((location) => <li key={location.id} className="text-caption text-ink-muted">
          {location.lat}, {location.lng} · ±{Math.round(location.accuracy_m)} m · Dispositivo {date(location.captured_at)} · Servidor {date(location.received_at)} · {location.source} · {location.rules_evaluated} zonas evaluadas
        </li>)}</ul></>}
    </Card>
    <Card padding="lg" className="flex flex-col gap-3">
      <h3 className="text-heading">Alertas, decisiones y restricciones</h3>
      {data.assistance_reason && <Alert tone="info">Asistencia solicitada · {data.assistance_reason}</Alert>}
      <ul className="space-y-2">{data.alerts.map((alert) => <li key={alert.id} className="rounded-md border border-border p-2">
        <p className="text-label font-semibold">{ALERT_NAMES[alert.kind] ?? alert.kind} · {alert.level === 'priority' ? 'Prioritaria' : alert.level === 'check' ? 'Requiere comprobación' : 'Informativa'}</p>
        <p className="text-caption text-ink-muted">{alert.rule} · {date(alert.created_at)} {alert.details.check ? `· ${alert.details.check} (v${alert.details.version})` : ''}</p>
        {alert.details.reason && <p className="wrap-anywhere text-label">{alert.details.reason}</p>}
        {alert.resolved_at ? <p className="text-caption">Resuelta · {alert.resolution}</p> : <DecisionForm action="alert_resolve" label="Resolver alerta" onDone={onReviewed}
          submit={(details) => adminService.decide('alert_resolve', alert.id, details)} />}
        {alert.resolved_at && <DecisionHistory resource={alert.id} />}
      </li>)}</ul>
      <CaseDecision key={`${caseId ?? worker}:${data.status}`} data={data} caseId={caseId} hasProposal={Boolean(data.avatar)} onReviewed={onReviewed} />
      {data.status === 'verified' && data.alerts.some((alert) => alert.kind === 'sensitive_review' && !alert.resolved_at) && (
        <DecisionForm action="professional_reopen" label="Reabrir revisión por cambios sensibles" onDone={onReviewed}
          submit={(details) => adminService.decide('professional_reopen', worker, details, { expected: data.status })} />
      )}
      <SuspensionForm key={data.suspension_id ?? 'none'} target={worker} suspensionId={data.suspension_id} onDone={onReviewed} />
      {caseId && <DecisionHistory key={`${caseId}:${data.status}`} resource={caseId} />}
      <DecisionHistory key={`${worker}:${data.suspension_id}`} resource={worker} />
      <details><summary className="cursor-pointer text-label font-semibold">Historial protegido</summary><ul className="mt-2 space-y-1">{data.history.map((entry, index) => <li key={`${entry.created_at}:${index}`} className="text-caption text-ink-muted">{date(entry.created_at)} · {entry.action}{entry.reason ? ` · ${entry.reason}` : ''}</li>)}</ul></details>
    </Card>
  </div>
}

function AvatarReview({ avatar, onReviewed }: { avatar: AvatarProposal; onReviewed: () => void }) {
  const [action, setAction] = useState(avatar.publishing ? 'approve' : '')
  const [confirmed, setConfirmed] = useState(false)
  const approve = action === 'approve'
  return <div className="flex flex-col gap-2">
    <h3 className="text-heading">Revisión de la foto de perfil propuesta</h3>
    {avatar.publishing ? <Alert tone="info">La publicación quedó pendiente de confirmación. Revisa la imagen y vuelve a intentar.</Alert> :
      <Select aria-label="Decisión sobre la foto" value={action} onChange={(event) => { setAction(event.target.value); setConfirmed(false) }}>
        <option value="">Seleccionar decisión sobre la foto</option>
        <option value="approve">Aprobar la foto para el perfil</option>
        <option value="replace">Solicitar sustitución de la foto</option>
      </Select>}
    {approve && <Checkbox label="Comprobé que la foto muestra el rostro y está libre de documentos personales" checked={confirmed}
      onChange={(event) => setConfirmed(event.target.checked)} />}
    {action && <DecisionForm key={action} action={approve ? 'photo_approve' : 'photo_replace'} label={approve ? 'Aprobar foto' : 'Solicitar sustitución'} onDone={onReviewed}
      disabled={approve && !confirmed} submit={async (details) => {
        await adminService.decide(approve ? 'photo_approve' : 'photo_replace', avatar.id, details, { checks: { photo: confirmed } })
        if (approve && avatar.private_source) await adminService.publishWorkerPhoto(avatar.id, details.id)
      }} />}
  </div>
}

function CaseDecision({ data, caseId, hasProposal, onReviewed }: { data: CaseFile; caseId: string | null; hasProposal: boolean; onReviewed: () => void }) {
  const [action, setAction] = useState<DecisionAction | ''>('')
  const [checks, setChecks] = useState<Record<string, boolean>>({})
  const review = caseId && (data.status === 'pending' || data.status === 'in_review')
  const choices: Partial<Record<DecisionAction, string>> = review ? {
    ...(data.status === 'pending' ? { professional_start: 'Iniciar revisión' } : {}),
    professional_corrections: 'Solicitar correcciones', professional_reject: 'Rechazar expediente', professional_approve: 'Aprobar con revisión manual',
  } : caseId && data.assistance_reason && !data.submitted_at ? {
    ...(!data.location_exception ? { professional_location_exception: 'Autorizar excepción de ubicación' } : {}),
    ...(!data.face_exception ? { professional_face_exception: 'Autorizar alternativa facial' } : {}),
  } : {}
  if ((review || data.status === 'verified') && !hasProposal && data.photo) choices.professional_replace_photo = 'Retirar la foto pública y solicitar sustitución'
  if (!Object.keys(choices).length) return null
  return <><Select aria-label="Acción sobre expediente" value={action} onChange={(e) => { setAction(e.target.value as DecisionAction | ''); setChecks({}) }}>
    <option value="">Seleccionar acción</option>{Object.entries(choices).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
  </Select>
    {action === 'professional_approve' && hasProposal && <Alert tone="info">Revisa y aprueba la foto propuesta antes de aprobar el expediente.</Alert>}
    {action === 'professional_replace_photo' && data.status === 'verified' && <Alert tone="info">El perfil saldrá del directorio hasta que se vuelva a aprobar.</Alert>}
    {action === 'professional_approve' && <fieldset className="flex flex-col gap-1"><legend className="text-label font-semibold">Comprobé manualmente</legend>
      {Object.entries(REVIEW_CHECKS).map(([id, label]) => <Checkbox key={id} label={label} checked={Boolean(checks[id])} onChange={(e) => setChecks({ ...checks, [id]: e.target.checked })} />)}
    </fieldset>}
    {action && <DecisionForm key={action} action={action} label={choices[action] ?? 'Registrar decisión'} onDone={onReviewed}
      disabled={action === 'professional_approve' && (hasProposal || !Object.keys(REVIEW_CHECKS).every((id) => checks[id]))}
      submit={(details) => adminService.decide(action, data.worker_id, details, { expected: data.status, caseId, checks })} />}
  </>
}

function SuspensionForm({ target, suspensionId, onDone }: { target: string; suspensionId: string | null; onDone: () => void }) {
  const [until, setUntil] = useState('')
  const suspended = Boolean(suspensionId)
  const action = suspended ? 'account_restore' : 'account_suspend'
  return <details><summary className="cursor-pointer text-label font-semibold">{suspended ? 'Levantar suspensión' : 'Suspender futuras contrataciones'}</summary>
    {!suspended && <Input type="datetime-local" aria-label="Fin opcional de la suspensión" value={until} onChange={(e) => setUntil(e.target.value)} />}
    <DecisionForm action={action} label={suspended ? 'Levantar suspensión' : 'Registrar suspensión'} onDone={onDone} submit={(details) => adminService.decide(action, target, details, {
      expected: suspensionId ?? 'none', until: until && !suspended ? new Date(until).toISOString() : null,
    })} />
  </details>
}

function Geofences({ refreshKey, onReviewed }: { refreshKey: number; onReviewed: () => void }) {
  const result = useAsyncData(loadFences, { refreshKey })
  const [selected, setSelected] = useState('')
  if (result.status === 'loading') return <LoadingState label="Cargando zonas de revisión…" />
  if (result.status === 'error') return <Alert>{result.error.message}</Alert>
  const current = result.data.find((fence) => fence.id === selected)
  return <><Select aria-label="Zona de revisión" value={selected} onChange={(e) => setSelected(e.target.value)}>
    <option value="">Crear geocerca</option>{result.data.map((fence) => <option key={fence.id} value={fence.id}>{fence.name} · {fence.pending_alerts} alertas abiertas</option>)}
  </Select><FenceEditor key={`${current?.id ?? 'new'}:${current?.version ?? 0}`} current={current} onSaved={(id) => { setSelected(id); onReviewed() }} /></>
}

function FenceEditor({ current, onSaved }: { current?: Fence; onSaved: (id: string) => void }) {
  const [name, setName] = useState(current?.name ?? '')
  const [purpose, setPurpose] = useState(current?.purpose ?? '')
  const [active, setActive] = useState(current?.active ?? false)
  const [type, setType] = useState(current?.geometry.type ?? 'circle')
  const [points, setPoints] = useState<[number, number][]>(current?.geometry.type === 'polygon' ? current.geometry.points : [])
  const [center, setCenter] = useState<GeoPoint | null>(current?.geometry.type === 'circle' ? { lat: current.geometry.lat, lng: current.geometry.lng } : null)
  const [radius, setRadius] = useState(current?.geometry.type === 'circle' ? String(current.geometry.radius_m) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ready = type === 'circle' ? center !== null && Number(radius) >= 10 && Number(radius) <= 10000 : points.length >= 3
  return <Card padding="lg"><form className="flex flex-col gap-3" onSubmit={async (event) => {
    event.preventDefault()
    if (!ready || busy) return
    setBusy(true); setError('')
    try {
      const geometry = type === 'circle' && center ? { type, ...center, radius_m: Number(radius) } : { type, points }
      const id = await securityRpc<string>('admin_save_security_geofence', { p_id: current?.id ?? null, p_version: current?.version ?? null, p_name: name, p_purpose: purpose, p_active: active, p_geometry: geometry })
      onSaved(id)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'No se pudo guardar la zona.') }
    finally { setBusy(false) }
  }}>
    {error && <Alert>{error}</Alert>}
    <Input aria-label="Nombre interno" placeholder="Nombre interno" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
    <Textarea aria-label="Finalidad documentada" placeholder="Finalidad y fuente de los límites" rows={2} value={purpose} maxLength={500} onChange={(e) => setPurpose(e.target.value)} />
    <Select aria-label="Tipo de geometría" value={type} onChange={(e) => setType(e.target.value === 'circle' ? 'circle' : 'polygon')}><option value="circle">Círculo</option><option value="polygon">Polígono</option></Select>
    <p className="text-label text-ink-muted">{type === 'circle' ? 'Selecciona el centro en el mapa y escribe el radio.' : 'Marca los vértices en orden. El último se une con el primero.'} Usa límites autorizados y documentados.</p>
    <ServiceMap label="Editar límites de revisión" center={center ?? undefined} className="h-64" onMapClick={(point) => {
      if (type === 'circle') setCenter(point)
      else setPoints((previous) => previous.length >= 100 ? previous : [...previous, [point.lng, point.lat]])
    }}>
      {type === 'circle' && center && <><UserLocationMarker point={center} />{Number(radius) > 0 && <Circle center={center} radius={Math.min(Number(radius), 10000)} />}</>}
      {type === 'polygon' && points.length > 0 && <Polygon positions={points.map(([lng, lat]) => [lat, lng])} />}
    </ServiceMap>
    {type === 'circle' ? <Input type="number" aria-label="Radio en metros" min={10} max={10000} placeholder="Radio en metros" value={radius} onChange={(e) => setRadius(e.target.value)} />
      : <div className="flex items-center gap-2"><span className="text-caption">{points.length} vértices</span><Button size="sm" variant="outline" disabled={!points.length} onClick={() => setPoints(points.slice(0, -1))}>Quitar último</Button></div>}
    <Checkbox label="Evaluar esta zona en nuevas capturas" checked={active} onChange={(e) => setActive(e.target.checked)} />
    <Button type="submit" className="self-start" disabled={!ready || name.trim().length < 3 || purpose.trim().length < 10} isLoading={busy}>Guardar geocerca</Button>
    {current && <FenceHistory id={current.id} />}
  </form></Card>
}

function FenceHistory({ id }: { id: string }) {
  const load = useCallback((signal: AbortSignal) => securityRpc<AuditRow[]>('admin_security_geofence_history', { p_id: id }, signal), [id])
  const state = useAsyncData(load)
  return <details><summary className="cursor-pointer text-label font-semibold">Historial de la zona</summary>
    {state.status === 'error' && <Alert>{state.error.message}</Alert>}
    <ul className="mt-2 space-y-1">{state.data?.map((item) => <li key={`${item.action}:${item.created_at}`} className="text-caption">{date(item.created_at)} · {item.action} · {item.reason}</li>)}</ul>
  </details>
}

function Reports({ refreshKey, onReviewed }: { refreshKey: number; onReviewed: () => void }) {
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(0)
  const load = useCallback((signal: AbortSignal) => securityRpc<{ reports: Report[]; totals: Record<string, number> }>('admin_phase4_security_reports', {
    p_status: status || null, p_offset: page * PAGE_SIZE,
  }, signal), [status, page])
  const result = useAsyncData(load, { refreshKey })
  return <div className="flex flex-col gap-3">
    {result.data && <p className="text-label">{result.data.totals.reports} reportes · {result.data.totals.pending} abiertos · {result.data.totals.advance_payments} por pagos sospechosos · {result.data.totals.contracts} contrataciones asociadas</p>}
    <Select aria-label="Estado de reportes" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0) }}><option value="">Todos los reportes</option>{Object.entries(REPORT_STATUS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</Select>
    {result.status === 'loading' && <LoadingState label="Cargando incidentes…" />}
    {result.status === 'error' && <Alert>{result.error.message}</Alert>}
    {result.data?.reports.length === 0 && <p className="text-label text-ink-muted">Sin reportes con este filtro.</p>}
    {result.data?.reports.slice(0, PAGE_SIZE).map((item) => <ReportReview key={`${item.id}:${item.revision}:${item.preserve_evidence}:${item.suspension_id}`} item={item} onReviewed={onReviewed} />)}
    <Pagination page={page} more={(result.data?.reports.length ?? 0) > PAGE_SIZE} change={setPage} />
  </div>
}

function ReportReview({ item, onReviewed }: { item: Report; onReviewed: () => void }) {
  const [next, setNext] = useState<(typeof REPORT_DECISIONS)[number]>(item.status === 'reviewing' ? 'needs_info' : 'reviewing')
  const action = `report_${next}` as const
  return <Card padding="md" className="flex flex-col gap-2">
    <h3 className="text-heading">{item.portfolio_post_id ? 'Contenido inapropiado en el portafolio' : REPORT_REASONS[item.reason]}</h3>
    <p className="text-caption text-ink-muted">{item.reporter} informó sobre {item.reported} · {REPORT_STATUS[item.status]} · {date(item.created_at)}</p>
    {item.request_id && <p className="text-caption text-ink-muted">Contratación {item.request_id}</p>}
    <p className="wrap-anywhere whitespace-pre-wrap text-label">{item.description}</p>
    {item.portfolio_post_id && <PortfolioModeration report={item.id} onRemoved={onReviewed} />}
    {item.note && <p className="text-label">{item.note}</p>}
    {item.has_evidence && <ReviewFileButton label="Abrir evidencia privada" getUrl={() => adminService.getFileUrl({ reportId: item.id })} />}
    {item.has_evidence && <details><summary className="cursor-pointer text-label font-semibold">{item.preserve_evidence ? 'Liberar conservación justificada' : 'Conservar evidencia justificada'}</summary>
      <DecisionForm action="evidence_preserve" label={item.preserve_evidence ? 'Retirar la conservación' : 'Registrar conservación'} onDone={onReviewed} submit={(details) =>
        adminService.decide('evidence_preserve', item.id, details, { expected: String(item.preserve_evidence) })} />
    </details>}
    {!['resolved', 'dismissed'].includes(item.status) && <><Select aria-label="Nuevo estado del reporte" value={next} onChange={(e) => setNext(e.target.value as typeof next)}>
      {REPORT_DECISIONS.filter((id) => id !== item.status).map((id) => <option key={id} value={id}>{REPORT_STATUS[id]}</option>)}
    </Select><DecisionForm key={action} action={action} label={REPORT_STATUS[next] ?? 'Registrar revisión'} onDone={onReviewed}
      submit={(details) => adminService.decide(action, item.id, details, { expected: item.revision })} /></>}
    <SuspensionForm target={item.reported_id} suspensionId={item.suspension_id} onDone={onReviewed} />
    <DecisionHistory resource={item.id} />
  </Card>
}
