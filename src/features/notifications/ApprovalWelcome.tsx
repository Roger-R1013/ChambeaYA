import { useEffect, useRef, useState } from 'react'
import { BadgeCheck } from 'lucide-react'
import { useNavigate } from 'react-router'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { ROUTES } from '@/config/routes'
import { WorkDialog } from '@/features/workers/components/WorkDialog'
import { useNotificationInbox } from './notificationContext'
import { notificationsService } from './notifications'

export function ApprovalWelcome({ worker }: { worker: boolean }) {
  const inbox = useNotificationInbox()
  const navigate = useNavigate()
  const view = useRef<string | null>(null)
  const proceeding = useRef(false)
  const [claimed, setClaimed] = useState<string | null>(null)
  const [acknowledged, setAcknowledged] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const allowed = worker && Boolean(inbox?.enabled && inbox.summary?.welcome_pending) && !acknowledged
  const online = Boolean(inbox?.sync.online)

  useEffect(() => {
    if (!allowed || !online) return
    const controller = new AbortController()
    // El identificador solo vive en esta sesión React. Una reserva abandonada caduca en el servidor.
    const tab = view.current ??= crypto.randomUUID()
    let pending = false
    async function renew() {
      if (pending || proceeding.current || document.visibilityState !== 'visible') return
      pending = true
      try {
        const id = await notificationsService.claimWelcome(tab, controller.signal)
        if (!controller.signal.aborted) setClaimed(id)
      } catch {
        // Conserva la bienvenida ya presentada si hubo una interrupción temporal.
      } finally { pending = false }
    }
    void renew()
    const timer = window.setInterval(renew, 40_000)
    document.addEventListener('visibilitychange', renew)
    return () => { controller.abort(); window.clearInterval(timer); document.removeEventListener('visibilitychange', renew) }
  }, [allowed, online])

  if (!allowed || !claimed || !inbox) return null
  const refresh = inbox.sync.refresh
  const id = claimed
  async function acknowledge(start: boolean) {
    const tab = view.current
    if (!tab || proceeding.current) return
    proceeding.current = true
    setBusy(true); setError('')
    try {
      const saved = await notificationsService.acknowledgeWelcome(id, tab)
      if (!saved) throw new Error('No pudimos confirmar la bienvenida. Vuelve a intentarlo.')
      setAcknowledged(true)
      refresh()
      if (start) void navigate(ROUTES.workerProfessional)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos confirmar la bienvenida.')
    } finally { proceeding.current = false; setBusy(false) }
  }

  return <WorkDialog title="¡Felicidades! Tu cuenta fue aprobada" onDismiss={() => { void acknowledge(false) }} busy={busy}>
    <span className="flex size-12 items-center justify-center rounded-lg bg-primary-100 text-primary-800"><BadgeCheck aria-hidden size={28} /></span>
    <p className="text-body text-ink">Tu perfil profesional ha sido revisado y aprobado por nuestro equipo.</p>
    <p className="text-body text-ink-muted">Ahora puedes configurar tu zona de trabajo, activar tu disponibilidad y comenzar a recibir solicitudes de clientes.</p>
    <p className="text-label font-semibold text-ink">¡Bienvenido a una nueva oportunidad laboral con ChambeaYA!</p>
    {error && <Alert>{error}</Alert>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" isLoading={busy} onClick={() => acknowledge(true)}>Comenzar a trabajar</Button>
      <Button type="button" variant="outline" disabled={busy} onClick={() => acknowledge(false)}>Más tarde</Button>
    </div>
  </WorkDialog>
}
