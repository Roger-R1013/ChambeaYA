import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { buttonStyles } from '@/components/ui/button.styles'
import { FormField } from '@/components/ui/FormField'
import { PasswordInput } from '@/components/ui/PasswordInput'
import { ROUTES } from '@/config/routes'
import { useForm } from '@/hooks/useForm'
import { authAccess, type AccessProof } from '@/services/authAccess.service'
import { isStrongPassword } from '@/utils/validators'
import { withReturnPath } from '../utils/redirect'
import { PasswordRequirements } from './PasswordRequirements'

export function RecoveredPasswordForm({ proof, from }: { proof: AccessProof; from?: string }) {
  const inFlight = useRef(false)
  const [saved, setSaved] = useState(false)
  const [revoked, setRevoked] = useState<boolean | null>(null)
  const [revoking, setRevoking] = useState(false)

  async function revoke() {
    setRevoking(true)
    try { setRevoked(await authAccess.endRecoveredSessions(proof)) }
    catch { setRevoked(false) }
    finally { setRevoking(false) }
  }

  const form = useForm({ initialValues: { password: '', confirmation: '' },
    validate: ({ password, confirmation }) => ({
      ...(!isStrongPassword(password) ? { password: 'La contraseña no cumple los requisitos.' } : {}),
      ...(!confirmation || confirmation !== password ? { confirmation: 'Confirma la misma contraseña.' } : {}),
    }),
    onSubmit: async ({ password }) => {
      if (inFlight.current) return
      inFlight.current = true
      try {
        await authAccess.saveRecoveredPassword(proof, password)
        form.setFieldValue('password', ''); form.setFieldValue('confirmation', '')
        setSaved(true)
        await revoke()
      } finally { inFlight.current = false }
    } })

  if (saved) return <div className="flex flex-col gap-3">
    <Alert tone="success">Tu contraseña fue actualizada correctamente.</Alert>
    {revoked === false && <><Alert tone="info">No pudimos confirmar el cierre de las sesiones anteriores. Puedes reintentar.</Alert>
      <Button type="button" variant="outline" isLoading={revoking} onClick={revoke}>Reintentar cierre de sesiones</Button></>}
    <Link to={withReturnPath(ROUTES.login, from)} className={buttonStyles({ size: 'lg', className: 'w-full' })}>Volver al acceso</Link>
  </div>

  return <form onSubmit={form.handleSubmit} noValidate className="flex flex-col gap-4">
    {form.submitError && <Alert>{form.submitError}</Alert>}
    <FormField id="recovery-password" label="Nueva contraseña" required error={form.getError('password')}>
      {({ invalid, ...control }) => <PasswordInput {...control} {...form.getInputProps('password')} invalid={invalid} autoComplete="new-password"
        aria-describedby={[control['aria-describedby'], 'recovery-password-rules'].filter(Boolean).join(' ')} />}
    </FormField>
    <PasswordRequirements id="recovery-password-rules" password={form.values.password} />
    <FormField id="recovery-confirmation" label="Confirmar nueva contraseña" required error={form.getError('confirmation')}>
      {({ invalid, ...control }) => <PasswordInput {...control} {...form.getInputProps('confirmation')} invalid={invalid} autoComplete="new-password" />}
    </FormField>
    <Button type="submit" size="lg" isLoading={form.isSubmitting}>Guardar nueva contraseña</Button>
  </form>
}
