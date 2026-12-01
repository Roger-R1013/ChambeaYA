import { Select } from '@/components/ui/Select'
import { cn } from '@/lib/cn'
import { VECTOR_STYLES, type VectorStyle } from '../vectorStyles'

export function VectorStyleControl({ value, onChange, className }: {
  value: VectorStyle; onChange: (style: VectorStyle) => void; className?: string
}) {
  return (
    <Select aria-label="Estilo del mapa" className={cn('h-9 text-label', className)} value={value}
      onChange={(event) => onChange(event.target.value as VectorStyle)}>
      {(Object.entries(VECTOR_STYLES)).map(([key, style]) => <option key={key} value={key}>{style.label}</option>)}
    </Select>
  )
}
