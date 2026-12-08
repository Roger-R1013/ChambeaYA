import { useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { LogIn } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Checkbox } from '@/components/ui/Checkbox'
import { FormField } from '@/components/ui/FormField'
import { PasswordInput } from '@/components/ui/PasswordInput'
import { ROUTES } from '@/config/routes'
import { useForm } from '@/hooks/useForm'
import { useAuthChannels } from '@/services/authChannels.service'
import type { AuthMethod } from '@/types/user'
import { AuthIdentifierField, AuthMethodSelector } from './AuthIdentifier'
import { useAuth } from '../hooks/useAuth'
import { readReturnPath, resolvePostAuthPath, withReturnPath } from '../utils/redirect'
import { LOGIN_INITIAL_VALUES, validateLogin } from '../validation'

export function LoginForm() {
  const { search } = useLocation()
  const [method, setMethod] = useState<AuthMethod>(() => new URLSearchParams(search).get('metodo') === 'celular' ? 'phone' : 'email')
  return <LoginFields key={method} method={method} onMethod={setMethod} from={readReturnPath(search)} />
}

function LoginFields({ method, onMethod, from }: { method: AuthMethod; onMethod: (method: AuthMethod) => void; from?: string }) {
  const { login } = useAuth()
  const navigate = useNavigate()
  const inFlight = useRef(false)
  const { channels, loading, error } = useAuthChannels()
  const blocked = method === 'phone' && !channels.phone
  const recovery = new URLSearchParams()
  if (from) recovery.set('next', from)
  if (method === 'phone') recovery.set('metodo', 'celular')
  const form = useForm({ initialValues: LOGIN_INITIAL_VALUES, validate: (values) => validateLogin(values, method),
    onSubmit: async (values) => {
      if (inFlight.current || blocked) return
      inFlight.current = true
      try {
        const user = await login({ ...values, method })
        void navigate(resolvePostAuthPath(user, from), { replace: true })
      } finally { inFlight.current = false }
    } })

  return <form onSubmit={form.handleSubmit} noValidate className="flex flex-col gap-4">
    <AuthMethodSelector method={method} disabled={form.isSubmitting} onChange={onMethod} />
    {blocked && <Alert tone={error ? 'error' : 'info'}>{error?.message ?? (loading ? 'Consultando la disponibilidad del acceso por celular…' : 'El acceso mediante celular todavía no está disponible.')}</Alert>}
    {form.submitError && <Alert>{form.submitError}</Alert>}
    <AuthIdentifierField method={method} id="login-identifier" error={form.getError('identifier')} autoComplete="username" {...form.getInputProps('identifier')} />
    <FormField id="login-password" label="Contraseña" required error={form.getError('password')}>
      {({ invalid, ...control }) => <PasswordInput {...control} {...form.getInputProps('password')} invalid={invalid} autoComplete="current-password" />}
    </FormField>
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <Checkbox id="login-remember" name="rememberMe" checked={form.values.rememberMe} onChange={form.handleChange} label="Recordar sesión" />
      <Link to={{ pathname: ROUTES.recoverPassword, search: recovery.toString() }} className="inline-flex min-h-11 items-center text-label font-semibold text-primary-800 underline">¿Olvidaste tu contraseña?</Link>
    </div>
    <Button type="submit" size="lg" fullWidth isLoading={form.isSubmitting} disabled={blocked} loadingText="Ingresando…" rightIcon={LogIn}>Iniciar sesión</Button>
    <p className="text-center text-label text-ink-muted">¿Todavía no tienes una cuenta?{' '}
      <Link to={withReturnPath(ROUTES.register, from)} className="inline-flex min-h-11 items-center font-semibold text-primary-800 underline">Regístrate</Link>
    </p>
  </form>
}
