// Authorization stays here because the gateway's legacy JWT check is disabled for this function.
declare const Deno: {
  env: { get(name: string): string | undefined }
  serve(handler: (request: Request) => Response | Promise<Response>): void
}

const SIGNED_URL_TTL_SECONDS = 60
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const IDENTITY_KINDS = new Set(['id_front', 'id_back', 'selfie'])
const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-region, x-supabase-api-version',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
}

type Stage = 'auth' | 'assurance' | 'lookup' | 'storage' | 'publication'
type Environment = { get(name: string): string | undefined }
type ResolvedFile = { bucket_id: string; object_name: string }

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: HEADERS })
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value)
}

function getTarget(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const body = input as Record<string, unknown>
  const length = Object.keys(body).length
  if (length === 1 && isUuid(body.reportId)) return { bucket: 'security-evidence', rpc: 'security_report_file', args: { p_report_id: body.reportId } }
  if (length === 1 && isUuid(body.documentId)) return { bucket: 'worker-certificates', rpc: 'security_review_file', args: { p_document_id: body.documentId } }
  if (length === 1 && isUuid(body.photoId)) return { bucket: 'worker-photo-review', rpc: 'security_worker_photo_file', args: { p_photo_id: body.photoId } }
  if (length === 3 && isUuid(body.publishPhotoId) && body.facePhoto === true && typeof body.reason === 'string' &&
    body.reason.trim().length >= 5 && body.reason.trim().length <= 500) {
    return { publishPhoto: body.publishPhotoId, reason: body.reason.trim() }
  }
  if (length === 3 && isUuid(body.workerId) && isUuid(body.requestId) &&
    typeof body.kind === 'string' && IDENTITY_KINDS.has(body.kind)) {
    return { bucket: 'identity-documents', rpc: 'security_review_file', args: { p_worker_id: body.workerId, p_request_id: body.requestId, p_kind: body.kind } }
  }
  return null
}

function defaultKey(env: Environment, name: string, prefix: string) {
  try {
    const value = (JSON.parse(env.get(name) ?? '{}') as { default?: unknown } | null)?.default
    return typeof value === 'string' && value.startsWith(prefix) ? value : undefined
  } catch {
    return undefined
  }
}

async function upstreamError(response: Response, stage: Stage, fallback: string) {
  const payload = await response.json().catch(() => null) as { code?: unknown; error?: unknown; statusCode?: unknown } | null
  const value = payload?.code ?? payload?.error
  const code = typeof value === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(value) ? value : undefined
  const missingObject = stage === 'storage' && (response.status === 404 || Number(payload?.statusCode) === 404 ||
    code === 'NoSuchKey' || code === 'ObjectNotFound')
  let status = 502
  let error = fallback
  if (missingObject) { status = 404; error = 'file_unavailable' }
  else if (stage === 'auth' && [400, 401, 403].includes(response.status)) { status = 401; error = 'unauthorized' }
  else if (stage === 'publication' && [400, 404, 409].includes(response.status)) { status = 409; error = 'photo_publication_unavailable' }
  return json({ error, stage, upstreamStatus: response.status, upstreamCode: code }, status)
}

function safeObjectPath(path: string) {
  const parts = path.split('/')
  return !parts.some((part) => !part || part === '.' || part === '..' || part.includes('\\') || /[\u0000-\u001f\u007f]/.test(part))
}

function normalizedSignedUrl(projectUrl: string, expectedPath: string, value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const project = new URL(projectUrl)
    const candidate = new URL(value.startsWith('/object/sign/') ? '/storage/v1' + value : value, project)
    if (candidate.origin !== project.origin || candidate.username || candidate.password || candidate.hash ||
      decodeURIComponent(candidate.pathname) !== decodeURIComponent(expectedPath) || !candidate.searchParams.get('token')) return null
    return candidate.href
  } catch {
    return null
  }
}

