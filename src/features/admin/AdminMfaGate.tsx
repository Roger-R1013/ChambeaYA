import { useState, type ReactNode } from 'react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Input'
import { LoadingState } from '@/components/ui/LoadingState'
import { useAsyncData } from '@/hooks/useAsyncData'
import { requireSupabase } from '@/lib/supabase'
import { securityRpc } from '@/services/professionalSecurity.service'

const loadAssurance = (signal: AbortSignal) => securityRpc<boolean>('admin_has_aal2', {}, signal)

export function AdminMfaGate({ children }: { children: ReactNode }) {
  const [refresh, setRefresh] = useState(0)
  const status = useAsyncData(loadAssurance, { refreshKey: refresh })
  if (status.status === 'loading') return <LoadingState label="Comprobando segundo factor…" />
  if (status.status === 'error') return <Alert>{status.error.message}</Alert>
  return status.data ? children : <AdminTotp onVerified={() => setRefresh((value) => value + 1)} />
}

function AdminTotp({ onVerified }: { onVerified: () => void }) {
  const [factor, setFactor] = useState<{ id: string; qr?: string; secret?: string } | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function prepare() {
    const { mfa } = requireSupabase().auth
    const { data, error } = await mfa.listFactors()
    if (error) throw new Error('No se pudieron consultar los factores de autenticación.')
    const previous = data.totp.find((item) => item.status === 'verified')
    if (previous) { setFactor({ id: previous.id }); return }
    const enrolled = await mfa.enroll({ factorType: 'totp' })
    if (enrolled.error) throw new Error('No se pudo preparar el autenticador. Confirma que TOTP esté habilitado en Supabase Auth.')
    setFactor({ id: enrolled.data.id, qr: enrolled.data.totp.qr_code, secret: enrolled.data.totp.secret })
  }

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try { await action() } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo completar el segundo factor.')
    } finally { setBusy(false) }
  }

  return (
    <Card padding="lg" className="mx-auto flex w-full max-w-lg flex-col gap-4">
      <h2 className="text-heading text-ink">Segundo factor administrativo</h2>
      <p className="text-label text-ink-muted">Usa una aplicación de autenticación TOTP para abrir expedientes y registrar decisiones.</p>
      {error && <Alert>{error}</Alert>}
      {!factor ? <Button className="self-start" isLoading={busy} onClick={() => run(prepare)}>Preparar autenticador</Button> : (
        <form className="flex flex-col gap-3" onSubmit={(event) => {
          event.preventDefault()
          void run(async () => {
            const { error } = await requireSupabase().auth.mfa.challengeAndVerify({ factorId: factor.id, code })
            if (error) throw new Error('El código no pudo validarse. Comprueba el autenticador y vuelve a intentarlo.')
            setCode('')
            onVerified()
          })
        }}>
          {factor.qr?.startsWith('data:image/svg+xml') && <img src={factor.qr} width={176} height={176} alt="Código QR del autenticador" />}
          {factor.secret && <details><summary className="cursor-pointer text-label">Introducir clave manualmente</summary><code className="wrap-anywhere text-caption">{factor.secret}</code></details>}
          <label htmlFor="security-totp" className="text-label font-semibold">Código del autenticador</label>
          <Input id="security-totp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} />
          <Button type="submit" className="self-start" isLoading={busy} disabled={code.length !== 6}>Confirmar segundo factor</Button>
        </form>
      )}
      <p className="text-caption text-ink-muted">Si pierdes el autenticador, solicita recuperación al titular del proyecto por el canal administrativo.</p>
    </Card>
  )
}
