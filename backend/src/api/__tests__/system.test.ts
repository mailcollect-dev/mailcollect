// System routes and error-envelope plumbing: healthz/metrics on both prefixes,
// unknown-route envelope, Fastify content-type failures surfaced as VALIDATION,
// rate-limit headers, metrics counters fed by the bus.
import { describe, it, expect, afterEach } from 'vitest'
import { makeApi, seedMessage, call, body, expectEnvelope, type TestApi } from './helpers.js'

describe('system + error envelope', () => {
  let api: TestApi | null = null
  afterEach(async () => {
    if (api) await api.close()
    api = null
  })

  it('GET /healthz and /api/v1/healthz -> { ok: true, checks.db: ok }', async () => {
    api = await makeApi()
    for (const url of ['/healthz', '/api/v1/healthz']) {
      const res = await call(api.app, 'GET', url)
      expect(res.statusCode, url).toBe(200)
      expect(body(res).ok).toBe(true)
      expect(body(res).checks.db).toBe('ok')
    }
  })

  it('GET /metrics and /api/v1/metrics -> prometheus text with mailcollect_* series', async () => {
    api = await makeApi()
    for (const url of ['/metrics', '/api/v1/metrics']) {
      const res = await call(api.app, 'GET', url)
      expect(res.statusCode, url).toBe(200)
      expect(String(res.headers['content-type'])).toContain('text/plain')
      expect(res.body).toContain('mailcollect_messages_received_total')
      expect(res.body).toContain('mailcollect_release_attempts_total')
      expect(res.body).toContain('mailcollect_ws_connections')
      expect(res.body).toContain('mailcollect_store_bytes')
    }
  })

  it('bus message_ingested feeds the messages-received counter (metrics off the request path)', async () => {
    api = await makeApi()
    const meta = await seedMessage(api, { id: 'cnt1', from: 'm@x.test', subject: 'count me', body: 'x' })
    api.bundle.bus.emit('message_ingested', { meta })
    for (let i = 0; i < 40; i++) {
      const res = await call(api.app, 'GET', '/metrics')
      if (/mailcollect_messages_received_total 1\b/.test(res.body)) return
      await new Promise((r) => setTimeout(r, 25))
    }
    expect.fail('messages_received counter never reached 1')
  })

  it('unknown route -> 404 NOT_FOUND envelope (also under unknown mc prefix)', async () => {
    api = await makeApi()
    expectEnvelope(await call(api.app, 'GET', '/api/v1/definitely/not/here'), 404, 'NOT_FOUND')
    expectEnvelope(await call(api.app, 'POST', '/totally-bogus'), 404, 'NOT_FOUND')
  })

  it('malformed JSON body -> 400 VALIDATION envelope (not 500)', async () => {
    api = await makeApi()
    const res = await call(api.app, 'POST', '/api/v1/auth/login', {
      body: '{ this is not json',
      headers: { 'content-type': 'application/json' },
    })
    expectEnvelope(res, 400, 'VALIDATION')
  })

  it('unsupported media type -> 415 VALIDATION envelope', async () => {
    api = await makeApi()
    // text/plain has a built-in Fastify v5 parser, so use a genuinely
    // unregistered type for the 415 path.
    const res = await call(api.app, 'POST', '/api/v1/auth/login', {
      body: '<x/>',
      headers: { 'content-type': 'application/xml' },
    })
    expectEnvelope(res, 415, 'VALIDATION')
  })

  it('text/plain body on a JSON route fails validation, not a 5xx', async () => {
    api = await makeApi()
    const res = await call(api.app, 'POST', '/api/v1/auth/login', {
      body: 'email=admin@api.test',
      headers: { 'content-type': 'text/plain' },
    })
    expectEnvelope(res, 422, 'VALIDATION')
  })

  it('rate limiting is on: x-ratelimit headers present, healthz/metrics exempt', async () => {
    api = await makeApi()
    const res = await call(api.app, 'GET', '/api/v1/messages')
    expect(String(res.headers['x-ratelimit-limit'])).toBe('500')
    const h = await call(api.app, 'GET', '/healthz')
    expect(h.headers['x-ratelimit-limit']).toBeUndefined()
  })

  it('method not allowed on a real path stays a clean envelope (4xx, never 5xx)', async () => {
    api = await makeApi()
    const res = await call(api.app, 'DELETE', '/api/v1/search')
    expect(res.statusCode).toBeGreaterThanOrEqual(400)
    expect(res.statusCode).toBeLessThan(500)
    const parsed = res.json() as { error?: { code?: string } }
    expect(parsed.error?.code).toBeTruthy()
  })
})
