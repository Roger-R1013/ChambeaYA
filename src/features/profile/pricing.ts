import type { PricingMode } from '@/types/profile'
import { formatMoney } from '@/utils/format'

interface PricingMeta {
  label: string
  description: string
  /** Sufijo que se muestra después del importe, por ejemplo, "Bs 80 / hora". */
  unit: string
}

/** Texto visible para `public.pricing_mode`. */
export const PRICING_META: Record<PricingMode, PricingMeta> = {
  per_hour: { label: 'Por hora', description: 'Cobras según el tiempo trabajado.', unit: '/ hora' },
  per_job: { label: 'Por trabajo', description: 'Precio cerrado por cada servicio.', unit: '/ trabajo' },
  quote: { label: 'A cotizar', description: 'Defines el precio tras conocer el trabajo.', unit: '' },
}

export const PRICING_OPTIONS: PricingMode[] = ['per_hour', 'per_job', 'quote']

/** Muestra "Desde Bs 80 / hora", "A cotizar" o null si aún no se ha definido el precio. */
export function formatReferencePrice(mode: PricingMode | null, rate: number | null): string | null {
  if (!mode) return null
  if (mode === 'quote' || rate === null) return PRICING_META[mode].label
  return `Desde ${formatMoney({ amount: rate, currency: 'BOB' })} ${PRICING_META[mode].unit}`
}
