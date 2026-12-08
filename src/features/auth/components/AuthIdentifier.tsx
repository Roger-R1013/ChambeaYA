import type { ComponentProps } from 'react'
import { Mail, Smartphone } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { Input } from '@/components/ui/Input'
import type { AuthMethod } from '@/types/user'
import { BOLIVIAN_DIAL_CODE } from '@/utils/bolivianPhone'

export function AuthMethodSelector({ method, onChange, disabled }: { method: AuthMethod; onChange: (method: AuthMethod) => void; disabled?: boolean }) {
  return <div className="grid grid-cols-2 gap-2" role="group" aria-label="Método de acceso">
    <Button type="button" variant={method === 'phone' ? 'primary' : 'outline'} aria-pressed={method === 'phone'}
      leftIcon={Smartphone} className="min-h-12 px-2" disabled={disabled} onClick={() => onChange('phone')}>Celular</Button>
    <Button type="button" variant={method === 'email' ? 'primary' : 'outline'} aria-pressed={method === 'email'}
      leftIcon={Mail} className="min-h-12 px-2" disabled={disabled} onClick={() => onChange('email')}>Correo</Button>
  </div>
}

export function AuthIdentifierField({ method, id, error, autoComplete, ...input }: Omit<ComponentProps<typeof Input>, 'leftIcon' | 'type' | 'inputMode'> & {
  id: string; method: AuthMethod; error?: string
}) {
  const phone = method === 'phone'
  return <FormField id={id} label={phone ? 'Número de celular' : 'Correo electrónico'} error={error} required
    hint={phone ? 'Bolivia (+591). Escribe los 8 dígitos de tu celular.' : undefined}>
    {({ invalid, ...control }) => <div className="flex min-w-0 items-stretch gap-2">
      {phone && <span aria-hidden className="inline-flex min-h-12 shrink-0 items-center rounded-md border border-border bg-surface-muted px-3 font-semibold text-ink">{BOLIVIAN_DIAL_CODE}</span>}
      <Input {...control} {...input} invalid={invalid} type={phone ? 'tel' : 'email'} inputMode={phone ? 'tel' : 'email'}
        autoComplete={autoComplete ?? (phone ? 'tel-national' : 'email')} maxLength={phone ? 35 : 254} leftIcon={phone ? undefined : Mail} />
    </div>}
  </FormField>
}
