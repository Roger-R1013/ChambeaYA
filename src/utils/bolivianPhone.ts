export const BOLIVIAN_DIAL_CODE = '+591'

export function normalizeBolivianMobile(value: string): string | null {
  const number = value.trim().replace(/[\s()-]+/g, '')
  const match = /^(?:(?:\+|00)?591)?([567][0-9]{7})$/.exec(number)
  return match ? `${BOLIVIAN_DIAL_CODE}${match[1]}` : null
}

export function maskBolivianMobile(value: string): string {
  const number = normalizeBolivianMobile(value)
  return number ? `${BOLIVIAN_DIAL_CODE} •••• ${number.slice(-4)}` : 'Celular registrado'
}
