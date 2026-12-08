import { buildWorkerDetailPath, readCatalogReturn, ROUTES } from '@/config/routes'
import type { User } from '@/types/user'

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const workerRequest = new RegExp('^' + ROUTES.requestWorker.replace(':workerId', '(' + UUID + ')') + '$', 'i')
const activityDetail = new RegExp('^' + ROUTES.serviceRequest.replace(':requestId', UUID) + '(?:/tracking)?$', 'i')
const allowedPaths: readonly string[] = [
  ROUTES.home, ROUTES.search, ROUTES.activity, ROUTES.notifications, ROUTES.admin, ROUTES.profile, ROUTES.profileEdit,
  ROUTES.settings, ROUTES.workerProfessional, ROUTES.workerVerification,
]

export function safeReturnPath(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 4096 || !value.startsWith('/') || /[\s\\]/.test(value)) return
  const rawPath = value.split(/[?#]/, 1)[0] ?? ''
  const pathname = rawPath.replace(/\/$/, '')
  if (allowedPaths.includes(pathname) || workerRequest.test(pathname) || activityDetail.test(pathname)) {
    return pathname + value.slice(rawPath.length)
  }
}

export function readReturnPath(search: string): string | undefined {
  return safeReturnPath(new URLSearchParams(search).get('next'))
}

export function safeSignupReturnPath(value: unknown): string | undefined {
  const path = safeReturnPath(value)
  if (path && workerRequest.test(path.split(/[?#]/, 1)[0] ?? '')) return path
}

export function workerProfileForRequest(path: string | undefined): string | undefined {
  const validatedPath = safeSignupReturnPath(path)
  if (!validatedPath) return
  const url = new URL(validatedPath, window.location.origin)
  const workerId = workerRequest.exec(url.pathname)?.[1]
  if (workerId) return buildWorkerDetailPath(workerId, readCatalogReturn(url.search))
}

export function withReturnPath(path: string, requestedPath?: string): string {
  return requestedPath ? path + '?' + new URLSearchParams({ next: requestedPath }) : path
}

export function resolvePostAuthPath(user: User, requestedPath?: string): string {
  const next = safeReturnPath(requestedPath) ?? (!user.accountType ? safeSignupReturnPath(user.signupReturnPath) : undefined)
  if (next === ROUTES.admin) return ROUTES.admin
  if (!user.accountType) return withReturnPath(ROUTES.accountType, next)
  if (user.accountType !== 'client') {
    const profilePath = workerProfileForRequest(next)
    if (profilePath) return profilePath + '#client-required'
  }
  return next ?? ROUTES.home
}
