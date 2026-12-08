import { useEffect, useId, useRef, useState } from 'react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { Input } from '@/components/ui/Input'

export function AuthCodeForm({ length, resendSeconds, onVerify, onResend, onBack, resendMessage, label = 'Código recibido' }: {
  length: number; resendSeconds: number; onVerify: (code: string) => Promise<void>; onResend?: () => Promise<void>; onBack?: () => void
  resendMessage?: string; label?: string
}) {
  const id = useId()
  const inFlight = useRef(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState<'verify' | 'resend' | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [availableAt, setAvailableAt] = useState(() => Date.now() + resendSeconds * 1000)
  const [now, setNow] = useState(() => Date.now())
  const remaining = Math.max(0, Math.ceil((availableAt - now) / 1000))
  const counting = Boolean(onResend && remaining)

  useEffect(() => {
    if (!counting) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [counting])

  async function run(kind: 'verify' | 'resend') {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(kind); setError(''); setNotice('')
    try {
      if (kind === 'verify') await onVerify(code)
      else if (onResend) {
        await onResend()
        const time = Date.now()
        setAvailableAt(time + resendSeconds * 1000); setNow(time)
        setCode(''); setNotice(resendMessage ?? 'Se solicitó otro código.')
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos completar la verificación. Inténtalo de nuevo.')
    } finally { inFlight.current = false; setBusy(null) }
  }

  return <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); if (code.length === length) void run('verify') }}>
    {error && <Alert>{error}</Alert>}
    {notice && <Alert tone="info">{notice}</Alert>}
    <FormField id={id} label={label} hint={`Introduce los ${length} dígitos del código.`} required>
      {(control) => <Input {...control} autoComplete="one-time-code" inputMode="numeric" value={code} disabled={Boolean(busy)}
        onChange={(event) => setCode(event.target.value.replace(/[^0-9]/g, '').slice(0, length))} />}
    </FormField>
    <Button type="submit" disabled={code.length !== length || Boolean(busy)} isLoading={busy === 'verify'}>Verificar código</Button>
    {onResend && <Button type="button" variant="outline" disabled={remaining > 0 || Boolean(busy)} isLoading={busy === 'resend'} onClick={() => run('resend')}>
      {remaining ? `Solicitar otro código en ${remaining} s` : 'Solicitar otro código'}
    </Button>}
    {onBack && <Button type="button" variant="ghost" className="min-h-11" disabled={Boolean(busy)} onClick={onBack}>Volver y corregir el número</Button>}
  </form>
}
