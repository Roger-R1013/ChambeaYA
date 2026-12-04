import type { AuthChangeEvent, Session, User as SupabaseUser } from '@supabase/supabase-js'
import { STORAGE_KEYS } from '@/config/app'
import { ROUTES } from '@/config/routes'
import { toAuthError, toDataError } from '@/features/auth/utils/authErrors'
import { safeSignupReturnPath } from '@/features/auth/utils/redirect'
import { requireSupabase, setSessionPersistence, supabase } from '@/lib/supabase'
import type { AccountType, LoginCredentials, RegisterPayload, User } from '@/types/user'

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

function normalizePhone(phone: string): string {
  return phone.replace(/[\s-]/g, '')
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
    email: authUser.email ?? '',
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

  async login({ email, password, rememberMe }) {
    const client = requireSupabase()
    setSessionPersistence(rememberMe)
    try {
      const { data, error } = await client.auth.signInWithPassword({ email: normalizeEmail(email), password })
      if (error) throw error
      return data.user
    } catch (error) {
      throw toAuthError(error)
    }
  },

  async register({ firstName, lastName, email, phone, password, accountType, returnPath }) {
    const client = requireSupabase()
    setSessionPersistence(true)
    try {
      const { data, error } = await client.auth.signUp({
        email: normalizeEmail(email),
        password,
        options: {
          emailRedirectTo: emailRedirectUrl(),
          // public.handle_new_user() sanea y valida el valor. Solo acepta 'client' | 'worker'.
          data: {
            first_name: firstName.trim(),
            last_name: lastName.trim(),
            phone: normalizePhone(phone),
            account_type: accountType,
            chambeaya_signup_return: safeSignupReturnPath(returnPath),
          },
        },
      })
      if (error) throw error
      // Con la confirmación por correo activa, una dirección existente devuelve un usuario sin identidades
      // porque Supabase oculta la existencia de la cuenta. Informar el caso evita pedir que se revise un correo que no se envió.
      if (data.user && data.user.identities?.length === 0) {
        throw new Error('Ya existe una cuenta registrada con este correo. Inicia sesión o recupera tu contraseña.')
      }
      return { session: data.session, authUser: data.user }
    } catch (error) {
      throw toAuthError(error)
    }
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
