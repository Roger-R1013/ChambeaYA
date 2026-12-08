import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { buildServiceRequestPath } from '@/config/routes'
import { serviceRequests, wasRequestRejected } from '@/services/serviceRequests.service'
import type { ServiceRequestInput } from '@/types/serviceRequest'

export type RequestDraft = Omit<ServiceRequestInput, 'requestId'>
type Attempt = { id: string; snapshot?: ServiceRequestInput }
type Phase = 'idle' | 'sending' | 'checking' | 'closing'

function readAttempt(key: string): Attempt | null {
  try {
    const id = window.sessionStorage.getItem(key)
    return id && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id) ? { id } : null
  } catch {
    return null
  }
}

function keepReceipt(key: string, id: string) {
  // Solo se guarda el comprobante opaco de la pestaña. El contenido vive en memoria.
  try { window.sessionStorage.setItem(key, id) } catch { /* La recuperación en esta página sigue disponible. */ }
}

function removeReceipt(key: string, id: string) {
  try {
    if (window.sessionStorage.getItem(key) === id) window.sessionStorage.removeItem(key)
  } catch { /* El comprobante es opcional. */ }
}

export function useRequestSubmission(clientId: string) {
  const navigate = useNavigate()
  const key = `chambeaya.service-request-receipt.${clientId}`
  const [attempt, setAttempt] = useState<Attempt | null>(() => readAttempt(key))
  const [phase, setPhase] = useState<Phase>('idle')
  const [message, setMessage] = useState('')
  const running = useRef(false)
  const mounted = useRef(true)

  function complete(id: string, recovered: boolean) {
    if (!mounted.current) return
    removeReceipt(key, id)
    navigate(buildServiceRequestPath(id), { replace: true, state: recovered ? { recovered: true } : { created: true } })
  }

  async function inspect(id: string) {
    if (!mounted.current) return
    setPhase('checking')
    setMessage('')
    if (!navigator.onLine) {
      setMessage('Vuelve a conectarte para comprobar el envío original.')
      return
    }
    try {
      const original = await serviceRequests.get(id, AbortSignal.timeout(12_000))
      if (original?.id === id && original.client_id === clientId) {
        complete(id, true)
      } else if (mounted.current) {
        setMessage('Todavía no pudimos confirmar el envío original. Puedes volver a consultarlo o descartar el intento.')
      }
    } catch {
      if (mounted.current) setMessage('No pudimos comprobar el envío. Revisa tu conexión y vuelve a consultar el intento original.')
    }
  }

  async function run(action: () => Promise<void>) {
    if (running.current || !mounted.current) return
    running.current = true
    try {
      await action()
    } finally {
      running.current = false
      if (mounted.current) setPhase('idle')
    }
  }

  const check = () => attempt && run(() => inspect(attempt.id))
  const checkOnConnection = useEffectEvent(() => { void check() })
  useEffect(() => {
    mounted.current = true
    const onConnection = () => checkOnConnection()
    onConnection()
    window.addEventListener('online', onConnection)
    return () => {
      mounted.current = false
      window.removeEventListener('online', onConnection)
    }
  }, [])

  function send(draft: RequestDraft): Promise<void> {
    return run(async () => {
      if (attempt) return
      const id = crypto.randomUUID()
      const snapshot = { ...draft, destination: { ...draft.destination }, requestId: id }
      keepReceipt(key, id)
      setAttempt({ id, snapshot })
      setPhase('sending')
      setMessage('')
      try {
        const registered = await serviceRequests.create(snapshot)
        complete(registered, false)
      } catch (error) {
        if (wasRequestRejected(error)) {
          removeReceipt(key, id)
          if (mounted.current) setAttempt(null)
          throw error
        }
        await inspect(id)
      }
    })
  }

  function retry() {
    const snapshot = attempt?.snapshot
    if (!snapshot) return
    return run(async () => {
      setPhase('sending')
      setMessage('')
      try {
        const registered = await serviceRequests.create(snapshot)
        complete(registered, true)
      } catch {
        // Un rechazo del reintento no descarta la posibilidad de un envío anterior en curso.
        await inspect(snapshot.requestId)
      }
    })
  }

  function discard() {
    if (!attempt) return
    const id = attempt.id
    return run(async () => {
      setPhase('closing')
      setMessage('')
      try {
        if (await serviceRequests.discardAttempt(id) === 'registered') {
          await inspect(id)
          return
        }
        removeReceipt(key, id)
        if (mounted.current) {
          setAttempt(null)
          setMessage('El intento anterior quedó cerrado. Puedes revisar tus datos y hacer un nuevo envío.')
        }
      } catch (error) {
        if (mounted.current) setMessage(error instanceof Error ? error.message : 'No se pudo comprobar si el intento quedó cerrado.')
      }
    })
  }

  return { send, check, retry, discard, phase, message, pending: Boolean(attempt), canRetry: Boolean(attempt?.snapshot) }
}
