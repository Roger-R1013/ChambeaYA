import { useCallback } from 'react'
import { useLocation, useParams } from 'react-router'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { LoadingState } from '@/components/ui/LoadingState'
import { buildWorkerDetailPath, readCatalogReturn } from '@/config/routes'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { useCategories } from '@/features/categories/hooks/useCategories'
import { RequestForm } from '@/features/serviceRequests/RequestForm'
import { useRequestSubmission } from '@/features/serviceRequests/useRequestSubmission'
import { useAsyncData } from '@/hooks/useAsyncData'
import { workerReviews } from '@/services/workerReviews.service'
import { workersService } from '@/services/workers.service'

function WorkerRequest({ workerId, preferredCategoryId, submission }: {
  workerId: string
  preferredCategoryId: string | null
  submission: ReturnType<typeof useRequestSubmission>
}) {
  const load = useCallback(async (signal: AbortSignal) => {
    const worker = await workersService.getById(workerId, null, signal)
    if (!worker || worker.availability !== 'available') return worker
    const reputation = await workerReviews.reputation([worker.id], signal).catch(() => null)
    return { ...worker, reputation: reputation?.get(worker.id) ?? null }
  }, [workerId])
  const worker = useAsyncData(load)
  const categories = useCategories()
  if (worker.status === 'loading' || categories.status === 'loading') return <LoadingState label="Cargando el formulario…" />
  if (worker.status === 'error') return <Alert>{worker.error.message}</Alert>
  if (categories.status === 'error') return <Alert>{categories.error.message}</Alert>
  if (!worker.data || worker.data.availability !== 'available') {
    return <Alert tone="info">El profesional no está disponible para recibir solicitudes nuevas.</Alert>
  }
  const selected = worker.data
  const specialties = categories.data.filter(({ id }) => selected.categoryIds.includes(id))
  if (!specialties.length) return <Alert tone="info">El profesional no tiene especialidades disponibles.</Alert>
  return <RequestForm worker={selected} categories={specialties} preferredCategoryId={preferredCategoryId}
    pendingSubmission={submission.pending} onSend={submission.send} />
}

function ClientRequest({ clientId, workerId, preferredCategoryId }: {
  clientId: string
  workerId: string
  preferredCategoryId: string | null
}) {
  const submission = useRequestSubmission(clientId)
  const busy = submission.phase !== 'idle'
  return (
    <>
      {submission.pending && (
        <Card as="section" className="space-y-3" aria-labelledby="request-attempt-heading">
          <h2 id="request-attempt-heading" className="text-heading text-ink">Estado del envío</h2>
          <p className="text-body text-ink-muted" role="status">
            {submission.phase === 'sending' ? 'Enviando los datos del intento original…'
              : submission.phase === 'closing' ? 'Resolviendo el intento original…'
              : submission.phase === 'checking' ? 'Estamos comprobando si tu solicitud fue registrada. No necesitas enviarla nuevamente.'
              : submission.message || 'Consulta el envío original antes de enviar otra solicitud.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={submission.check} disabled={busy}>Comprobar el envío</Button>
            {submission.canRetry && <Button variant="outline" onClick={submission.retry} disabled={busy}>Reintentar con los mismos datos</Button>}
            <Button variant="outline" onClick={submission.discard} disabled={busy}>Descartar si no se registró</Button>
          </div>
          <p className="text-label text-ink-muted">Si la solicitud ya se registró, se abrirá su detalle. Si sigue sin registrar, el servidor cerrará el intento antes de que puedas enviar otro.</p>
        </Card>
      )}
      {!submission.pending && submission.message && <Alert tone="info">{submission.message}</Alert>}
      <WorkerRequest workerId={workerId} preferredCategoryId={preferredCategoryId} submission={submission} />
    </>
  )
}

export function RequestWorkerPage() {
  const { workerId = '' } = useParams()
  const { search } = useLocation()
  const { user } = useAuth()
  const backTo = readCatalogReturn(search)
  const preferredCategoryId = new URLSearchParams(search).get('category')
    ?? (backTo ? new URL(backTo, window.location.origin).searchParams.get('category') : null)
  return (
    <div className="container-app pt-5 md:pt-8">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
        <PageHeader title="Solicitar servicio" backTo={buildWorkerDetailPath(workerId, backTo)} />
        {user?.accountType === 'client' ? (
          <>
            <Alert tone="info">Evita transferencias anticipadas injustificadas. Mantén los acuerdos en ChambeaYA! y comprueba el código del servicio en persona.</Alert>
            <ClientRequest key={`${user.id}:${workerId}`} clientId={user.id} workerId={workerId} preferredCategoryId={preferredCategoryId} />
          </>
        ) : <Alert tone="info">Solo las cuentas de cliente pueden solicitar un servicio.</Alert>}
      </div>
    </div>
  )
}
