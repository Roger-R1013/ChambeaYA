import { FunctionsFetchError, FunctionsHttpError, FunctionsRelayError } from '@supabase/supabase-js'
import { toDataError } from '@/features/auth/utils/authErrors'
import type { DecisionDetails } from '@/features/admin/DecisionForm'
import type { DecisionAction } from '@/features/admin/decisionTemplates'
import { requireSupabase } from '@/lib/supabase'
import type { IdentityDocumentKind, ProfessionalDocumentKind, VerificationStatus } from '@/types/profile'
import { securityRpc } from './professionalSecurity.service'

export const ADMIN_PAGE_SIZE = 25

interface AdminMetrics {
  workers: number
  clients: number
  identity_pending: number
  documents_pending: number
  documents_approved: number
  documents_rejected: number
}

export interface AdminDocument {
  id: string
  worker_id: string
  worker_name: string | null
  title: string
  document_kind: ProfessionalDocumentKind | null
  issuer: string | null
  issued_on: string | null
  created_at: string | null
  review_status: VerificationStatus
  reviewed_at: string | null
  reviewer_id: string | null
  reviewer_name: string | null
  note: string | null
  file_available: boolean
}

export interface AdminWorker {
  id: string
  name: string
  profession: string | null
  experience_years: number | null
  specialties: string[]
  verification_status: VerificationStatus
  documents_pending: number
  documents_approved: number
  documents_rejected: number
}

export type ReviewFile = { documentId: string } | { workerId: string; requestId: string; kind: IdentityDocumentKind } | { reportId: string } | { photoId: string }
type AdminListRpc = 'admin_documents' | 'admin_workers'

async function reviewFunction<T>(body: object, signal?: AbortSignal): Promise<T> {
  const client = requireSupabase()
  const { data: auth, error: sessionError } = await client.auth.getSession()
  if (sessionError || !auth.session) throw new Error('Tu sesión expiró. Inicia sesión de nuevo y confirma el segundo factor.')
  const { data, error } = await client.functions.invoke<T>('open-review-file', {
    body, signal, headers: { Authorization: `Bearer ${auth.session.access_token}` },
  })
  if ((error instanceof FunctionsHttpError || error instanceof FunctionsRelayError) && error.context instanceof Response) {
    const response = error.context
    const payload = await response.json().catch(() => ({})) as { code?: string; error?: string; upstreamCode?: string }
    switch (payload.code ?? payload.error) {
      case 'NOT_FOUND': throw new Error('Supabase no encuentra la función de archivos privados (404 NOT_FOUND). Debe desplegarse open-review-file en este proyecto.')
      case 'file_unavailable': throw new Error('El archivo no está disponible para este expediente. Puede haber vencido su período de conservación.')
      case 'not_configured': throw new Error('La función de archivos privados necesita configuración en Supabase.')
      case 'admin_aal2_required': throw new Error('Vuelve a confirmar el segundo factor con una cuenta administrativa.')
      case 'photo_publication_unavailable': throw new Error('La propuesta de foto cambió o el archivo dejó de estar disponible. Actualiza el expediente.')
      case 'lookup_failed':
        if (payload.upstreamCode === 'PGRST202') throw new Error('Falta el resolvedor de archivos en PostgreSQL. Comprueba las migraciones y el entorno de Supabase (PGRST202).')
        break
    }
    if (response.status === 401) throw new Error('La solicitud no tiene una sesión válida. Vuelve a iniciar sesión y confirma el segundo factor.')
    if (response.status === 403) throw new Error('La cuenta no tiene permiso para esta operación administrativa.')
    if (response.status === 404) throw new Error('No se encontró el servicio o el archivo solicitado. Actualiza el expediente.')
    if (response.status >= 500) {
      const safeCode = [payload.error, payload.upstreamCode].filter((part) => typeof part === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(part)).join(' · ')
      throw new Error(`El servidor no pudo completar la operación con el archivo privado (${response.status}${safeCode ? ` · ${safeCode}` : ''}).`)
    }
  }
  if (error instanceof FunctionsFetchError || error instanceof FunctionsRelayError) {
    if (signal?.aborted) throw signal.reason
    throw new Error('No se pudo conectar con la función de archivos privados. Comprueba la conexión y que esté desplegada en Supabase.')
  }
  if (error || !data) throw new Error('No se pudo completar la operación con el archivo privado. Inténtalo de nuevo.')
  return data
}

async function signedFile(file: ReviewFile, signal?: AbortSignal) {
  const data = await reviewFunction<{ signedUrl: string }>(file, signal)
  if (!data.signedUrl) throw new Error('La función devolvió un enlace incompleto.')
  return data.signedUrl
}

async function loadPage<T>(
  rpc: AdminListRpc,
  params: { p_offset: number; p_history?: boolean },
  signal: AbortSignal,
): Promise<T[]> {
  const { data, error } = await requireSupabase().rpc(rpc, params).abortSignal(signal)
  if (error) throw toDataError(error, 'No se pudo cargar la lista administrativa.')
  return (data ?? []) as T[]
}

export const adminService = {
  async isAdmin(signal: AbortSignal): Promise<boolean> {
    const { data, error } = await requireSupabase().rpc('is_admin').abortSignal(signal)
    if (error) throw toDataError(error, 'No se pudieron comprobar tus permisos.')
    return data === true
  },

  async getMetrics(signal: AbortSignal): Promise<AdminMetrics> {
    const { data, error } = await requireSupabase().rpc('admin_dashboard').abortSignal(signal).single<AdminMetrics>()
    if (error || !data) throw toDataError(error, 'No se pudieron cargar los indicadores.')
    return data
  },

  listDocuments(history: boolean, offset: number, signal: AbortSignal) {
    return loadPage<AdminDocument>('admin_documents', { p_history: history, p_offset: offset }, signal)
  },

  listWorkers(offset: number, signal: AbortSignal) {
    return loadPage<AdminWorker>('admin_workers', { p_offset: offset }, signal)
  },

  decide(action: DecisionAction, resource: string, details: DecisionDetails, options: {
    expected?: string; caseId?: string | null; checks?: Record<string, boolean | string>; until?: string | null
  } = {}) {
    return securityRpc<void>('admin_apply_decision', {
      p_event: details.id, p_action: action, p_resource: resource, p_message: details.message,
      p_note: details.note, p_reasons: details.reasons, p_other: details.other,
      p_expected: options.expected, p_case: options.caseId, p_checks: options.checks, p_until: options.until,
    })
  },

  getFileUrl: signedFile,

  async getReviewImage(file: ReviewFile, signal: AbortSignal): Promise<Blob> {
    const download = async () => fetch(await signedFile(file, signal), {
      signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error',
    })
    let response = await download()
    if ([400, 401, 403, 410].includes(response.status)) {
      void response.body?.cancel().catch(() => undefined)
      response = await download()
    }
    if (!response.ok) throw new Error(response.status === 404 ? 'La imagen ya no está disponible.' : 'No se pudo cargar la imagen privada. Pulsa Reintentar para solicitar otro enlace.')
    const image = await response.blob()
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(image.type)) throw new Error('El archivo tiene un formato incompatible con el visor.')
    return image
  },

  async publishWorkerPhoto(photoId: string, eventId: string): Promise<void> {
    const data = await reviewFunction<{ published: boolean }>({ publishPhotoId: photoId, reason: eventId, facePhoto: true })
    if (!data.published) throw new Error('No se pudo confirmar la publicación de la foto.')
  },
}
