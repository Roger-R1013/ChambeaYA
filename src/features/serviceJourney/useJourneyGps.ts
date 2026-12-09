import { useCallback, useEffect, useRef, useState } from 'react'
import { JourneyError, serviceJourney } from '@/services/serviceJourney.service'
import type { JourneyEnd } from '@/types/serviceJourney'
import { classifyFix, shouldPublishFix, TRACKING, trackingBackoff, type JourneyFix } from './tracking'

type GpsPhase = 'idle' | 'locating' | 'sharing'

const GPS_OPTIONS = { enableHighAccuracy: true, maximumAge: 0, timeout: TRACKING.gpsTimeoutMs }
const FIRST_FIX_OPTIONS = { enableHighAccuracy: false, maximumAge: TRACKING.initialFixMaxAgeMs, timeout: TRACKING.gpsTimeoutMs }
const ARRIVAL_REFRESH_ERRORS = new Set(['journey_arrival_fix_stale', 'journey_arrival_low_accuracy', 'journey_arrival_outside_radius'])
const RESUME_FOR_ARRIVAL = 'Retoma el seguimiento en este dispositivo para confirmar tu llegada.'

function toJourneyFix(position: GeolocationPosition): JourneyFix {
  const { latitude: lat, longitude: lng, accuracy } = position.coords
  return { lat, lng, accuracy, timestamp: position.timestamp }
}

function readArrivalFix(): Promise<JourneyFix> {
  const geolocation = navigator.geolocation
  if (!geolocation) return Promise.reject(new Error('Este navegador no permite obtener tu ubicación.'))
  return new Promise((resolve, reject) => {
    geolocation.getCurrentPosition((position) => resolve(toJourneyFix(position)), (cause) => {
      reject(new Error(cause.code === cause.PERMISSION_DENIED
        ? 'Permite el acceso a tu ubicación en los permisos del navegador y vuelve a intentarlo.'
        : 'No pudimos actualizar tu ubicación. Busca una mejor señal y vuelve a pulsar He llegado.'))
    }, GPS_OPTIONS)
  })
}

interface ActiveWatch {
  session: string
  watchId?: number
  stopTimer?: () => void
  startRequest?: Promise<unknown>
  started: boolean
  busy: boolean
  arriving: boolean
  reading: boolean
  failures: number
  retryAfter: number
  lastActivity: number
  lastReadAttempt: number
  latest?: JourneyFix
  sent?: { point: JourneyFix; at: number }
}

