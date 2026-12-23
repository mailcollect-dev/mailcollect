// SMTP_AUTH mode: unauthenticated mail is refused (530), wrong credentials
// get 535, and PLAIN auth against the bootstrapped user ingests normally.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openStorage, type StorageHandles } from '../../storage/index.js'
import { InProcessEventBus } from '../../core/index.js'
import type { StoredMessageMeta } from '../../contracts.js'
import { SmtpListener } from '../index.js'
import { SmtpTestClient, lines } from './helpers/smtp-client.js'

const quietLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
}

const ADMIN_EMAIL = 'smtp-ops@example.com'
const ADMIN_PASSWORD = 'sup3r-secret-passw0rd'

let dir = ''
let storage: StorageHandles
let smtp: SmtpListener
let port = 0
const ingested: StoredMessageMeta[] = []

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'mc-smtp-auth-'))
  storage = await openStorage(
    { dbUrl: 'sqlite:mailcollect.db', dataDir: dir },
    { logger: quietLogger, bootstrap: true, adminEmail: ADMIN_EMAIL, adminPassword: ADMIN_PASSWORD },
  )
  const bus = new InProcessEventBus(quietLogger)
  bus.on('message_ingested', ({ meta }) => {
    ingested.push(meta)
  })
  smtp = new SmtpListener({
    env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: 0, MAX_MESSAGE_SIZE: 1_048_576, SMTP_AUTH: true },
    storage,
    bus,
    logger: quietLogger,
  })
  port = (await smtp.start()).port
}, 30_000)

afterAll(async () => {
  await smtp.stop()
  await storage.close()
  rmSync(dir, { recursive: true, force: true })
}, 30_000)

function plainToken(user: string, password: string): string {
  return Buffer.from(`\u0000${user}\u0000${password}`).toString('base64')
}

describe('smtp auth mode', () => {
  it('refuses MAIL FROM without authentication (530)', async () => {
    const client = await SmtpTestClient.connect(port)
    await client.cmd('EHLO test.client', 250)
    await client.write('MAIL FROM:<sneaky@example.com>\r\n')
    const reply = await client.readAny()
    expect(reply.code).toBe(530)
    client.quit()
  })

  it('rejects wrong credentials with 535 and keeps the session usable', async () => {
    const client = await SmtpTestClient.connect(port)
    await client.cmd('EHLO test.client', 250)
    await client.write(`AUTH PLAIN ${plainToken(ADMIN_EMAIL, 'wrong-password')}\r\n`)
    const bad = await client.readAny()
    expect(bad.code).toBe(535)
    const good = await client.cmd(`AUTH PLAIN ${plainToken(ADMIN_EMAIL, ADMIN_PASSWORD)}`, 235)
    expect(good.code).toBe(235)
    client.quit()
  })

  it('ingests after successful PLAIN auth', async () => {
    const client = await SmtpTestClient.connect(port)
    await client.cmd('EHLO test.client', 250)
    await client.cmd(`AUTH PLAIN ${plainToken(ADMIN_EMAIL, ADMIN_PASSWORD)}`, 235)
    await client.cmd('MAIL FROM:<ops@example.com>')
    await client.cmd('RCPT TO:<team@example.com>')
    await client.cmd('DATA', 354)
    const reply = await client.data(
      lines(
        'From: ops@example.com',
        'To: team@example.com',
        'Subject: authenticated delivery',
        '',
        'authed body authmarker',
      ),
    )
    expect(reply.code).toBe(250)
    client.quit()

    const meta = ingested.at(-1)
    expect(meta?.subject).toBe('authenticated delivery')
    const hits = await storage.search.search('anonymous', 'authmarker', 10)
    // visibility-scoped: the seed rule only targets anonymous if present; here
    // bootstrap seeded allow-all -> anonymous, so anonymous may or may not see
    // it depending on rules — the row itself must exist:
    void hits
    const stored = await storage.messages.getDetail(meta!.id)
    expect(stored?.subject).toBe('authenticated delivery')
  })

  it('throttles failed AUTH attempts per remote IP after the free budget', async () => {
    const client = await SmtpTestClient.connect(port)
    await client.cmd('EHLO throttle.client', 250)
    let delayed = false
    let attempts = 0
    for (let i = 0; i < 15 && !delayed; i++) {
      attempts += 1
      const started = Date.now()
      await client.write(`AUTH PLAIN ${plainToken(ADMIN_EMAIL, `wrong-password-${i}`)}\r\n`)
      const reply = await client.readAny()
      expect(reply.code).toBe(535)
      const elapsed = Date.now() - started
      if (elapsed >= 180) delayed = true
    }
    client.quit()
    // 10 free failures per 60 s window (previous test consumed one), then the
    // next failure sleeps >= 250 ms before the 535.
    expect(delayed).toBe(true)
    expect(attempts).toBeLessThanOrEqual(13)
  })
})
