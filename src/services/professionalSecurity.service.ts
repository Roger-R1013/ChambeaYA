import { toDataError } from '@/features/auth/utils/authErrors'
import { requireSupabase } from '@/lib/supabase'
import type { VerificationStatus } from '@/types/profile'

export const FACE_NOTICE_VERSION = '2026-12-02-v1'
export interface RegistrationLocation {
  accuracy_m: number
  received_at: string
}

export interface ProfessionalSecurityStatus {
  status: VerificationStatus
  note: string | null
  reason_codes: string[]
  suspended: boolean
  draft_id: string | null
  location: RegistrationLocation | null
  document_registered: boolean
  face_recorded: boolean
  face_notice_accepted: boolean
  face_exception: boolean
  location_exception: boolean
  assistance_requested: boolean
  phone_verified: boolean
  phone_required: boolean
}

const MESSAGES: Record<string, string> = {
  worker_photo_unavailable: 'La foto propuesta ya no está disponible. Actualiza el expediente.',
  worker_photo_review_required: 'Primero revisa y confirma que la foto muestra el rostro del trabajador y no es un documento.',
  worker_photo_publication_in_progress: 'Hay una publicación en curso. Reintenta desde la revisión de la foto para completarla.',
  professional_profile_incomplete: 'Completa tus datos, foto pública, información profesional y categorías.',
  registration_location_required: 'Obtén una ubicación actual antes de enviar la solicitud.',
  registration_location_invalid: 'La ubicación no es válida o perdió vigencia. Vuelve a capturarla.',
  registration_location_imprecise: 'La precisión supera los 250 m. Repite la captura o solicita asistencia.',
  registration_location_rate_limit: 'Alcanzaste el límite temporal de capturas. Intenta más tarde o solicita asistencia.',
  identity_number_invalid: 'Comprueba el número de carnet e incluye el complemento si corresponde.',
  identity_documents_incomplete: 'Comprueba el número, las dos fotos del carnet y la captura facial o su excepción autorizada.',
  professional_phone_required: 'Verifica el número de teléfono registrado.',
  verification_not_editable: 'Tu expediente requiere revisión antes de continuar con cambios.',
  verified_profile_change_requires_review: 'Este dato requiere una revisión. Solicítala desde Registro y verificación profesional.',
  privacy_notice_required: 'Acepta el aviso de privacidad antes de guardar la captura.',
  admin_aal2_required: 'Confirma tu segundo factor antes de continuar.',
  security_alerts_unresolved: 'Resuelve las alertas del expediente antes de aprobar.',
  professional_case_incomplete: 'El expediente ya no cumple las comprobaciones requeridas.',
  duplicate_approved_document: 'Existe otra aprobación vinculada con el mismo documento.',
  service_start_required: 'Confirma el inicio presencial antes de finalizar el servicio.',
  service_start_unavailable: 'La confirmación está disponible para el cliente después de la llegada.',
  professional_approval_required: 'El profesional necesita una aprobación vigente para recibir trabajos.',
  worker_work_zone_required: 'Configura un punto y un radio válidos en tu zona de trabajo.',
  worker_work_zone_unknown: 'La zona elegida ya no está disponible. Selecciona otra zona.',
  interaction_restricted: 'Esta interacción está restringida.',
  report_rate_limit: 'Alcanzaste el límite temporal de reportes.',
  report_duplicate: 'Ya hay un reporte abierto con el mismo motivo.',
  review_not_pending: 'El expediente cambió. Actualiza antes de tomar otra decisión.',
  invalid_admin_decision_message: 'Revisa el mensaje que recibirá el usuario.',
  invalid_admin_decision_note: 'Ingresa una justificación interna que describa los hechos comprobados.',
  invalid_admin_decision_reasons: 'Revisa los motivos seleccionados y explica cualquier motivo adicional.',
  certificate_copy_unavailable: 'La copia ya no está disponible o el original cambió.',
  certificate_copy_consent_required: 'Confirma la autorización para esta copia.',
  certificate_copy_preview_required: 'Abre el documento, elige su tipo y confirma las comprobaciones de privacidad.',
  portfolio_unavailable: 'Esta publicación no está disponible para tu cuenta.',
  portfolio_changed: 'La publicación cambió. Actualiza la página y vuelve a intentarlo.',
  portfolio_invalid: 'Revisa el título, la descripción y la cantidad de fotos.',
  portfolio_photo_unavailable: 'Una fotografía no está disponible. Vuelve a cargarla.',
  portfolio_post_limit: 'Llegaste al límite de diez publicaciones.',
  portfolio_invalid_reason: 'Ingresa un motivo de 10 a 500 caracteres.',
  security_file_unavailable: 'El archivo privado ya no está disponible.',
}

export function securityError(error: { message: string; code?: string } | null, fallback: string): Error {
  if (error && Object.hasOwn(MESSAGES, error.message)) return Object.assign(new Error(MESSAGES[error.message]), { code: error.message })
  return toDataError(error, fallback)
}

export async function securityRpc<T>(name: string, args: Record<string, unknown> = {}, signal?: AbortSignal, failureMessage?: string): Promise<T> {
  const request = requireSupabase().rpc(name, args)
  const { data, error } = await (signal ? request.abortSignal(signal) : request)
  if (error) {
    if (!failureMessage) throw securityError(error, 'No se pudo completar la operación. Inténtalo de nuevo.')

    const message = error.code === '25006'
      ? 'La base de datos rechazó una escritura en una transacción de solo lectura.'
      : securityError(error, failureMessage).message
    // Exponer el código técnico sin incluir detalles de filas, documentos ni credenciales.
    const code = /^[A-Z0-9]{5,8}$/.test(error.code) ? ` · ${error.code}` : ''
    throw new Error(`${message} (${name}${code})`)
  }
  return data as T
}

export const professionalSecurity = {
  status: (signal: AbortSignal) => securityRpc<ProfessionalSecurityStatus | null>('professional_security_status', {}, signal),
  document: (number: string) => securityRpc<void>('save_professional_identity_number', { p_number: number }),
  notice: () => securityRpc<void>('accept_professional_face_notice', { p_version: FACE_NOTICE_VERSION }),
  review: (reason: string) => securityRpc<void>('request_sensitive_profile_review', { p_reason: reason }),
  assistance: (reason: string) => securityRpc<void>('request_professional_assistance', { p_reason: reason }),
  location: ({ coords, timestamp }: GeolocationPosition) => securityRpc<RegistrationLocation>('capture_professional_location', {
    p_lat: coords.latitude, p_lng: coords.longitude, p_accuracy: coords.accuracy, p_captured_at: new Date(timestamp).toISOString(),
  }),
}
