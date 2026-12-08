import { useEffect, useRef, useState } from 'react'
import { Camera, RotateCcw } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Checkbox } from '@/components/ui/Checkbox'
import { professionalSecurity } from '@/services/professionalSecurity.service'
import { verificationService } from '@/services/verification.service'
import type { IdentityDocument } from '@/types/profile'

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

export function PrivateFaceCapture({ userId, recorded, previous, beginOperation, onPendingChange, onSaved }: {
  userId: string
  recorded: boolean
  previous?: IdentityDocument
  beginOperation: () => (() => void) | null
  onPendingChange: (pending: boolean) => void
  onSaved: (document: IdentityDocument) => void
}) {
  const [consent, setConsent] = useState(false)
  const [mode, setMode] = useState<'idle' | 'starting' | 'camera' | 'preview' | 'saving'>('idle')
  const [preview, setPreview] = useState<{ blob: Blob; url: string } | null>(null)
  const [error, setError] = useState('')
  const region = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const generation = useRef(0)

  useEffect(() => {
    const player = video.current
    function closeCamera() {
      generation.current += 1
      stop(stream.current)
      stream.current = null
      if (player) player.srcObject = null
      setMode((current) => current === 'camera' || current === 'starting' ? 'idle' : current)
    }
    function closeOnHide() {
      if (document.hidden) closeCamera()
    }
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
      if (entry && !entry.isIntersecting) closeCamera()
    })
    if (region.current) observer?.observe(region.current)
    document.addEventListener('visibilitychange', closeOnHide)
    return () => {
      observer?.disconnect()
      document.removeEventListener('visibilitychange', closeOnHide)
      generation.current += 1
      stop(stream.current)
      stream.current = null
      if (player) player.srcObject = null
    }
  }, [])

  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview.url)
  }, [preview])
  useEffect(() => { onPendingChange(mode !== 'idle') }, [mode, onPendingChange])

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
      if (video.current) video.current.srcObject = null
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
      generation.current += 1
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
    const end = beginOperation()
    if (!end) return
    setMode('saving')
    setError('')
    try {
      const file = new File([preview.blob], 'capture.jpg', { type: 'image/jpeg' })
      const document = await verificationService.uploadIdentityDocument(userId, 'selfie', file, previous)
      setPreview(null)
      setMode('idle')
      onSaved(document)
    } catch (cause) {
      setMode('preview')
      setError(cameraError(cause))
    } finally {
      end()
    }
  }

  return (
    <div ref={region} className="flex min-w-0 flex-col gap-3">
      <p className="text-body text-ink-muted">Realiza una captura de tu rostro para ayudarnos a comprobar tu identidad.</p>
      <p className="text-body text-ink-muted">Esta fotografía es privada y no aparecerá en tu perfil público. Solo podrá verla el equipo autorizado de verificación.</p>
      <details className="text-label text-ink-muted">
        <summary className="min-h-11 cursor-pointer py-2 font-semibold text-ink">Cómo se utiliza tu captura</summary>
        <p>El equipo compara manualmente tu captura con tu carnet. Conservamos la imagen según la política de revisión documental. Puedes pedir revisión o eliminación mediante la opción de asistencia. La prueba de vida y la comparación biométrica están pendientes de integración. Te informaremos antes de compartir datos si se incorpora un proveedor especializado.</p>
      </details>
      {recorded && <Alert tone="success">Captura privada presentada para revisión manual.</Alert>}
      {error && <Alert>{error}</Alert>}
      <Checkbox id="registro-consentimiento-facial" className="min-h-11 items-center [&_label]:min-h-11 [&_label]:content-center"
        label="Acepto el uso de mi captura privada para verificar mi identidad." checked={consent} disabled={mode !== 'idle'}
        onChange={(event) => setConsent(event.target.checked)} />
      <div className={mode === 'camera' || mode === 'starting' ? 'relative mx-auto w-full max-w-sm overflow-hidden rounded-lg bg-navy' : 'hidden'}>
        <video ref={video} autoPlay muted playsInline className="aspect-[4/3] w-full object-contain" />
        <div aria-hidden className="pointer-events-none absolute inset-x-[30%] inset-y-[10%] rounded-[50%] border-2 border-white" />
      </div>
      {preview && <img src={preview.url} alt="Vista previa de la captura privada" className="mx-auto max-h-64 rounded-lg" />}
      {mode === 'camera' && <p className="text-label text-ink-muted">Busca buena luz y coloca tu rostro dentro del marco.</p>}
      <div className="flex flex-wrap gap-2">
        {mode === 'idle' && <Button variant="secondary" leftIcon={Camera} disabled={!consent} onClick={start}>Abrir cámara</Button>}
        {mode === 'starting' && <p role="status" className="self-center text-label text-ink-muted">Abriendo la cámara…</p>}
        {mode === 'camera' && <Button leftIcon={Camera} onClick={capture}>Capturar</Button>}
        {(mode === 'preview' || mode === 'saving') && <Button isLoading={mode === 'saving'} loadingText="Guardando captura…" onClick={save}>Confirmar captura</Button>}
        {mode === 'preview' && <Button variant="outline" leftIcon={RotateCcw} onClick={start}>Repetir captura</Button>}
        {mode !== 'idle' && mode !== 'saving' && <Button variant="ghost" onClick={cancel}>Cancelar</Button>}
      </div>
    </div>
  )
}
