import { useState } from 'react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { useAsyncData } from '@/hooks/useAsyncData'
import { requireSupabase } from '@/lib/supabase'
import { securityRpc } from '@/services/professionalSecurity.service'
import { normalizeBolivianMobile } from '@/utils/bolivianPhone'

const status = (signal: AbortSignal) => securityRpc<boolean>('phone_verification_enabled', {}, signal)

export function ProfessionalPhoneVerification({ phone, verified, onSaved, beginOperation }: {
  phone: string
  verified: boolean
  onSaved: () => void | Promise<void>
  beginOperation?: () => (() => void) | null
}) {
  const available = useAsyncData(status)
  const [factor, setFactor] = useState<string | null>(null)
  const [challenge, setChallenge] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function run(action: () => Promise<void>) {
    if (busy) return
    const end = beginOperation?.()
    if (end === null) return
    setBusy(true); setError('')
    try { await action() } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo completar la comprobación telefónica.')
    } finally { setBusy(false); end?.() }
  }

  if (verified) return <Alert tone="success">El número registrado está confirmado.</Alert>
  if (available.status === 'error') return <Alert>{available.error.message}</Alert>
  if (!available.data) return <Alert tone="info">Teléfono sin comprobar. La verificación por SMS requiere habilitar el proveedor.</Alert>
  const normalized = normalizeBolivianMobile(phone)

  return <div className="flex flex-col items-start gap-2">
    <h3 className="text-heading">Verificación telefónica</h3>
    <p className="text-label text-ink-muted">El código se envía a tu número registrado después de que lo solicites.</p>
    {error && <Alert>{error}</Alert>}
    <Button size="sm" variant="outline" isLoading={busy} disabled={!normalized} onClick={() => run(async () => {
      if (!normalized) return
      const { mfa } = requireSupabase().auth
      let id = factor
      if (!id) {
        const enrolled = await mfa.enroll({ factorType: 'phone', phone: normalized })
        if (enrolled.error) throw new Error('No se pudo preparar el número. Revisa el proveedor y sus cuotas o intenta más tarde.')
        id = enrolled.data.id
        setFactor(id)
      }
      const response = await mfa.challenge({ factorId: id, channel: 'sms' })
      if (response.error) throw new Error('No se pudo enviar el código. Es posible que debas esperar antes de reenviarlo.')
      setChallenge(response.data.id)
      setCode('')
    })}>{challenge ? 'Solicitar otro código' : 'Enviar código por SMS'}</Button>
    {factor && challenge && <form className="flex flex-col items-start gap-2" onSubmit={(event) => {
      event.preventDefault()
      void run(async () => {
        const result = await requireSupabase().auth.mfa.verify({ factorId: factor, challengeId: challenge, code })
        if (result.error) throw new Error('El código no pudo comprobarse. Puede haber caducado.')
        setCode('')
        await onSaved()
      })
    }}>
      <Input aria-label="Código recibido por SMS" inputMode="numeric" autoComplete="one-time-code" maxLength={10} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
      <Button type="submit" size="sm" isLoading={busy} disabled={code.length < 4}>Verificar teléfono</Button>
    </form>}
  </div>
}
