import { useCallback, useEffect, useRef, useState } from 'react'
import type { GeoPoint } from '@/types/geo'

export type GeolocationState =
  | { status: 'idle' }
  | { status: 'requesting'; point: GeoPoint | null }
  | { status: 'granted'; point: GeoPoint; accuracy: number }
  | { status: 'denied' | 'unavailable' | 'error'; message: string }

const MESSAGES = {
  denied:
    'No diste permiso para usar tu ubicación. Puedes activarlo desde la configuración del navegador o continuar sin ubicación.',
  unavailable: 'Tu dispositivo no puede obtener la ubicación en este momento.',
  timeout: 'No se pudo obtener tu ubicación a tiempo. Inténtalo de nuevo.',
  unsupported: 'Tu navegador no permite obtener la ubicación.',
} as const

/**
 * Obtiene una sola lectura de geolocalización del navegador para buscar o elegir el destino.
 * La solicitud de permiso solo aparece cuando el usuario llama a `request()`.
 * Con `autoIfGranted`, la posición se lee sin mostrar el aviso únicamente si
 * el usuario ya concedió el permiso.
 */
export function useGeolocation({ autoIfGranted = false, maximumAge = 5 * 60_000, enableHighAccuracy = false }: {
  autoIfGranted?: boolean
  maximumAge?: number
  enableHighAccuracy?: boolean
} = {}) {
  const [state, setState] = useState<GeolocationState>({ status: 'idle' })
  const latest = useRef(0)

  useEffect(() => () => { latest.current += 1 }, [])

  const request = useCallback(() => {
    const attempt = ++latest.current
    if (!navigator.geolocation) {
      setState({ status: 'unavailable', message: MESSAGES.unsupported })
      return
    }
    setState((current) => ({ status: 'requesting', point: 'point' in current ? current.point : null }))
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (attempt !== latest.current) return
        setState({
          status: 'granted',
          point: { lat: position.coords.latitude, lng: position.coords.longitude },
          accuracy: position.coords.accuracy,
        })
      },
      (error) => {
        if (attempt !== latest.current) return
        if (error.code === error.PERMISSION_DENIED) setState({ status: 'denied', message: MESSAGES.denied })
        else if (error.code === error.TIMEOUT) setState({ status: 'error', message: MESSAGES.timeout })
        else setState({ status: 'unavailable', message: MESSAGES.unavailable })
      },
      { enableHighAccuracy, timeout: 10_000, maximumAge },
    )
  }, [enableHighAccuracy, maximumAge])

  useEffect(() => {
    if (!autoIfGranted || !navigator.permissions?.query) return
    let active = true
    navigator.permissions
      .query({ name: 'geolocation' })
      .then((permission) => {
        if (active && permission.state === 'granted') request()
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [autoIfGranted, request])

  return { state, request }
}

