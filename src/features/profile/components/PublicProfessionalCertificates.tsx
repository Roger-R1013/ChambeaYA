import { useCallback, useState } from 'react'
import { FileText } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { LoadingState } from '@/components/ui/LoadingState'
import { useAsyncData } from '@/hooks/useAsyncData'
import { certificatePublication } from '@/services/certificatePublication.service'
import { documentKindLabel } from '../professionalDocuments'
import { PrivateFilePreview } from './PrivateFilePreview'

export function PublicProfessionalCertificates({ workerId }: { workerId: string }) {
  const [refreshKey, setRefreshKey] = useState(0)
  const load = useCallback((signal: AbortSignal) => certificatePublication.listPublic(workerId, signal), [workerId])
  const copies = useAsyncData(load, { refreshKey })
  if (copies.status === 'success' && !copies.data.length) return null
  return <Card as="section" aria-labelledby="professional-certificates" className="@container space-y-2.5">
    <h2 id="professional-certificates" className="text-heading">Certificados y recomendaciones</h2>
    {copies.status === 'loading' && <LoadingState label="Cargando certificados…" className="py-2" />}
    {copies.status === 'error' && <div className="space-y-2">
      <Alert>No se pudieron cargar los certificados.</Alert>
      <Button size="sm" variant="outline" onClick={() => setRefreshKey((key) => key + 1)}>Reintentar</Button>
    </div>}
    {copies.data && <ul className="grid items-start gap-2 @min-[26rem]:grid-cols-2">
      {copies.data.map(({ id, document_kind }) => <li key={id} className="min-w-0 space-y-2 rounded-md border border-border bg-surface/30 p-2.5">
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
    </ul>}
  </Card>
}
