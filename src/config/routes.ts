export const ROUTES = {
  publicHome: '/',
  services: '/servicios',
  welcome: '/welcome',
  login: '/login',
  register: '/register',
  recoverPassword: '/recuperar-contrasena',
  resetPassword: '/nueva-contrasena',
  confirmAccessEmail: '/confirmar-correo-de-acceso',
  accountType: '/onboarding/account-type',
  home: '/app',
  search: '/app/search',
  activity: '/app/activity',
  notifications: '/app/notifications',
  serviceRequest: '/app/activity/:requestId',
  serviceJourney: '/app/activity/:requestId/tracking',
  profile: '/app/profile',
  profileEdit: '/app/profile/edit',
  settings: '/app/settings',
  workerProfessional: '/app/profile/professional',
  workerVerification: '/app/profile/verification',
  workerDetail: '/app/workers/:workerId',
  requestWorker: '/app/workers/:workerId/request',
  admin: '/admin',
} as const

export function buildWorkerDetailPath(workerId: string, backTo?: string): string {
  return workerPath(ROUTES.workerDetail, workerId, backTo)
}

export function buildRequestWorkerPath(workerId: string, backTo?: string): string {
  return workerPath(ROUTES.requestWorker, workerId, backTo)
}

function workerPath(template: string, workerId: string, backTo?: string): string {
  const path = template.replace(':workerId', encodeURIComponent(workerId))
  return backTo ? `${path}?${new URLSearchParams({ back: backTo })}` : path
}

export function readCatalogReturn(search: string): string | undefined {
  const back = new URLSearchParams(search).get('back')
  if (back === ROUTES.publicHome || back === ROUTES.home || back === ROUTES.services) return back
  if (back && (back === ROUTES.search || back.startsWith(`${ROUTES.search}?`) || back.startsWith(`${ROUTES.search}#`))) {
    return back
  }
}

export function buildServiceRequestPath(requestId: string): string {
  return ROUTES.serviceRequest.replace(':requestId', encodeURIComponent(requestId))
}

export function buildServiceJourneyPath(requestId: string): string {
  return ROUTES.serviceJourney.replace(':requestId', encodeURIComponent(requestId))
}
