import { FunctionsHttpError } from '@supabase/supabase-js'
import { requireSupabase } from '@/lib/supabase'
import { prepareImage, validateUploadFile, IMAGE_MIME_TYPES } from '@/utils/files'
import { securityRpc } from './professionalSecurity.service'

export interface PortfolioPost {
  id: string
  title: string
  description: string
  photos: string[]
  created_at: string
  revision: string | null
}

const MAX_POST_PHOTOS = 5

export { MAX_POST_PHOTOS }

async function invoke<T>(body: Blob | Record<string, string>, options?: { headers?: Record<string, string>; signal?: AbortSignal }) {
  const { data, error } = await requireSupabase().functions.invoke<T>('worker-portfolio', { body, ...options })
  if (error instanceof FunctionsHttpError && error.context instanceof Response) {
    const payload = await error.context.json().catch(() => null) as { error?: string } | null
    if (payload?.error === 'portfolio_invalid_image') throw new Error('El archivo no contiene una fotografía válida.')
    if (payload?.error === 'portfolio_upload_limit') throw new Error('Hay cargas pendientes. Vuelve a la publicación en curso o inténtalo más tarde.')
    if (payload?.error === 'portfolio_photo_unavailable') throw new Error('Esta fotografía ya no está disponible.')
  }
  if (error || !data) throw new Error('No se pudo completar la operación con las fotos. Inténtalo de nuevo.')
  return data
}

export const portfolio = {
  list: (worker: string, signal: AbortSignal) => securityRpc<PortfolioPost[]>('worker_portfolio', { p_worker: worker }, signal),
  canPublish: (signal: AbortSignal) => securityRpc<boolean>('portfolio_can_publish', {}, signal),

  async upload(post: string, photo: string, file: File) {
    const invalid = validateUploadFile(file, IMAGE_MIME_TYPES)
    if (invalid) throw new Error(invalid)
    const jpeg = await prepareImage(file, { maxDimension: 1600, type: 'image/jpeg', quality: 0.86 })
    if (validateUploadFile(jpeg, ['image/jpeg'])) throw new Error('No se pudo preparar una fotografía de hasta 5 MB.')
    await invoke<{ ready: boolean }>(jpeg, { headers: {
      'Content-Type': 'image/jpeg', 'x-portfolio-post': post, 'x-portfolio-photo': photo,
    } })
  },
  async open(photo: string, signal: AbortSignal, report?: string) {
    const data = await invoke<Blob>({ action: 'open', photo, ...(report ? { report } : {}) }, { signal })
    if (!(data instanceof Blob) || !data.size) throw new Error('No se pudo abrir la fotografía.')
    return data.slice(0, data.size, 'image/jpeg')
  },
  save(post: { id: string; expected: string | null; revision: string; title: string; description: string; photos: string[] }) {
    return securityRpc<void>('save_portfolio_post', {
      p_post: post.id, p_expected: post.expected, p_revision: post.revision,
      p_title: post.title, p_description: post.description, p_photos: post.photos,
    })
  },
  remove: (post: PortfolioPost) => securityRpc<void>('delete_portfolio_post', { p_post: post.id, p_expected: post.revision }),
  report: (id: string, post: string, description: string) =>
    securityRpc<void>('report_portfolio_post', { p_id: id, p_post: post, p_description: description }),
  reported: (id: string, signal: AbortSignal) => securityRpc<PortfolioPost[]>('admin_reported_portfolio', { p_report: id }, signal),
  moderate: (report: string, post: PortfolioPost, reason: string) =>
    securityRpc<void>('admin_remove_portfolio', { p_report: report, p_expected: post.revision, p_reason: reason }),
  cleanup: () => invoke<{ complete: boolean }>({ action: 'cleanup' }),
}
