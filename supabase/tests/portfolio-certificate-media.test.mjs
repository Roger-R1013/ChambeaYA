import assert from 'node:assert/strict'
import test from 'node:test'
import { handleCertificateCopy } from '../functions/open-certificate-copy/index.ts'
import { handlePortfolio } from '../functions/worker-portfolio/index.ts'

const id = '11111111-1111-4111-8111-111111111111'
const worker = '22222222-2222-4222-8222-222222222222'
const other = '33333333-3333-4333-8333-333333333333'
const project = 'https://scope.example.invalid'
const env = { get: (name) => ({ SUPABASE_URL: project, SUPABASE_ANON_KEY: 'public-key', SUPABASE_SERVICE_ROLE_KEY: 'backend-key' })[name] }
const request = (body, token = 'public-key') => new Request(`${project}/edge`, {
  method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})
const jpeg = Uint8Array.from([
  0xff, 0xd8,
  0xff, 0xe1, 0, 6, 69, 88, 73, 70,
  0xff, 0xc0, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0,
  0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0,
  1, 0xff, 0xd9,
])
const pdf = '%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\nstartxref\n42\n%%EOF\n'

test('a public certificate is streamed as an attachment from the resolved private original', async () => {
  const original = `${worker}/certificate-${id}.pdf`
  let lookups = 0
  const res = await handleCertificateCopy(request({ scope: 'public', versionId: id, workerId: worker }), env, async (url) => {
    if (url.endsWith('/resolve_certificate_copy')) { lookups++; return Response.json(original) }
    assert.equal(url, `${project}/storage/v1/object/authenticated/worker-certificates/${original}`)
    return new Response(pdf, { headers: { 'Content-Type': 'application/pdf' } })
  })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'application/octet-stream')
  assert.equal(res.headers.get('content-disposition'), 'attachment')
  assert.equal(res.headers.get('x-certificate-format'), 'pdf')
  assert.equal(await res.text(), pdf)
  assert.equal(lookups, 2)
})

test('a PDF with a misleading type is rejected and a concurrent withdrawal stops delivery', async () => {
  for (const [contents, revoked, expected] of [['invalid bytes', false, 422], [pdf, true, 404]]) {
    let lookups = 0
    const res = await handleCertificateCopy(request({ scope: 'public', versionId: id, workerId: worker }), env, async (url) => {
      if (url.endsWith('/resolve_certificate_copy')) return Response.json(++lookups > 1 && revoked ? null : `${worker}/certificate-${id}.pdf`)
      return new Response(contents, { headers: { 'Content-Type': 'application/pdf' } })
    })
    assert.equal(res.status, expected)
  }
})

test('the legacy certificate-copy bucket is still supported and JPEG metadata is removed', async () => {
  const res = await handleCertificateCopy(request({ scope: 'public', versionId: id, workerId: worker }), env, async (url) => {
    if (url.endsWith('/resolve_certificate_copy')) return Response.json(`${worker}/${id}.jpg`)
    assert.equal(url, `${project}/storage/v1/object/authenticated/professional-certificate-copies/${worker}/${id}.jpg`)
    return new Response(jpeg, { headers: { 'Content-Type': 'image/jpeg' } })
  })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('x-certificate-format'), 'jpg')
  assert.equal((await res.arrayBuffer()).byteLength, jpeg.length - 8)
})

test('portfolio accepts only authenticated and validated photos, stripping metadata before upload', async () => {
  const imageRequest = (body, token) => new Request(`${project}/edge`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/jpeg',
      'x-portfolio-post': other, 'x-portfolio-photo': id }, body,
  })
  let stored = false
  const upstream = async (url, options) => {
    if (url.endsWith('/auth/v1/user')) return Response.json({ id: worker })
    if (url.endsWith('/portfolio_reserve_photo')) {
      assert.deepEqual(JSON.parse(options.body), { p_worker: worker, p_post: other, p_photo: id })
      return Response.json(false)
    }
    if (url.endsWith('/portfolio_ready_photo')) return Response.json(stored)
    assert.equal(url, `${project}/storage/v1/object/worker-portfolio/${worker}/${id}.jpg`)
    assert.equal(options.body.length, jpeg.length - 8)
    stored = true
    return Response.json({})
  }
  assert.equal((await handlePortfolio(imageRequest(jpeg, 'public-key'), env, upstream)).status, 401)
  assert.equal((await handlePortfolio(imageRequest('wrong format', 'session'), env, upstream)).status, 422)
  assert.equal(stored, false)
  assert.equal((await handlePortfolio(imageRequest(jpeg, 'session'), env, upstream)).status, 200)
  assert.equal(stored, true)
})

test('portfolio denies hidden photos and rechecks visibility after the download', async () => {
  let reads = 0
  let lookups = 0
  const upstream = async (url) => {
    if (url.endsWith('/portfolio_public_asset')) return Response.json(++lookups === 1 ? `${worker}/${id}.jpg` : null)
    reads++
    return new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } })
  }
  const open = () => request({ action: 'open', photo: id })
  assert.equal((await handlePortfolio(open(), env, upstream)).status, 404)
  assert.equal((await handlePortfolio(open(), env, upstream)).status, 404)
  assert.equal(reads, 1)
})

test('cleanup is acknowledged only after Storage succeeds', async () => {
  for (const deleted of [false, true]) {
    let finalized = false
    const status = await handlePortfolio(request({ action: 'cleanup' }, 'session'), env, async (url, options) => {
      if (url.endsWith('/auth/v1/user')) return Response.json({ id: worker })
      if (url.endsWith('/portfolio_cleanup_batch')) return Response.json([{ id, path: `${worker}/${id}.jpg` }])
      if (url.endsWith('/portfolio_finish_cleanup')) { finalized = true; return new Response(null, { status: 204 }) }
      assert.equal(options.method, 'DELETE')
      assert.deepEqual(JSON.parse(options.body), { prefixes: [`${worker}/${id}.jpg`] })
      return new Response(null, { status: deleted ? 200 : 502 })
    })
    assert.equal(status.status, deleted ? 200 : 502)
    assert.equal(finalized, deleted)
  }
})
