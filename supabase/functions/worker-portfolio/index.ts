import { cleanCertificateJpeg, MAX_COPY_BYTES } from '../open-certificate-copy/jpeg.ts'

type Environment = { get(name: string): string | undefined }
declare const Deno: {
  env: Environment
  serve(handler: (request: Request) => Promise<Response>): void
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const validId = (value: unknown): value is string => typeof value === 'string' && new RegExp(`^${UUID}$`).test(value)
const BUCKET = 'worker-portfolio'
const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-region, x-supabase-api-version, x-portfolio-post, x-portfolio-photo',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
}

function getKey(env: Environment, plural: string, legacy: string) {
  try {
    const key = (JSON.parse(env.get(plural) ?? '{}') as { default?: unknown } | null)?.default
    if (typeof key === 'string' && key) return key
  } catch { /* Permite las claves anteriores. */ }
  return env.get(legacy)
}

function json(status: number, body: object) {
  return Response.json(body, { status, headers: HEADERS })
}

async function readBytes(stream: ReadableStream<Uint8Array> | null, maxBytes = MAX_COPY_BYTES) {
  if (!stream) return null
  const reader = stream.getReader()
  const buffer = new Uint8Array(maxBytes)
  let offset = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return buffer.subarray(0, offset)
    if (offset + value.length > maxBytes) { await reader.cancel(); return null }
    buffer.set(value, offset)
    offset += value.length
  }
}

class UpstreamFailure extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export async function handlePortfolio(request: Request, env: Environment, upstream = fetch) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: HEADERS })
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' })
  const url = env.get('SUPABASE_URL')?.replace(/\/+$/, '')
  const publicKey = getKey(env, 'SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
  const serviceKey = getKey(env, 'SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !publicKey || !serviceKey) return json(503, { error: 'not_configured' })
  const token = request.headers.get('Authorization')?.match(/^Bearer ([^ ]+)$/i)?.[1]
  const anon = !token || token === publicKey || token === env.get('SUPABASE_ANON_KEY')
  const caller = { apikey: publicKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const service: Record<string, string> = { apikey: serviceKey, 'Content-Type': 'application/json' }
  if (serviceKey.startsWith('eyJ')) service.Authorization = `Bearer ${serviceKey}`
  const rpc = async (name: string, args: object, headers = service): Promise<unknown> => {
    const response = await upstream(`${url}/rest/v1/rpc/${name}`, {
      method: 'POST', headers, body: JSON.stringify(args), redirect: 'error',
    })
    if (!response.ok) {
      const payload = await response.json().catch(() => null) as { message?: string } | null
      throw new UpstreamFailure(payload?.message ?? 'portfolio_unavailable', response.status)
    }
    return response.status === 204 ? null : response.json()
  }

  try {
    let viewer: string | null = null
    if (!anon) {
      const auth = await upstream(`${url}/auth/v1/user`, { headers: caller, redirect: 'error' })
      const user = auth.ok ? await auth.json() as { id?: unknown } : null
      if (!validId(user?.id)) return json(401, { error: 'portfolio_unavailable' })
      viewer = user.id
    }
    if (request.headers.get('content-type') === 'image/jpeg') {
      const photo = request.headers.get('x-portfolio-photo')
      const post = request.headers.get('x-portfolio-post')
      if (!viewer) return json(401, { error: 'portfolio_unavailable' })
      if (!validId(photo) || !validId(post)) return json(400, { error: 'portfolio_invalid' })
      const bytes = await readBytes(request.body)
      const jpeg = bytes && cleanCertificateJpeg(bytes)
      if (!jpeg) return json(422, { error: 'portfolio_invalid_image' })
      const args = { p_worker: viewer, p_post: post, p_photo: photo }
      if (await rpc('portfolio_reserve_photo', args) === true) return json(200, { ready: true })
      const upload = await upstream(`${url}/storage/v1/object/${BUCKET}/${viewer}/${photo}.jpg`, {
        method: 'POST', headers: { ...service, 'Content-Type': 'image/jpeg', 'x-upsert': 'false' },
        body: jpeg, redirect: 'error',
      })
      await upload.body?.cancel()
      // La ruta es inmutable y solo este servidor escribe en ella. Una carga previa puede haber perdido su respuesta.
      if (await rpc('portfolio_ready_photo', args) !== true) return json(502, { error: 'portfolio_upload_failed' })
      return json(200, { ready: true })
    }

    const payload = await readBytes(request.body, 4096)
    if (!payload) return json(413, { error: 'portfolio_invalid' })
    let input: { action?: unknown; photo?: unknown; report?: unknown } | null
    try { input = JSON.parse(new TextDecoder().decode(payload)) }
    catch { return json(400, { error: 'portfolio_invalid' }) }
    if (input?.action === 'cleanup') {
      if (!viewer) return json(401, { error: 'portfolio_unavailable' })
      const entries = await rpc('portfolio_cleanup_batch', {}) as { id: string; path: string }[]
      if (entries.length) {
        const removed = await upstream(`${url}/storage/v1/object/${BUCKET}`, {
          method: 'DELETE', headers: service, body: JSON.stringify({ prefixes: entries.map(({ path }) => path) }), redirect: 'error',
        })
        await removed.body?.cancel()
        if (!removed.ok) return json(502, { error: 'portfolio_cleanup_failed' })
        await rpc('portfolio_finish_cleanup', { p_ids: entries.map(({ id }) => id) })
      }
      return json(200, { complete: true })
    }
    if (input?.action !== 'open' || !validId(input.photo) || (input.report !== undefined && !validId(input.report))) {
      return json(400, { error: 'portfolio_invalid' })
    }
    const { photo, report } = input
    if (report && !viewer) return json(401, { error: 'portfolio_unavailable' })
    const resolve = () => report
      ? rpc('admin_portfolio_asset', { p_report: report, p_photo: photo }, caller)
      : rpc('portfolio_public_asset', { p_photo: photo, p_viewer: viewer })
    const path = await resolve()
    if (typeof path !== 'string' || !new RegExp(`^${UUID}/${photo}\\.jpg$`).test(path)) return json(404, { error: 'portfolio_photo_unavailable' })
    const image = await upstream(`${url}/storage/v1/object/authenticated/${BUCKET}/${path}`, { headers: service, redirect: 'error' })
    if (!image.ok || image.headers.get('content-type')?.split(';')[0] !== 'image/jpeg') {
      await image.body?.cancel()
      return json(404, { error: 'portfolio_photo_unavailable' })
    }
    const bytes = await readBytes(image.body)
    if (!bytes || await resolve() !== path) return json(404, { error: 'portfolio_photo_unavailable' })
    return new Response(bytes, { headers: { ...HEADERS, 'Content-Type': 'application/octet-stream' } })
  } catch (cause) {
    if (cause instanceof UpstreamFailure && cause.message.startsWith('portfolio_')) {
      return json(cause.status >= 500 ? 502 : cause.status, { error: cause.message })
    }
    return json(502, { error: 'portfolio_unavailable' })
  }
}

if (typeof Deno !== 'undefined') Deno.serve((request) => handlePortfolio(request, Deno.env))
