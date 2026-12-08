import { createClient, type SupportedStorage } from '@supabase/supabase-js'
import { credentialCallbackPresent } from '@/features/auth/utils/credentialCallback'

/* --------------------------------------------------------------------------
   Cliente único de Supabase para toda la aplicación.

   - Solo se aceptan claves públicas (JWT anon o sb_publishable_...).
     Las políticas de nivel de fila (RLS) protegen los datos en la base de datos.
   - Si falta la configuración del entorno, `supabase` es null y
     `supabaseConfigError` explica el motivo. La interfaz debe mostrar el aviso
     para indicar que no hay conexión y evitar que la aplicación falle.
   -------------------------------------------------------------------------- */

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL?.trim() ?? ''
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ?? ''

function detectConfigError(): string | null {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return 'La conexión con el servidor no está configurada. Define VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY en el archivo .env (ver .env.example) y reinicia el servidor de desarrollo.'
  }
  try {
    const url = new URL(SUPABASE_URL)
    if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      return 'VITE_SUPABASE_URL debe usar https (salvo en localhost).'
    }
  } catch {
    return 'VITE_SUPABASE_URL no es una URL válida.'
  }
  // Defensa en profundidad: rechaza las claves secretas que darían acceso completo a la base de datos.
  if (SUPABASE_ANON_KEY.startsWith('sb_secret_') || isServiceRoleJwt(SUPABASE_ANON_KEY)) {
    return 'La clave configurada es secreta (service_role). Usa únicamente la clave pública anon/publishable en el frontend.'
  }
  return null
}

function isServiceRoleJwt(key: string): boolean {
  const payload = key.split('.')[1]
  if (!payload) return false
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { role?: unknown }
    return json.role === 'service_role'
  } catch {
    return false
  }
}

/* --------------------------------------------------------------------------
   "Recordar sesión": Supabase guarda la sesión bajo una sola clave. Según
   la elección del usuario, este adaptador la guarda en localStorage (persistente)
   o sessionStorage (hasta cerrar la pestaña). No se guardan contraseñas.
   -------------------------------------------------------------------------- */

const PERSISTENCE_KEY = 'chambeaya.auth.persistence'

function safeStorage(kind: 'local' | 'session'): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage
  } catch {
    return null
  }
}

function prefersPersistentSession(): boolean {
  return safeStorage('local')?.getItem(PERSISTENCE_KEY) !== 'session'
}

/** Llamar antes de iniciar sesión. `true` conserva la sesión después de cerrar el navegador. */
export function setSessionPersistence(remember: boolean): void {
  safeStorage('local')?.setItem(PERSISTENCE_KEY, remember ? 'local' : 'session')
}

const rememberAwareStorage: SupportedStorage = {
  getItem: (key) => safeStorage('local')?.getItem(key) ?? safeStorage('session')?.getItem(key) ?? null,
  setItem: (key, value) => {
    const target = prefersPersistentSession() ? 'local' : 'session'
    const other = target === 'local' ? 'session' : 'local'
    safeStorage(other)?.removeItem(key)
    safeStorage(target)?.setItem(key, value)
  },
  removeItem: (key) => {
    safeStorage('local')?.removeItem(key)
    safeStorage('session')?.removeItem(key)
  },
}

export const supabaseConfigError: string | null = detectConfigError()


// Captura el fragmento antes de que auth-js lo retire tras restaurar una sesión de registro por correo.
export const isSignupConfirmation = (() => {
  const params = new URLSearchParams(window.location.hash.slice(1))
  return params.has('access_token') && params.get('type') === 'signup'
})()

/**
 * Código de error que Supabase devuelve al redirigir desde el enlace de confirmación
 * de correo, por ejemplo `otp_expired`. Se lee de forma síncrona al iniciar,
 * antes de que auth-js procese la URL. No contiene secretos.
 */
export const authRedirectErrorCode: string | null = (() => {
  try {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
    const query = new URLSearchParams(window.location.search)
    if (!hash.has('error') && !query.has('error')) return null
    return hash.get('error_code') ?? query.get('error_code') ?? hash.get('error') ?? query.get('error')
  } catch {
    return null
  }
})()

export const supabase =
  supabaseConfigError === null
    ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          // Procesa los tokens de la URL de redirección de la confirmación por correo.
          detectSessionInUrl: !credentialCallbackPresent,
          storage: rememberAwareStorage,
          storageKey: 'chambeaya.auth',
        },
      })
    : null

export const isSupabaseConfigured = supabase !== null

/** Devuelve el cliente o lanza un error de configuración con un mensaje en español para el usuario. */
export function requireSupabase() {
  if (!supabase) throw new Error(supabaseConfigError ?? 'La conexión con el servidor no está configurada.')
  return supabase
}

/** Las operaciones sensibles usan una sesión efímera sin canales ni almacenamiento compartido. */
export function createIsolatedAuthClient() {
  if (supabaseConfigError) throw new Error(supabaseConfigError)
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: {
    persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
    storageKey: `chambeaya.sensitive.${crypto.randomUUID()}`,
  } })
}
