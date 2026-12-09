import { toDataError } from '@/features/auth/utils/authErrors'
import { requireSupabase } from '@/lib/supabase'
import type { GeoPoint, GeoPosition } from '@/types/geo'
import type { JourneyEnd, JourneySnapshot } from '@/types/serviceJourney'

const MESSAGES: Record<string, string> = {
  journey_unavailable: 'Este recorrido no está disponible para tu cuenta.',
  journey_invalid_destination: 'Elige un punto dentro del área de Santa Cruz y revisa la referencia.',
  journey_destination_locked: 'El destino ya no se puede cambiar después de iniciar el recorrido.',
  journey_destination_agreed: 'Este recorrido usa el destino que se confirmó en la solicitud.',
  journey_destination_required: 'El cliente debe confirmar el destino antes de iniciar el recorrido.',
  journey_initial_fix_unavailable: 'La lectura inicial ya no está disponible o perdió vigencia. Vuelve a obtener tu ubicación.',
  journey_ended: 'El seguimiento de esta sesión terminó. Actualiza la pantalla.',
  journey_session_active: 'Ya hay un dispositivo compartiendo la ubicación de este recorrido.',
  journey_arrival_session_required: 'Retoma el seguimiento en este dispositivo para confirmar tu llegada.',
  journey_arrival_fix_stale: 'La última ubicación ya no está vigente. Actualiza tu ubicación y vuelve a intentarlo.',
  journey_arrival_low_accuracy: 'No pudimos comprobar tu ubicación con suficiente precisión. Intenta actualizarla.',
  journey_arrival_outside_radius: 'Todavía no estás suficientemente cerca del lugar del servicio. Acércate al destino para confirmar tu llegada.',
}

export class JourneyError extends Error {
  override name = 'JourneyError'
  readonly code: string | undefined

  constructor(message: string, code?: string) {
    super(message)
    this.code = code
  }
}

function asJourneyError(error: { message: string; code?: string }) {
  const message = MESSAGES[error.message]
  if (Object.hasOwn(MESSAGES, error.message) && message) return new JourneyError(message, error.message)
  return toDataError(error, 'No se pudo actualizar el recorrido. Comprueba tu conexión.')
}

type JourneyMutation = 'set_service_destination' | 'start_service_journey' | 'publish_service_position'
  | 'heartbeat_service_journey' | 'finish_service_journey'

async function mutate(rpc: JourneyMutation, params: Record<string, unknown>) {
  const { data, error } = await requireSupabase().rpc(rpc, params).abortSignal(AbortSignal.timeout(12_000))
  if (error) throw asJourneyError(error)
  return data
}

function positionArgs(position: GeoPosition) {
  return { p_lat: position.lat, p_lng: position.lng, p_accuracy: position.accuracy,
    p_captured_at: new Date(position.timestamp).toISOString() }
}

export const serviceJourney = {
  async get(id: string, signal: AbortSignal): Promise<JourneySnapshot | null> {
    const { data, error, status } = await requireSupabase().rpc('get_service_journey', { p_request_id: id }).abortSignal(signal)
    if (error?.code === '22P02' || error?.code === '42501' || status === 403) return null
    if (error) throw asJourneyError(error)
    return data as JourneySnapshot | null
  },
  setDestination(id: string, point: GeoPoint, reference: string) {
    return mutate('set_service_destination', { p_request_id: id, p_lat: point.lat, p_lng: point.lng, p_reference: reference })
  },
  start(id: string, session: string, position: GeoPosition) {
    return mutate('start_service_journey', { p_request_id: id, p_session_id: session, ...positionArgs(position) })
  },
  heartbeat(id: string, session: string) {
    return mutate('heartbeat_service_journey', { p_request_id: id, p_session_id: session })
  },
  async publish(id: string, session: string, position: GeoPosition): Promise<boolean> {
    return (await mutate('publish_service_position', {
      p_request_id: id, p_session_id: session, ...positionArgs(position),
    })) === true
  },
  finish(id: string, action: JourneyEnd, session?: string) {
    return mutate('finish_service_journey', { p_request_id: id, p_action: action, p_session_id: session ?? null })
  },
}
