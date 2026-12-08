import { useCallback, useRef, useState } from 'react'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { LoadingState } from '@/components/ui/LoadingState'
import { PasswordInput } from '@/components/ui/PasswordInput'
import { AccessMfa } from '@/features/auth/components/AccessMfa'
import { AuthCodeForm } from '@/features/auth/components/AuthCodeForm'
import { AuthIdentifierField } from '@/features/auth/components/AuthIdentifier'
import { useAccessProof } from '@/features/auth/hooks/useAccessProof'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { validateAuthIdentifier } from '@/features/auth/validation'
import { useAsyncData } from '@/hooks/useAsyncData'
import { useForm } from '@/hooks/useForm'
import { authAccess } from '@/services/authAccess.service'
import { useAuthChannels } from '@/services/authChannels.service'
import { authService } from '@/services/auth.service'
import type { AuthMethod } from '@/types/user'
import { maskBolivianMobile } from '@/utils/bolivianPhone'

type Action = { kind: 'edit'; method: AuthMethod; identifier?: string } | { kind: 'code'; phone: string }

function Status({ present, confirmed }: { present: boolean; confirmed: boolean }) {
  return <Badge tone={confirmed ? 'success' : present ? 'warning' : 'neutral'}>
    {confirmed ? 'Verificado' : present ? 'Pendiente de verificación' : 'Sin configurar'}
  </Badge>
}

function AuthorizeChange({ method, initial, onSubmit }: {
  method: AuthMethod; initial?: string; onSubmit: (identifier: string, password: string) => Promise<void>
}) {
  const inFlight = useRef(false)
  const form = useForm({ initialValues: { identifier: initial ?? '', password: '' }, validate: (values) => {
    const error = validateAuthIdentifier(method, values.identifier)
    return { ...(error ? { identifier: error } : {}), ...(!values.password ? { password: 'Ingresa tu contraseña actual.' } : {}) }
  }, onSubmit: async ({ identifier, password }) => {
    if (inFlight.current) return
    inFlight.current = true
    try { await onSubmit(identifier, password); form.setFieldValue('password', '') }
    finally { inFlight.current = false }
  } })

  return <form onSubmit={form.handleSubmit} noValidate className="flex max-w-md flex-col gap-3">
    <h4 className="text-label font-semibold">{method === 'phone' ? 'Asociar celular' : 'Asociar correo electrónico'}</h4>
    <p className="text-label text-ink-muted">Confirma tu contraseña para proteger el cambio de método de acceso.</p>
    {form.submitError && <Alert>{form.submitError}</Alert>}
    <AuthIdentifierField id="access-change-identifier" method={method} error={form.getError('identifier')} {...form.getInputProps('identifier')} />
    <FormField id="access-current-password" label="Contraseña actual" error={form.getError('password')} required>
      {({ invalid, ...control }) => <PasswordInput {...control} {...form.getInputProps('password')} invalid={invalid} autoComplete="current-password" />}
    </FormField>
    <Button type="submit" isLoading={form.isSubmitting} className="self-start">Comprobar contraseña</Button>
  </form>
}

