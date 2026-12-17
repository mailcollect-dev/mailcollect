// End-to-end SMTP ingest against a real openStorage (temp sqlite + file store)
// and the real InProcessEventBus, driven by a raw node:net SMTP client.
// Covers: multipart parse -> meta rows, raw .eml on disk, attachment files,
// FTS hit, bus event, generated/normalized/missing Message-IDs, duplicate
// Message-IDs as separate rows, oversize 552, too-many-recipients 452.
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { openStorage, ANONYMOUS_USER_ID, type StorageHandles } from '../../storage/index.js'
import { InProcessEventBus } from '../../core/index.js'
import type { StoredMessageMeta } from '../../contracts.js'
import { SmtpListener, GENERATED_MESSAGE_ID_DOMAIN } from '../index.js'
import { SmtpTestClient, lines } from './helpers/smtp-client.js'

// storage's Logger: (msg, meta) — core/smtp's: (obj, msg). Different shapes, two adapters.
const storageLogger = {
  info: (_msg?: string, _meta?: Record<string, unknown>) => {},
  warn: (msg: string, meta?: Record<string, unknown>) => console.warn(`[storage] ${msg}`, meta ?? {}),
  error: (msg: string, meta?: Record<string, unknown>) => console.error(`[storage] ${msg}`, meta ?? {}),
}
const busLogger = {
  warn: (obj: unknown, msg?: string) => console.warn(`[bus] ${msg ?? ''}`, obj ?? {}),
}
const smtpLogger = {
  info: () => {},
  warn: (obj: Record<string, unknown>, msg?: string) => console.warn(`[smtp] ${msg ?? ''}`, obj ?? {}),
  error: (obj: Record<string, unknown>, msg?: string) => console.error(`[smtp] ${msg ?? ''}`, obj ?? {}),
}

const MAX_SIZE = 2048

let dir = ''
let storage: StorageHandles
let bus: InProcessEventBus
let smtp: SmtpListener
let port = 0
const ingested: StoredMessageMeta[] = []

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'mc-smtp-'))
  storage = await openStorage({ dbUrl: 'sqlite:mailcollect.db', dataDir: dir }, { logger: storageLogger, bootstrap: true })
  bus = new InProcessEventBus(busLogger)
  bus.on('message_ingested', ({ meta }) => {
    ingested.push(meta)
  })
  smtp = new SmtpListener({
    env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: 0, MAX_MESSAGE_SIZE: MAX_SIZE, SMTP_AUTH: false },
    storage,
    bus,
    logger: smtpLogger,
    maxRecipients: 2,
  })
  port = (await smtp.start()).port
}, 30_000)

afterAll(async () => {
  await smtp.stop()
  await storage.close()
  rmSync(dir, { recursive: true, force: true })
}, 30_000)

async function connectedClient(): Promise<SmtpTestClient> {
  const client = await SmtpTestClient.connect(port)
  await client.cmd('EHLO test.client', 250)
  return client
}

