import { useCallback, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Send } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { FormField } from '@/components/ui/FormField'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { Textarea } from '@/components/ui/Textarea'
import { ROUTES } from '@/config/routes'
import { useAsyncData } from '@/hooks/useAsyncData'
import { useForm, type FormErrors } from '@/hooks/useForm'
import { serviceRequests } from '@/services/serviceRequests.service'
import type { Category } from '@/types/category'
import type { GeoPoint } from '@/types/geo'
import type { WorkerDetail } from '@/types/worker'
import { getFullName } from '@/utils/format'
import { localScheduleNow, parseRequestPrice, requestDayLabel, requestMoney, requestTime24, requestTimeLabel, validRequestDay } from './presentation'
import { RequestScheduleFields } from './RequestScheduleFields'
import { RequestWorkerCard } from './RequestWorkerCard'
import { ServiceDestinationMap } from './ServiceDestinationMap'
import type { RequestDraft } from './useRequestSubmission'

const INITIAL = {
  categoryId: '', description: '', date: '', hour: '', minute: '', period: '', address: '', reference: '', priced: false, budget: '',
}
type RequestValues = typeof INITIAL
const OUTSIDE_COVERAGE = 'Esta ubicación está fuera de la zona de trabajo del profesional seleccionado.'

function RequestSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} tabIndex={-1} aria-labelledby={`${id}-title`} className="scroll-mt-4 space-y-4 rounded-sm outline-primary-600 focus-visible:outline-2">
      <h2 id={`${id}-title`} className="text-heading text-ink">{title}</h2>
      {children}
    </section>
  )
}

