import { useId, useRef, useState } from 'react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Select } from '@/components/ui/Select'
import { authAccess, type AccessProof } from '@/services/authAccess.service'
import { useAuthChannels } from '@/services/authChannels.service'
import { AuthCodeForm } from './AuthCodeForm'

export function AccessMfa({ proof, onVerified }: { proof: AccessProof; onVerified: (proof: AccessProof) => void }) {
  const id = useId()
  const inFlight = useRef(false)
  const [selected, setSelected] = useState(proof.factors[0]?.id ?? '')
  const [challenge, setChallenge] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const { channels } = useAuthChannels()
  const factor = proof.factors.find((entry) => entry.id === selected)

  async function sendSms() { setChallenge(await authAccess.requestMfaSms(proof, selected)) }

  return <div className="space-y-3">
    <h2 className="text-heading">Verificación adicional</h2>
    <p className="text-label text-ink-muted">Confirma un segundo factor que ya esté configurado en tu cuenta.</p>
    {proof.factors.length > 1 && <div className="space-y-1">
      <label className="text-label font-semibold" htmlFor={id}>Segundo factor</label>
      <Select id={id} value={selected} disabled={sending} onChange={(event) => { setSelected(event.target.value); setChallenge(''); setError('') }}>
        {proof.factors.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
      </Select>
    </div>}
    {error && <Alert>{error}</Alert>}
    {factor?.type === 'phone' && !challenge && <Button type="button" variant="outline" isLoading={sending} disabled={!channels.phone} onClick={async () => {
      if (inFlight.current) return
      inFlight.current = true
      setSending(true); setError('')
      try { await sendSms() } catch (cause) { setError(cause instanceof Error ? cause.message : 'No pudimos solicitar el código.') }
      finally { inFlight.current = false; setSending(false) }
    }}>Solicitar código del segundo factor</Button>}
    {factor?.type === 'phone' && !channels.phone && <Alert tone="info">El segundo factor por SMS todavía no está disponible.</Alert>}
    {factor && (factor.type === 'totp' || challenge) && <AuthCodeForm key={selected}
      label={factor.type === 'totp' ? 'Código de tu aplicación de autenticación' : 'Código del segundo factor'}
      length={factor.type === 'totp' ? 6 : channels.otp_length} resendSeconds={channels.resend_seconds}
      onResend={factor.type === 'phone' ? sendSms : undefined}
      onVerify={async (token) => onVerified(await authAccess.verifyMfa(proof, selected, token, challenge || undefined))} />}
  </div>
}
