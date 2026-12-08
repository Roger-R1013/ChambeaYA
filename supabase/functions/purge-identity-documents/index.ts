/* =============================================================================
   ChambeaYA! - Edge Function: purge-identity-documents (política de conservación D3)

   Elimina imágenes de identidad vencidas y archivos privados huérfanos con
   la API de Storage (Supabase bloquea DELETE directo sobre storage.objects).
   Luego elimina los registros con finalize_storage_purge(). Véase la migración 0006.

   Seguridad:
     * Desplegar con la verificación JWT desactivada y proteger la función con
       un secreto exclusivo:  supabase functions deploy purge-identity-documents --no-verify-jwt
               supabase secrets set PURGE_CRON_SECRET=<random 32+ chars>
     * Quien llama debe enviar  Authorization: Bearer <PURGE_CRON_SECRET>.
     * Las respuestas y los registros solo contienen conteos, sin rutas ni datos personales.

   Usa fetch directamente contra PostgREST y Storage para prescindir de imports externos.
   ============================================================================= */

declare const Deno: {
  env: { get(name: string): string | undefined }
  serve(handler: (request: Request) => Response | Promise<Response>): void
}

interface DueObject {
  bucket_id: string
  object_name: string
  reason: string
}

const BATCH_SIZE = 100
const ALLOWED_BUCKETS = new Set(['identity-documents', 'worker-certificates', 'security-evidence', 'worker-photo-review'])

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

async function sha256(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
}

/** Comparación en tiempo constante. Se aplica un hash primero para igualar las longitudes. */
async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256(a), sha256(b)])
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  const secret = Deno.env.get('PURGE_CRON_SECRET') ?? ''
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  if (secret.length < 32 || !supabaseUrl || !serviceKey) return json({ error: 'not_configured' }, 500)

  const auth = request.headers.get('Authorization') ?? ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : ''
  if (!(await safeEqual(token, secret))) return json({ error: 'unauthorized' }, 401)

  const headers: Record<string, string> = { apikey: serviceKey, 'Content-Type': 'application/json' }
  // Las claves service_role antiguas son JWT. Las claves secretas nuevas (sb_secret_...) se envían únicamente en `apikey`.
  if (serviceKey.startsWith('eyJ')) headers.Authorization = `Bearer ${serviceKey}`

  const rpc = (name: string, body: unknown) =>
    fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(body) })

  const [dueResponse, evidenceResponse, locationsResponse, photosResponse, portfolioResponse] = await Promise.all([
    rpc('storage_objects_due_for_purge', {}), rpc('security_evidence_due', {}), rpc('purge_professional_locations', {}),
    rpc('worker_photo_purge_due', {}), rpc('portfolio_cleanup_batch', {}),
  ])
  if (!dueResponse.ok) {
    console.error('purge: could not list due objects', dueResponse.status)
    return json({ error: 'list_failed' }, 502)
  }
  const due = [
    ...(await dueResponse.json()) as DueObject[],
    ...(evidenceResponse.ok ? (await evidenceResponse.json()) as DueObject[] : []),
    ...(photosResponse.ok ? (await photosResponse.json()) as DueObject[] : []),
  ].filter((item) => ALLOWED_BUCKETS.has(item.bucket_id))

  const byBucket = new Map<string, string[]>()
  for (const item of due) byBucket.set(item.bucket_id, [...(byBucket.get(item.bucket_id) ?? []), item.object_name])

  const result = { due: due.length, filesRemoved: 0, rowsRemoved: 0,
    locationsRemoved: locationsResponse.ok ? Number(await locationsResponse.json()) || 0 : 0,
    failedBatches: Number(!evidenceResponse.ok) + Number(!locationsResponse.ok) + Number(!photosResponse.ok) }

  for (const [bucket, paths] of byBucket) {
    const removed: string[] = []
    for (let start = 0; start < paths.length; start += BATCH_SIZE) {
      const batch = paths.slice(start, start + BATCH_SIZE)
      const response = await fetch(`${supabaseUrl}/storage/v1/object/${bucket}`, {
        method: 'DELETE',
        headers,
        body: JSON.stringify({ prefixes: batch }),
      })
      if (response.ok) {
        removed.push(...batch)
      } else {
        result.failedBatches++
        console.error('purge: storage batch failed', bucket, response.status)
      }
    }
    result.filesRemoved += removed.length

    if (removed.length > 0 && bucket !== 'worker-photo-review') {
      // Solo se eliminan los registros cuyo archivo ya no existe, según la comprobación en SQL.
      const finalize = bucket === 'security-evidence'
        ? await rpc('finalize_security_evidence_purge', { p_paths: removed })
        : await rpc('finalize_storage_purge', { p_bucket: bucket, p_paths: removed })
      if (finalize.ok) result.rowsRemoved += Number(await finalize.json()) || 0
      else {
        result.failedBatches++
        console.error('purge: finalize failed', bucket, finalize.status)
      }
    }
  }

  // Tras aplicar la retención histórica de identidad, elimina también las referencias a las capturas faciales.
  const faces = await rpc('finalize_security_evidence_purge', { p_paths: [] })
  if (!faces.ok) result.failedBatches++

  if (portfolioResponse.ok) {
    const entries = await portfolioResponse.json() as { id: string; path: string }[]
    if (entries.length) {
      const response = await fetch(`${supabaseUrl}/storage/v1/object/worker-portfolio`, {
        method: 'DELETE', headers, body: JSON.stringify({ prefixes: entries.map(({ path }) => path) }),
      })
      await response.body?.cancel()
      if (response.ok) {
        result.filesRemoved += entries.length
        const finalized = await rpc('portfolio_finish_cleanup', { p_ids: entries.map(({ id }) => id) })
        if (!finalized.ok) result.failedBatches++
      } else result.failedBatches++
    }
  } else result.failedBatches++

  console.log('purge: done', JSON.stringify(result))
  return json(result, result.failedBatches > 0 ? 207 : 200)
})

