import { useCallback, useState } from 'react'
import { useAsyncData } from '@/hooks/useAsyncData'
import { verificationService } from '@/services/verification.service'

/** Función de carga y auxiliar `reload()` que comparten las listas de documentos privados. */
function useReloadable<T>(load: () => Promise<T>, key: string) {
  const [version, setVersion] = useState(0)
  // `version` forma parte de la identidad de la función de carga para que useAsyncData se ejecute de nuevo con reload().
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const loader = useCallback(() => load(), [key, version])
  const state = useAsyncData(loader)
  const reload = useCallback(() => setVersion((value) => value + 1), [])
  return { ...state, reload }
}

/** Certificados del trabajador con sesión iniciada (`public.worker_certificates`). */
export function useCertificates(userId: string) {
  return useReloadable(() => verificationService.listCertificates(userId), userId)
}

/** Referencias a los documentos de identidad del trabajador con sesión iniciada (`public.identity_documents`). */
export function useIdentityDocuments(userId: string) {
  return useReloadable(() => verificationService.listIdentityDocuments(userId), userId)
}
