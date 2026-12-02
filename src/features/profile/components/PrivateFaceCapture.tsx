import { useEffect, useRef, useState } from 'react'
import { Camera, RotateCcw } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Checkbox } from '@/components/ui/Checkbox'
import { useIdentityDocuments } from '@/features/profile/hooks/useVerificationData'
import { professionalSecurity } from '@/services/professionalSecurity.service'
import { verificationService } from '@/services/verification.service'

function stop(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop())
}

function cameraError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') return 'Permite el uso de la cámara desde la configuración del navegador o solicita asistencia.'
    if (error.name === 'NotFoundError') return 'No encontramos una cámara en el dispositivo.'
    if (error.name === 'NotReadableError') return 'La cámara no está disponible. Cierra otras aplicaciones que puedan estar usándola.'
  }
  return error instanceof Error ? error.message : 'No se pudo usar la cámara.'
}

export function PrivateFaceCapture({ userId, recorded, onSaved }: { userId: string; recorded: boolean; onSaved: () => void }) {
  const documents = useIdentityDocuments(userId)
  const [consent, setConsent] = useState(false)
  const [mode, setMode] = useState<'idle' | 'starting' | 'camera' | 'preview' | 'saving'>('idle')
  const [preview, setPreview] = useState<{ blob: Blob; url: string } | null>(null)
  const [error, setError] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const generation = useRef(0)

  useEffect(() => {
    function closeOnHide() {
      if (!document.hidden) return
      generation.current += 1
      stop(stream.current)
      stream.current = null
      setMode((current) => current === 'camera' || current === 'starting' ? 'idle' : current)
    }
    document.addEventListener('visibilitychange', closeOnHide)
    return () => {
      document.removeEventListener('visibilitychange', closeOnHide)
      generation.current += 1
      stop(stream.current)
      stream.current = null
    }
  }, [])

  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview.url)
  }, [preview])

  async function start() {
    if (!consent) return
    setError('')
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Este navegador necesita una conexión segura y una cámara compatible. Puedes solicitar asistencia.')
      return
    }
    const current = ++generation.current
    setMode('starting')
    setPreview(null)
    try {
      await professionalSecurity.notice()
      if (current !== generation.current) return
      const media = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'user' } } })
      if (current !== generation.current) { stop(media); return }
      stream.current = media
      if (video.current) {
        video.current.srcObject = media
        await video.current.play()
      }
      if (current === generation.current) setMode('camera')
    } catch (cause) {
      if (current !== generation.current) return
      stop(stream.current)
      stream.current = null
      setMode('idle')
      setError(cameraError(cause))
    }
  }

  function cancel() {
    generation.current += 1
    stop(stream.current)
    stream.current = null
    if (video.current) video.current.srcObject = null
    setPreview(null)
    setMode('idle')
  }

  function capture() {
    const frame = video.current
    if (!frame?.videoWidth || !frame.videoHeight) { setError('Espera a que la imagen de la cámara esté lista.'); return }
    const current = generation.current
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 1280 / Math.max(frame.videoWidth, frame.videoHeight))
    canvas.width = Math.round(frame.videoWidth * scale)
    canvas.height = Math.round(frame.videoHeight * scale)
    const context = canvas.getContext('2d')
    if (!context) { setError('El navegador no pudo preparar la imagen.'); return }
    context.drawImage(frame, 0, 0, canvas.width, canvas.height)
    canvas.toBlob((blob) => {
      if (current !== generation.current) return
      if (!blob) { setError('No se pudo preparar la captura. Inténtalo de nuevo.'); return }
      stop(stream.current)
      stream.current = null
      frame.srcObject = null
      setPreview({ blob, url: URL.createObjectURL(blob) })
      setMode('preview')
      setError('')
    }, 'image/jpeg', 0.9)
  }

  async function save() {
    if (!preview) return
    setMode('saving')
    setError('')
    try {
      const file = new File([preview.blob], 'capture.jpg', { type: 'image/jpeg' })
      const previous = documents.data?.find((item) => item.kind === 'selfie')
      await verificationService.uploadIdentityDocument(userId, 'selfie', file, previous)
      setPreview(null)
      setMode('idle')
      onSaved()
    } catch (cause) {
      documents.reload()
      setMode('preview')
      setError(cameraError(cause))
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-heading text-ink">Tu privacidad es importante</h3>
      <p className="text-label text-ink-muted">Guardaremos una imagen facial privada para revisar tu identidad. Queda accesible para personal autorizado y se conserva conforme a la política de revisión documental. Puedes solicitar revisión o eliminación mediante la opción de asistencia. Si se incorpora un proveedor especializado, se informará antes de compartir datos.</p>
      <p className="text-label text-ink-muted">Tu foto pública se elige por separado. El equipo comparará visualmente tu captura y tu carnet. La prueba de vida y la comparación biométrica están pendientes de integración.</p>
      {recorded && <Alert tone="success">Captura privada presentada para revisión manual.</Alert>}
      {error && <Alert>{error}</Alert>}
      <Checkbox label="Acepto el uso descrito antes de abrir la cámara." checked={consent} onChange={(event) => setConsent(event.target.checked)} />
      <div className={mode === 'camera' || mode === 'starting' ? 'relative mx-auto w-full max-w-sm overflow-hidden rounded-lg bg-navy' : 'hidden'}>
        <video ref={video} autoPlay muted playsInline className="aspect-[4/3] w-full object-contain" />
        <div aria-hidden className="pointer-events-none absolute inset-x-[30%] inset-y-[10%] rounded-[50%] border-2 border-white" />
      </div>
      {preview && <img src={preview.url} alt="Vista previa de la captura privada" className="mx-auto max-h-64 rounded-lg" />}
      {mode === 'camera' && <p className="text-label text-ink-muted">Busca buena luz y coloca tu rostro dentro del marco.</p>}
      <div className="flex flex-wrap gap-2">
        {mode === 'idle' && <Button leftIcon={Camera} disabled={!consent || documents.status !== 'success'} onClick={start}>Iniciar verificación facial</Button>}
        {mode === 'camera' && <Button leftIcon={Camera} onClick={capture}>Capturar</Button>}
        {(mode === 'preview' || mode === 'saving') && <Button isLoading={mode === 'saving'} onClick={save}>Guardar captura privada</Button>}
        {mode === 'preview' && <Button variant="outline" leftIcon={RotateCcw} onClick={start}>Repetir captura</Button>}
        {mode !== 'idle' && mode !== 'saving' && <Button variant="ghost" onClick={cancel}>Cancelar</Button>}
      </div>
    </div>
  )
}
