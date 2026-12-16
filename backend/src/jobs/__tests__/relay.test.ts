// SmtpRelayReleaser + the jobs SMTP client, against a REAL SmtpListener.
// replay must land a NEW message row through the full ingest path; forward
// without MC_FORWARD_RELAY answers UPSTREAM_UNAVAILABLE.
import { afterAll, describe, expect, it } from 'vitest'
import type { StoredMessageMeta } from '../../contracts.js'
import { SmtpListener } from '../../smtp/index.js'
import { dotStuff, sendRawMail } from '../smtp-client.js'
import { parseForwardRelay, SmtpRelayReleaser } from '../relay.js'
import { makeJobsStack, silentLogger, until } from './helpers.js'

const openListeners: SmtpListener[] = []
afterAll(async () => {
  for (const l of openListeners) await l.stop()
})

async function startListener(
  stack: Awaited<ReturnType<typeof makeJobsStack>>,
): Promise<{ listener: SmtpListener; port: number }> {
  const listener = new SmtpListener({
    env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: 0, MAX_MESSAGE_SIZE: 1_048_576, SMTP_AUTH: false },
    storage: stack.storage,
    bus: stack.bus,
    logger: silentLogger,
  })
  openListeners.push(listener)
  const addr = await listener.start()
  return { listener, port: addr.port }
}

function rawEmail(subject: string, to = 'catch@jobs.test'): Buffer {
  return Buffer.from(
    [
      'From: sender@jobs.test',
      `To: ${to}`,
      `Subject: ${subject}`,
      `Message-ID: <${subject.replace(/\s+/g, '-')}@relay.test>`,
      'Content-Type: text/plain; charset=utf-8',
      '',
      `body for ${subject}`,
    ].join('\r\n'),
    'utf8',
  )
}

describe('jobs smtp client', () => {
  it('dotStuff normalizes line endings and byte-stuffs leading dots', () => {
    const out = dotStuff(Buffer.from('line1\r\n.hidden\nline3\r.\n', 'utf8'))
    // lone \n and \r fold to CRLF; a bare '.' line doubles to '..'
    expect(out).toBe('line1\r\n..hidden\r\nline3\r\n..\r\n')
  })

  it('sendRawMail refuses when the server rejects the envelope', async () => {
    // Closed port -> transport failure, surfaced as an error, not a hang.
    await expect(
      sendRawMail({ host: '127.0.0.1', port: 1, mailFrom: '', rcptTo: ['x@y.test'], raw: Buffer.from('x'), timeoutMs: 2000 }),
    ).rejects.toBeInstanceOf(Error)
  })
})

