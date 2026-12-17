// System routes and error-envelope plumbing: healthz/metrics on both prefixes,
// unknown-route envelope, Fastify content-type failures (415
// UNSUPPORTED_MEDIA_TYPE for wrong media type, 400 VALIDATION for malformed
// JSON), rate-limit headers, metrics counters fed by the bus, and the
// METRICS_TOKEN gate in both open and gated modes (L2 + L4 backlog).
import { describe, it, expect, afterEach } from 'vitest'
import { makeApi, seedMessage, makeUser, issueToken, call, body, expectEnvelope, type TestApi } from './helpers.js'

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

  it('unsupported media type -> 415 UNSUPPORTED_MEDIA_TYPE envelope', async () => {
    api = await makeApi()
    const res = await call(api.app, 'POST', '/api/v1/auth/login', {
      body: '<x/>',
      headers: { 'content-type': 'application/xml' },
    })
    expectEnvelope(res, 415, 'UNSUPPORTED_MEDIA_TYPE')
  })

  it('text/plain body on a JSON route -> 415 UNSUPPORTED_MEDIA_TYPE (not 422)', async () => {
    // L2 backlog: text/plain used to ride Fastify's built-in text parser into
    // the zod layer and fail as 422 VALIDATION. The parser is removed in
    // app.ts, so the contract error is raised at the content-type stage.
    api = await makeApi()
    const res = await call(api.app, 'POST', '/api/v1/auth/login', {
      body: 'email=admin@api.test',
      headers: { 'content-type': 'text/plain' },
    })
    expectEnvelope(res, 415, 'UNSUPPORTED_MEDIA_TYPE')
    const patch = await call(api.app, 'PATCH', '/api/v1/admin/settings', {
      token: await issueToken(api, api.adminId, 'admin'),
      body: 'retention=1',
      headers: { 'content-type': 'text/plain' },
    })
    expectEnvelope(patch, 415, 'UNSUPPORTED_MEDIA_TYPE')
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

// L4 backlog: /metrics is open by default (zero-config, PROJECT_NOTES parity)
// and gated by METRICS_TOKEN when set: Bearer <token> OR an admin session.
describe('metrics token gate (METRICS_TOKEN)', () => {
  let api: TestApi | null = null
  afterEach(async () => {
    if (api) await api.close()
    api = null
    delete process.env.METRICS_TOKEN
  })

  it('unset -> /metrics stays open on both prefixes', async () => {
    api = await makeApi()
    for (const url of ['/metrics', '/api/v1/metrics']) {
      const res = await call(api.app, 'GET', url)
      expect(res.statusCode, url).toBe(200)
      expect(res.body).toContain('mailcollect_ws_connections')
    }
  })

  it('empty -> treated as unset (open default preserved)', async () => {
    process.env.METRICS_TOKEN = ''
    api = await makeApi()
    expect((await call(api.app, 'GET', '/metrics')).statusCode).toBe(200)
  })

  it('set -> bearer and admin-session modes on both prefixes; anonymous/user refused', async () => {
    process.env.METRICS_TOKEN = 'scrape-secret-42'
    api = await makeApi()

    // anonymous scrapers now need the token
    expectEnvelope(await call(api.app, 'GET', '/metrics'), 401, 'AUTH_REQUIRED')
    expectEnvelope(await call(api.app, 'GET', '/api/v1/metrics'), 401, 'AUTH_REQUIRED')
    // wrong bearer -> the auth layer refuses it as a bad credential
    expectEnvelope(
      await call(api.app, 'GET', '/metrics', { headers: { authorization: 'Bearer not-my-token' } }),
      401,
      'AUTH_INVALID',
    )

    // scraper mode: exact METRICS_TOKEN bearer
    for (const url of ['/metrics', '/api/v1/metrics']) {
      const res = await call(api.app, 'GET', url, {
        headers: { authorization: 'Bearer scrape-secret-42' },
      })
      expect(res.statusCode, url).toBe(200)
      expect(res.body).toContain('mailcollect_messages_received_total')
    }

    // admin-session mode: admin API token also unlocks
    const adminTok = await issueToken(api, api.adminId, 'admin')
    expect((await call(api.app, 'GET', '/metrics', { token: adminTok })).statusCode).toBe(200)

    // non-admin authenticated user -> 403
    const userTok = await issueToken(api, (await makeUser(api, 'viewer@api.test')).id)
    expectEnvelope(await call(api.app, 'GET', '/metrics', { token: userTok }), 403, 'FORBIDDEN')

    // the metrics token grants nothing beyond /metrics (admin route stays 401)
    expectEnvelope(
      await call(api.app, 'GET', '/api/v1/admin/users', {
        headers: { authorization: 'Bearer scrape-secret-42' },
      }),
      401,
      'AUTH_REQUIRED',
    )

    // healthz stays unauthenticated regardless
    expect((await call(api.app, 'GET', '/healthz')).statusCode).toBe(200)
  })
})
