import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Checkbox } from '@/components/ui/Checkbox'
import { Select } from '@/components/ui/Select'
import { PrivateFilePreview } from '@/features/profile/components/PrivateFilePreview'
import { DOCUMENT_LABELS } from '@/features/profile/professionalDocuments'
import { adminService } from '@/services/admin.service'
import { certificatePublication, type PendingPublication } from '@/services/certificatePublication.service'
import type { ProfessionalDocumentKind } from '@/types/profile'
import { DecisionForm } from './DecisionForm'
import { ReviewFileButton } from './ReviewActions'

const date = new Intl.DateTimeFormat('es-BO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/La_Paz' })

export function CertificatePublicationReview({ item, onReviewed }: { item: PendingPublication; onReviewed: () => void }) {
  const [previewed, setPreviewed] = useState(false)
  const [privacy, setPrivacy] = useState(false)
  const [matches, setMatches] = useState(false)
  const [kind, setKind] = useState<ProfessionalDocumentKind | ''>(item.document_kind ?? '')
  const [action, setAction] = useState<'approve' | 'reject' | null>(null)
  const approve = action === 'approve'
  const confirmed = previewed && privacy && matches && Boolean(kind)

  return <Card as="article" padding="md" className="flex min-w-0 flex-col gap-3">
    <div className="min-w-0">
      <h3 className="wrap-anywhere text-heading">{item.title}</h3>
      <p className="wrap-anywhere text-label text-ink-muted">{item.worker} · Autorización del {date.format(new Date(item.consented_at))}</p>
    </div>
    {!item.use_original && <ReviewFileButton label="Abrir original privado" getUrl={() => adminService.getFileUrl({ documentId: item.document_id })} />}
    <PrivateFilePreview label="el documento autorizado" buttonLabel="Ver documento autorizado" onOpened={() => setPreviewed(true)}
      loadBlob={(signal) => certificatePublication.open({ scope: 'admin', versionId: item.id }, signal)} />
    {action === null ? <div className="flex flex-wrap gap-2">
      <Button size="sm" onClick={() => setAction('approve')}>Revisar para publicación</Button>
      <Button size="sm" variant="outline" onClick={() => setAction('reject')}>Solicitar correcciones</Button>
    </div> : <>
      {approve && <fieldset className="space-y-2">
        <legend className="text-label font-semibold">Comprobaciones para publicar</legend>
        <label className="block text-label">Tipo de documento
          <Select value={kind} disabled={Boolean(item.document_kind)} onChange={(event) => setKind(event.target.value as typeof kind)}>
            <option value="">Seleccionar tipo comprobado</option>
            {Object.entries(DOCUMENT_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </Select>
        </label>
        <Checkbox disabled={!previewed} label={item.use_original ? 'El documento corresponde al profesional y a la aprobación registrada'
          : 'Comparé la copia con el original aprobado y corresponde al documento y a su titular'}
          checked={matches} onChange={(event) => setMatches(event.target.checked)} />
        <Checkbox disabled={!previewed} label="Comprobé que el archivo está libre de documentos de identidad, datos privados y códigos que los revelen"
          checked={privacy} onChange={(event) => setPrivacy(event.target.checked)} />
      </fieldset>}
      <DecisionForm key={action} action={approve ? 'publication_approve' : 'publication_reject'}
        label={approve ? 'Aprobar para publicación' : 'Solicitar correcciones'} disabled={approve && !confirmed}
        onDone={onReviewed} onCancel={() => setAction(null)} submit={(details) => certificatePublication.review(item.id, approve, details, confirmed, kind || null)} />
    </>}
  </Card>
}
