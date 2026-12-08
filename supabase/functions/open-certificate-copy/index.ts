import { cleanCertificateJpeg, MAX_COPY_BYTES } from './jpeg.ts'

type Environment = { get(name: string): string | undefined }
declare const Deno: {
  env: Environment
  serve(handler: (request: Request) => Response | Promise<Response>): void
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const UUID_PATTERN = new RegExp(`^${UUID}$`, 'i')
const isUuid = (input: unknown): input is string => typeof input === 'string' && UUID_PATTERN.test(input)
const BUCKET = 'professional-certificate-copies'
const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-region, x-supabase-api-version',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Expose-Headers': 'X-Certificate-Format',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
}

function getKey(env: Environment, plural: string, legacy: string) {
  try {
    const value = (JSON.parse(env.get(plural) ?? '{}') as { default?: unknown } | null)?.default
    if (typeof value === 'string' && value) return value
  } catch { /* Mantiene la compatibilidad con las claves anteriores. */ }
  return env.get(legacy)
}

function unavailable(status: number, error = 'certificate_copy_unavailable') {
  return Response.json({ error }, { status, headers: HEADERS })
}

async function downloadCopy(response: Response, mime: 'image/jpeg' | 'application/pdf') {
  if (!response.ok || !response.body || response.headers.get('content-type')?.split(';')[0] !== mime ||
    Number(response.headers.get('content-length')) > MAX_COPY_BYTES) {
    await response.body?.cancel()
    return null
  }
  const reader = response.body.getReader()
  const buffer = new Uint8Array(MAX_COPY_BYTES)
  let offset = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    if (offset + value.length > MAX_COPY_BYTES) { await reader.cancel(); return null }
    buffer.set(value, offset)
    offset += value.length
  }
  const bytes = buffer.subarray(0, offset)
  if (mime === 'image/jpeg') return cleanCertificateJpeg(bytes)
  const decoder = new TextDecoder()
  const head = decoder.decode(bytes.subarray(0, 12))
  const tail = decoder.decode(bytes.subarray(Math.max(0, bytes.length - 2048)))
  return /^%PDF-[12]\.\d\b/.test(head) && /startxref\s+\d+\s+%%EOF\s*$/.test(tail) ? bytes : null
}

export async function handleCertificateCopy(request: Request, env: Environment, upstream = fetch) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: HEADERS })
  if (request.method !== 'POST') return unavailable(405)
  const input = await request.json().catch(() => null) as { scope?: unknown; versionId?: unknown; workerId?: unknown } | null
  const scope = input?.scope
  const version = input?.versionId
  const worker = input?.workerId
  if (!isUuid(version) || (scope !== 'public' && scope !== 'owner' && scope !== 'admin') ||
    (scope === 'public' ? !isUuid(worker) : worker !== undefined)) return unavailable(400)

  const url = env.get('SUPABASE_URL')?.replace(/\/+$/, '')
  const publicKey = getKey(env, 'SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
  const serviceKey = getKey(env, 'SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !publicKey || !serviceKey) return unavailable(503)
  const token = request.headers.get('Authorization')?.match(/^Bearer ([^ ]+)$/i)?.[1]
  const anonymous = !token || token === publicKey || token === env.get('SUPABASE_ANON_KEY')
  if (anonymous && scope !== 'public') return unavailable(401)
  const caller = { apikey: publicKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const service: Record<string, string> = { apikey: serviceKey, 'Content-Type': 'application/json' }
  if (serviceKey.startsWith('eyJ')) service.Authorization = `Bearer ${serviceKey}`
  const rpc = async (name: string, args: object, headers = service): Promise<unknown> => {
    const response = await upstream(`${url}/rest/v1/rpc/${name}`, {
      method: 'POST', headers, body: JSON.stringify(args), redirect: 'error',
    })
    if (!response.ok) { await response.body?.cancel(); return null }
    return response.json()
  }

  try {
    let viewer: string | null = null
    if (!anonymous) {
      const auth = await upstream(`${url}/auth/v1/user`, { headers: caller, redirect: 'error' })
      if (!auth.ok) return unavailable(401)
      const user = await auth.json() as { id?: unknown }
      if (!isUuid(user.id)) return unavailable(401)
      viewer = user.id
    }
    if (scope === 'admin' && await rpc('admin_authorize_certificate_preview', { p_version: version }, caller) !== true) {
      return unavailable(403)
    }
    const lookup = (record: boolean) => scope === 'admin'
      ? rpc('service_certificate_preview', { p_version: version, p_reviewer: viewer, p_record: record })
      : rpc('resolve_certificate_copy', { p_version: version, p_worker: worker ?? null, p_viewer: viewer, p_scope: scope })
    const path = await lookup(false)
    if (typeof path !== 'string') return unavailable(404)
    const original = new RegExp(`^${UUID}/certificate-${UUID}\\.(jpg|pdf)$`).test(path)
    if (!original && !new RegExp(`^${UUID}/${version.toLowerCase()}\\.jpg$`).test(path)) return unavailable(404)
    const bucket = original ? 'worker-certificates' : BUCKET
    const pdf = original && path.endsWith('.pdf')
    const asset = await upstream(`${url}/storage/v1/object/authenticated/${bucket}/${path}`, { headers: service, redirect: 'error' })
    if (!asset.ok) {
      await asset.body?.cancel()
      return unavailable([400, 404].includes(asset.status) ? 404 : 502)
    }
    const file = await downloadCopy(asset, pdf ? 'application/pdf' : 'image/jpeg')
    if (!file) return unavailable(422, 'certificate_copy_invalid_image')
    if (await lookup(true) !== path) return unavailable(404)
    return new Response(file, { headers: { ...HEADERS, 'Content-Type': 'application/octet-stream',
      'X-Certificate-Format': pdf ? 'pdf' : 'jpg', 'Content-Disposition': 'attachment' } })
  } catch {
    return unavailable(502)
  }
}

if (typeof Deno !== 'undefined') Deno.serve((request) => handleCertificateCopy(request, Deno.env))
