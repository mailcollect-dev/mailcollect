// Integration: startBackend() with the jobs wave wired in (index.ts).
// Real boot on ephemeral ports: SMTP ingest -> admin release replay via the
// REST route -> NEW row -> forward 503 UPSTREAM_UNAVAILABLE -> clean drain.
import { describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pino } from 'pino'
import type { AppEnv, StoredMessageMeta } from '../../contracts.js'
import { startBackend } from '../../index.js'
import { sendRawMail } from '../smtp-client.js'

const ADMIN_EMAIL = 'admin@wiring.jobs.test'
const ADMIN_PASSWORD = 'admin-pass-123'

describe('startBackend jobs wiring', () => {
  it('ingest -> release replay lands a second row; forward without relay -> 503; shutdown drains', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'mc-jobs-wiring-'))
    const env: AppEnv = {
      NODE_ENV: 'test',
      DATA_DIR: dir,
      DB_URL: 'test.db',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: 0,
      HTTP_PORT: 0,
      JWT_SECRET: 'vitest-jobs-wiring-secret-0123',
      ADMIN_EMAIL,
      ADMIN_PASSWORD,
      MAX_MESSAGE_SIZE: 1_048_576,
      SMTP_AUTH: false,
      TZ: 'UTC',
    }
    const backend = await startBackend({ env, logger: pino({ level: 'silent' }) })
    try {
      const addr = await backend.listen()
      expect(addr.smtpPort).toBeGreaterThan(0)

      // 1) SMTP ingest of one message through the live listener.
      const ingested: StoredMessageMeta[] = []
      backend.bus.on('message_ingested', (p) => {
        ingested.push(p.meta)
      })
      await sendRawMail({
        host: addr.smtpHost,
        port: addr.smtpPort,
        mailFrom: 'app@wiring.test',
        rcptTo: ['catch@wiring.test'],
        raw: Buffer.from(
          ['From: app@wiring.test', 'To: catch@wiring.test', 'Subject: wire one', '', 'hello wiring'].join('\r\n'),
          'utf8',
        ),
      })
      await untilCount(backend, 1)
      const original = ingested[0]!

      // 2) admin token + REST replay through the release route (real Releaser now).
      const admin = await backend.storage.users.getUserByEmail(ADMIN_EMAIL)
      expect(admin).not.toBeNull()
      const { token } = await backend.storage.users.createApiToken(admin!.id, { label: 'jobs-wiring-test', scope: 'admin' })

      const replayRes = await backend.app.inject({
        method: 'POST',
        url: `/api/v1/messages/${original.id}/release`,
        headers: { authorization: `Bearer ${token}` },
        payload: { mode: 'replay' },
      })
      expect(replayRes.statusCode).toBe(200)
      expect(replayRes.json()).toEqual({ ok: true, mode: 'replay' })

      await untilCount(backend, 2)
      const listRes = await backend.app.inject({
        method: 'GET',
        url: '/api/v1/messages?limit=10',
        headers: { authorization: `Bearer ${token}` },
      })
      const list = listRes.json() as { total: number; items: Array<{ subject: string }> }
      expect(list.total).toBe(2)
      expect(list.items.every((m) => m.subject === 'wire one')).toBe(true)

      // Audit trail belongs to the route — exactly one success entry, no double logs.
      const audit = await backend.storage.admin.listAudit(50)
      const replayAudits = audit.filter((e) => e.action === 'message.release.replay')
      expect(replayAudits).toHaveLength(1)
      expect(replayAudits[0]!.actorUserId).toBe(admin!.id)

      // 3) forward without MC_FORWARD_RELAY -> 503 UPSTREAM_UNAVAILABLE envelope.
      const fwdRes = await backend.app.inject({
        method: 'POST',
        url: `/api/v1/messages/${original.id}/release`,
        headers: { authorization: `Bearer ${token}` },
        payload: { mode: 'forward', to: ['someone@example.test'] },
      })
      expect(fwdRes.statusCode).toBe(503)
      expect((fwdRes.json() as { error: { code: string } }).error.code).toBe('UPSTREAM_UNAVAILABLE')

      // 4) drain: HTTP -> SMTP/jobs -> bus -> storage, no unhandled rejects.
      await backend.shutdown()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 30_000)
})

async function untilCount(backend: Awaited<ReturnType<typeof startBackend>>, expected: number): Promise<void> {
  const deadline = Date.now() + 5000
  for (;;) {
    const stats = await backend.storage.messages.stats()
    if (stats.count >= expected) return
    if (Date.now() >= deadline) throw new Error(`expected ${expected} messages, got ${stats.count}`)
    await new Promise((r) => setTimeout(r, 25))
  }
}
