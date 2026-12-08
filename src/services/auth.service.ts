import type { AuthChangeEvent, Session, User as SupabaseUser } from '@supabase/supabase-js'
import { STORAGE_KEYS } from '@/config/app'
import { ROUTES } from '@/config/routes'
import { toAuthError, toDataError } from '@/features/auth/utils/authErrors'
import { safeSignupReturnPath } from '@/features/auth/utils/redirect'
import { createIsolatedAuthClient, requireSupabase, setSessionPersistence, supabase } from '@/lib/supabase'
import type { AccountType, LoginCredentials, RegisterPayload, User } from '@/types/user'
import { normalizeBolivianMobile } from '@/utils/bolivianPhone'
import { requireAuthChannel } from './authChannels.service'

/* --------------------------------------------------------------------------
   Implementación de Supabase Auth (fase 2).
   - Las contraseñas solo se envían a Supabase Auth. No se guardan manualmente.
   - El tipo de cuenta válido proviene de `profiles.account_type` en la base de
     datos, ya que el usuario puede editar los metadatos de autenticación.
   -------------------------------------------------------------------------- */

export interface SignUpOutcome {
  /** null cuando se debe confirmar el correo antes de iniciar la primera sesión. */
  session: Session | null
  authUser: SupabaseUser | null
}

export interface AuthService {
  getSession(): Promise<Session | null>
  onAuthStateChange(callback: (event: AuthChangeEvent, session: Session | null) => void): () => void
  fetchProfile(authUser: SupabaseUser): Promise<User>
  login(credentials: LoginCredentials): Promise<SupabaseUser>
  register(payload: RegisterPayload): Promise<SignUpOutcome>
  confirmPhoneRegistration(phone: string, code: string): Promise<SupabaseUser>
  resendPhoneRegistration(phone: string): Promise<void>
  resendConfirmation(email: string): Promise<void>
  changePassword(input: { currentPassword: string; password: string; nonce: string }): Promise<'changed' | 'code_required'>
  requestPasswordChangeCode(): Promise<void>
  setAccountType(accountType: AccountType): Promise<void>
  logout(): Promise<void>
}

interface ProfileRow {
  id: string
  first_name: string
  last_name: string
  phone: string | null
  avatar_url: string | null
  account_type: AccountType | null
  created_at: string
}

const PROFILE_COLUMNS = 'id, first_name, last_name, phone, avatar_url, account_type, created_at'

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

function requireMobile(phone: string): string {
  const value = normalizeBolivianMobile(phone)
  if (!value) throw new Error('Ingresa un celular boliviano válido de 8 dígitos.')
  return value
}

/** Destino del enlace de confirmación de correo. Debe estar en la lista de URL permitidas de Supabase. */
function emailRedirectUrl(): string {
  return window.location.origin + ROUTES.publicHome
}

function mapProfile(row: ProfileRow, authUser: SupabaseUser): User {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: authUser.email ?? null,
    emailConfirmedAt: authUser.email_confirmed_at ?? null,
    phone: row.phone ?? '',
    accountType: row.account_type,
    avatarUrl: row.avatar_url ?? undefined,
    signupReturnPath: safeSignupReturnPath(authUser.user_metadata.chambeaya_signup_return),
    createdAt: row.created_at,
  }
}

/** Elimina los datos de prueba que dejó la fase 1. Esos datos nunca incluyeron contraseñas. */
function clearLegacyMockData(): void {
  try {
    localStorage.removeItem(STORAGE_KEYS.users)
    localStorage.removeItem(STORAGE_KEYS.session)
    sessionStorage.removeItem(STORAGE_KEYS.session)
  } catch {
    // Si el almacenamiento no está disponible, por ejemplo, en modo privado, se omite la limpieza.
  }
}

clearLegacyMockData()

