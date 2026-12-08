import { useEffect, useRef, useState } from 'react'
import { Camera, FileText, Paperclip, Trash2 } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Checkbox } from '@/components/ui/Checkbox'
import { LoadingState } from '@/components/ui/LoadingState'
import { useAsyncData } from '@/hooks/useAsyncData'
import { certificatePublication, type Publication } from '@/services/certificatePublication.service'
import { securityRpc } from '@/services/professionalSecurity.service'
import { MAX_CERTIFICATES, verificationService } from '@/services/verification.service'
import type { WorkerCertificate } from '@/types/profile'
import { DOCUMENT_MIME_TYPES, IMAGE_MIME_TYPES, validateUploadFile } from '@/utils/files'
import { useCertificates } from '../hooks/useVerificationData'
import { CERTIFICATE_PUBLICATION_NOTICE, DOCUMENT_REVIEW_STATUS, documentKindLabel } from '../professionalDocuments'
import { PrivateFilePreview } from './PrivateFilePreview'
import { CertificatePublicationControls } from './CertificatePublicationControls'

type BeginOperation = () => (() => void) | null
type Upload = { file: File; id: ReturnType<typeof crypto.randomUUID>; consent: boolean }

const loadMessages = (signal: AbortSignal) => securityRpc<{ document_id: string; message: string }[]>('my_document_decision_messages', {}, signal)

function CertificateItem({ certificate, onDeleted, beginOperation, disabled, publication, message }: {
  certificate: WorkerCertificate
  onDeleted: () => void
  beginOperation: BeginOperation
  disabled: boolean
  publication?: { current?: Publication; reload: () => void }
  message?: string
}) {
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const review = certificate.reviewStatus === 'verified'
    ? publication?.current?.visible ? 'Aprobado y publicado' : 'Aprobado y privado'
    : ['unverified', 'pending', 'in_review'].includes(certificate.reviewStatus) ? 'Pendiente de revisión'
      : DOCUMENT_REVIEW_STATUS[certificate.reviewStatus].label
  const issuedOn = certificate.issuedOn && new Date(`${certificate.issuedOn}T00:00:00`)
    .toLocaleDateString('es-BO', { day: 'numeric', month: 'short', year: 'numeric' })
  const metadata = [certificate.documentKind && documentKindLabel(certificate.documentKind), certificate.issuer, issuedOn].filter(Boolean)

  async function remove() {
    const end = beginOperation()
    if (!end) return
    setBusy(true)
    setError('')
    try {
      await verificationService.deleteCertificate(certificate)
      onDeleted()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo eliminar el documento.')
    } finally {
      setBusy(false)
      setConfirming(false)
      end()
    }
  }

  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-4">
      <div className="flex items-start gap-3">
        <FileText className="mt-0.5 size-5 shrink-0 text-primary-700" aria-hidden />
        <div className="min-w-0">
          <p className="text-label font-semibold break-words text-ink">{certificate.title}</p>
          {metadata.length > 0 && <p className="text-label break-words text-ink-muted">{metadata.join(' · ')}</p>}
          <p className="text-label text-ink-muted">{review}</p>
        </div>
      </div>
      {message && <Alert tone="info" className="whitespace-pre-wrap wrap-anywhere">{message}</Alert>}
      {error && <Alert>{error}</Alert>}
      {confirming ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" onClick={remove} isLoading={busy} disabled={disabled} loadingText="Eliminando…">Confirmar eliminación</Button>
          <Button variant="ghost" onClick={() => setConfirming(false)} disabled={busy}>Cancelar</Button>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-2">
          <div className="flex flex-wrap items-start gap-2">
            <PrivateFilePreview label={certificate.title} pdf={certificate.storagePath.endsWith('.pdf')}
              load={() => verificationService.getCertificateUrl(certificate.storagePath)} />
            <Button variant="ghost" leftIcon={Trash2} disabled={disabled} onClick={() => setConfirming(true)} aria-label={`Eliminar ${certificate.title}`}>Eliminar</Button>
          </div>
        </div>
      )}
      {!confirming && publication && (certificate.reviewStatus === 'verified' || publication.current?.status === 'pending') && <CertificatePublicationControls
        key={publication.current ? `${publication.current.id}:${publication.current.status}` : certificate.id}
        documentId={certificate.id} canAuthorize={certificate.reviewStatus === 'verified'} current={publication.current} disabled={disabled}
        beginOperation={beginOperation} onChanged={publication.reload} />}
    </li>
  )
}

