import { useEffect, useState } from 'react'

export function useNotificationQuery<T>(load: (signal: AbortSignal) => Promise<T>, revision: number, enabled: boolean, online: boolean) {
  const [result, setResult] = useState<{ load: typeof load; revision: number; data: T | null; error: Error | null } | null>(null)
  const current = enabled && result?.load === load ? result : null
  useEffect(() => {
    if (!enabled || !online) return
    const controller = new AbortController()
    async function run() {
      try {
        const data = await load(controller.signal)
        if (!controller.signal.aborted) setResult({ load, revision, data, error: null })
      } catch (error) {
        if (controller.signal.aborted) return
        const cause = error instanceof Error ? error : new Error('No pudimos cargar tus notificaciones.')
        setResult((prior) => ({ load, revision, data: prior?.load === load ? prior.data : null, error: cause }))
      }
    }
    void run()
    return () => controller.abort()
  }, [enabled, load, online, revision])
  return { data: current?.data ?? null, error: current?.error ?? null, loading: enabled && online && current?.revision !== revision }
}
