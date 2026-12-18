// Regression suite for critic-backend findings (round: score 8.0, gate fail).
// H1: rate limiting must answer 429 RATE_LIMITED (was 500 INTERNAL because
//     @fastify/rate-limit v11 throws errorResponseBuilder's return value
//     verbatim — bare object, no statusCode).
// M2: JWT/API tokens in ?access_token= must never appear in request logs.
// M3: a bogus cursor must be a VALIDATION error, not a silent page-1 restart.
import { describe, expect, it } from 'vitest'
import type { FastifyBaseLogger } from 'fastify'
import { makeApi, issueToken, makeUser, call, body, expectEnvelope, ADMIN_EMAIL, ADMIN_PASSWORD } from './helpers.js'

describe('rate limiting (H1)', () => {
  it('login hammer -> 429 RATE_LIMITED envelope + retry-after, never 500', async () => {
    const api = await makeApi()
    try {
      let limited: Awaited<ReturnType<typeof call>> | null = null
      for (let i = 1; i <= 25; i++) {
        const res = await call(api.app, 'POST', '/api/v1/auth/login', {
          body: { email: ADMIN_EMAIL, password: `${ADMIN_PASSWORD}-wrong-${String(i)}` },
        })
        expect(res.statusCode, `attempt ${String(i)} must never be 500`).not.toBe(500)
        if (res.statusCode === 429) {
          limited = res
          break
        }
      }
      expect(limited, 'login limiter (20/min) never fired in 25 attempts').not.toBeNull()
      expectEnvelope(limited as Awaited<ReturnType<typeof call>>, 429, 'RATE_LIMITED')
      const retryAfter = (limited as { headers: Record<string, string> }).headers['retry-after']
      expect(Number(retryAfter)).toBeGreaterThan(0)
    } finally {
      await api.close()
    }
  })
})

describe('request-log secret scrubbing (M2)', () => {
  it('?access_token= JWT never reaches log output', async () => {
    const lines: string[] = []
    const collector = {
      info: (obj: unknown, msg?: string) => lines.push(JSON.stringify(obj ?? '') + String(msg ?? '')),
      warn: (obj: unknown, msg?: string) => lines.push(JSON.stringify(obj ?? '') + String(msg ?? '')),
      error: (obj: unknown, msg?: string) => lines.push(JSON.stringify(obj ?? '') + String(msg ?? '')),
      fatal: (obj: unknown, msg?: string) => lines.push(JSON.stringify(obj ?? '') + String(msg ?? '')),
      trace: () => undefined,
      debug: () => undefined,
      child: () => collector,
      level: 'info',
    } as unknown as FastifyBaseLogger

    const api = await makeApi({ logger: collector })
    try {
      const login = await call(api.app, 'POST', '/api/v1/auth/login', {
        body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
      })
      expect(login.statusCode).toBe(200)
      const jwt: string = body(login).accessToken
      const res = await call(api.app, 'GET', `/api/v1/messages?access_token=${jwt}`)
      expect(res.statusCode).toBe(200)
      const joined = lines.join('\n')
      expect(joined, 'token leaked verbatim into request logs').not.toContain(jwt)
      expect(joined).toContain('access_token=***')
    } finally {
      await api.close()
    }
  })
})

describe('cursor validation (M3)', () => {
  it('bogus cursor -> 400 VALIDATION; valid cursor still paginates', async () => {
    const api = await makeApi()
    try {
      const user = await makeUser(api, 'cursor@api.test')
      const token = await issueToken(api, user.id)
      const bad = await call(api.app, 'GET', '/api/v1/messages?cursor=zzz-not-a-cursor', { token })
      expectEnvelope(bad, 400, 'VALIDATION')

      const page1 = await call(api.app, 'GET', '/api/v1/messages?limit=1', { token })
      expect(page1.statusCode).toBe(200)
      const c = body(page1).nextCursor
      if (c) {
        const page2 = await call(api.app, 'GET', `/api/v1/messages?limit=1&cursor=${encodeURIComponent(c)}`, { token })
        expect(page2.statusCode).toBe(200)
      }
      const badThread = await call(api.app, 'GET', '/api/v1/threads?cursor=%%%', { token })
      expect(badThread.statusCode).toBe(400)
    } finally {
      await api.close()
    }
  })
})

// Pentest regressions (docs/reports/pentest/, PT-01/PT-05, 2026-12-18):
// PT-01: CORS must NOT reflect arbitrary origins with credentials (a hostile
//        page could credentialed-READ user data). Default: no CORS headers at
//        all; MC_CORS_ORIGINS opts specific origins in.
// PT-05: baseline security headers on every API response.
describe('cors + security headers (pentest PT-01/PT-05)', () => {
  it('arbitrary Origin gets NO access-control headers; response carries nosniff/DENY/no-referrer', async () => {
    const api = await makeApi()
    try {
      const res = await api.app.inject({
        method: 'GET',
        url: '/healthz',
        headers: { origin: 'http://evil.example' },
      })
      expect(res.statusCode).toBe(200)
      expect(res.headers['access-control-allow-origin']).toBeUndefined()
      expect(res.headers['access-control-allow-credentials']).toBeUndefined()
      expect(res.headers['x-content-type-options']).toBe('nosniff')
      expect(res.headers['x-frame-options']).toBe('DENY')
      expect(res.headers['referrer-policy']).toBe('no-referrer')
    } finally {
      await api.close()
    }
  })

  it('MC_CORS_ORIGINS allowlists exactly the named origin', async () => {
    process.env.MC_CORS_ORIGINS = 'http://good.example'
    try {
      const api = await makeApi()
      try {
        const good = await api.app.inject({ method: 'GET', url: '/healthz', headers: { origin: 'http://good.example' } })
        expect(good.headers['access-control-allow-origin']).toBe('http://good.example')
        expect(good.headers['access-control-allow-credentials']).toBe('true')
        const bad = await api.app.inject({ method: 'GET', url: '/healthz', headers: { origin: 'http://evil.example' } })
        expect(bad.headers['access-control-allow-origin']).toBeUndefined()
      } finally {
        await api.close()
      }
    } finally {
      delete process.env.MC_CORS_ORIGINS
    }
  })
})
