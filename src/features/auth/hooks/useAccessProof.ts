import { useCallback, useEffect, useRef, useState } from 'react'
import { discardAccessProof, type AccessProof } from '@/services/authAccess.service'

export function useAccessProof() {
  const [proof, setProof] = useState<AccessProof | null>(null)
  const current = useRef<AccessProof | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (current.current) discardAccessProof(current.current)
      current.current = null
    }
  }, [])

  const replace = useCallback((next: AccessProof | null) => {
    if (!mounted.current) {
      if (next) discardAccessProof(next)
      return
    }
    if (current.current && current.current.client !== next?.client) discardAccessProof(current.current)
    current.current = next
    setProof(next)
  }, [])
  return { proof, replace }
}
