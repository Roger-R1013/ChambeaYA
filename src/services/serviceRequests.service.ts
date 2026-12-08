import { requireSupabase } from '@/lib/supabase'
import { securityError } from '@/services/professionalSecurity.service'
import type { GeoPoint } from '@/types/geo'
import type {
  RequestAction, RequestRole, ServiceRequestDetail, ServiceRequestInput, ServiceRequestListItem,
} from '@/types/serviceRequest'

export const REQUEST_PAGE_SIZE = 20
const SUMMARY_COLUMNS = 'id, client_name, worker_name, category_name, description, requested_date, requested_time, status, agreed_amount_bob, created_at, completed_at'

const MESSAGES: Record<string, string> = {
  service_request_invalid_worker: 'Selecciona un profesional válido.',
  service_request_invalid_details: 'Revisa la descripción, la dirección y la referencia del servicio.',
  service_request_invalid_schedule: 'Elige una fecha y hora futuras, en horario de Bolivia.',
  service_request_invalid_price: 'Ingresa un importe positivo en Bs con hasta dos decimales.',
  service_request_worker_unavailable: 'El profesional ya no está disponible para recibir solicitudes nuevas.',
  service_request_destination_required: 'Confirma en el mapa el lugar donde necesitas el servicio.',
  service_request_attempt_changed: 'Es posible que este intento ya tenga una solicitud registrada. Comprueba el envío original.',
  service_request_attempt_closed: 'Este intento de envío ya se cerró.',
  service_request_outside_coverage: 'Esta ubicación está fuera de la zona de trabajo del profesional seleccionado.',
  journey_invalid_destination: 'Elige un punto dentro del área metropolitana de Santa Cruz.',
  service_request_invalid_category: 'El profesional ya no ofrece esta especialidad.',
  service_request_unavailable: 'La solicitud ya no está disponible.',
  service_request_changed: 'La solicitud cambió. Actualiza el detalle antes de volver a intentarlo.',
  service_request_invalid_note: 'La observación puede tener hasta 300 caracteres.',
  service_request_action_denied: 'Esta acción ya no está disponible para tu cuenta.',
}

const CREATE_REJECTIONS = new Set([
  'client_only', 'interaction_restricted', 'professional_approval_required',
  'service_request_invalid_worker', 'service_request_invalid_details', 'service_request_invalid_schedule',
  'service_request_invalid_price', 'service_request_worker_unavailable', 'service_request_destination_required',
  'service_request_outside_coverage', 'journey_invalid_destination', 'service_request_invalid_category',
])

export function wasRequestRejected(error: unknown) {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' && CREATE_REJECTIONS.has(error.code)
}

function requestError(error: { message: string; code?: string }, fallback: string) {
  const message = Object.hasOwn(MESSAGES, error.message) ? MESSAGES[error.message] : undefined
  return message ? Object.assign(new Error(message), { code: error.message }) : securityError(error, fallback)
}

export const serviceRequests = {
  async list(userId: string, role: RequestRole, page: number, signal: AbortSignal): Promise<ServiceRequestListItem[]> {
    const start = page * REQUEST_PAGE_SIZE
    const { data, error } = await requireSupabase().from('service_requests')
      .select(`${SUMMARY_COLUMNS}, current_offer:service_request_offers!service_requests_current_offer(amount_bob)`)
      .eq(role === 'client' ? 'client_id' : 'worker_id', userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(start, start + REQUEST_PAGE_SIZE)
      .abortSignal(signal)
      .overrideTypes<ServiceRequestListItem[], { merge: false }>()
    if (error) throw requestError(error, 'No se pudieron cargar tus solicitudes.')
    return data ?? []
  },

  async get(id: string, signal: AbortSignal): Promise<ServiceRequestDetail | null> {
    const { data, error } = await requireSupabase().rpc('get_service_request', { p_request_id: id }).abortSignal(signal)
    if (error?.code === '22P02') return null
    if (error) throw requestError(error, 'No se pudo cargar la solicitud.')
    return data as ServiceRequestDetail | null
  },

  async create(input: ServiceRequestInput): Promise<string> {
    const { data, error } = await requireSupabase().rpc('create_service_request', {
      p_request_id: input.requestId,
      p_worker_id: input.workerId,
      p_category_id: input.categoryId,
      p_description: input.description,
      p_requested_date: input.date,
      p_requested_time: input.time,
      p_address: input.address,
      p_reference: input.reference || null,
      p_budget_bob: input.budget,
      p_destination_lat: input.destination.lat,
      p_destination_lng: input.destination.lng,
    }).abortSignal(AbortSignal.timeout(15_000))
    if (error) {
      const failure = requestError(error, 'No se pudo enviar la solicitud.')
      throw CREATE_REJECTIONS.has(error.message) ? Object.assign(failure, { code: error.message }) : failure
    }
    if (data !== input.requestId) throw new Error('No se pudo confirmar el envío.')
    return data
  },

  async discardAttempt(id: string): Promise<'registered' | 'closed'> {
    const { data, error } = await requireSupabase().rpc('discard_service_request_attempt', { p_request_id: id })
      .abortSignal(AbortSignal.timeout(15_000))
    if (error) throw requestError(error, 'No se pudo comprobar si el intento puede descartarse. Vuelve a consultar su estado.')
    if (data !== 'registered' && data !== 'closed') throw new Error('No se pudo comprobar si el intento quedó cerrado.')
    return data
  },

  async checkCoverage(workerId: string, point: GeoPoint, signal: AbortSignal): Promise<boolean> {
    const { data, error } = await requireSupabase().rpc('check_service_request_coverage', {
      p_worker_id: workerId, p_lat: point.lat, p_lng: point.lng,
    }).abortSignal(AbortSignal.any([signal, AbortSignal.timeout(12_000)]))
    if (error) {
      if (error.message === 'service_request_outside_coverage') return false
      throw requestError(error, 'No se pudo comprobar la cobertura. Vuelve a intentarlo.')
    }
    if (data !== true) throw new Error('No se pudo comprobar la cobertura. Vuelve a intentarlo.')
    return true
  },

  async respond(request: ServiceRequestDetail, action: RequestAction, amount: number | null, note: string): Promise<void> {
    const { error } = await requireSupabase().rpc('respond_service_request', {
      p_request_id: request.id,
      p_expected_revision: request.revision,
      p_action: action,
      p_offer_id: request.current_offer_id,
      p_amount_bob: amount,
      p_note: note || null,
    })
    if (error) throw requestError(error, 'No se pudo guardar tu respuesta.')
  },
}
