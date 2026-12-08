import type { SupabaseClient, User as SupabaseUser } from '@supabase/supabase-js'
import { ROUTES } from '@/config/routes'
import { toAuthError, toDataError } from '@/features/auth/utils/authErrors'
import { createIsolatedAuthClient, requireSupabase } from '@/lib/supabase'
import type { AuthMethod } from '@/types/user'
import { normalizeBolivianMobile } from '@/utils/bolivianPhone'
import { requireAuthChannel } from './authChannels.service'

type Factor = { id: string; type: 'totp' | 'phone'; label: string }
export interface AccessProof {
  client: SupabaseClient
  userId: string
  factors: Factor[]
  needsMfa: boolean
}

function mobile(value: string): string {
  const normalized = normalizeBolivianMobile(value)
  if (!normalized) throw new Error('Ingresa un celular boliviano válido de 8 dígitos.')
  return normalized
}

function code(value: string, expected: number) {
  if (value.length !== expected || !/^[0-9]+$/.test(value)) throw new Error('Revisa el código de verificación.')
  return value
}

async function verifiedUser(client: SupabaseClient, expected?: string): Promise<SupabaseUser> {
  const { data, error } = await client.auth.getUser()
  if (error) throw toAuthError(error)
  if (!data.user || (expected && data.user.id !== expected)) throw new Error('La sesión de verificación ya no es válida.')
  return data.user
}

async function buildProof(client: SupabaseClient, userId: string): Promise<AccessProof> {
  const { data: required, error } = await client.rpc('my_auth_contact_assurance')
  if (error) throw toDataError(error, 'No se pudo comprobar la seguridad de esta cuenta.')
  if (required === 'none') return { client, userId, needsMfa: false, factors: [] }
  if (required !== 'mfa' && required !== 'totp') throw new Error('No se pudo comprobar la seguridad de esta cuenta.')
  const result = await client.auth.mfa.listFactors()
  if (result.error) throw toAuthError(result.error)
  const factors: Factor[] = result.data.totp.map((factor) => ({ id: factor.id, type: 'totp', label: factor.friendly_name || 'Aplicación de autenticación' }))
  if (required === 'mfa') factors.push(...result.data.phone.map((factor): Factor => ({ id: factor.id, type: 'phone', label: 'Celular de verificación' })))
  if (!factors.length) throw new Error('Esta cuenta requiere un segundo factor ya configurado. Utiliza tu método de acceso habitual o contacta al equipo si perdiste el acceso.')
  return { client, userId, needsMfa: true, factors }
}

export function discardAccessProof(proof: AccessProof) {
  void proof.client.auth.signOut({ scope: 'local' }).catch(() => undefined)
}

