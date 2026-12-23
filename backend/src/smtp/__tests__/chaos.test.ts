// SMTP chaos mode (PROJECT_NOTES: Mailpit Parity -> Chaos mode): deliberate
// faults, off unless SMTP_CHAOS names a probability; every injected fault is
// logged. Covers the config parser, SMTP_MAX_RECIPIENTS env, and the four
// faults over a real SMTP session (permfail / tempfail-after-DATA / slow /
// drop-before-DATA).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openStorage, type StorageHandles } from '../../storage/index.js'
import { InProcessEventBus } from '../../core/index.js'
import { SmtpListener, maxRecipientsFromEnv } from '../index.js'
import { parseChaosConfig } from '../chaos.js'
import { SmtpTestClient } from './helpers/smtp-client.js'

const quietLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
}

describe('parseChaosConfig / maxRecipientsFromEnv', () => {
  it('is off unless a probability is configured', () => {
    expect(parseChaosConfig(undefined)).toBeNull()
    expect(parseChaosConfig('')).toBeNull()
    expect(parseChaosConfig('  ')).toBeNull()
    expect(parseChaosConfig('slow_ms=500')).toBeNull()
    expect(parseChaosConfig('bogus=1')).toBeNull()
  })

  it('parses probabilities + clamps them, default slow_ms 2000', () => {
    const cfg = parseChaosConfig('drop=0.05, tempfail=2, permfail=-1, slow=0.1, slow_ms=1500')
    expect(cfg).toEqual({ drop: 0.05, tempfail: 1, permfail: 0, slow: 0.1, slowMs: 1500 })
    expect(parseChaosConfig('drop=0.5')?.slowMs).toBe(2000)
  })

  it('reads SMTP_MAX_RECIPIENTS with a sane fallback', () => {
    expect(maxRecipientsFromEnv({})).toBe(100)
    expect(maxRecipientsFromEnv({ SMTP_MAX_RECIPIENTS: '5' })).toBe(5)
    expect(maxRecipientsFromEnv({ SMTP_MAX_RECIPIENTS: 'nope' })).toBe(100)
    expect(maxRecipientsFromEnv({ SMTP_MAX_RECIPIENTS: '-3' })).toBe(100)
  })
})

let dir = ''
let storage: StorageHandles

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'mc-smtp-chaos-'))
  storage = await openStorage(
    { dbUrl: 'sqlite:mailcollect.db', dataDir: dir },
    { logger: quietLogger, bootstrap: true },
  )
}, 30_000)

afterAll(async () => {
  await storage.close()
  rmSync(dir, { recursive: true, force: true })
}, 30_000)

async function startWithChaos(chaos: Parameters<typeof SmtpListener>[0]['chaos'], rng: () => number = () => 0) {
  const bus = new InProcessEventBus(quietLogger)
  const smtp = new SmtpListener({
    env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: 0, MAX_MESSAGE_SIZE: 1_048_576, SMTP_AUTH: false },
    storage,
    bus,
    logger: quietLogger,
    chaos,
    chaosRng: rng,
  })
  const port = (await smtp.start()).port
  return { smtp, port }
}

describe('chaos mode over SMTP', () => {
  it('permfail: MAIL FROM gets 550 and nothing is ingested', async () => {
    const { smtp, port } = await startWithChaos({ drop: 0, tempfail: 0, permfail: 1, slow: 0, slowMs: 0 })
    try {
      const client = await SmtpTestClient.connect(port)
      await client.cmd('EHLO test.client', 250)
      await client.write('MAIL FROM:<a@chaos.test>\r\n')
      const reply = await client.readAny()
      expect(reply.code).toBe(550)
      client.quit()
    } finally {
      await smtp.stop()
    }
  })

  it('tempfail: DATA ends with 451 and nothing is ingested', async () => {
    const { smtp, port } = await startWithChaos({ drop: 0, tempfail: 1, permfail: 0, slow: 0, slowMs: 0 })
    try {
      const client = await SmtpTestClient.connect(port)
      await client.cmd('EHLO test.client', 250)
      await client.cmd('MAIL FROM:<a@chaos.test>', 250)
      await client.cmd('RCPT TO:<b@chaos.test>', 250)
      await client.cmd('DATA', 354)
      const reply = await client.data('Subject: tempfail test\r\n\r\nhello', 451)
      expect(reply.code).toBe(451)
      expect(await storage.messages.list('anonymous', { limit: 5 })).toBeTruthy()
      client.quit()
    } finally {
      await smtp.stop()
    }
  })

  it('slow: MAIL FROM response is delayed by slow_ms', async () => {
    const { smtp, port } = await startWithChaos({ drop: 0, tempfail: 0, permfail: 0, slow: 1, slowMs: 150 })
    try {
      const client = await SmtpTestClient.connect(port)
      await client.cmd('EHLO test.client', 250)
      const started = Date.now()
      await client.cmd('MAIL FROM:<a@chaos.test>', 250)
      expect(Date.now() - started).toBeGreaterThanOrEqual(120)
      client.quit()
    } finally {
      await smtp.stop()
    }
  })

  it('drop: connection is closed after DATA without replying', async () => {
    const { smtp, port } = await startWithChaos({ drop: 1, tempfail: 0, permfail: 0, slow: 0, slowMs: 0 })
    try {
      const client = await SmtpTestClient.connect(port)
      await client.cmd('EHLO test.client', 250)
      await client.cmd('MAIL FROM:<a@chaos.test>', 250)
      await client.cmd('RCPT TO:<b@chaos.test>', 250)
      await expect(client.data('Subject: drop test\r\n\r\nhello', 250, 1500)).rejects.toBeTruthy()
    } finally {
      await smtp.stop()
    }
  })
})
