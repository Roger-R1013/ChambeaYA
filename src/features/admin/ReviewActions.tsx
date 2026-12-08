import { useState } from 'react'
import { Eye } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { openPrivateFile } from '@/features/profile/openPrivateFile'
import { DecisionForm, type DecisionDetails } from './DecisionForm'

export function ReviewFileButton({ label, getUrl }: { label: string; getUrl: () => Promise<string> }) {
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function open() {
    setOpening(true)
    setError(null)
    try {
      await openPrivateFile(getUrl)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo abrir el archivo.')
    } finally {
      setOpening(false)
    }
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button variant="secondary" size="sm" leftIcon={Eye} onClick={open} isLoading={opening}>
        {label}
      </Button>
      {error && <Alert>{error}</Alert>}
    </div>
  )
}

export function ReviewActions({
  canApprove,
  onReview,
  onReviewed,
}: {
  canApprove: boolean
  onReview: (action: 'document_approve' | 'document_corrections' | 'document_reject', details: DecisionDetails) => Promise<void>
  onReviewed: () => void
}) {
  const [decision, setDecision] = useState<'document_approve' | 'document_corrections' | 'document_reject' | null>(null)

  if (!decision) {
    return (
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!canApprove} onClick={() => setDecision('document_approve')}>Aprobar</Button>
        <Button size="sm" variant="outline" onClick={() => setDecision('document_corrections')}>Solicitar correcciones</Button>
        <Button size="sm" variant="outline" onClick={() => setDecision('document_reject')}>Rechazar</Button>
      </div>
    )
  }

  const label = { document_approve: 'Aprobar documento', document_corrections: 'Solicitar correcciones', document_reject: 'Rechazar documento' }[decision]
  return <DecisionForm action={decision} label={label}
    disabled={decision === 'document_approve' && !canApprove} submit={(details) => onReview(decision, details)}
    onDone={onReviewed} onCancel={() => setDecision(null)} />
}
