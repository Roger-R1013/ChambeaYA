import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { User as SupabaseUser } from '@supabase/supabase-js'
import { authService } from '@/services/auth.service'
import type { AccountType, LoginCredentials, RegisterPayload, RegisterResult, User } from '@/types/user'
import { AuthContext, type AuthContextValue } from './AuthContext'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const account = useRef<string | null>(null)
  const profileLoad = useRef(0)

  const bindAccount = useCallback((id: string | null) => {
    if (account.current === id) return
    account.current = id
    profileLoad.current++
    setUser(null)
  }, [])

  const loadProfile = useCallback(async (authUser: SupabaseUser) => {
    bindAccount(authUser.id)
    const request = ++profileLoad.current
    const profile = await authService.fetchProfile(authUser)
    if (request === profileLoad.current && account.current === profile.id) setUser(profile)
    return profile
  }, [bindAccount])

  // Restaura la sesión al abrir la app y escucha cambios de sesión.
  useEffect(() => {
    let active = true
    let initial = true
    let timer: number | undefined

    authService
      .getSession()
      .then((session) => (active && initial && session ? loadProfile(session.user) : null))
      .catch(() => undefined)
      .finally(() => {
        if (active && initial) setIsLoading(false)
      })

    const unsubscribe = authService.onAuthStateChange((_event, session) => {
      if (!active) return
      initial = false
      if (timer !== undefined) window.clearTimeout(timer)
      bindAccount(session?.user.id ?? null)
      if (!session) {
        setIsLoading(false)
        return
      }
      // Una falla de red al recargar el perfil no invalida la sesión ya autenticada.
      timer = window.setTimeout(() => {
        if (!active || account.current !== session.user.id) return
        void loadProfile(session.user).catch(() => undefined).finally(() => {
          if (active && account.current === session.user.id) setIsLoading(false)
        })
      }, 0)
    })

    return () => {
      active = false
      if (timer !== undefined) window.clearTimeout(timer)
      unsubscribe()
    }
  }, [bindAccount, loadProfile])

  const login = useCallback(
    async (credentials: LoginCredentials) => {
      const authUser = await authService.login(credentials)
      return loadProfile(authUser)
    },
    [loadProfile],
  )

  const register = useCallback(
    async (payload: RegisterPayload): Promise<RegisterResult> => {
      const outcome = await authService.register(payload)
      // Si hay que confirmar el correo, todavía no hay sesión.
      if (!outcome.session || !outcome.authUser) return { status: 'confirmation_required', method: payload.method, identifier: payload.identifier }
      return { status: 'signed_in', user: await loadProfile(outcome.authUser) }
    },
    [loadProfile],
  )

  const confirmPhoneRegistration = useCallback(async (phone: string, code: string) =>
    loadProfile(await authService.confirmPhoneRegistration(phone, code)), [loadProfile])

  const selectAccountType = useCallback(
    async (accountType: AccountType) => {
      await authService.setAccountType(accountType)
      const session = await authService.getSession()
      if (!session) throw new Error('No hay una sesión activa.')
      return loadProfile(session.user)
    },
    [loadProfile],
  )

  const refreshProfile = useCallback(async () => {
    const session = await authService.getSession()
    if (session) return loadProfile(session.user)
    bindAccount(null)
    return null
  }, [bindAccount, loadProfile])

  const logout = useCallback(async () => {
    await authService.logout()
    bindAccount(null)
  }, [bindAccount])

  const value = useMemo<AuthContextValue>(
    () => ({ user, isLoading, isAuthenticated: user !== null, login, register, confirmPhoneRegistration, selectAccountType, refreshProfile, logout }),
    [user, isLoading, login, register, confirmPhoneRegistration, selectAccountType, refreshProfile, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
