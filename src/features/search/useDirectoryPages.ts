import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { WorkerDirectoryPage } from '@/services/workers.service'

export type DirectoryLoader = (offset: number, signal: AbortSignal) => Promise<WorkerDirectoryPage>

const REFRESH_INTERVAL_MS = 60_000
const FOCUS_REFRESH_MS = 5_000

interface DirectorySnapshot extends WorkerDirectoryPage {
  nextOffset: number
}

interface DirectoryResult {
  loader: DirectoryLoader
  countsKey: string | null
  revision: number
  checkedAt: number
  data: DirectorySnapshot | null
  error: string | null
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'No se pudo cargar el directorio.'
}

export function useDirectoryPages(loader: DirectoryLoader | null, countsKey: string | null, active: boolean) {
  const [result, setResult] = useState<DirectoryResult | null>(null)
  const [revision, setRevision] = useState(0)
  const [more, setMore] = useState<{ result: DirectoryResult; controller: AbortController; error: string | null } | null>(null)
  const pendingPage = useRef<AbortController | null>(null)
  const readResult = useEffectEvent(() => result)

  useEffect(() => {
    if (!loader) return
    const controller = new AbortController()
    const loadPage = loader

    async function load() {
      const cached = readResult()
      if (cached?.loader === loadPage && cached.revision === revision) return
      const depth = cached?.loader === loadPage ? cached.data?.nextOffset ?? 0 : 0
      const workers = new Map<string, WorkerDirectoryPage['workers'][number]>()
      let offset = 0
      let counts: WorkerDirectoryPage['counts'] = null
      let page: WorkerDirectoryPage
      try {
        do {
          page = await loadPage(offset, controller.signal)
          if (controller.signal.aborted) return
          counts ??= page.counts
          for (const worker of page.workers) workers.set(worker.id, worker)
          offset = page.workers.length ? offset + page.workers.length : page.total
        } while (offset < depth && offset < page.total)
        setResult({ loader: loadPage, countsKey, revision, checkedAt: Date.now(), error: null,
          data: { counts, workers: [...workers.values()], total: page.total, nextOffset: offset } })
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult({ loader: loadPage, countsKey, revision, checkedAt: Date.now(), data: null, error: errorMessage(error) })
        }
      }
    }

    const timer = window.setTimeout(load, 200)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
      pendingPage.current?.abort()
      pendingPage.current = null
    }
  }, [loader, countsKey, revision])

  const refreshIfStale = useEffectEvent((age: number) => {
    if (result?.loader === loader && result.revision === revision && Date.now() - result.checkedAt >= age
      && document.visibilityState === 'visible' && !pendingPage.current) {
      setRevision((current) => current + 1)
    }
  })

  useEffect(() => {
    if (!active || !loader) return
    const resume = () => refreshIfStale(FOCUS_REFRESH_MS)
    const initial = window.setTimeout(() => refreshIfStale(REFRESH_INTERVAL_MS), 0)
    const timer = window.setInterval(() => refreshIfStale(REFRESH_INTERVAL_MS), REFRESH_INTERVAL_MS)
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('focus', resume)
    return () => {
      window.clearTimeout(initial)
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('focus', resume)
    }
  }, [active, loader])

  const current = result?.loader === loader ? result : null
  const data = current?.data ?? null
  const isLoading = loader !== null && current?.revision !== revision
  const hasMore = data !== null && data.nextOffset < data.total
  const moreStatus = more?.result === current ? more : null

  async function loadMore() {
    if (!loader || !current || !data || !hasMore || isLoading || pendingPage.current) return
    const controller = new AbortController()
    pendingPage.current = controller
    setMore({ result: current, controller, error: null })
    try {
      const page = await loader(data.nextOffset, controller.signal)
      if (controller.signal.aborted) return
      const workers = new Map(data.workers.map((worker) => [worker.id, worker]))
      if (page.total !== data.total || page.workers.some((worker) => workers.has(worker.id))) {
        // Un cambio de disponibilidad o de orden entre páginas invalida las posiciones del listado anterior.
        setMore(null)
        setRevision((value) => value + 1)
        return
      }
      for (const worker of page.workers) workers.set(worker.id, worker)
      setResult((previous) => previous === current ? {
        ...current,
        data: {
          ...data, workers: [...workers.values()], total: page.total,
          nextOffset: page.workers.length ? data.nextOffset + page.workers.length : page.total,
        },
      } : previous)
      setMore(null)
    } catch (error) {
      if (!controller.signal.aborted) setMore({ result: current, controller, error: errorMessage(error) })
    } finally {
      if (controller.signal.aborted) setMore((previous) => previous?.controller === controller ? null : previous)
      if (pendingPage.current === controller) pendingPage.current = null
    }
  }

  return {
    data, counts: countsKey !== null && countsKey === result?.countsKey ? result.data?.counts ?? null : null,
    isLoading, error: isLoading ? null : current?.error ?? null, hasMore,
    isLoadingMore: moreStatus !== null && moreStatus.error === null, moreError: moreStatus?.error ?? null,
    refresh: () => setRevision((value) => value + 1), loadMore,
  }
}