export async function handleReviewRequest(request: Request, env: Environment, upstream = fetch) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: HEADERS })
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  const authorization = request.headers.get('Authorization')
  if (!authorization?.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401)

  const projectUrl = env.get('SUPABASE_URL')?.replace(/\/+$/, '')
  const publicKey = defaultKey(env, 'SUPABASE_PUBLISHABLE_KEYS', 'sb_publishable_') ?? env.get('SUPABASE_ANON_KEY')
  const serviceKey = defaultKey(env, 'SUPABASE_SECRET_KEYS', 'sb_secret_') ?? env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!projectUrl || !publicKey || !serviceKey) return json({ error: 'not_configured' }, 503)

  const target = getTarget(await request.json().catch(() => null))
  if (!target) return json({ error: 'invalid_target' }, 400)
  const callerHeaders = { apikey: publicKey, Authorization: authorization, 'Content-Type': 'application/json' }
  const serviceHeaders: Record<string, string> = { apikey: serviceKey, 'Content-Type': 'application/json' }
  if (serviceKey.startsWith('eyJ')) serviceHeaders.Authorization = `Bearer ${serviceKey}`
  const rpc = (name: string, args: object, headers: Record<string, string> = serviceHeaders) =>
    upstream(`${projectUrl}/rest/v1/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(args), redirect: 'error' })

  try {
    const auth = await upstream(`${projectUrl}/auth/v1/user`, { headers: callerHeaders, redirect: 'error' })
    if (!auth.ok) return upstreamError(auth, 'auth', 'auth_unavailable')
    const user = (await auth.json()) as { id?: unknown }
    if (!isUuid(user.id)) return json({ error: 'unauthorized' }, 401)

    const assurance = await rpc('admin_has_aal2', {}, callerHeaders)
    if (!assurance.ok) return upstreamError(assurance, 'assurance', 'authorization_unavailable')
    if ((await assurance.json()) !== true) return json({ error: 'admin_aal2_required' }, 403)

    if ('publishPhoto' in target) {
      const prepared = await rpc('prepare_worker_photo_publication', {
        p_reviewer: user.id, p_photo_id: target.publishPhoto, p_reason: target.reason,
      })
      if (!prepared.ok) return upstreamError(prepared, 'publication', 'photo_publication_failed')
      const details = await prepared.json() as { source?: string; destination?: string; published?: boolean }
      if (details.published === true) return json({ published: true })
      if (!details.source || !details.destination || !safeObjectPath(details.source) || !safeObjectPath(details.destination)) {
        return json({ error: 'photo_publication_failed' }, 502)
      }
      const copy = await upstream(`${projectUrl}/storage/v1/object/copy`, {
        method: 'POST', headers: serviceHeaders, redirect: 'error',
        body: JSON.stringify({ bucketId: 'worker-photo-review', sourceKey: details.source, destinationBucket: 'avatars', destinationKey: details.destination }),
      })
      if (!copy.ok) {
        const duplicate = await copy.clone().json().catch(() => null) as { code?: string; error?: string; statusCode?: string } | null
        if (copy.status !== 409 && Number(duplicate?.statusCode) !== 409 && !['Duplicate', 'ResourceAlreadyExists', 'KeyAlreadyExists'].includes(duplicate?.code ?? duplicate?.error ?? '')) {
          return upstreamError(copy, 'publication', 'photo_publication_failed')
        }
      }
      const publicUrl = `${projectUrl}/storage/v1/object/public/avatars/${details.destination.split('/').map(encodeURIComponent).join('/')}`
      const finished = await rpc('finish_worker_photo_publication', {
        p_reviewer: user.id, p_photo_id: target.publishPhoto, p_public_url: publicUrl,
      })
      if (!finished.ok) return upstreamError(finished, 'publication', 'photo_publication_failed')
      return json({ published: true })
    }

    const lookup = await rpc(target.rpc, { ...target.args, p_reviewer: user.id })
    if (!lookup.ok) return upstreamError(lookup, 'lookup', 'lookup_failed')
    const [file] = (await lookup.json()) as ResolvedFile[]
    if (!file) return json({ error: 'file_unavailable' }, 404)
    if (file.bucket_id !== target.bucket || typeof file.object_name !== 'string' || !safeObjectPath(file.object_name)) {
      return json({ error: 'lookup_failed' }, 502)
    }

    const path = file.object_name.split('/').map(encodeURIComponent).join('/')
    const endpoint = `/storage/v1/object/sign/${file.bucket_id}/${path}`
    const signed = await upstream(projectUrl + endpoint, {
      method: 'POST', headers: serviceHeaders, body: JSON.stringify({ expiresIn: SIGNED_URL_TTL_SECONDS }), redirect: 'error',
    })
    if (!signed.ok) return upstreamError(signed, 'storage', 'signing_failed')
    const data = (await signed.json()) as { signedURL?: unknown; signedUrl?: unknown }
    const signedUrl = normalizedSignedUrl(projectUrl, endpoint, data.signedURL ?? data.signedUrl)
    if (!signedUrl) return json({ error: 'signing_failed' }, 502)

    return json({ signedUrl })
  } catch {
    return json({ error: 'review_file_failed' }, 502)
  }
}

if (typeof Deno !== 'undefined') Deno.serve((request) => handleReviewRequest(request, Deno.env))
