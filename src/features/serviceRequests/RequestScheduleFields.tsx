import { FormField } from '@/components/ui/FormField'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { localScheduleNow, requestDayLabel, requestTime24, requestTimeLabel } from './presentation'

export type RequestScheduleValues = { date: string; hour: string; minute: string; period: string }
type ScheduleKey = keyof RequestScheduleValues
const HOURS = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, '0'))
const MINUTES = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, '0'))

export function RequestScheduleFields({ values, getError, onChange, onBlur }: {
  values: RequestScheduleValues
  getError: (key: ScheduleKey) => string | undefined
  onChange: (key: ScheduleKey, value: string) => void
  onBlur: (event: { target: { name: string } }) => void
}) {
  const day = requestDayLabel(values.date, true)
  const time = requestTime24(values.hour, values.minute, values.period)
  const periodError = getError('period')

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(12rem,0.8fr)_minmax(0,1.6fr)]">
        <FormField id="request-date" label="Fecha" required error={getError('date')}>
          {(control) => <Input {...control} name="date" value={values.date} onBlur={onBlur}
            onChange={(event) => onChange('date', event.target.value)} type="date"
            min={localScheduleNow().slice(0, 10)} max="9999-12-31" aria-required />}
        </FormField>
        <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3">
          <FormField id="request-hour" label="Hora" required error={getError('hour')}>
            {(control) => <Select {...control} name="hour" aria-required value={values.hour} onBlur={onBlur}
              onChange={(event) => onChange('hour', event.target.value)}>
              <option value="">—</option>
              {HOURS.map((hour) => <option key={hour} value={hour}>{hour}</option>)}
            </Select>}
          </FormField>
          <FormField id="request-minute" label="Minutos" required error={getError('minute')}>
            {(control) => <Select {...control} name="minute" aria-required value={values.minute} onBlur={onBlur}
              onChange={(event) => onChange('minute', event.target.value)}>
              <option value="">—</option>
              {MINUTES.map((minute) => <option key={minute} value={minute}>{minute}</option>)}
            </Select>}
          </FormField>
          <fieldset className="col-span-2 min-w-0 sm:col-span-1" aria-describedby={periodError ? 'request-period-error' : undefined}>
            <legend className="mb-1.5 text-label text-ink">Periodo</legend>
            <div className="grid grid-cols-2 gap-2">
              {(['AM', 'PM'] as const).map((period) => (
                <label key={period} className="flex h-12 min-w-0 cursor-pointer items-center justify-center rounded-md border border-border-strong px-2 text-label font-semibold
                  has-checked:border-primary-600 has-checked:bg-primary-50 has-checked:text-primary-800 has-focus-visible:ring-2 has-focus-visible:ring-primary-600">
                  <input type="radio" className="sr-only" name="period" value={period} checked={values.period === period}
                    required onBlur={onBlur} onChange={() => onChange('period', period)} />
                  {period}
                </label>
              ))}
            </div>
            {periodError && <p id="request-period-error" className="mt-1 text-caption text-danger-700">{periodError}</p>}
          </fieldset>
        </div>
      </div>
      <p className="text-label text-ink-muted" role="status">
        {day || time ? [day, time && requestTimeLabel(time, true), 'Horario de Bolivia'].filter(Boolean).join(' · ') : 'Selecciona la fecha y hora en horario de Bolivia.'}
      </p>
    </div>
  )
}
