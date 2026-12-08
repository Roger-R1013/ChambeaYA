import { useCallback } from 'react'
import { FileText } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { useAsyncData } from '@/hooks/useAsyncData'
import { certificatePublication } from '@/services/certificatePublication.service'
import { documentKindLabel } from '../professionalDocuments'
import { PrivateFilePreview } from './PrivateFilePreview'

export function PublicProfessionalCertificates({ workerId }: { workerId: string }) {
  const load = useCallback((signal: AbortSignal) => certificatePublication.listPublic(workerId, signal), [workerId])
  const copies = useAsyncData(load)
  if (!copies.data?.length) return null
  return <Card as="section" padding="lg" aria-labelledby="professional-certificates" className="space-y-3">
    <h3 id="professional-certificates" className="text-heading">Certificados y recomendaciones</h3>
    <ul className="grid gap-3 sm:grid-cols-2">
      {copies.data.map(({ id, document_kind }) => <li key={id} className="min-w-0 space-y-2 rounded-md border border-border p-3">
        <div className="flex items-start gap-2">
          <FileText className="size-5 shrink-0 text-primary-700" aria-hidden />
          <div className="min-w-0">
            <p className="wrap-anywhere text-label font-semibold">{documentKindLabel(document_kind)}</p>
            <p className="text-caption text-ink-muted">Documento revisado por ChambeaYA!</p>
          </div>
        </div>
        <PrivateFilePreview label={documentKindLabel(document_kind)} buttonLabel="Ver documento"
          loadBlob={(signal) => certificatePublication.open({ scope: 'public', versionId: id, workerId }, signal)} />
      </li>)}
    </ul>
  </Card>
}
