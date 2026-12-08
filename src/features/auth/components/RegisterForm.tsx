import { useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { ArrowRight } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Checkbox } from '@/components/ui/Checkbox'
import { FormField } from '@/components/ui/FormField'
import { Input } from '@/components/ui/Input'
import { PasswordInput } from '@/components/ui/PasswordInput'
import { ROUTES } from '@/config/routes'
import { useForm } from '@/hooks/useForm'
import { useAuthChannels } from '@/services/authChannels.service'
import { authService } from '@/services/auth.service'
import type { AuthMethod } from '@/types/user'
import { maskBolivianMobile } from '@/utils/bolivianPhone'
import { AuthCodeForm } from './AuthCodeForm'
import { AuthIdentifierField, AuthMethodSelector } from './AuthIdentifier'
import { PasswordRequirements } from './PasswordRequirements'
import { useAuth } from '../hooks/useAuth'
import { readReturnPath, resolvePostAuthPath, withReturnPath } from '../utils/redirect'
import { REGISTER_INITIAL_VALUES, validateAuthIdentifier, validateRegister } from '../validation'

const NAMES = [
  { field: 'firstName', label: 'Nombre', autocomplete: 'given-name' },
  { field: 'lastName', label: 'Apellido', autocomplete: 'family-name' },
] as const

