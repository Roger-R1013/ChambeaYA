/** Par de coordenadas WGS84, compatible con MapLibre ([lng, lat]) mediante `toLngLat`. */
export interface GeoPoint {
  lat: number
  lng: number
}

/**
 * Lectura puntual de la posición del dispositivo. Reproduce la estructura de la API
 * de geolocalización para que el futuro módulo de seguimiento pueda guardarla o transmitirla sin convertirla.
 */
export interface GeoPosition extends GeoPoint {
  accuracy?: number
  heading?: number | null
  speed?: number | null
  timestamp: number
}

export type LngLatTuple = [lng: number, lat: number]
