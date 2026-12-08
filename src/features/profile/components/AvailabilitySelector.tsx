import { Button } from '@/components/ui/Button'
import { AVAILABILITY_META } from '@/features/workers/availability'
import type { WorkerAvailability } from '@/types/worker'

const OPTIONS: WorkerAvailability[] = ['available', 'busy', 'offline']

export function AvailabilitySelector({ value, onChange, updating, disabled }: {
  value: WorkerAvailability
  onChange: (value: WorkerAvailability) => void
  updating: WorkerAvailability | null
  disabled: boolean
}) {
  return (
    <div role="group" aria-label="Estado laboral" className="flex flex-wrap gap-2">
      {OPTIONS.map((status) => <Button key={status} variant={status === value ? 'secondary' : 'outline'}
        aria-pressed={status === value} disabled={disabled} isLoading={status === updating}
        loadingText="Actualizando…" className={status === value ? 'ring-1 ring-primary-600' : undefined}
        onClick={() => onChange(status)}>{AVAILABILITY_META[status].label}</Button>)}
    </div>
  )
}
