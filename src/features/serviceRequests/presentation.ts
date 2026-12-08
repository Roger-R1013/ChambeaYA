import type { BadgeTone } from '@/components/ui/Badge'
import type { ServiceRequestStatus } from '@/types/serviceRequest'
import { formatMoney } from '@/utils/format'

export const REQUEST_STATUS = {
  pending: { label: 'Pendiente', tone: 'warning' },
  negotiating: { label: 'En negociación', tone: 'primary' },
  accepted: { label: 'Aceptada', tone: 'success' },
  rejected: { label: 'Rechazada', tone: 'accent' },
  cancelled: { label: 'Cancelada', tone: 'neutral' },
} satisfies Record<ServiceRequestStatus, { label: string; tone: BadgeTone }>

export const COMPLETED_REQUEST = { label: 'Servicio finalizado', tone: 'success' } as const

const BOLIVIA = 'America/La_Paz'
const DAY = new Intl.DateTimeFormat('es-BO', { dateStyle: 'medium', timeZone: BOLIVIA })
const LONG_DAY = new Intl.DateTimeFormat('es-BO', { dateStyle: 'full', timeZone: BOLIVIA })
const TIMESTAMP = new Intl.DateTimeFormat('es-BO', { dateStyle: 'medium', timeStyle: 'short', timeZone: BOLIVIA })
const LOCAL_CLOCK = new Intl.DateTimeFormat('sv-SE', {
  timeZone: BOLIVIA, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export function localScheduleNow(now = new Date()) {
  return LOCAL_CLOCK.format(now).replace(' ', 'T')
}

export function validRequestDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000')) return false
  const date = new Date(`${day}T12:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day
}

export function requestDayLabel(day: string, long = false) {
  if (!validRequestDay(day)) return null
  // El mediodía UTC conserva el día de calendario en Bolivia al dar formato.
  const label = (long ? LONG_DAY : DAY).format(new Date(`${day}T12:00:00Z`))
  return label.charAt(0).toLocaleUpperCase('es-BO') + label.slice(1)
}

/** Convierte un horario de pared. La RPC recibe date y time de Bolivia por separado. */
export function requestTime24(hour: string, minute: string, period: string): string | null {
  if (!/^(0[1-9]|1[0-2])$/.test(hour) || !/^[0-5]\d$/.test(minute) || (period !== 'AM' && period !== 'PM')) return null
  const hours = Number(hour) % 12 + (period === 'PM' ? 12 : 0)
  return `${String(hours).padStart(2, '0')}:${minute}`
}

export function requestTimeLabel(time: string, withContext = false): string | null {
  const parts = /^(0\d|1\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(time)
  if (!parts) return null
  const hour = Number(parts[1])
  const minute = parts[2]
  const seconds = parts[3] ?? '00'
  const label = `${String(hour % 12 || 12).padStart(2, '0')}:${minute}${seconds !== '00' ? `:${seconds}` : ''} ${hour < 12 ? 'AM' : 'PM'}`
  if (!withContext) return label
  const onTheHour = minute === '00' && seconds === '00'
  const context = hour === 0 && onTheHour ? 'Medianoche' : hour === 12 && onTheHour ? 'Mediodía'
    : hour < 6 ? 'Madrugada' : hour < 12 ? 'Mañana' : hour < 19 ? 'Tarde' : 'Noche'
  return `${label} · ${context}`
}

export function requestSchedule(day: string, time: string) {
  return [requestDayLabel(day) ?? day, requestTimeLabel(time) ?? time].join(' · ')
}

export function requestTimestamp(timestamp: string) {
  return TIMESTAMP.format(new Date(timestamp))
}

export function requestMoney(amount: number) {
  return formatMoney({ amount, currency: 'BOB' })
}

/** Acepta coma o punto decimal, sin separadores de miles. */
export function parseRequestPrice(value: string): number | null {
  const text = value.trim()
  if (!/^\d{1,10}(?:[.,]\d{1,2})?$/.test(text)) return null
  const amount = Number(text.replace(',', '.'))
  return amount > 0 ? amount : null
}
