import { useId, useRef, useState } from 'react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Checkbox } from '@/components/ui/Checkbox'
import { Textarea } from '@/components/ui/Textarea'
import { buildDecisionMessage, getDecisionTemplate, type DecisionAction } from './decisionTemplates'

export interface DecisionDetails {
  id: string
  message: string | null
  note: string | null
  reasons: string[]
  other: string | null
}

export function DecisionForm({ action, label, disabled, onDone, onCancel, submit }: {
  action: DecisionAction; label: string; disabled?: boolean; onDone: () => void; onCancel?: () => void
  submit: (details: DecisionDetails) => Promise<void>
}) {
  const id = useId()
  const template = getDecisionTemplate(action)
  const [reasons, setReasons] = useState<string[]>([])
  const [other, setOther] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const busy = useRef(false)
  const eventId = useRef<string | null>(null)
  const generated = buildDecisionMessage(action, reasons, other)
  const shown = message ?? generated
  const hasOther = reasons.includes('other')
  const valid = (!template.message || shown.trim().length >= 5 && shown.length <= 1500) &&
    (!template.internal || note.trim().length >= 15 && !note.includes('[…]')) && (!template.groups || reasons.length > 0) &&
    (!hasOther || other.trim().length >= 15)

  return <form className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" onSubmit={async (event) => {
    event.preventDefault()
    if (busy.current || disabled || !valid) return
    if (!confirm) { setConfirm(true); return }
    busy.current = true
    setPending(true)
    setError('')
    eventId.current ??= crypto.randomUUID()
    try {
      await submit({ id: eventId.current, message: template.message ? shown.trim() : null, note: note.trim() || null,
        reasons, other: hasOther ? other.trim() : null })
      setConfirm(false)
      onDone()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo registrar la decisión.')
    } finally { busy.current = false; setPending(false) }
  }}>
    {error && <Alert>{error}</Alert>}
    <fieldset disabled={confirm || pending} className="min-w-0 space-y-3">
      {template.groups?.map(([group, options]) => <fieldset key={group} className="space-y-1">
        <legend className="text-label font-semibold">{group}</legend>
        {options.map(([reason, title]) => <Checkbox key={reason} label={title} checked={reasons.includes(reason)}
          onChange={(event) => setReasons(event.target.checked ? (template.multiple ? [...reasons, reason] : [reason]) : reasons.filter((item) => item !== reason))} />)}
      </fieldset>)}
      {template.multiple && <p className="text-caption text-ink-muted" aria-live="polite">Motivos seleccionados · {reasons.length}</p>}
      {hasOther && <label htmlFor={`${id}-other`} className="block text-label font-semibold">Explicación de otro motivo
        <Textarea id={`${id}-other`} rows={2} maxLength={350} value={other} onChange={(event) => setOther(event.target.value)} />
        <span className="text-caption font-normal text-ink-muted">{template.includeOther ? 'Se incluirá en el mensaje sugerido.' : 'Solo se registrará en el historial administrativo.'}</span>
      </label>}
      {template.message && <div className="space-y-2">
        <label htmlFor={`${id}-message`} className="text-label font-semibold">Mensaje para el usuario</label>
        <Textarea id={`${id}-message`} rows={4} maxLength={1500} value={shown} onChange={(event) => setMessage(event.target.value)} />
        {shown.length > 1500 && <Alert>Acorta el mensaje a un máximo de 1.500 caracteres.</Alert>}
        <Button type="button" size="sm" variant="outline" disabled={message === null} onClick={() => setMessage(null)}>Restablecer mensaje sugerido</Button>
        {message !== null && <p className="text-caption text-ink-muted">Se conservará tu texto al cambiar los motivos.</p>}
        {confirm && <p className="whitespace-pre-wrap wrap-anywhere text-label" aria-label="Vista previa para el usuario">{shown}</p>}
      </div>}
      <label htmlFor={`${id}-note`} className="block text-label font-semibold">
        Motivo interno {template.internal ? '(obligatorio)' : '(opcional)'}
        <Textarea id={`${id}-note`} rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
        <span className="text-caption font-normal text-ink-muted">Visible para administradores autorizados.</span>
      </label>
      {template.internalPrompt && <Button type="button" size="sm" variant="outline" disabled={Boolean(note.trim())}
        onClick={() => setNote(template.internalPrompt ?? '')}>Usar plantilla interna</Button>}
      {template.internal && <p className="text-caption text-ink-muted">Describe los hechos y las comprobaciones que respaldan la decisión (al menos 15 caracteres).</p>}
    </fieldset>
    {confirm && <Alert tone="info">Confirma «{label}» con los datos mostrados. La decisión quedará registrada con tu cuenta.</Alert>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" size="sm" disabled={disabled || !valid} isLoading={pending}>{confirm ? `Confirmar · ${label}` : 'Revisar decisión'}</Button>
      {(confirm || onCancel) && <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => {
        eventId.current = null
        if (confirm) setConfirm(false)
        else onCancel?.()
      }}>{confirm ? 'Volver a editar' : 'Cancelar'}</Button>}
    </div>
  </form>
}