export function useJourneyGps(id: string, refresh: () => void, terminated: boolean) {
  const active = useRef<ActiveWatch | null>(null)
  const [phase, setPhase] = useState<GpsPhase>('idle')
  const [message, setMessage] = useState<string | null>(null)

  const clearWatch = useCallback(() => {
    const current = active.current
    active.current = null
    if (current?.watchId !== undefined) navigator.geolocation.clearWatch(current.watchId)
    current?.stopTimer?.()
    return current
  }, [])

  const pauseInBackground = useCallback((watch: ActiveWatch | null) => {
    if (!watch?.startRequest) return
    const pause = () => serviceJourney.finish(id, 'pause', watch.session)
    // Si la solicitud de inicio sigue en curso, pausa esa misma sesión al resolverse la solicitud.
    const request = watch.started ? pause() : watch.startRequest.then(pause, pause)
    void request.catch(() => undefined)
  }, [id])

  useEffect(() => {
    const leave = () => {
      pauseInBackground(clearWatch())
      setPhase('idle')
    }
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      pauseInBackground(clearWatch())
    }
  }, [clearWatch, pauseInBackground])

  useEffect(() => {
    if (!terminated || !active.current) return
    clearWatch()
    queueMicrotask(() => setPhase('idle'))
  }, [terminated, clearWatch])

  function start() {
    if (active.current || terminated) return
    if (!navigator.geolocation) {
      setMessage('El navegador no permite obtener tu ubicación. Abre la aplicación en HTTPS o localhost.')
      return
    }
    setMessage(null)
    const watch: ActiveWatch = {
      session: crypto.randomUUID(), started: false, busy: false, arriving: false, reading: false,
      failures: 0, retryAfter: 0, lastActivity: 0, lastReadAttempt: Date.now(),
    }
    active.current = watch
    setPhase('locating')

    let initialTimer: number | undefined
    // Conserva la primera lectura para reintentar el mismo inicio si se pierde la respuesta.
    let firstPoint: JourneyFix | undefined

    function canUpdate() {
      return active.current === watch && document.visibilityState === 'visible' && navigator.onLine
    }

    async function flush() {
      const now = Date.now()
      if (!canUpdate() || watch.busy || watch.arriving || now < watch.retryAfter) return
      const point = watch.started ? watch.latest : firstPoint ?? watch.latest
      const publish = point && shouldPublishFix(point, watch.sent, now)
      if (!publish && (!watch.started || now - watch.lastActivity < TRACKING.heartbeatMs)) return

      watch.busy = true
      try {
        if (!watch.started && point) {
          firstPoint = point
          watch.startRequest = serviceJourney.start(id, watch.session, point)
          await watch.startRequest
          watch.started = true
          if (active.current !== watch) return
          window.clearTimeout(initialTimer)
          watch.lastActivity = now
          watch.sent = { point, at: now }
          if (watch.latest === point) watch.latest = undefined
          watch.failures = 0
          setPhase('sharing')
          setMessage(null)
          refresh()
          return
        }
        if (!canUpdate()) return
        if (publish && point && shouldPublishFix(point, watch.sent, Date.now())) {
          const sentAt = Date.now()
          const saved = await serviceJourney.publish(id, watch.session, point)
          if (active.current !== watch) return
          if (saved) {
            if (watch.latest === point) watch.latest = undefined
            if (watch.failures > 0) refresh()
            watch.lastActivity = sentAt
            watch.sent = { point, at: sentAt }
            setMessage(null)
          }
        }
        const heartbeatAt = Date.now()
        if (canUpdate() && heartbeatAt - watch.lastActivity >= TRACKING.heartbeatMs) {
          await serviceJourney.heartbeat(id, watch.session)
          if (active.current !== watch) return
          watch.lastActivity = heartbeatAt
          if (watch.failures > 0) {
            setMessage(null)
            refresh()
          }
        }
        watch.failures = 0
      } catch (cause) {
        if (active.current !== watch) return
        if (cause instanceof JourneyError) {
          clearWatch()
          setPhase('idle')
          setMessage(cause.message)
          refresh()
        } else {
          watch.retryAfter = Date.now() + trackingBackoff(watch.failures++, 3_000, 16_000)
          setMessage('No se pudo actualizar el seguimiento. Se reintentará automáticamente.')
        }
      } finally {
        watch.busy = false
      }
    }

    let lastValid: JourneyFix | undefined
    function receive(position: GeolocationPosition) {
      if (active.current !== watch) return
      const point = toJourneyFix(position)
      if (classifyFix(point, lastValid, Date.now()) !== 'valid') return
      lastValid = point
      watch.latest = point
      void flush()
    }

    function handleGpsError(error: GeolocationPositionError) {
      if (active.current !== watch) return
      if (error.code === error.PERMISSION_DENIED) {
        pauseInBackground(clearWatch())
        setPhase('idle')
        setMessage('Permiso de ubicación denegado. Puedes cambiarlo en los permisos de este sitio.')
        refresh()
      } else if (watch.started && Date.now() - (lastValid?.timestamp ?? 0) >= TRACKING.freshMs) {
        setMessage('GPS sin una lectura reciente. Buscando señal para actualizar la ubicación.')
      }
    }

    function tick() {
      if (!canUpdate()) return
      void flush()
      const now = Date.now()
      if (watch.reading || now - Math.max(lastValid?.timestamp ?? 0, watch.lastReadAttempt) < TRACKING.gpsRefreshMs) return
      watch.reading = true
      watch.lastReadAttempt = now
      // watchPosition puede dejar de emitir lecturas si el dispositivo está inmóvil. Solicita una lectura nueva en lugar de reutilizar la anterior.
      navigator.geolocation.getCurrentPosition(
        (position) => { watch.reading = false; receive(position) },
        (error) => { watch.reading = false; handleGpsError(error) },
        GPS_OPTIONS,
      )
    }

    try {
      initialTimer = window.setTimeout(() => {
        if (active.current !== watch || watch.started) return
        pauseInBackground(clearWatch())
        setPhase('idle')
        setMessage(firstPoint
          ? 'No se pudo confirmar el inicio del seguimiento. Comprueba tu conexión y reintenta.'
          : 'No obtuvimos una ubicación válida a tiempo. Comprueba la señal y reintenta.')
        refresh()
      }, TRACKING.initialFixWaitMs)
      const timer = window.setInterval(tick, TRACKING.tickMs)
      const reconnect = () => {
        watch.retryAfter = 0
        tick()
      }
      window.addEventListener('online', reconnect)
      document.addEventListener('visibilitychange', tick)
      watch.stopTimer = () => {
        window.clearTimeout(initialTimer)
        window.clearInterval(timer)
        window.removeEventListener('online', reconnect)
        document.removeEventListener('visibilitychange', tick)
      }
      watch.watchId = navigator.geolocation.watchPosition(receive, handleGpsError, GPS_OPTIONS)
      navigator.geolocation.getCurrentPosition(receive, handleGpsError, FIRST_FIX_OPTIONS)
    } catch {
      clearWatch()
      setPhase('idle')
      setMessage('No se pudo iniciar el GPS en este navegador.')
    }
  }

  async function arrive() {
    const watch = active.current
    if (!watch?.started) throw new Error(RESUME_FOR_ARRIVAL)
    watch.arriving = true
    try {
      try {
        await serviceJourney.finish(id, 'arrive', watch.session)
      } catch (cause) {
        if (!(cause instanceof JourneyError) || !cause.code || !ARRIVAL_REFRESH_ERRORS.has(cause.code)) throw cause
        const fix = await readArrivalFix()
        if (active.current !== watch) throw new Error(RESUME_FOR_ARRIVAL, { cause })
        const quality = classifyFix(fix, watch.sent?.point, Date.now(), TRACKING.arrivalAccuracyMeters)
        if (quality === 'imprecise') {
          throw new Error('No pudimos comprobar tu ubicación con suficiente precisión. Intenta actualizarla.', { cause })
        }
        if (quality === 'jump') throw new Error('El GPS mostró un desplazamiento brusco. Espera una nueva lectura y vuelve a intentarlo.', { cause })
        if (quality === 'valid') {
          await serviceJourney.publish(id, watch.session, fix)
          if (active.current !== watch) throw new Error(RESUME_FOR_ARRIVAL, { cause })
        }
        // Una publicación puede no aceptarse si ya llegó una lectura del seguimiento.
        // El servidor comprueba la última lectura guardada de la misma sesión.
        await serviceJourney.finish(id, 'arrive', watch.session)
      }
      if (active.current === watch) {
        clearWatch()
        setPhase('idle')
        setMessage(null)
      }
    } finally {
      watch.arriving = false
      // Conserva el seguimiento ante una validación rechazada o una respuesta perdida.
      refresh()
    }
  }

  async function finish(action: JourneyEnd) {
    if (action === 'arrive') return arrive()
    const current = clearWatch()
    setPhase('idle')
    setMessage(null)
    if (action === 'pause' && current && !current.startRequest) return
    if (current && !current.started) await current.startRequest?.catch(() => undefined)
    await serviceJourney.finish(id, action, action === 'pause' ? current?.session : undefined)
    refresh()
  }

  return { start, finish, phase, message }
}
