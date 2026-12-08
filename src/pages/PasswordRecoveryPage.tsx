import { useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { ROUTES } from '@/config/routes'
import { AccessMfa } from '@/features/auth/components/AccessMfa'
import { AuthCodeForm } from '@/features/auth/components/AuthCodeForm'
import { AuthIdentifierField, AuthMethodSelector } from '@/features/auth/components/AuthIdentifier'
import { AuthPageHeader } from '@/features/auth/components/AuthPageHeader'
import { RecoveredPasswordForm } from '@/features/auth/components/RecoveredPasswordForm'
import { useAccessProof } from '@/features/auth/hooks/useAccessProof'
import { clearPendingCredentialToken, readPendingCredentialToken } from '@/features/auth/utils/credentialCallback'
import { readReturnPath, withReturnPath } from '@/features/auth/utils/redirect'
import { validateAuthIdentifier } from '@/features/auth/validation'
import { useForm } from '@/hooks/useForm'
import { authAccess, type AccessProof } from '@/services/authAccess.service'
import { useAuthChannels } from '@/services/authChannels.service'
import type { AuthMethod } from '@/types/user'
import { maskBolivianMobile } from '@/utils/bolivianPhone'

function RecoveryStep({ proof, replace, from }: { proof: AccessProof; replace: (proof: AccessProof) => void; from?: string }) {
  return <>
    <AuthPageHeader title={proof.needsMfa ? 'Protege el acceso a tu cuenta' : 'Establece una nueva contraseña'}
      backTo={withReturnPath(ROUTES.login, from)} />
    {proof.needsMfa ? <AccessMfa proof={proof} onVerified={replace} /> : <RecoveredPasswordForm proof={proof} from={from} />}
  </>
}

export function PasswordRecoveryPage() {
  const { search } = useLocation()
  const from = readReturnPath(search)
  const { proof, replace } = useAccessProof()
  const { channels, loading, error: availabilityError } = useAuthChannels()
  const inFlight = useRef(false)
  const [method, setMethod] = useState<AuthMethod>(() => new URLSearchParams(search).get('metodo') === 'celular' ? 'phone' : 'email')
  const [sent, setSent] = useState<{ identifier: string; issued: string | null } | null>(null)
  const blocked = method === 'email' ? !channels.email_recovery : !channels.phone_recovery
  const form = useForm({ initialValues: { identifier: '' }, validate: (values) => {
    const error = validateAuthIdentifier(method, values.identifier)
    return error ? { identifier: error } : {}
  }, onSubmit: async ({ identifier }) => {
    if (inFlight.current || blocked) return
    inFlight.current = true
    try { setSent({ identifier, issued: await authAccess.sendRecovery(method, identifier) }) }
    finally { inFlight.current = false }
  } })

  if (proof) return <RecoveryStep proof={proof} replace={replace} from={from} />
  return <>
    <AuthPageHeader title={sent && method === 'phone' ? 'Comprueba tu celular' : 'Recupera tu cuenta'}
      description={sent ? undefined : 'Elige un método de acceso asociado a tu cuenta.'} backTo={withReturnPath(ROUTES.login, from)} />
    {sent ? method === 'phone' ? <div className="space-y-3">
      <p className="text-label text-ink-muted">Si el celular {maskBolivianMobile(sent.identifier)} está asociado a una cuenta, recibirás un código para continuar.</p>
      <AuthCodeForm length={channels.otp_length} resendSeconds={channels.resend_seconds} onBack={() => setSent(null)}
        resendMessage="Si corresponde, recibirás otro código por SMS."
        onResend={async () => { await authAccess.sendRecovery('phone', sent.identifier) }}
        onVerify={async (token) => replace(await authAccess.verifyRecoveryPhone(sent.identifier, token, sent.issued))} />
    </div> : <div className="space-y-3">
      <Alert tone="info">Si existe una cuenta asociada a este correo, recibirás las instrucciones para recuperar tu contraseña.</Alert>
      <Button type="button" variant="outline" onClick={() => setSent(null)}>Usar otro método</Button>
    </div> : <form onSubmit={form.handleSubmit} noValidate className="flex flex-col gap-4">
      <AuthMethodSelector method={method} disabled={form.isSubmitting} onChange={(value) => { setMethod(value); form.setFieldValue('identifier', '') }} />
      {blocked && <Alert tone={availabilityError ? 'error' : 'info'}>{availabilityError?.message ?? (loading ? 'Consultando los métodos disponibles…' : method === 'phone'
        ? 'La recuperación mediante celular todavía no está disponible.' : 'La recuperación por correo todavía no está disponible.')}</Alert>}
      {form.submitError && <Alert>{form.submitError}</Alert>}
      <AuthIdentifierField method={method} id="recovery-identifier" error={form.getError('identifier')} {...form.getInputProps('identifier')} />
      <Button type="submit" size="lg" disabled={blocked} isLoading={form.isSubmitting}>{method === 'phone' ? 'Solicitar código' : 'Solicitar enlace'}</Button>
      <p className="text-caption text-ink-muted">Si perdiste acceso a un método, usa el otro que ya confirmaste en tu cuenta.</p>
    </form>}
  </>
}

export function ResetPasswordPage() {
  const { search } = useLocation()
  const from = readReturnPath(search)
  const { proof, replace } = useAccessProof()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef(false)
  const token = readPendingCredentialToken('recovery')
  if (proof) return <RecoveryStep proof={proof} replace={replace} from={from} />
  return <>
    <AuthPageHeader title="Establece una nueva contraseña" backTo={withReturnPath(ROUTES.recoverPassword, from)} />
    {error && <Alert>{error}</Alert>}
    {token ? <div className="space-y-3">
      <p className="text-label text-ink-muted">Comprueba el enlace de recuperación para continuar.</p>
      <Button type="button" isLoading={busy} onClick={async () => {
        if (inFlight.current) return
        inFlight.current = true
        setBusy(true); setError('')
        try {
          const verified = await authAccess.verifyRecoveryLink(token)
          clearPendingCredentialToken()
          replace(verified)
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'No pudimos comprobar el enlace.') }
        finally { inFlight.current = false; setBusy(false) }
      }}>Comprobar enlace</Button>
    </div> : <div className="space-y-3">
      <Alert tone="info">Abre el enlace más reciente de tu correo o solicita uno nuevo para continuar.</Alert>
      <Link to={withReturnPath(ROUTES.recoverPassword, from)} className="inline-flex min-h-11 items-center font-semibold text-primary-800 underline">Solicitar otro enlace</Link>
    </div>}
  </>
}