export function AccessSettings({ userId }: { userId: string }) {
  const { refreshProfile } = useAuth()
  const { channels } = useAuthChannels()
  const { proof, replace } = useAccessProof()
  const inFlight = useRef(false)
  const [revision, setRevision] = useState(0)
  const [action, setAction] = useState<Action | null>(null)
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const load = useCallback(() => authAccess.getMethods(userId), [userId])
  const methods = useAsyncData(load, { refreshKey: revision })
  const reload = () => setRevision((value) => value + 1)
  const change = (next: Action | null) => { replace(null); setAction(next); setTarget(''); setError(''); setNotice('') }
  const data = methods.data

  return <div className="space-y-4 border-b border-border pb-4">
    <p className="text-label text-ink-muted">Los métodos de acceso se comprueban por separado del número de contacto de tu perfil y del registro profesional.</p>
    {methods.status === 'loading' && <LoadingState label="Consultando tus métodos de acceso…" />}
    {methods.status === 'error' && <div className="space-y-2"><Alert>{methods.error.message}</Alert><Button type="button" variant="outline" onClick={reload}>Reintentar</Button></div>}
    {notice && <Alert tone="info">{notice}</Alert>}
    {error && <Alert>{error}</Alert>}
    {data && <dl className="grid gap-3 sm:grid-cols-2">
      <div className="min-w-0 space-y-2 rounded-md border border-border p-3">
        <dt className="text-label font-semibold">Celular de acceso</dt>
        <dd className="space-y-2">
          <p className="text-label text-ink-muted">{data.phone ? maskBolivianMobile(data.phone) : 'Sin celular asociado'}</p>
          <Status present={Boolean(data.phone)} confirmed={data.phoneConfirmed} />
          {data.phonePending && <p className="text-caption text-ink-muted">Cambio pendiente de verificación.</p>}
          {channels.phone ? <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={Boolean(action)} onClick={() => change({ kind: 'edit', method: 'phone' })}>{data.phone ? 'Cambiar celular' : 'Agregar celular'}</Button>
            {data.phonePending && <Button variant="ghost" size="sm" disabled={Boolean(action)} onClick={() => {
              if (data.phonePending) change({ kind: 'code', phone: data.phonePending })
            }}>Verificar cambio</Button>}
          </div> : <p className="text-caption text-ink-muted">Los cambios mediante SMS todavía no están disponibles.</p>}
        </dd>
      </div>
      <div className="min-w-0 space-y-2 rounded-md border border-border p-3">
        <dt className="text-label font-semibold">Correo de acceso</dt>
        <dd className="space-y-2">
          <p className="wrap-anywhere text-label text-ink-muted">{data.email ?? 'Sin correo asociado'}</p>
          <Status present={Boolean(data.email)} confirmed={data.emailConfirmed} />
          {data.emailPending && <p className="text-caption text-ink-muted">Cambio pendiente. Revisa los enlaces de confirmación.</p>}
          {channels.email_change ? <Button variant="outline" size="sm" disabled={Boolean(action) || busy} onClick={() => change({ kind: 'edit', method: 'email' })}>
            {data.email ? 'Cambiar correo' : 'Agregar correo'}
          </Button> : <p className="text-caption text-ink-muted">Los cambios de correo todavía no están disponibles.</p>}
          {channels.email_change && data.email && !data.emailConfirmed && <Button type="button" size="sm" variant="ghost"
            disabled={Boolean(action)} isLoading={busy} onClick={async () => {
              if (!data.email || inFlight.current) return
              inFlight.current = true
              setBusy(true); setError(''); setNotice('')
              try { await authService.resendConfirmation(data.email); setNotice('Si el correo sigue pendiente, recibirás un enlace para verificarlo.') }
              catch (cause) { setError(cause instanceof Error ? cause.message : 'No pudimos solicitar la confirmación.') }
              finally { inFlight.current = false; setBusy(false) }
            }}>Verificar correo</Button>}
        </dd>
      </div>
    </dl>}
    {action?.kind === 'edit' && <div className="space-y-3 rounded-md border border-border p-3">
      {!proof ? <AuthorizeChange key={action.method} method={action.method} initial={action.identifier} onSubmit={async (identifier, password) => {
        const next = await authAccess.beginContactProof(userId, password)
        setTarget(identifier); replace(next)
      }} /> : proof.needsMfa ? <AccessMfa proof={proof} onVerified={replace} /> : <div className="space-y-2">
        <p className="text-label text-ink-muted">{action.method === 'phone' ? 'Confirma para solicitar un código al nuevo celular.'
          : 'Confirma para solicitar el enlace. Si ya tienes correo, se debe confirmar desde ambas direcciones.'}</p>
        <Button type="button" isLoading={busy} onClick={async () => {
          if (inFlight.current) return
          inFlight.current = true
          setBusy(true); setError('')
          try {
            const identifier = await authAccess.beginContactChange(proof, action.method, target)
            const next: Action | null = action.method === 'phone' ? { kind: 'code', phone: identifier } : null
            change(next)
            setNotice(next ? 'Se solicitó un código para comprobar el nuevo celular.' : 'Se solicitaron las confirmaciones del cambio. Revisa tu correo.')
            reload()
          } catch (cause) { setError(cause instanceof Error ? cause.message : 'No se pudo solicitar el cambio.') }
          finally { inFlight.current = false; setBusy(false) }
        }}>Solicitar confirmación</Button>
      </div>}
      <Button type="button" variant="ghost" disabled={busy} onClick={() => change(null)}>Cancelar cambio</Button>
    </div>}
    {action?.kind === 'code' && <div className="space-y-3 rounded-md border border-border p-3">
      <p className="text-label text-ink-muted">Confirma el código del celular {maskBolivianMobile(action.phone)}.</p>
      <AuthCodeForm length={channels.otp_length} resendSeconds={channels.resend_seconds}
        onVerify={async (token) => {
          await authAccess.verifyContactPhone(userId, action.phone, token)
          change(null); setNotice('Tu celular de acceso quedó verificado.'); reload()
          void refreshProfile().catch(() => undefined)
        }} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => change({ kind: 'edit', method: 'phone', identifier: action.phone })}>Solicitar otro código</Button>
        <Button type="button" variant="ghost" onClick={() => change(null)}>Más tarde</Button>
      </div>
    </div>}
    <Button type="button" variant="ghost" size="sm" disabled={methods.status === 'loading' || busy} onClick={reload}>Actualizar estado de verificación</Button>
  </div>
}