export function CertificatesManager({ userId, heading = true, beginOperation, onPendingChange }: {
  userId: string
  heading?: boolean
  beginOperation?: BeginOperation
  onPendingChange?: (pending: boolean) => void
}) {
  const state = useCertificates(userId)
  const input = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const active = useRef(false)
  const [mutation, setMutation] = useState<'upload' | 'delete' | null>(null)
  const [failed, setFailed] = useState<Upload | null>(null)
  const [selected, setSelected] = useState<File | null>(null)
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState('')
  const [uploaded, setUploaded] = useState(false)
  const [publicationRevision, setPublicationRevision] = useState(0)
  const publications = useAsyncData(certificatePublication.listMine, { refreshKey: publicationRevision })
  const messages = useAsyncData(loadMessages)
  const certificates = state.data ?? []
  const limitReached = certificates.length >= MAX_CERTIFICATES
  const canUpload = state.status === 'success' && !limitReached && !mutation

  useEffect(() => { onPendingChange?.(Boolean(failed || selected)) }, [failed, selected, onPendingChange])

  function beginMutation(kind: 'upload' | 'delete') {
    if (active.current) return null
    const end = beginOperation?.()
    if (end === null) return null
    active.current = true
    setMutation(kind)
    return () => {
      active.current = false
      setMutation(null)
      end?.()
    }
  }

  async function upload(attempt: Upload) {
    if (active.current || !canUpload) return
    const invalid = validateUploadFile(attempt.file, DOCUMENT_MIME_TYPES)
    setFailed(null)
    setUploaded(false)
    if (invalid) { setError(invalid); return }
    const end = beginMutation('upload')
    if (!end) return
    setError('')
    try {
      await verificationService.addCertificate(userId, attempt.file, attempt.id, attempt.consent)
      setSelected(null)
      setConsent(false)
      setUploaded(true)
      state.reload()
      setPublicationRevision((value) => value + 1)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo cargar el documento.')
      setFailed(attempt)
    } finally {
      end()
    }
  }

  function select(files: FileList | null) {
    if (!canUpload || active.current || !files?.length) return
    if (files.length > 1) { setError('Selecciona un documento a la vez.'); return }
    const file = files[0]
    if (!file) return
    const invalid = validateUploadFile(file, DOCUMENT_MIME_TYPES)
    setError(invalid ?? '')
    if (invalid) return
    setSelected(file)
    setConsent(false)
    setFailed(null)
    setUploaded(false)
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {heading && <h2 className="text-heading text-ink">Certificados y recomendaciones laborales</h2>}
      <p className="text-body text-ink-muted">Puedes respaldar tu experiencia con certificados, constancias laborales o cartas de recomendación. Estos documentos son opcionales.</p>
      <div className="flex flex-col items-start gap-3 rounded-md border border-dashed border-border-strong bg-surface-muted/40 p-4 sm:p-5"
        onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }}
        onDrop={(event) => { event.preventDefault(); select(event.dataTransfer.files) }}>
        <input ref={input} type="file" accept={DOCUMENT_MIME_TYPES.join(',')} hidden disabled={!canUpload}
          onChange={(event) => { select(event.currentTarget.files); event.currentTarget.value = '' }} />
        <input ref={camera} type="file" accept={IMAGE_MIME_TYPES.join(',')} capture="environment" hidden disabled={!canUpload}
          onChange={(event) => { select(event.currentTarget.files); event.currentTarget.value = '' }} />
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" leftIcon={Paperclip} onClick={() => input.current?.click()} disabled={!canUpload}
            isLoading={mutation === 'upload'} loadingText="Cargando documento…" aria-describedby="certificados-formatos">Seleccionar archivo</Button>
          <Button variant="outline" className="sm:hidden" leftIcon={Camera} onClick={() => camera.current?.click()}
            disabled={!canUpload}>Tomar foto</Button>
        </div>
        <p id="certificados-formatos" className="text-label text-ink-muted">PDF, JPG, PNG o WEBP. Hasta 5 MB por documento. También puedes arrastrar un archivo aquí.</p>
        {selected && !failed && <>
          <p className="max-w-full text-label font-semibold wrap-anywhere">{selected.name}</p>
          <p className="text-label text-ink-muted">{CERTIFICATE_PUBLICATION_NOTICE} También puedes enviarlo como privado.</p>
          <Checkbox label="Autorizo mostrar este documento en mi perfil público" checked={consent} disabled={!canUpload}
            onChange={(event) => setConsent(event.target.checked)} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={!canUpload} isLoading={mutation === 'upload'}
              onClick={() => upload({ file: selected, id: crypto.randomUUID(), consent })}>Enviar a revisión</Button>
            <Button variant="ghost" disabled={Boolean(mutation)} onClick={() => { setSelected(null); setConsent(false) }}>Quitar archivo</Button>
          </div>
        </>}
        {state.status === 'success' && <p className="text-label font-semibold text-ink">{certificates.length} de {MAX_CERTIFICATES} documentos registrados</p>}
      </div>
      {state.status === 'loading' && <LoadingState label="Cargando documentos profesionales…" />}
      {state.status === 'error' && <div className="space-y-2">
        <Alert>{state.error.message}</Alert>
        <Button variant="outline" onClick={state.reload}>Reintentar consulta</Button>
      </div>}
      {error && <Alert>{error}</Alert>}
      {certificates.length > 0 && publications.status === 'error' && <div className="space-y-2">
        <Alert>No se pudo consultar el estado de publicación.</Alert>
        <Button variant="outline" onClick={() => setPublicationRevision((value) => value + 1)}>Actualizar publicaciones</Button>
      </div>}
      {failed && <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={() => upload(failed)} disabled={!canUpload}>Reintentar carga</Button>
        <Button variant="ghost" onClick={() => { setFailed(null); setSelected(null); setConsent(false); setError('') }}>Descartar archivo</Button>
      </div>}
      {uploaded && <p role="status" className="text-label font-semibold text-success-700">Documento cargado. Pendiente de revisión.</p>}
      {limitReached && <p className="text-label text-ink-muted">Para reemplazar un documento, elimina el anterior y selecciona el nuevo archivo.</p>}
      {certificates.length > 0 && <ul className="grid gap-3 sm:grid-cols-2">
        {certificates.map((certificate) => <CertificateItem key={certificate.id} certificate={certificate} onDeleted={state.reload}
          publication={publications.status === 'success' ? { current: publications.data.find((item) => item.document_id === certificate.id),
            reload: () => setPublicationRevision((value) => value + 1) } : undefined}
          message={messages.data?.find((item) => item.document_id === certificate.id)?.message}
          beginOperation={() => beginMutation('delete')} disabled={Boolean(mutation)} />)}
      </ul>}
    </div>
  )
}