describe('smtp ingest (open catcher)', () => {
  it(
    'accepts a multipart message: row + raw file + attachments + FTS + bus event',
    async () => {
      const client = await connectedClient()
      await client.cmd('MAIL FROM:<alice@example.com>')
      await client.cmd('RCPT TO:<first@example.com>')
      await client.cmd('RCPT TO:<second@example.com>')
      await client.cmd('DATA', 354)
      const reply = await client.data(
        lines(
          'From: Alice <alice@example.com>',
          'To: first@example.com, second@example.com',
          'Cc: cc@example.com',
          'Subject: Zeta report',
          'Message-ID: <dup-42@mailcollect.test>',
          'Date: Wed, 01 Jan 2026 00:00:00 +0000',
          'X-Custom-Trace: trace-77',
          'MIME-Version: 1.0',
          'Content-Type: multipart/mixed; boundary="MCBOUND"',
          '',
          '--MCBOUND',
          'Content-Type: text/plain; charset=utf-8',
          '',
          'The body contains zzyzneedle for full-text search.',
          '--MCBOUND',
          'Content-Type: text/html; charset=utf-8',
          '',
          '<p>HTML part with <b>markup</b></p>',
          '--MCBOUND',
          'Content-Type: application/octet-stream',
          'Content-Disposition: attachment; filename="note.bin"',
          '',
          'attachpayload-123',
          '--MCBOUND--',
        ),
      )
      expect(reply.code).toBe(250)
      client.quit()

      const meta = ingested.at(-1)
      expect(meta, 'bus event fired with meta').toBeDefined()
      expect(meta!.from).toBe('alice@example.com')
      expect(meta!.to).toEqual(['first@example.com', 'second@example.com'])
      expect(meta!.cc).toEqual(['cc@example.com'])
      expect(meta!.subject).toBe('Zeta report')
      expect(meta!.messageId).toBe('<dup-42@mailcollect.test>')
      expect(meta!.size).toBeGreaterThan(0)
      expect(meta!.bodyText).toContain('zzyzneedle')
      expect(meta!.headers?.['x-custom-trace']).toBe('trace-77')
      expect(meta!.receivedAt).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/)

      // raw .eml saved first, on disk under the data dir
      expect(existsSync(path.join(storage.files.rootDir, meta!.rawPath))).toBe(true)
      const raw = await storage.files.readRaw(meta!.rawPath)
      expect(raw.toString()).toContain('zzyzneedle')

      // attachment file exists with exact bytes + metadata row
      expect(meta!.attachments).toHaveLength(1)
      const att = meta!.attachments[0]!
      expect(att.filename).toBe('note.bin')
      expect(att.mimeType).toBe('application/octet-stream')
      expect(att.size).toBe(Buffer.from('attachpayload-123').length)
      const attBytes = await storage.files.read(att.path)
      expect(attBytes.toString()).toBe('attachpayload-123')

      // metadata row round-trips through the store
      const stored = await storage.messages.getDetail(meta!.id)
      expect(stored).not.toBeNull()
      expect(stored!.subject).toBe('Zeta report')
      expect(stored!.attachments).toHaveLength(1)

      // FTS finds the body word (visibility-scoped for the anonymous identity)
      const hits = await storage.search.search(ANONYMOUS_USER_ID, 'zzyzneedle', 10)
      expect(hits).toContain(meta!.id)
    },
    30_000,
  )

  it(
    'generates a Message-ID when missing and normalizes a malformed one',
    async () => {
      const client = await connectedClient()
      await client.cmd('MAIL FROM:<gen@example.com>')
      await client.cmd('RCPT TO:<to@example.com>')
      await client.cmd('DATA', 354)
      await client.data(
        lines(
          'From: gen@example.com',
          'To: to@example.com',
          'Subject: no message id',
          '',
          'plain body one',
        ),
      )
      await client.cmd('MAIL FROM:<bad@example.com>')
      await client.cmd('RCPT TO:<to@example.com>')
      await client.cmd('DATA', 354)
      await client.data(
        lines(
          'From: bad@example.com',
          'To: to@example.com',
          'Subject: malformed message id',
          'Message-ID: not-a-valid-id',
          '',
          'plain body two',
        ),
      )
      client.quit()

      const noId = ingested.at(-2)!
      expect(noId.messageId).toMatch(new RegExp(`^<.+@${GENERATED_MESSAGE_ID_DOMAIN.replace('.', '\\.')}>$`))
      const badId = ingested.at(-1)!
      expect(badId.messageId).toBe('<not-a-valid-id>')
    },
    30_000,
  )

  it('stores duplicate Message-IDs as separate rows', async () => {
    const before = ingested.length
    for (let i = 0; i < 2; i++) {
      const client = await connectedClient()
      await client.cmd('MAIL FROM:<dup@example.com>')
      await client.cmd('RCPT TO:<to@example.com>')
      await client.cmd('DATA', 354)
      await client.data(
        lines(
          'From: dup@example.com',
          'To: to@example.com',
          'Subject: duplicate',
          'Message-ID: <same-id@example.com>',
          '',
          `dup body ${i}`,
        ),
      )
      client.quit()
    }
    const [a, b] = ingested.slice(before)
    expect(a!.id).not.toBe(b!.id)
    expect(a!.messageId).toBe('<same-id@example.com>')
    expect(b!.messageId).toBe(a!.messageId)
    const rows = await storage.db.all(
      // direct count: two metadata rows share the logical Message-ID
      sql`select id from ${storage.schema.messages} where message_id = ${'<same-id@example.com>'}`,
    )
    expect(rows.length).toBe(2)
  }, 30_000)

  it('rejects an oversized message with 552 and stores nothing', async () => {
    const before = ingested.length
    const client = await connectedClient()
    await client.cmd('MAIL FROM:<big@example.com>')
    await client.cmd('RCPT TO:<to@example.com>')
    await client.cmd('DATA', 354)
    const pad = 'x'.repeat(3000)
    const reply = await client.data(
      lines('From: big@example.com', 'To: to@example.com', 'Subject: too big', '', pad),
      552,
    )
    expect(reply.code).toBe(552)
    expect(ingested.length).toBe(before)
    client.quit()
  }, 30_000)

  it('rejects the RCPT that crosses maxRecipients with 452', async () => {
    const client = await connectedClient()
    await client.cmd('MAIL FROM:<many@example.com>')
    await client.cmd('RCPT TO:<a@example.com>')
    await client.cmd('RCPT TO:<b@example.com>')
    await client.write('RCPT TO:<c@example.com>\r\n')
    const reply = await client.readAny()
    expect(reply.code).toBe(452)
    client.quit()
  }, 30_000)

  it('accepts leniently-parseable headers end-to-end: encoded-word + obs-folded subject, colon-less line, duplicate headers', async () => {
    const before = ingested.length
    const client = await connectedClient()
    await client.cmd('MAIL FROM:<lenient@example.com>')
    await client.cmd('RCPT TO:<to@example.com>')
    await client.cmd('DATA', 354)
    const reply = await client.data(
      lines(
        'From: Lenient <lenient@example.com>',
        'To: to@example.com',
        'Subject: =?UTF-8?Q?=C3=9Cnicode?=',
        '  =?UTF-8?Q?_r=C3=A9sum=C3=A9?=', // obs-folded continuation of the subject
        'X-Dup: one',
        'X-Dup: two',
        'this header line is missing its colon',
        '\tand this fold hangs off the colon-less line',
        'X-After: survives',
        '',
        'lenient body',
      ),
    )
    expect(reply.code).toBe(250)
    client.quit()

    const meta = ingested.at(-1)
    expect(meta, 'message ingested, not rejected').toBeDefined()
    expect(ingested.length).toBe(before + 1)
    expect(meta!.subject).toBe('Ünicode résumé')
    expect(meta!.headers?.['x-dup']).toBe('one, two')
    expect(meta!.headers?.['x-after']).toBe('survives')
  }, 30_000)

  it('survives malformed input without crashing the process', async () => {
    const client = await connectedClient()
    await client.cmd('MAIL FROM:<broken@example.com>')
    await client.cmd('RCPT TO:<to@example.com>')
    await client.cmd('DATA', 354)
    // bogus MIME with an unencodable declared charset / broken base64 payload
    const reply = await client.data(
      lines(
        'From: broken@example.com',
        'Content-Type: multipart/mixed; boundary="NOPE"',
        '',
        '--NOPE',
        'Content-Transfer-Encoding: base64',
        'Content-Type: text/plain; charset=not-a-real-charset',
        '',
        '!!!not base64 at all!!!',
      ),
    )
    // either accepted (lenient parse) or 5xx — but the server must still answer
    expect([250, 451, 552]).toContain(reply.code)
    const alive = await client.cmd('NOOP', 250)
    expect(alive.code).toBe(250)
    client.quit()
  }, 30_000)
})