export const authAccess = {
  async getMethods(userId: string) {
    const user = await verifiedUser(requireSupabase(), userId)
    return { email: user.email ?? null, emailConfirmed: Boolean(user.email_confirmed_at), emailPending: Boolean(user.new_email),
      phone: user.phone ?? null, phoneConfirmed: Boolean(user.phone_confirmed_at), phonePending: user.new_phone ?? null }
  },

  async sendRecovery(method: AuthMethod, identifier: string) {
    const channels = await requireAuthChannel(method === 'phone' ? 'phone_recovery' : 'email_recovery')
    const client = createIsolatedAuthClient()
    const result = method === 'phone'
      ? await client.auth.signInWithOtp({ phone: mobile(identifier), options: { shouldCreateUser: false, channel: 'sms' } })
      : await client.auth.resetPasswordForEmail(identifier.trim().toLowerCase(), { redirectTo: window.location.origin + ROUTES.resetPassword })
    if (result.error && !['user_not_found', 'email_not_confirmed', 'phone_not_confirmed', 'user_banned', 'signup_disabled'].includes(result.error.code ?? '')) {
      throw toAuthError(result.error, method === 'phone' ? 'sms' : 'link')
    }
    return channels.server_time
  },

  async verifyRecoveryPhone(phone: string, token: string, requestedAt: string | null) {
    const channels = await requireAuthChannel('phone_recovery')
    if (!requestedAt) throw new Error('Solicita otro código para continuar con la recuperación.')
    const client = createIsolatedAuthClient()
    const normalized = mobile(phone)
    const { data, error } = await client.auth.verifyOtp({ phone: normalized, token: code(token, channels.otp_length), type: 'sms' })
    if (error) throw toAuthError(error, 'sms')
    try {
      if (!data.session || !data.user) throw new Error('No se pudo comprobar el celular.')
      const user = await verifiedUser(client, data.user.id)
      const established = await client.rpc('my_auth_phone_established_before', { p_requested_at: requestedAt })
      if (established.error) throw toDataError(established.error, 'No se pudo comprobar el estado del celular.')
      if (!established.data || !user.phone_confirmed_at || normalizeBolivianMobile(user.phone ?? '') !== normalized) {
        throw new Error('Este celular debe estar verificado antes de recuperar la cuenta. Prueba iniciar sesión o usa el otro método asociado.')
      }
      return await buildProof(client, user.id)
    } catch (error) { await client.auth.signOut({ scope: 'local' }); throw error }
  },

  async verifyRecoveryLink(tokenHash: string) {
    await requireAuthChannel('email_recovery')
    const client = createIsolatedAuthClient()
    const { data, error } = await client.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' })
    if (error) throw toAuthError(error, 'link')
    try {
      if (!data.session || !data.user) throw new Error('El enlace no abrió una sesión de recuperación. Solicita otro.')
      const user = await verifiedUser(client, data.user.id)
      if (!user.email || !user.email_confirmed_at) throw new Error('El correo debe estar confirmado antes de recuperar la cuenta.')
      return await buildProof(client, user.id)
    } catch (error) { await client.auth.signOut({ scope: 'local' }); throw error }
  },

  async confirmEmailContact(tokenHash: string) {
    await requireAuthChannel('email_change')
    const client = createIsolatedAuthClient()
    const { data, error } = await client.auth.verifyOtp({ token_hash: tokenHash, type: 'email_change' })
    if (error) throw toAuthError(error, 'link')
    if (data.session) await client.auth.signOut({ scope: 'local' })
    return Boolean(data.session)
  },

  async beginContactProof(userId: string, password: string) {
    const current = await verifiedUser(requireSupabase(), userId)
    const client = createIsolatedAuthClient()
    const credentials = current.email && current.email_confirmed_at ? { email: current.email, password }
      : current.phone && current.phone_confirmed_at ? { phone: mobile(current.phone), password } : null
    if (!credentials) throw new Error('Primero confirma un método de acceso para proteger tu cuenta.')
    const { data, error } = await client.auth.signInWithPassword(credentials)
    if (error) throw toAuthError(error)
    try {
      if (!data.session || data.user?.id !== userId) throw new Error('La cuenta activa cambió. Vuelve a iniciar sesión.')
      return await buildProof(client, userId)
    } catch (error) { await client.auth.signOut({ scope: 'local' }); throw error }
  },

  async requestMfaSms(proof: AccessProof, factorId: string) {
    await requireAuthChannel('phone')
    if (!proof.factors.some(({ id, type }) => id === factorId && type === 'phone')) throw new Error('El segundo factor no está disponible.')
    const { data, error } = await proof.client.auth.mfa.challenge({ factorId, channel: 'sms' })
    if (error) throw toAuthError(error, 'sms')
    return data.id
  },

  async verifyMfa(proof: AccessProof, factorId: string, token: string, challengeId?: string) {
    const factor = proof.factors.find(({ id }) => id === factorId)
    if (!factor || (factor.type === 'phone' && !challengeId)) throw new Error('Selecciona y comprueba el segundo factor.')
    const result = challengeId ? await proof.client.auth.mfa.verify({ factorId, challengeId, code: token })
      : await proof.client.auth.mfa.challengeAndVerify({ factorId, code: code(token, 6) })
    if (result.error) throw toAuthError(result.error, 'sms')
    await verifiedUser(proof.client, proof.userId)
    return { ...proof, needsMfa: false }
  },

  async beginContactChange(proof: AccessProof, method: AuthMethod, identifier: string) {
    await requireAuthChannel(method === 'phone' ? 'phone' : 'email_change')
    if (proof.needsMfa) throw new Error('Verifica el segundo factor de tu cuenta.')
    await verifiedUser(requireSupabase(), proof.userId)
    const owner = await verifiedUser(proof.client, proof.userId)
    const target = method === 'phone' ? mobile(identifier) : identifier.trim().toLowerCase()
    if (method === 'phone' ? normalizeBolivianMobile(owner.phone ?? '') === target : owner.email?.toLowerCase() === target) {
      throw new Error('Ingresa un método distinto del que ya está asociado a la cuenta.')
    }
    const grant = await proof.client.rpc('authorize_auth_contact_change', { p_channel: method, p_identifier: target })
    if (grant.error) throw toDataError(grant.error, 'No se pudo autorizar el cambio. Confirma tu contraseña e inténtalo nuevamente.')
    const { error } = await proof.client.auth.updateUser(method === 'phone' ? { phone: target } : { email: target },
      { emailRedirectTo: window.location.origin + ROUTES.confirmAccessEmail })
    if (error) throw toAuthError(error)
    return target
  },

  async verifyContactPhone(userId: string, phone: string, token: string) {
    const channels = await requireAuthChannel('phone')
    const current = await verifiedUser(requireSupabase(), userId)
    const number = mobile(phone)
    if (normalizeBolivianMobile(current.new_phone ?? '') !== number) throw new Error('El cambio pendiente ya no corresponde a este número.')
    const client = createIsolatedAuthClient()
    const { data, error } = await client.auth.verifyOtp({ phone: number, token: code(token, channels.otp_length), type: 'phone_change' })
    if (error) throw toAuthError(error, 'sms')
    if (data.user?.id !== userId || !data.user.phone_confirmed_at || normalizeBolivianMobile(data.user.phone ?? '') !== number) {
      if (data.session) await client.auth.signOut({ scope: 'local' })
      throw new Error('No pudimos comprobar que el cambio se aplicó a esta cuenta.')
    }
    if (data.session) await client.auth.signOut({ scope: 'local' })
  },

  async saveRecoveredPassword(proof: AccessProof, password: string) {
    if (proof.needsMfa) throw new Error('Verifica el segundo factor antes de continuar.')
    await verifiedUser(proof.client, proof.userId)
    const { error } = await proof.client.auth.updateUser({ password })
    if (error) {
      if (error.code === 'current_password_required') throw new Error('La configuración de Auth exige la contraseña actual. Usa el otro método verificado o consulta al equipo de ChambeaYA!.')
      if (error.code === 'reauthentication_needed' || error.code === 'reauth_nonce_missing') {
        throw new Error('La sesión de recuperación perdió vigencia. Solicita otro enlace o código.')
      }
      throw toAuthError(error)
    }
  },

  async endRecoveredSessions(proof: AccessProof) {
    const { error } = await proof.client.auth.signOut({ scope: 'global' })
    if (error) return false
    const primary = requireSupabase().auth
    const session = await primary.getSession()
    if (session.data.session?.user.id === proof.userId) await primary.signOut({ scope: 'local' })
    return true
  },
}