export function RequestForm({ worker, categories, preferredCategoryId, pendingSubmission, onSend }: {
  worker: WorkerDetail
  categories: Category[]
  preferredCategoryId?: string | null
  pendingSubmission: boolean
  onSend: (input: RequestDraft) => Promise<void>
}) {
  const [point, setPoint] = useState<GeoPoint | null>(null)
  const [confirmed, setConfirmed] = useState<GeoPoint | null>(null)
  const [coverageRevision, setCoverageRevision] = useState(0)
  const [destinationError, setDestinationError] = useState('')
  const workerId = worker.id
  const checkCoverage = useCallback((signal: AbortSignal) => confirmed
    ? serviceRequests.checkCoverage(workerId, confirmed, signal) : Promise.resolve(null), [confirmed, workerId])
  const coverage = useAsyncData(checkCoverage, { refreshKey: coverageRevision })
  const initialCategory = categories.find(({ id }) => id === preferredCategoryId)?.id
    ?? (categories.length === 1 ? categories[0]?.id ?? '' : '')

  const form = useForm<RequestValues>({
    initialValues: { ...INITIAL, categoryId: initialCategory },
    validate: (values) => {
      const errors: FormErrors<RequestValues> = {}
      if (!categories.some(({ id }) => id === values.categoryId)) errors.categoryId = 'Selecciona la especialidad.'
      const size = values.description.trim().length
      if (!size || size > 1500) errors.description = 'Describe el trabajo con hasta 1500 caracteres.'
      if (!validRequestDay(values.date)) errors.date = 'Elige una fecha válida.'
      else if (values.date < localScheduleNow().slice(0, 10)) errors.date = 'Elige una fecha desde hoy, en horario de Bolivia.'
      if (!/^(0[1-9]|1[0-2])$/.test(values.hour)) errors.hour = 'Elige la hora.'
      if (!/^[0-5]\d$/.test(values.minute)) errors.minute = 'Elige los minutos.'
      if (values.period !== 'AM' && values.period !== 'PM') errors.period = 'Elige AM o PM.'
      const time = requestTime24(values.hour, values.minute, values.period)
      if (!errors.date && time && `${values.date}T${time}` <= localScheduleNow()) errors.hour = 'Elige una hora futura, en horario de Bolivia.'
      if (!values.address.trim() || values.address.trim().length > 300) errors.address = 'Indica la dirección con hasta 300 caracteres.'
      if (values.reference.trim().length > 300) errors.reference = 'Usa hasta 300 caracteres para la referencia.'
      if (values.priced && parseRequestPrice(values.budget) === null) errors.budget = 'Ingresa un importe positivo con hasta dos decimales.'
      return errors
    },
    onSubmit: async (values) => {
      const time = requestTime24(values.hour, values.minute, values.period)
      if (!time || `${values.date}T${time}` <= localScheduleNow()) {
        document.getElementById('request-hour')?.focus()
        throw new Error('Elige una fecha y hora futuras, en horario de Bolivia.')
      }
      if (!confirmed || coverage.data !== true) {
        setDestinationError(!confirmed ? 'Confirma el lugar donde necesitas el servicio antes de enviar.'
          : coverage.status === 'loading' ? 'Espera a que termine la comprobación de cobertura.'
          : coverage.status === 'error' ? 'Vuelve a comprobar la cobertura antes de enviar.' : OUTSIDE_COVERAGE)
        document.getElementById('request-location')?.focus()
        return
      }
      if (pendingSubmission) return
      try {
        await onSend({
          workerId, categoryId: values.categoryId,
          description: values.description.trim(), date: values.date, time,
          address: values.address.trim(), reference: values.reference.trim(), destination: confirmed,
          budget: values.priced ? parseRequestPrice(values.budget) : null,
        })
      } catch (error) {
        if (error instanceof Error && 'code' in error &&
          (error.code === 'service_request_outside_coverage' || error.code === 'service_request_worker_unavailable')) {
          setCoverageRevision((version) => version + 1)
          document.getElementById('request-location')?.focus()
        }
        throw error
      }
    },
  })

  const specialty = categories.find(({ id }) => id === form.values.categoryId)?.name
  const displayDay = requestDayLabel(form.values.date, true)
  const time = requestTime24(form.values.hour, form.values.minute, form.values.period)
  const budget = form.values.priced ? parseRequestPrice(form.values.budget) : null
  const suggestedSearch = ROUTES.search + (form.values.categoryId
    ? '?' + new URLSearchParams({ category: form.values.categoryId }) : '')
  const canRetryCoverage = confirmed && (coverage.status === 'error' || coverage.data === false)

  function pick(next: GeoPoint | null) {
    setPoint(next)
    setConfirmed(null)
    setDestinationError('')
  }

  function confirmPoint() {
    if (!point) return
    setDestinationError('')
    setCoverageRevision((version) => version + 1)
    setConfirmed(point)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    if (pendingSubmission) { event.preventDefault(); return }
    setDestinationError('')
    void form.handleSubmit(event)
  }

  return (
    <>
      <RequestWorkerCard worker={worker} specialty={specialty} />
      <Card padding="lg">
        <form onSubmit={submit} noValidate>
          <fieldset disabled={form.isSubmitting || pendingSubmission} className="flex min-w-0 flex-col gap-6">
            <legend className="sr-only">Datos del servicio</legend>
            <RequestSection id="request-work" title="¿Qué trabajo necesitas realizar?">
              <FormField id="request-category" label="Especialidad" required error={form.getError('categoryId')}>
                {(control) => <Select {...control} name="categoryId" aria-required value={form.values.categoryId}
                  onBlur={form.handleBlur} onChange={(event) => form.setFieldValue('categoryId', event.target.value)}>
                  <option value="">Selecciona una especialidad</option>
                  {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                </Select>}
              </FormField>
              <FormField id="request-description" label="Descripción del trabajo" required error={form.getError('description')}
                hint="Describe el trabajo. Usa la sección de ubicación para la dirección.">
                {(control) => <Textarea {...control} name="description" value={form.values.description} aria-required maxLength={1500} rows={4}
                  placeholder="Ejemplo: Necesito cambiar una cerradura de mi puerta."
                  onBlur={form.handleBlur} onChange={(event) => form.setFieldValue('description', event.target.value)} />}
              </FormField>
            </RequestSection>
            <div className="border-t border-border pt-5">
              <RequestSection id="request-when" title="¿Cuándo necesitas el servicio?">
                <RequestScheduleFields values={form.values} getError={form.getError} onChange={form.setFieldValue} onBlur={form.handleBlur} />
              </RequestSection>
            </div>
            <div className="border-t border-border pt-5">
              <RequestSection id="request-location" title="¿Dónde necesitas el servicio?">
                <p className="text-body text-ink-muted">Selecciona el lugar donde quieres que llegue el trabajador.</p>
                <ServiceDestinationMap point={point} onPick={pick} disabled={form.isSubmitting || pendingSubmission} />
                <div className="flex flex-wrap items-center gap-3" role="group" aria-label="Confirmación del destino">
                  {confirmed ? (
                    <>
                      <p className="text-label font-semibold text-ink" role="status">Ubicación confirmada</p>
                      <Button variant="outline" onClick={() => {
                        setConfirmed(null)
                        setDestinationError('')
                        document.getElementById('request-location')?.focus()
                      }}>Cambiar ubicación</Button>
                    </>
                  ) : (
                    <Button variant="secondary" disabled={!point} onClick={confirmPoint}>Confirmar ubicación</Button>
                  )}
                  {canRetryCoverage && <Button variant="outline"
                    onClick={() => { setDestinationError(''); setCoverageRevision((version) => version + 1) }}>Comprobar de nuevo</Button>}
                </div>
                {confirmed && coverage.status === 'loading' && <p className="text-label text-ink-muted" role="status">Comprobando la cobertura…</p>}
                {confirmed && coverage.data === true && <p className="text-label text-success-700" role="status">El lugar está dentro de la zona de trabajo del profesional.</p>}
                {confirmed && coverage.data === false && <div className="space-y-2">
                  <Alert>{OUTSIDE_COVERAGE}</Alert>
                  <Link to={suggestedSearch} className="inline-flex min-h-11 items-center text-label text-primary-800 underline">Buscar otro profesional</Link>
                </div>}
                {confirmed && coverage.error && <Alert>{coverage.error.message}</Alert>}
                {destinationError && destinationError !== OUTSIDE_COVERAGE && <Alert>{destinationError}</Alert>}
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField id="request-address" label="Dirección del servicio" required error={form.getError('address')}>
                    {(control) => <Input {...control} {...form.getInputProps('address')} maxLength={300} aria-required />}
                  </FormField>
                  <FormField id="request-reference" label="Referencia adicional (opcional)" error={form.getError('reference')}
                    hint="Ejemplo: portón negro frente a la farmacia.">
                    {(control) => <Input {...control} {...form.getInputProps('reference')} maxLength={300} />}
                  </FormField>
                </div>
                <p className="text-label text-ink-muted">La dirección y el punto exactos se compartirán con el profesional autorizado cuando se confirme la contratación.</p>
              </RequestSection>
            </div>
            <div className="border-t border-border pt-5">
              <RequestSection id="request-budget-section" title="Presupuesto del servicio">
                <fieldset className="flex min-w-0 flex-col gap-3">
                  <legend className="sr-only">Modalidad de presupuesto</legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {([false, true] as const).map((priced) => (
                      <label key={String(priced)} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-label
                        has-checked:border-primary-600 has-checked:bg-primary-50">
                        <input type="radio" name="pricing" className="size-4 accent-primary-700" checked={form.values.priced === priced}
                          onChange={() => form.setFieldValue('priced', priced)} />
                        {priced ? 'Proponer un precio' : 'Solicitar cotización'}
                      </label>
                    ))}
                  </div>
                  {form.values.priced ? (
                    <FormField id="request-budget" label="Importe en Bs" required error={form.getError('budget')}
                      hint="El precio se puede negociar antes de confirmar la contratación.">
                      {(control) => <Input {...control} {...form.getInputProps('budget')} inputMode="decimal" maxLength={13} aria-required />}
                    </FormField>
                  ) : <p className="text-label text-ink-muted">El profesional revisará tu solicitud y podrá proponerte un precio.</p>}
                </fieldset>
                <div className="space-y-3 rounded-md border border-border bg-surface-muted/50 p-4">
                  <h3 className="text-body font-semibold text-ink">Resumen de tu solicitud</h3>
                  <dl className="grid gap-3 text-label sm:grid-cols-2">
                    <div><dt className="text-ink-muted">Profesional</dt><dd className="wrap-anywhere">{getFullName(worker)}</dd></div>
                    <div><dt className="text-ink-muted">Especialidad</dt><dd>{specialty ?? 'Pendiente de elegir'}</dd></div>
                    <div><dt className="text-ink-muted">Fecha y hora</dt><dd>{[displayDay, time && requestTimeLabel(time, true)].filter(Boolean).join(' · ') || 'Pendiente de elegir'}</dd></div>
                    <div><dt className="text-ink-muted">Presupuesto</dt><dd>{form.values.priced ? budget === null ? 'Precio pendiente' : requestMoney(budget) : 'Solicitar cotización'}</dd></div>
                    <div className="min-w-0 sm:col-span-2">
                      <dt className="text-ink-muted">Ubicación</dt>
                      <dd className="wrap-anywhere">{confirmed ? form.values.address.trim() || 'Punto confirmado, dirección pendiente' : 'Pendiente de confirmar en el mapa'}</dd>
                      {confirmed && form.values.reference.trim() && <dd className="wrap-anywhere text-ink-muted">{form.values.reference.trim()}</dd>}
                    </div>
                  </dl>
                </div>
                {form.submitError && <Alert>{form.submitError}</Alert>}
                <Button className="w-full sm:w-auto" type="submit" leftIcon={Send} isLoading={form.isSubmitting}
                  loadingText="Enviando solicitud…">Enviar solicitud</Button>
              </RequestSection>
            </div>
          </fieldset>
        </form>
      </Card>
    </>
  )
}
