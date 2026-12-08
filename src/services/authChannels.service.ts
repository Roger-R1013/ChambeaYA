import { useCallback } from 'react'
import { useAsyncData } from '@/hooks/useAsyncData'
import { toDataError } from '@/features/auth/utils/authErrors'
import { requireSupabase } from '@/lib/supabase'

export interface AuthChannels {
  phone: boolean
  phone_recovery: boolean
  email_recovery: boolean
  email_change: boolean
  otp_length: number
  resend_seconds: number
  server_time: string | null
}

const disabled: AuthChannels = { phone: false, phone_recovery: false, email_recovery: false, email_change: false, otp_length: 6, resend_seconds: 60, server_time: null }

export async function getAuthChannels(signal?: AbortSignal): Promise<AuthChannels> {
  const request = requireSupabase().rpc('auth_channel_availability')
  const { data, error } = await (signal ? request.abortSignal(signal) : request)
  if (error && !['PGRST202', '42883'].includes(error.code)) throw toDataError(error, 'No pudimos consultar los métodos de acceso.')
  if (!data || typeof data !== 'object') return disabled
  return data as AuthChannels
}

export async function requireAuthChannel(channel: 'phone' | 'phone_recovery' | 'email_recovery' | 'email_change') {
  const channels = await getAuthChannels()
  if (!channels[channel]) throw new Error(channel === 'phone' ? 'El acceso mediante celular todavía no está disponible.'
    : channel === 'phone_recovery' ? 'La recuperación mediante celular todavía no está disponible.'
      : channel === 'email_recovery' ? 'La recuperación por correo todavía no está disponible.' : 'El cambio de correo todavía no está disponible.')
  return channels
}

export function useAuthChannels() {
  const load = useCallback((signal: AbortSignal) => getAuthChannels(signal), [])
  const state = useAsyncData(load)
  return { channels: state.data ?? disabled, loading: state.status === 'loading', error: state.error }
}
