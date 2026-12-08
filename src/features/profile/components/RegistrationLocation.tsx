import { useState } from 'react'
import { LocateFixed } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Textarea } from '@/components/ui/Textarea'
import { professionalSecurity, type ProfessionalSecurityStatus, type RegistrationLocation as SavedLocation } from '@/services/professionalSecurity.service'
import { isCurrentLocation, LOCATION_MAX_ACCURACY } from '../registrationDraft'

function getPosition() {
  return new Promise<GeolocationPosition>((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('Este dispositivo no puede compartir su ubicación. Puedes solicitar asistencia.')); return }
    navigator.geolocation.getCurrentPosition(resolve, (error) => {
      if (error.code === error.PERMISSION_DENIED) reject(new Error('Habilita el permiso de ubicación en tu navegador y vuelve a intentarlo.'))
      else if (error.code === error.TIMEOUT) reject(new Error('La ubicación tardó demasiado. Acércate a un lugar despejado y vuelve a intentarlo.'))
      else reject(new Error('El dispositivo no pudo obtener tu ubicación. Comprueba la señal y reintenta.'))
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 })
  })
}

type BeginOperation = () => (() => void) | null

export function RegistrationLocation({ status, now, beginOperation, onSaved }: {
  status: ProfessionalSecurityStatus
  now: number
  beginOperation: BeginOperation
  onSaved: (location: SavedLocation) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function capture() {
    const end = beginOperation()
    if (!end) return
    setBusy(true)
    setError('')
    try {
      onSaved(await professionalSecurity.location(await getPosition()))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar la ubicación. Vuelve a intentarlo.')
    } finally {
      setBusy(false)
      end()
    }
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-body text-ink-muted">Por seguridad, necesitamos confirmar tu ubicación actual. Esta información es privada y no se mostrará en tu perfil público.</p>
      {status.location_exception ? <Alert tone="info">El equipo autorizó una excepción de ubicación para tu registro.</Alert>
        : status.location && <Alert tone={isCurrentLocation(status, now) ? 'success' : 'info'}>
            {status.location.accuracy_m > LOCATION_MAX_ACCURACY
              ? `Precisión de ${Math.round(status.location.accuracy_m)} m. Busca un lugar despejado y repite la captura.`
              : isCurrentLocation(status, now)
                ? `Ubicación guardada. Precisión de ${Math.round(status.location.accuracy_m)} m.`
                : 'La ubicación guardada perdió vigencia. Vuelve a capturarla antes de enviar.'}
          </Alert>}
      {error && <Alert>{error}</Alert>}
      <Button variant="secondary" leftIcon={LocateFixed} isLoading={busy} loadingText="Obteniendo ubicación…" onClick={capture}>
        Usar mi ubicación actual
      </Button>
      <p className="text-label text-ink-muted">Después de que tu cuenta sea aprobada, podrás elegir y modificar tu zona de trabajo.</p>
    </div>
  )
}

export function RegistrationAssistance({ requested, beginOperation, onSaved, disabled }: {
  requested: boolean
  beginOperation: BeginOperation
  onSaved: () => void
  disabled: boolean
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function send() {
    const end = beginOperation()
    if (!end) return
    setBusy(true)
    setError('')
    try {
      await professionalSecurity.assistance(reason)
      setReason('')
      onSaved()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo enviar tu solicitud de asistencia.')
    } finally {
      setBusy(false)
      end()
    }
  }

  return (
    <details className="border-t border-border pt-3">
      <summary className="min-h-11 cursor-pointer py-2 text-label font-semibold text-ink">Solicitar asistencia</summary>
      {requested ? <p role="status" className="text-label text-ink-muted">Tu solicitud de asistencia ya se registró.</p> : (
        <div className="flex flex-col items-start gap-3">
          <label htmlFor="registro-asistencia" className="text-label">Describe la dificultad que tienes para completar tu registro.</label>
          <Textarea id="registro-asistencia" value={reason} rows={3} maxLength={500} disabled={disabled} onChange={(event) => setReason(event.target.value)} />
          {error && <Alert>{error}</Alert>}
          <Button variant="outline" disabled={disabled || reason.trim().length < 10} isLoading={busy} onClick={send}>Enviar al equipo</Button>
        </div>
      )}
    </details>
  )
}
