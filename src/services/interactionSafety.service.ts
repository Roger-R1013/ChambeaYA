import { requireSupabase } from '@/lib/supabase'
import { securityRpc } from '@/services/professionalSecurity.service'
import { IMAGE_MIME_TYPES, prepareImage, validateUploadFile } from '@/utils/files'

export const REPORT_REASONS = {
  fraud: 'Intento de estafa', impersonation: 'Suplantación de identidad', advance_payment: 'Solicitud sospechosa de pago adelantado',
  false_information: 'Información profesional falsa', harassment: 'Acoso', threats: 'Amenazas', misconduct: 'Comportamiento inapropiado',
  nonperformance: 'Incumplimiento del servicio', safety: 'Problemas de seguridad', other: 'Otro motivo',
} as const
export type ReportReason = keyof typeof REPORT_REASONS

export interface PresenceStatus {
  code: string | null
  expires_at: string
  started_at: string | null
  invalidated_at: string | null
  retry_after: string | null
  renewable: boolean
  worker_photo: string | null
}

export const interactionSafety = {
  presence: (id: string, signal: AbortSignal) => securityRpc<PresenceStatus | null>('service_presence_status', { p_request_id: id }, signal),
  confirm: (id: string, code: string) => securityRpc<'started' | 'incorrect' | 'locked' | 'expired' | 'unavailable'>('confirm_service_presence', { p_request_id: id, p_code: code }),
  renew: (id: string) => securityRpc<void>('renew_service_presence', { p_request_id: id }),
  blocked: (target: string, signal: AbortSignal) => securityRpc<boolean>('has_security_block', { p_target: target }, signal),
  myReports: (target: string, requestId: string | undefined, signal: AbortSignal) => securityRpc<{
    id: string; reason: ReportReason; status: string; message: string | null
  }[]>('my_security_reports', { p_target: target, p_request: requestId ?? null }, signal),
  setBlock: (target: string, blocked: boolean, requestId?: string) => securityRpc<void>('set_security_block', { p_target: target, p_block: blocked, p_request: requestId ?? null }),

  async report({ id, userId, target, requestId, reason, description, evidence }: {
    id: string; userId: string; target: string; requestId?: string; reason: ReportReason; description: string; evidence: File | null
  }) {
    const storage = requireSupabase().storage.from('security-evidence')
    let path: string | null = null
    if (evidence) {
      const invalid = validateUploadFile(evidence, IMAGE_MIME_TYPES)
      if (invalid) throw new Error(invalid)
      const image = await prepareImage(evidence, { maxDimension: 1800, type: 'image/jpeg', quality: 0.88 })
      const ext = image.type === 'image/png' ? 'png' : image.type === 'image/webp' ? 'webp' : 'jpg'
      path = `${userId}/${id}/${crypto.randomUUID()}.${ext}`
      const upload = await storage.upload(path, image, { contentType: image.type, upsert: false })
      if (upload.error) throw new Error('No se pudo subir la evidencia privada.')
    }
    try {
      await securityRpc<string>('submit_security_report', {
        p_id: id, p_target: target, p_request: requestId ?? null, p_reason: reason, p_description: description.trim(), p_evidence: path,
      })
    } finally {
      // La política de Storage solo permite borrar borradores huérfanos, incluso al reintentar tras perder la respuesta.
      if (path) await storage.remove([path]).catch(() => undefined)
    }
  },
}
