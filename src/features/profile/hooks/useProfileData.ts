import { useCallback, useState } from 'react'
import { useAsyncData } from '@/hooks/useAsyncData'
import { profileService } from '@/services/profile.service'

const loadCategories = () => profileService.listActiveCategories()
const loadZones = () => profileService.listServiceZones()

/** Categorías activas de `public.categories`, tomadas del catálogo real. */
export function useCatalogCategories() {
  return useAsyncData(loadCategories)
}

/** Zonas de trabajo activas de `public.service_zones`. */
export function useServiceZones() {
  return useAsyncData(loadZones)
}

/** Perfil profesional del trabajador con sesión iniciada. `reload()` vuelve a consultarlo. */
export function useWorkerProfile(userId: string) {
  const [version, setVersion] = useState(0)
  // `version` forma parte de la identidad de la función de carga para que useAsyncData se ejecute de nuevo con reload().
  const loader = useCallback(() => {
    void version
    return profileService.getWorkerProfile(userId)
  }, [userId, version])
  const state = useAsyncData(loader)
  const reload = useCallback(() => setVersion((value) => value + 1), [])
  return { ...state, reload }
}
