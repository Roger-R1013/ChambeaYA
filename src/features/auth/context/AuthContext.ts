import { createContext } from 'react'
import type { AccountType, LoginCredentials, RegisterPayload, RegisterResult, User } from '@/types/user'

export interface AuthContextValue {
  user: User | null
  isLoading: boolean
  isAuthenticated: boolean
  login: (credentials: LoginCredentials) => Promise<User>
  register: (payload: RegisterPayload) => Promise<RegisterResult>
  confirmPhoneRegistration: (phone: string, code: string) => Promise<User>
  selectAccountType: (accountType: AccountType) => Promise<User>
  /** Vuelve a cargar `profiles` para la sesión actual, por ejemplo, después de editar los datos personales. */
  refreshProfile: () => Promise<User | null>
  logout: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)