export function RegisterForm() {
  const { register, confirmPhoneRegistration } = useAuth()
  const navigate = useNavigate()
  const { search } = useLocation()
  const from = readReturnPath(search)
  const { channels, loading, error } = useAuthChannels()
  const inFlight = useRef(false)
  const [method, setMethod] = useState<AuthMethod>('email')
  const [confirmation, setConfirmation] = useState<{ identifier: string; sent: boolean } | null>(null)
  const blocked = method === 'phone' && !channels.phone
  const form = useForm({ initialValues: REGISTER_INITIAL_VALUES, validate: (values) => validateRegister(values, method),
    onSubmit: async ({ firstName, lastName, identifier, password }) => {
      if (inFlight.current || blocked) return
      inFlight.current = true
      try {
        const result = await register({ firstName, lastName, identifier, method, password, returnPath: from })
        if (result.status === 'confirmation_required') {
          form.setFieldValue('password', ''); form.setFieldValue('confirmPassword', '')
          setConfirmation({ identifier: result.identifier, sent: true })
        } else void navigate(resolvePostAuthPath(result.user, from), { replace: true })
      } finally { inFlight.current = false }
    } })

  if (confirmation && method === 'phone') return <div className="space-y-4">
    <h2 className="text-heading">Verifica tu número de celular</h2>
    <p className="text-label text-ink-muted">{confirmation.sent
      ? 'Si corresponde verificar este registro, recibirás un SMS. Introduce el código de ese mensaje.'
      : 'Introduce el código de registro de este celular. Si ya venció, puedes solicitar otro.'} {maskBolivianMobile(confirmation.identifier)}</p>
    <AuthCodeForm length={channels.otp_length} resendSeconds={confirmation.sent ? channels.resend_seconds : 0}
      resendMessage="Si el registro sigue pendiente, recibirás otro SMS." onBack={() => setConfirmation(null)}
      onResend={() => authService.resendPhoneRegistration(confirmation.identifier)}
      onVerify={async (code) => {
        const user = await confirmPhoneRegistration(confirmation.identifier, code)
        void navigate(resolvePostAuthPath(user, from), { replace: true })
      }} />
    <Link className="inline-flex min-h-11 items-center text-label font-semibold text-primary-800 underline"
      to={{ pathname: ROUTES.login, search: new URLSearchParams(from ? { metodo: 'celular', next: from } : { metodo: 'celular' }).toString() }}>Iniciar sesión con celular</Link>
  </div>

  if (confirmation) return <div className="flex flex-col gap-4">
    <Alert tone="info">Si corresponde confirmar este registro, recibirás un enlace para continuar. Si ya tienes una cuenta, puedes iniciar sesión o recuperar tu contraseña.</Alert>
    <Link to={withReturnPath(ROUTES.login, from)} className="inline-flex min-h-11 items-center text-label font-semibold text-primary-800 underline">Iniciar sesión</Link>
    <Button type="button" variant="outline" onClick={() => setConfirmation(null)}>Volver al registro</Button>
  </div>

  const termsError = form.getError('acceptTerms')
  return <form onSubmit={form.handleSubmit} noValidate className="flex flex-col gap-4">
    <AuthMethodSelector method={method} disabled={form.isSubmitting} onChange={(value) => {
      if (value === method) return
      setMethod(value); form.setFieldValue('identifier', ''); form.setFieldValue('password', ''); form.setFieldValue('confirmPassword', '')
    }} />
    {blocked && <Alert tone={error ? 'error' : 'info'}>{error?.message ?? (loading ? 'Consultando la disponibilidad del registro por celular…' : 'El registro mediante celular todavía no está disponible.')}</Alert>}
    {form.submitError && <Alert>{form.submitError}</Alert>}
    <div className="grid gap-4 sm:grid-cols-2">
      {NAMES.map(({ field, label, autocomplete }) => <FormField key={field} id={'register-' + field} label={label} required error={form.getError(field)}>
        {({ invalid, ...control }) => <Input {...control} {...form.getInputProps(field)} invalid={invalid} autoComplete={autocomplete} maxLength={60} />}
      </FormField>)}
    </div>
    <AuthIdentifierField method={method} id="register-identifier" error={form.getError('identifier')} {...form.getInputProps('identifier')} />
    {method === 'phone' && !blocked && <Button type="button" size="sm" variant="ghost" className="min-h-11 self-start"
      disabled={Boolean(validateAuthIdentifier(method, form.values.identifier)) || form.isSubmitting}
      onClick={() => { form.setFieldValue('password', ''); form.setFieldValue('confirmPassword', ''); setConfirmation({ identifier: form.values.identifier, sent: false }) }}>Ya tengo un código</Button>}
    <FormField id="register-password" label="Contraseña" required error={form.getError('password')}>
      {({ invalid, ...control }) => <PasswordInput {...control} {...form.getInputProps('password')} invalid={invalid} autoComplete="new-password"
        aria-describedby={[control['aria-describedby'], 'register-password-rules'].filter(Boolean).join(' ')} />}
    </FormField>
    <PasswordRequirements id="register-password-rules" password={form.values.password} />
    <FormField id="register-confirm-password" label="Confirmar contraseña" required error={form.getError('confirmPassword')}>
      {({ invalid, ...control }) => <PasswordInput {...control} {...form.getInputProps('confirmPassword')} invalid={invalid} autoComplete="new-password" />}
    </FormField>
    <div className="space-y-1">
      <Checkbox id="register-terms" name="acceptTerms" checked={form.values.acceptTerms} onChange={form.handleChange} onBlur={form.handleBlur}
        invalid={Boolean(termsError)} aria-describedby={termsError ? 'register-terms-error' : undefined}
        label={<>Acepto los <strong>Términos y condiciones</strong> y la <strong>Política de privacidad</strong> de ChambeaYA!.</>} />
      {termsError && <p id="register-terms-error" className="pl-8 text-caption text-danger-700">{termsError}</p>}
    </div>
    <Button type="submit" size="lg" fullWidth isLoading={form.isSubmitting} disabled={blocked} loadingText="Creando cuenta…" rightIcon={ArrowRight}>Crear cuenta</Button>
    <p className="text-center text-label text-ink-muted">¿Ya tienes una cuenta?{' '}
      <Link to={withReturnPath(ROUTES.login, from)} className="inline-flex min-h-11 items-center font-semibold text-primary-800 underline">Iniciar sesión</Link>
    </p>
  </form>
}
