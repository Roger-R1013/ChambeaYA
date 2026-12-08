import { useCallback } from 'react'
import { Alert } from '@/components/ui/Alert'
import { LoadingState } from '@/components/ui/LoadingState'
import { useAsyncData } from '@/hooks/useAsyncData'
import { securityRpc } from '@/services/professionalSecurity.service'
import type { DecisionAction } from './decisionTemplates'

const ACTIONS: Record<DecisionAction, string> = {
  professional_start: 'Inicio de revisión', professional_approve: 'Habilitación profesional',
  professional_corrections: 'Correcciones solicitadas', professional_reject: 'Rechazo de expediente',
  professional_replace_photo: 'Sustitución de fotografía', professional_location_exception: 'Excepción de ubicación',
  professional_face_exception: 'Excepción facial', professional_reopen: 'Reapertura de expediente',
  photo_approve: 'Aprobación de fotografía', photo_replace: 'Sustitución de fotografía',
  document_approve: 'Aprobación del original', document_corrections: 'Correcciones del original', document_reject: 'Rechazo del original',
  publication_approve: 'Aprobación para publicación', publication_reject: 'Rechazo para publicación',
  account_suspend: 'Suspensión', account_restore: 'Suspensión levantada',
  report_reviewing: 'Reporte en revisión', report_needs_info: 'Información solicitada',
  report_resolved: 'Reporte resuelto', report_dismissed: 'Reporte desestimado',
  alert_resolve: 'Alerta resuelta', evidence_preserve: 'Decisión de conservación de evidencia',
}

interface Entry {
  id: string; action: DecisionAction; actor_id: string; actor_name: string | null; created_at: string
  message: string | null; internal_reason: string | null; other_reason: string | null
}

const date = new Intl.DateTimeFormat('es-BO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/La_Paz' })

export function DecisionHistory({ resource }: { resource: string }) {
  const load = useCallback((signal: AbortSignal) => securityRpc<Entry[]>('admin_decision_history', { p_resource: resource }, signal), [resource])
  const history = useAsyncData(load)
  if (history.status === 'loading') return <LoadingState label="Consultando decisiones…" />
  if (history.status === 'error') return <Alert>{history.error.message}</Alert>
  const latest = history.data[0]
  if (!latest) return null
  return <details className="min-w-0">
    <summary className="cursor-pointer py-2 text-label font-semibold">{ACTIONS[latest.action]} · {latest.actor_name ?? latest.actor_id} · {date.format(new Date(latest.created_at))}</summary>
    <ul className="space-y-3 text-caption">
      {history.data.map((entry) => <li key={entry.id} className="space-y-1 rounded-md border border-border p-2">
        <p className="font-semibold">{ACTIONS[entry.action]} · {entry.actor_name ?? entry.actor_id} · {date.format(new Date(entry.created_at))}</p>
        {entry.message && <p className="whitespace-pre-wrap wrap-anywhere">Mensaje autorizado · {entry.message}</p>}
        {entry.internal_reason && <p className="whitespace-pre-wrap wrap-anywhere">Motivo interno · {entry.internal_reason}</p>}
        {entry.other_reason && <p className="whitespace-pre-wrap wrap-anywhere">Explicación adicional · {entry.other_reason}</p>}
      </li>)}
    </ul>
  </details>
}