const supabaseAuthService: AuthService = {
  async getSession() {
    if (!supabase) return null
    const { data, error } = await supabase.auth.getSession()
    if (error) throw toAuthError(error)
    return data.session
  },

  onAuthStateChange(callback) {
    if (!supabase) return () => {}
    const { data } = supabase.auth.onAuthStateChange(callback)
    return () => data.subscription.unsubscribe()
  },

  async fetchProfile(authUser) {
    const client = requireSupabase()
    const { data, error } = await client
      .from('profiles')
      .select(PROFILE_COLUMNS)
      .eq('id', authUser.id)
      .maybeSingle<ProfileRow>()
    if (error) throw toDataError(error, 'No se pudo cargar tu perfil. Inténtalo de nuevo.')
    if (!data) throw toDataError({ message: 'profile_not_found' })
    return mapProfile(data, authUser)
  },

  async login({ method, identifier, password, rememberMe }) {
    const client = requireSupabase()
    try {
      const credentials = method === 'phone' ? { phone: requireMobile(identifier), password } : { email: normalizeEmail(identifier), password }
      if (method === 'phone') {
        await requireAuthChannel('phone')
        const isolated = createIsolatedAuthClient()
        const proof = await isolated.auth.signInWithPassword(credentials)
        if (proof.error) throw proof.error
        if (!proof.data.session || !proof.data.user?.phone_confirmed_at) {
          await isolated.auth.signOut({ scope: 'local' })
          throw new Error('Verifica tu celular antes de iniciar sesión.')
        }
        setSessionPersistence(rememberMe)
        const { access_token, refresh_token } = proof.data.session
        const signed = await client.auth.setSession({ access_token, refresh_token })
        if (signed.error) throw signed.error
        if (!signed.data.user || signed.data.user.id !== proof.data.user.id) throw new Error('No pudimos iniciar la sesión del celular verificado.')
        return signed.data.user
      }
      setSessionPersistence(rememberMe)
      const { data, error } = await client.auth.signInWithPassword(credentials)
      if (error) throw error
      return data.user
    } catch (error) {
      throw toAuthError(error)
    }
  },

  async register({ firstName, lastName, method, identifier, password, accountType, returnPath }) {
    const client = requireSupabase()
    try {
      const metadata = { first_name: firstName.trim(), last_name: lastName.trim(), account_type: accountType,
        chambeaya_signup_return: safeSignupReturnPath(returnPath) }
      if (method === 'phone') {
        await requireAuthChannel('phone')
        const isolated = createIsolatedAuthClient()
        const { data, error } = await isolated.auth.signUp({ phone: requireMobile(identifier), password, options: { channel: 'sms', data: metadata } })
        if (error) {
          if (error.code === 'user_already_exists' || error.code === 'phone_exists') return { session: null, authUser: null }
          throw error
        }
        if (data.session) {
          await isolated.auth.signOut({ scope: 'local' })
          throw new Error('El registro por celular requiere confirmación por SMS. Inténtalo más adelante.')
        }
        return { session: null, authUser: data.user }
      }
      setSessionPersistence(true)
      const { data, error } = await client.auth.signUp({
        email: normalizeEmail(identifier),
        password,
        options: {
          emailRedirectTo: emailRedirectUrl(),
          data: metadata,
        },
      })
      if (error) {
        if (error.code === 'user_already_exists' || error.code === 'email_exists') return { session: null, authUser: null }
        throw error
      }
      return { session: data.session, authUser: data.user }
    } catch (error) {
      throw toAuthError(error)
    }
  },

  async confirmPhoneRegistration(phone, code) {
    await requireAuthChannel('phone')
    const number = requireMobile(phone)
    const isolated = createIsolatedAuthClient()
    const { data, error } = await isolated.auth.verifyOtp({ phone: number, token: code, type: 'sms' })
    if (error) throw toAuthError(error, 'sms')
    if (!data.session || !data.user?.phone_confirmed_at || normalizeBolivianMobile(data.user.phone ?? '') !== number) {
      throw new Error('No pudimos comprobar el número de celular.')
    }
    setSessionPersistence(true)
    const { access_token, refresh_token } = data.session
    const signed = await requireSupabase().auth.setSession({ access_token, refresh_token })
    if (signed.error) throw toAuthError(signed.error)
    if (!signed.data.user || signed.data.user.id !== data.user.id) throw new Error('No pudimos iniciar la sesión del celular verificado.')
    return signed.data.user
  },

  async resendPhoneRegistration(phone) {
    await requireAuthChannel('phone')
    const { error } = await requireSupabase().auth.resend({ type: 'sms', phone: requireMobile(phone) })
    if (error && error.code !== 'user_not_found' && error.code !== 'phone_exists') throw toAuthError(error, 'sms')
  },

  async resendConfirmation(email) {
    const client = requireSupabase()
    try {
      const { error } = await client.auth.resend({
        type: 'signup',
        email: normalizeEmail(email),
        options: { emailRedirectTo: emailRedirectUrl() },
      })
      if (error) throw error
    } catch (error) {
      throw toAuthError(error)
    }
  },

  async changePassword({ currentPassword, password, nonce }) {
    const { error } = await requireSupabase().auth.updateUser({
      current_password: currentPassword,
      password,
      ...(nonce ? { nonce } : {}),
    })
    if (!error) return 'changed'
    if (error.code === 'reauthentication_needed' || error.code === 'reauth_nonce_missing') return 'code_required'
    if (error.code === 'invalid_credentials' || error.code === 'current_password_mismatch') {
      throw new Error('La contraseña actual no es correcta.')
    }
    if (error.code === 'otp_expired') {
      throw new Error('El código ha vencido. Solicita uno nuevo.')
    }
    throw toAuthError(error)
  },

  async requestPasswordChangeCode() {
    const { error } = await requireSupabase().auth.reauthenticate()
    if (error) throw toAuthError(error)
  },

  async setAccountType(accountType) {
    const client = requireSupabase()
    const { error } = await client.rpc('set_account_type', { p_account_type: accountType })
    if (error) throw toDataError(error, 'No se pudo guardar tu elección. Inténtalo de nuevo.')
  },

  async logout() {
    if (!supabase) return
    // Con el alcance 'local', se cierra la sesión de este dispositivo. auth-js elimina la sesión local
    // aunque falle la solicitud de red, para que el usuario no quede conectado.
    await supabase.auth.signOut({ scope: 'local' })
  },
}

export const authService: AuthService = supabaseAuthService