export function ConfirmAccessEmailPage() {
  const inFlight = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmed, setConfirmed] = useState<boolean | null>(null)
  const token = readPendingCredentialToken('email')
  return <div className="space-y-4">
    <AuthPageHeader title="Confirma tu correo de acceso" backTo={ROUTES.publicHome} />
    {error && <Alert>{error}</Alert>}
    {!token && confirmed === null && <Alert tone="info">El enlace no está disponible. Puedes solicitar otro desde Seguridad y acceso.</Alert>}
    {confirmed !== null && <Alert tone={confirmed ? 'success' : 'info'}>{confirmed ? 'Tu correo de acceso quedó confirmado.'
      : 'Se procesó este enlace. Si la operación requiere confirmar ambas direcciones, abre también el otro enlace.'}</Alert>}
    {token && confirmed === null ? <Button type="button" isLoading={busy} onClick={async () => {
      if (inFlight.current) return
      inFlight.current = true
      setBusy(true); setError('')
      try {
        setConfirmed(await authAccess.confirmEmailContact(token))
        clearPendingCredentialToken()
      } catch (cause) { setError(cause instanceof Error ? cause.message : 'No pudimos confirmar el cambio.') }
      finally { inFlight.current = false; setBusy(false) }
    }}>Confirmar correo</Button> : <Link to={ROUTES.settings + '#settings-password'}
      className="inline-flex min-h-11 items-center font-semibold text-primary-800 underline">Ir a Seguridad y acceso</Link>}
  </div>
}
