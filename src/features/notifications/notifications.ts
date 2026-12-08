import { Bell, ClipboardList, FileCheck2, ShieldCheck, Siren, Truck, UserRound, type LucideIcon } from 'lucide-react'
import { buildServiceJourneyPath, buildServiceRequestPath, buildWorkerDetailPath, ROUTES } from '@/config/routes'
import { securityRpc } from '@/services/professionalSecurity.service'
import type { NotificationPreferences } from '@/services/settings.service'

export type NotificationScope = 'personal' | 'admin'
export type NotificationCategory = 'account' | 'documents' | 'requests' | 'services' | 'security' | 'cases' | 'reports' | 'alerts'
type Target = 'profile' | 'professional' | 'verification' | 'photo' | 'documents' | 'request' | 'negotiation' | 'journey'
  | 'presence' | 'rate' | 'reviews' | 'report' | 'admin_case' | 'admin_documents' | 'admin_publication' | 'admin_reports' | 'access_settings'

export interface NotificationItem {
  id: string
  kind: string
  category: NotificationCategory
  target: Target
  resource_id: string | null
  title: string
  message: string
  preference: keyof NotificationPreferences | null
  created_at: string
  read_at: string | null
}

export interface NotificationSummary {
  unread: number
  recent: NotificationItem[]
  categories: NotificationCategory[]
  welcome_pending: boolean
}

export const notificationCategories: Record<NotificationCategory, { label: string; icon: LucideIcon }> = {
  account: { label: 'Mi cuenta', icon: UserRound }, documents: { label: 'Documentos', icon: FileCheck2 },
  requests: { label: 'Solicitudes', icon: ClipboardList }, services: { label: 'Servicios', icon: Truck },
  security: { label: 'Seguridad', icon: ShieldCheck }, cases: { label: 'Expedientes', icon: ClipboardList },
  reports: { label: 'Reportes', icon: Bell }, alerts: { label: 'Alertas', icon: Siren },
}

export const notificationTimestamp = new Intl.DateTimeFormat('es-BO', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/La_Paz',
})
const calendarDay = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'America/La_Paz' })
const relativeTime = new Intl.RelativeTimeFormat('es-BO', { numeric: 'always' })
const calendarLabel = new Intl.DateTimeFormat('es-BO', { day: 'numeric', month: 'long', timeZone: 'America/La_Paz' })

export function notificationDay(date: string, today = new Date()) {
  const day = calendarDay.format(new Date(date))
  if (day === calendarDay.format(today)) return 'Hoy'
  if (day === calendarDay.format(new Date(today.getTime() - 86_400_000))) return 'Ayer'
  return 'Anteriores'
}

export function relativeNotificationTime(value: string, now = new Date()) {
  const date = new Date(value)
  const minutes = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 60_000))
  if (minutes < 1) return 'Ahora'
  if (minutes < 60) return relativeTime.format(-minutes, 'minute')
  if (minutes < 24 * 60 && notificationDay(value, now) === 'Hoy') return relativeTime.format(-Math.floor(minutes / 60), 'hour')
  return notificationDay(value, now) === 'Ayer' ? 'Ayer' : calendarLabel.format(date)
}

export function validNotificationId(value: string | null): value is string {
  return value !== null && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

export function notificationCenterPath(scope: NotificationScope) {
  return scope === 'admin' ? `${ROUTES.admin}?section=notifications` : ROUTES.notifications
}

export async function notificationDestination(item: NotificationItem): Promise<string> {
  const id = validNotificationId(item.resource_id) ? item.resource_id : null
  const request = id ? buildServiceRequestPath(id) : ROUTES.activity
  switch (item.target) {
    case 'profile': return ROUTES.profile
    case 'access_settings': return `${ROUTES.settings}#settings-password`
    case 'professional': return ROUTES.workerProfessional
    case 'verification': return ROUTES.workerVerification
    case 'photo': return `${ROUTES.profileEdit}#profile-photo`
    case 'documents': return `${ROUTES.workerVerification}#certificados`
    case 'request': return request
    case 'negotiation': return `${request}#service-request-offers`
    case 'presence': return `${request}#service-presence`
    case 'rate': return `${request}#service-completion`
    case 'journey': return id ? buildServiceJourneyPath(id) : ROUTES.activity
    case 'reviews': return id ? `${buildWorkerDetailPath(id)}#worker-reviews` : ROUTES.profile
    case 'admin_case': return `${ROUTES.admin}?${new URLSearchParams(id ? { section: 'identity', worker: id } : { section: 'identity' })}`
    case 'admin_documents': return `${ROUTES.admin}?section=documents`
    case 'admin_publication': return `${ROUTES.admin}?section=publication`
    case 'admin_reports': return `${ROUTES.admin}?section=identity&tab=reports`
    case 'report': {
      if (!id) break
      const report = await securityRpc<{ request_id: string | null; reported_id: string } | null>('my_notification_report_target', { p_report: id })
      if (!report) break
      return `${report.request_id ? buildServiceRequestPath(report.request_id) : buildWorkerDetailPath(report.reported_id)}#interaction-report`
    }
  }
  throw new Error('El recurso relacionado ya no está disponible.')
}

export const notificationsService = {
  summary: (scope: NotificationScope, signal: AbortSignal) => securityRpc<NotificationSummary>('my_notification_summary', { p_scope: scope }, signal),
  list: (scope: NotificationScope, unread: boolean, category: NotificationCategory | null, cursor: NotificationItem | null, signal: AbortSignal) =>
    securityRpc<NotificationItem[]>('my_notifications', { p_scope: scope, p_unread: unread, p_category: category,
      p_before: cursor?.created_at ?? null, p_before_id: cursor?.id ?? null }, signal),
  read: (scope: NotificationScope, id: string) => securityRpc<string | null>('read_my_notification', { p_scope: scope, p_id: id }),
  readAll: (scope: NotificationScope) => securityRpc<number>('read_all_my_notifications', { p_scope: scope }),
  claimWelcome: (view: string, signal: AbortSignal) => securityRpc<string | null>('claim_my_professional_welcome', { p_view: view }, signal),
  acknowledgeWelcome: (id: string, view: string) => securityRpc<boolean>('acknowledge_my_professional_welcome', { p_notification: id, p_view: view }),
}
