import { ROUTES } from '@/config/routes'

export function readCredentialCallback(url: URL) {
  const fragment = new URLSearchParams(url.hash.slice(1))
  const path = url.pathname.replace(/\/$/, '')
  const recovery = path === ROUTES.resetPassword
  const email = path === ROUTES.confirmAccessEmail
  const type = fragment.get('type') ?? url.searchParams.get('type')
  const legacy = type === 'recovery' || type === 'email_change'
  if (!recovery && !email && !legacy) return null

  // El enlace contiene un comprobante opaco que solo Auth puede consumir. Los JWT de enlaces antiguos se descartan.
  const candidate = fragment.get('token_hash')
  const token = (recovery || email) && /^[a-z0-9_-]{16,256}$/i.test(candidate ?? '') ? candidate : null
  url.hash = ''
  for (const key of ['token_hash', 'access_token', 'refresh_token', 'token', 'type', 'code', 'error', 'error_description', 'error_code']) {
    url.searchParams.delete(key)
  }
  return { kind: email || type === 'email_change' ? 'email' as const : 'recovery' as const, token, legacy, clean: url.pathname + url.search }
}

let pendingToken: string | null = null

function captureCredentialCallback() {
  const callback = readCredentialCallback(new URL(window.location.href))
  if (callback) window.history.replaceState(window.history.state, '', callback.clean)
  pendingToken = callback?.token ?? null
  return { kind: callback?.kind, legacyWithoutToken: Boolean(callback?.legacy && !callback.token) }
}

const { kind: callbackKind, legacyWithoutToken } = captureCredentialCallback()
export const credentialCallbackPresent = callbackKind !== undefined
export const legacyPasswordRecovery = callbackKind === 'recovery' && legacyWithoutToken
export const legacyAccessEmailConfirmation = callbackKind === 'email' && legacyWithoutToken

export function readPendingCredentialToken(kind: 'email' | 'recovery') {
  return callbackKind === kind ? pendingToken : null
}

export function clearPendingCredentialToken() {
  pendingToken = null
}
