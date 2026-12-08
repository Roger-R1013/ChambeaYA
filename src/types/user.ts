export type AccountType = 'client' | 'worker'
export type AuthMethod = 'email' | 'phone'

export interface User {
  id: string
  firstName: string
  lastName: string
  email: string | null
  emailConfirmedAt: string | null
  phone: string
  accountType: AccountType | null
  avatarUrl?: string
  signupReturnPath?: string
  createdAt: string
}

export interface LoginCredentials {
  method: AuthMethod
  identifier: string
  password: string
  rememberMe: boolean
}

export interface RegisterPayload {
  firstName: string
  lastName: string
  method: AuthMethod
  identifier: string
  password: string
  returnPath?: string
  /**
   * Opcional. En el flujo actual se elige después del registro inicial
   * (pantalla de selección -> RPC `set_account_type`). Si se envía, el disparador de la base de datos lo vuelve a validar.
   */
  accountType?: AccountType
}

/**
 * Resultado del registro. Si Supabase tiene activada la confirmación de correo,
 * el usuario debe abrir el enlace recibido para poder iniciar sesión.
 */
export type RegisterResult =
  | { status: 'signed_in'; user: User }
  | { status: 'confirmation_required'; method: AuthMethod; identifier: string }