describe('SmtpRelayReleaser', () => {
  it('replay re-injects the raw message and lands a NEW row', async () => {
    const stack = await makeJobsStack()
    try {
      const { port } = await startListener(stack)
      const ingested: StoredMessageMeta[] = []
      stack.bus.on('message_ingested', (p) => {
        ingested.push(p.meta)
      })

      // 1) ingest one message through the live listener (our own client does it)
      await sendRawMail({
        host: '127.0.0.1',
        port,
        mailFrom: 'sender@jobs.test',
        rcptTo: ['catch@jobs.test'],
        raw: rawEmail('original one'),
      })
      await until(() => Promise.resolve(ingested.length), (n) => n >= 1)
      const original = ingested[0]!
      expect(await stack.storage.messages.stats().then((s) => s.count)).toBe(1)

      // 2) replay through the releaser -> full ingest path runs again
      const releaser = new SmtpRelayReleaser({
        files: stack.storage.files,
        local: () => ({ host: '127.0.0.1', port }),
        logger: silentLogger,
      })
      await releaser.replay(original)

      await until(() => stack.storage.messages.stats(), (s) => s.count >= 2)
      const stats = await stack.storage.messages.stats()
      expect(stats.count).toBe(2)
      expect(ingested).toHaveLength(2)
      const copy = ingested[1]!
      expect(copy.id).not.toBe(original.id) // NEW row
      expect(copy.subject).toBe('original one')
      expect(copy.messageId).toBe(original.messageId) // duplicate Message-IDs stay separate rows

      const stored = await stack.storage.messages.getDetail(copy.id)
      expect(stored?.subject).toBe('original one')
    } finally {
      await stack.close()
    }
  })

  it('forward without a configured relay answers UPSTREAM_UNAVAILABLE (503)', async () => {
    const stack = await makeJobsStack()
    try {
      const releaser = new SmtpRelayReleaser({
        files: stack.storage.files,
        local: { host: '127.0.0.1', port: 1 },
        forwardRelay: null,
        logger: silentLogger,
      })
      const err = await releaser.forward(
        {
          id: 'm-fwd',
          rawPath: 'raw/00/00.eml',
          receivedAt: new Date().toISOString(),
          from: 'a@x.test',
          to: ['b@x.test'],
          cc: [],
          bcc: [],
          subject: 'fwd',
          messageId: null,
          inReplyTo: null,
          references: [],
          size: 1,
          snippet: '',
          attachments: [],
        },
        ['real-customer@example.com'],
      ).then(() => null).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(Error)
      expect((err as Error & { status?: number; code?: string }).status).toBe(503)
      expect((err as Error & { code?: string }).code).toBe('UPSTREAM_UNAVAILABLE')
    } finally {
      await stack.close()
    }
  })

  it('forward delivers through a configured relay listener (new envelope)', async () => {
    const stack = await makeJobsStack()
    try {
      const { port: relayPort } = await startListener(stack) // acts as the outbound relay
      const ingested: StoredMessageMeta[] = []
      stack.bus.on('message_ingested', (p) => {
        ingested.push(p.meta)
      })

      // Seed a message directly (raw + row), no local listener needed.
      const raw = rawEmail('forward target')
      const rawPath = await stack.storage.files.saveRaw('m-fwd-src', raw)
      const meta: StoredMessageMeta = {
        id: 'm-fwd-src',
        rawPath,
        receivedAt: new Date().toISOString(),
        from: 'origin@jobs.test',
        to: ['nobody@jobs.test'],
        cc: [],
        bcc: [],
        subject: 'forward target',
        messageId: '<forward-target@relay.test>',
        inReplyTo: null,
        references: [],
        size: raw.length,
        snippet: 'body for forward target',
        attachments: [],
        bodyText: 'body for forward target',
        headers: {},
      }
      await stack.storage.messages.insert(meta)

      const releaser = new SmtpRelayReleaser({
        files: stack.storage.files,
        local: { host: '127.0.0.1', port: relayPort },
        forwardRelay: { host: '127.0.0.1', port: relayPort },
        logger: silentLogger,
      })
      await releaser.forward(meta, ['customer@example.test'])

      await until(() => Promise.resolve(ingested.length), (n) => n >= 1)
      expect(ingested).toHaveLength(1)
      expect(ingested[0]!.subject).toBe('forward target')
      expect(await stack.storage.messages.stats().then((s) => s.count)).toBe(2)
    } finally {
      await stack.close()
    }
  })

  it('replay against a dead listener maps to a 502 UPSTREAM_UNAVAILABLE', async () => {
    const stack = await makeJobsStack()
    try {
      const raw = rawEmail('ghost')
      const rawPath = await stack.storage.files.saveRaw('m-ghost', raw)
      const meta: StoredMessageMeta = {
        id: 'm-ghost',
        rawPath,
        receivedAt: new Date().toISOString(),
        from: 'a@x.test',
        to: ['b@x.test'],
        cc: [],
        bcc: [],
        subject: 'ghost',
        messageId: null,
        inReplyTo: null,
        references: [],
        size: raw.length,
        snippet: '',
        attachments: [],
      }
      const releaser = new SmtpRelayReleaser({
        files: stack.storage.files,
        local: { host: '127.0.0.1', port: 1 }, // nothing listens here
        logger: silentLogger,
        timeoutMs: 2000,
      })
      const err = await releaser.replay(meta).then(() => null).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(Error)
      const tagged = err as Error & { status?: number; code?: string }
      expect(tagged.status).toBe(502)
      expect(tagged.code).toBe('UPSTREAM_UNAVAILABLE')
    } finally {
      await stack.close()
    }
  })
})

describe('parseForwardRelay', () => {
  it('parses host:port and rejects junk', () => {
    expect(parseForwardRelay('smtp.relay.test:2525')).toEqual({ host: 'smtp.relay.test', port: 2525 })
    expect(parseForwardRelay(undefined)).toBeNull()
    expect(parseForwardRelay('  ')).toBeNull()
    expect(parseForwardRelay('relay.test')).toBeNull()
    expect(parseForwardRelay('relay.test:0')).toBeNull()
    expect(parseForwardRelay('relay.test:99999')).toBeNull()
  })
})
