import assert from 'node:assert/strict'
import test from 'node:test'
import { handleReviewRequest } from '../functions/open-review-file/index.ts'

const project = 'https://synthetic.invalid'
const reviewer = '10000000-0000-4000-8000-000000000001'
const worker = '10000000-0000-4000-8000-000000000002'
const dossier = '10000000-0000-4000-8000-000000000003'
const identity = { workerId: worker, requestId: dossier, kind: 'id_front' }
const env = new Map([
  ['SUPABASE_URL', project],
  ['SUPABASE_PUBLISHABLE_KEYS', '{"default":"sb_publishable_synthetic"}'],
  ['SUPABASE_SECRET_KEYS', '{"default":"sb_secret_synthetic"}'],
])

function request(body, token) {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (token) headers.set('Authorization', `Bearer ${token}`)
  return new Request(`${project}/functions/v1/open-review-file`, { method: 'POST', headers, body: JSON.stringify(body) })
}

function fixture({ bucket = 'identity-documents', file = `${worker}/test.jpg`, found = true, signed, rpcFailure } = {}) {
  const calls = []
  const signatures = new Map()
  let clock = 0
  const fetch = async (input, init = {}) => {
    const path = new URL(input).pathname
    const headers = new Headers(init.headers)
    const body = init.body && JSON.parse(init.body)
    calls.push({ path, body })
    assert.equal(init.redirect, 'error')
    if (path === '/auth/v1/user') {
      assert.equal(headers.get('apikey'), 'sb_publishable_synthetic')
      const caller = headers.get('authorization')
      return caller === 'Bearer expired' ? Response.json({ code: 'bad_jwt' }, { status: 401 }) : Response.json({ id: reviewer })
    }
    if (path.endsWith('/admin_has_aal2')) {
      assert.equal(headers.get('apikey'), 'sb_publishable_synthetic')
      return Response.json(headers.get('authorization') === 'Bearer admin-aal2')
    }
    assert.equal(headers.get('apikey'), 'sb_secret_synthetic')
    assert.equal(headers.get('authorization'), null)
    if (path.startsWith('/rest/v1/rpc/')) {
      assert.equal(body.p_reviewer, reviewer)
      if (rpcFailure) return Response.json(rpcFailure, { status: 404 })
      return Response.json(found ? [{ bucket_id: bucket, object_name: file }] : [])
    }
    assert.equal(path, `/storage/v1/object/sign/${bucket}/${file}`)
    assert.equal(body.expiresIn, 60)
    const token = `synthetic-signature-${signatures.size}`
    signatures.set(token, { path, expires: clock + body.expiresIn })
    return Response.json({ signedURL: signed ?? `${path.replace('/storage/v1', '')}?token=${token}` })
  }
  function download(value, time) {
    clock = time
    const url = new URL(value)
    const issued = signatures.get(url.searchParams.get('token'))
    return issued?.path === url.pathname && time < issued.expires ? 200 : 400
  }
  return { calls, fetch, download }
}

test('visitor and expired session never reach the privileged resolver', async () => {
  const backend = fixture()
  assert.equal((await handleReviewRequest(request(identity), env, backend.fetch)).status, 401)
  assert.equal((await handleReviewRequest(request(identity, 'expired'), env, backend.fetch)).status, 401)
  assert.deepEqual(backend.calls.map(({ path }) => path), ['/auth/v1/user'])
})

test('admin at AAL1, client and worker never reach the privileged resolver', async () => {
  for (const token of ['admin-aal1', 'client', 'worker', 'worker-aal2']) {
    const backend = fixture()
    const response = await handleReviewRequest(request(identity, token), env, backend.fetch)
    assert.equal(response.status, 403)
    assert.deepEqual(await response.json(), { error: 'admin_aal2_required' })
    assert.deepEqual(backend.calls.map(({ path }) => path), ['/auth/v1/user', '/rest/v1/rpc/admin_has_aal2'])
  }
})

test('AAL2 admin can request the three identity images, a certificate, evidence and the proposed profile photo', async () => {
  for (const [body, bucket, rpc] of [
    ...['id_front', 'id_back', 'selfie'].map((kind) => [{ ...identity, kind }, 'identity-documents', 'security_review_file']),
    [{ documentId: dossier }, 'worker-certificates', 'security_review_file'],
    [{ reportId: dossier }, 'security-evidence', 'security_report_file'],
    [{ photoId: dossier }, 'worker-photo-review', 'security_worker_photo_file'],
  ]) {
    const backend = fixture({ bucket })
    const response = await handleReviewRequest(request(body, 'admin-aal2'), env, backend.fetch)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    assert.equal(backend.calls[2].path, `/rest/v1/rpc/${rpc}`)
    if ('kind' in body) {
      assert.deepEqual(backend.calls[2].body, { p_reviewer: reviewer, p_worker_id: worker, p_request_id: dossier, p_kind: body.kind })
    }
    const { signedUrl } = await response.json()
    assert.equal(new URL(signedUrl).pathname, `/storage/v1/object/sign/${bucket}/${worker}/test.jpg`)
  }
})

