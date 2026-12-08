import { Check, CircleDashed, Send } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { REGISTRATION_SECTIONS, type RegistrationRequirement } from '../registrationDraft'

export function RegistrationProgress({ complete, total, saveMessage }: {
  complete: number
  total: number
  saveMessage: string
}) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <label htmlFor="registro-progreso" className="text-label font-semibold text-ink">Progreso de tu registro</label>
        <span className="text-label font-semibold text-primary-800">{Math.floor(100 * complete / total)} %</span>
      </div>
      <progress id="registro-progreso" value={complete} max={total}
        className="block h-2 w-full appearance-none overflow-hidden rounded-sm bg-surface-muted [&::-moz-progress-bar]:bg-primary-600 [&::-webkit-progress-bar]:bg-surface-muted [&::-webkit-progress-value]:bg-primary-600" />
      <p role="status" className="text-label text-ink-muted">{saveMessage}</p>
    </div>
  )
}

export function RegistrationSaveError({ error, retry }: { error?: string; retry: () => void }) {
  if (!error) return null
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Alert>{error}</Alert>
      <Button variant="outline" onClick={retry}>Reintentar guardado</Button>
    </div>
  )
}

export function RegistrationReview({ requirements, submitting, working, pendingCapture, error, onSubmit }: {
  requirements: RegistrationRequirement[]
  submitting: boolean
  working: boolean
  pendingCapture: boolean
  error: string
  onSubmit: () => void
}) {
  const complete = requirements.every((requirement) => requirement.complete)
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <p className="text-body text-ink-muted">{complete
        ? 'Completaste los requisitos. Cuando envíes tu perfil, el equipo de ChambeaYA! revisará tu solicitud.'
        : 'Revisa los requisitos pendientes. Puedes ir directamente a la sección correspondiente.'}</p>
      <ul className="grid gap-x-5 gap-y-1 sm:grid-cols-2">
        {requirements.map(({ section, label, complete }) => (
          <li key={label} className="flex items-center gap-2 text-label text-ink">
            {complete ? <Check className="size-5 shrink-0 text-success-700" aria-hidden /> : <CircleDashed className="size-5 shrink-0 text-ink-muted" aria-hidden />}
            {complete ? <span className="py-2"><span className="sr-only">Completado. </span>{label}</span> :
              <a className="min-h-11 content-center rounded-sm py-2 text-primary-800 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-primary-600"
                href={`#${REGISTRATION_SECTIONS[section].id}`}><span className="sr-only">Pendiente. </span>{label}</a>}
          </li>
        ))}
      </ul>
      {error && <Alert>{error}</Alert>}
      {(working || pendingCapture) && <p role="status" className="text-label text-ink-muted">{working
        ? 'Espera a que termine la operación en curso.'
        : 'Confirma o cancela la foto o captura que tienes abierta antes de enviar.'}</p>}
      <Button className="w-full whitespace-normal sm:w-fit" size="lg" leftIcon={Send}
        isLoading={submitting} loadingText="Enviando perfil…" disabled={working || pendingCapture}
        onClick={onSubmit}>Enviar perfil para revisión</Button>
    </div>
  )
}
