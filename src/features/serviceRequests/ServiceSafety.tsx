import { useCallback, useState, type ReactNode } from 'react'
import { Alert } from '@/components/ui/Alert'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Input'
import { LoadingState } from '@/components/ui/LoadingState'
import { useAsyncData } from '@/hooks/useAsyncData'
import { interactionSafety } from '@/services/interactionSafety.service'
import type { ServiceRequestDetail } from '@/types/serviceRequest'
import { InteractionReport } from './InteractionReport'
import { requestTimestamp } from './presentation'

export function ServiceSafety({ request, userId, children }: { request: ServiceRequestDetail; userId: string; children: ReactNode }) {
  const isClient = request.client_id === userId
  return <>
    {request.status !== 'cancelled' && request.status !== 'rejected' && !request.completed_at && (
      <Alert tone="info"><strong>Contrata con seguridad.</strong> Evita transferencias anticipadas injustificadas. Mantén tus acuerdos en ChambeaYA! y protege tus contraseñas y códigos de acceso. Si te solicitan un pago sospechoso, repórtalo aquí.</Alert>
    )}
    {request.status === 'accepted' && !request.completed_at
      ? <div id="service-presence" className="scroll-mt-20 space-y-4"><Presence request={request} isClient={isClient}>{children}</Presence></div> : children}
    <InteractionReport userId={userId} requestId={request.id} target={isClient ? request.worker_id : request.client_id}
      targetName={isClient ? request.worker_name : request.client_name} />
  </>
}

function Presence({ request, isClient, children }: { request: ServiceRequestDetail; isClient: boolean; children: ReactNode }) {
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [code, setCode] = useState('')
  const load = useCallback((signal: AbortSignal) => interactionSafety.presence(request.id, signal), [request.id])
  const state = useAsyncData(load, { refreshKey: refresh })
  const reload = () => setRefresh((value) => value + 1)
  if (state.status === 'loading') return <LoadingState label="Comprobando inicio presencial…" />
  if (state.status === 'error') return <Alert>{state.error.message} <Button variant="outline" size="sm" onClick={reload}>Reintentar</Button></Alert>
  const data = state.data
  if (!data) return children
  if (data.invalidated_at) return <Alert tone="info">El código quedó invalidado al cancelar el recorrido o la contratación.</Alert>
  if (data.started_at) return <><Alert tone="success">Inicio presencial confirmado el {requestTimestamp(data.started_at)}.</Alert>{children}</>

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true); setError('')
    try { await action() } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo confirmar el inicio.')
    } finally { setBusy(false) }
  }

  return <Card padding="lg" className="flex flex-col gap-3">
    <h2 className="text-heading text-ink">Código de seguridad e inicio presencial</h2>
    {isClient ? <><Avatar name={request.worker_name} src={data.worker_photo ?? undefined} size="lg" />
      <p className="text-label text-ink-muted">Comprueba la fotografía y compara los dos códigos antes de permitir el ingreso. Confirma el inicio únicamente cuando la persona esté contigo.</p></>
      : <p className="text-label text-ink-muted">Presenta tu código al llegar. El cliente lo compara con el suyo y confirma el inicio del trabajo.</p>}
    {data.code ? <div><p className="text-title tracking-[0.2em] tabular-nums">{data.code}</p>
      <p className="text-caption text-ink-muted">Válido hasta {requestTimestamp(data.expires_at)}. Compártelo solo en persona.</p></div>
      : <p className="text-label text-ink-muted">El código ya no está disponible. {isClient ? 'Revisa si puedes renovarlo.' : 'El cliente puede solicitar una renovación cuando corresponda.'}</p>}
    {data.renewable && <Button variant="outline" className="self-start" isLoading={busy} onClick={() => run(async () => { await interactionSafety.renew(request.id); reload() })}>Renovar código</Button>}
    {error && <Alert>{error}</Alert>}
    {isClient && request.journey_status === 'arrived' && data.code && <form className="flex max-w-sm flex-col gap-2" onSubmit={(event) => {
      event.preventDefault()
      void run(async () => {
        const result = await interactionSafety.confirm(request.id, code)
        if (result === 'started') { setCode(''); reload(); return }
        if (result === 'expired') { reload(); return }
        const messages = { incorrect: 'Los códigos no coinciden.', locked: 'Se alcanzó el límite de intentos. Espera 15 minutos desde el bloqueo.', unavailable: 'La confirmación no está disponible.' }
        throw new Error(messages[result])
      })
    }}>
      <label htmlFor="shared-service-code" className="text-label font-semibold">Código presentado por el profesional</label>
      <Input id="shared-service-code" inputMode="numeric" autoComplete="off" maxLength={6} value={code}
        onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} />
      <Button type="submit" className="self-start" disabled={code.length !== 6} isLoading={busy}>Confirmar inicio presencial</Button>
    </form>}
    <Button variant="outline" size="sm" className="self-start" disabled={busy} onClick={reload}>Actualizar código y estado</Button>
  </Card>
}