test('Storage simulation expires a signature at 60 seconds and accepts a newly authorized link', async () => {
  const backend = fixture()
  const first = await handleReviewRequest(request(identity, 'admin-aal2'), env, backend.fetch)
  const { signedUrl: original } = await first.json()
  assert.equal(backend.download(original, 59), 200)
  assert.equal(backend.download(original, 60), 400)
  const refreshed = await handleReviewRequest(request(identity, 'admin-aal2'), env, backend.fetch)
  const { signedUrl: renewed } = await refreshed.json()
  assert.equal(backend.download(renewed, 60), 200)
  assert.equal(backend.download(renewed, 120), 400)
  assert.equal(backend.calls.filter(({ path }) => path.endsWith('/admin_has_aal2')).length, 2)
})

test('browser cannot send arbitrary paths or mix unrelated identifiers', async () => {
  for (const body of [{ path: `${worker}/test.jpg` }, { ...identity, bucket: 'avatars' }, { ...identity, kind: '../avatars' },
    { documentId: dossier, reportId: dossier }, { publishPhotoId: dossier, facePhoto: false, reason: 'Prueba local' }]) {
    const backend = fixture()
    assert.equal((await handleReviewRequest(request(body, 'admin-aal2'), env, backend.fetch)).status, 400)
    assert.equal(backend.calls.length, 0)
  }
})

test('missing database records, wrong bucket, unsafe stored path and wrong signed URL are rejected', async () => {
  for (const [options, status, count] of [
    [{ found: false }, 404, 3],
    [{ bucket: 'worker-certificates' }, 502, 3],
    [{ file: `${worker}/../test.jpg` }, 502, 3],
    [{ signed: 'https://another.invalid/object?token=fixture' }, 502, 4],
    [{ signed: '/object/sign/identity-documents/another.jpg?token=fixture' }, 502, 4],
  ]) {
    const backend = fixture(options)
    const result = await handleReviewRequest(request(identity, 'admin-aal2'), env, backend.fetch)
    assert.equal(result.status, status)
    assert.equal(backend.calls.length, count)
    assert.equal((await result.json()).signedUrl, undefined)
  }
})

test('upstream failures preserve safe diagnostic codes and omit payload details', async () => {
  const backend = fixture({ rpcFailure: { code: 'PGRST202', message: 'synthetic internal record detail' } })
  const response = await handleReviewRequest(request(identity, 'admin-aal2'), env, backend.fetch)
  assert.equal(response.status, 502)
  assert.deepEqual(await response.json(), { error: 'lookup_failed', stage: 'lookup', upstreamStatus: 404, upstreamCode: 'PGRST202' })
})

test('approved publication uses the database-selected paths and can finish after a duplicate copy', async () => {
  const source = `${worker}/avatar-${dossier}.webp`
  const destination = `${worker}/reviewed-${dossier}.webp`
  const publicUrl = `${project}/storage/v1/object/public/avatars/${destination}`
  const note = 'Comprobación sintética del retrato'
  const visits = []
  const backend = fixture()
  const upstream = async (input, init) => {
    const path = new URL(input).pathname
    visits.push(path)
    if (path === '/auth/v1/user' || path.endsWith('/admin_has_aal2')) return backend.fetch(input, init)
    assert.equal(new Headers(init.headers).get('apikey'), 'sb_secret_synthetic')
    const body = JSON.parse(init.body)
    if (path.endsWith('/prepare_worker_photo_publication')) {
      assert.deepEqual(body, { p_reviewer: reviewer, p_photo_id: dossier, p_reason: note })
      return Response.json({ source, destination })
    }
    if (path.endsWith('/object/copy')) {
      assert.deepEqual(body, { bucketId: 'worker-photo-review', sourceKey: source, destinationBucket: 'avatars', destinationKey: destination })
      return Response.json({ statusCode: '409', error: 'Duplicate' }, { status: 400 })
    }
    assert.ok(path.endsWith('/finish_worker_photo_publication'))
    assert.deepEqual(body, { p_reviewer: reviewer, p_photo_id: dossier, p_public_url: publicUrl })
    return new Response(null, { status: 204 })
  }
  const body = { publishPhotoId: dossier, facePhoto: true, reason: note }
  assert.equal((await handleReviewRequest(request(body, 'admin-aal1'), env, upstream)).status, 403)
  assert.equal(visits.length, 2)
  const result = await handleReviewRequest(request(body, 'admin-aal2'), env, upstream)
  assert.equal(result.status, 200)
  assert.deepEqual(await result.json(), { published: true })
  assert.deepEqual(visits.slice(-3), ['/rest/v1/rpc/prepare_worker_photo_publication', '/storage/v1/object/copy', '/rest/v1/rpc/finish_worker_photo_publication'])
})
