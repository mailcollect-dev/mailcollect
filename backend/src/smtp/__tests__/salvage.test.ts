// ingestMessage salvage wiring: when the strict MIME parser (mailparser)
// throws, the message must STILL be stored and announced — with headers parsed
// leniently (obs-fold unfolded, colon-less lines ignored, duplicates kept with
// first-wins for Subject, encoded-words decoded). simpleParser is mocked to
// throw so the fallback path is exercised deterministically; the real parser's
// leniency for these shapes is covered by ingest.test.ts + headers.test.ts.
import { describe, expect, it, vi } from 'vitest'

vi.mock('mailparser', () => ({
  simpleParser: () => {
    throw new Error('strict parse failure (test double)')
  },
}))

import { ingestMessage, GENERATED_MESSAGE_ID_DOMAIN } from '../ingest.js'
import type { BusEvents, MessageStore, StoredMessageMeta } from '../../contracts.js'
import type { IngestDeps } from '../index.js'

const saved: Array<{ id: string; raw: Buffer }> = []
const inserted: StoredMessageMeta[] = []
const announced: StoredMessageMeta[] = []
const warned: string[] = []

function fakeDeps(insertFails = false): IngestDeps {
  return {
    files: {
      async saveRaw(messageId, raw) { saved.push({ id: messageId, raw }); return `raw/${messageId}.eml` },
      async saveAttachment() { throw new Error('attachment extraction must not run on the salvage path') },
      async readRaw() { return Buffer.alloc(0) },
    },
    messages: {
      async insert(meta: StoredMessageMeta) {
        if (insertFails) throw new Error('storage down')
        inserted.push(meta)
      },
    } as unknown as MessageStore,
    bus: {
      emit<K extends keyof BusEvents>(event: K, payload: BusEvents[K]) {
        if (event === 'message_ingested') announced.push((payload as BusEvents['message_ingested']).meta)
      },
      on() {},
    },
    logger: {
      info: () => {},
      warn: (obj, msg) => { warned.push(`${msg}: ${String((obj as Record<string, unknown>).err ?? '')}`) },
      error: () => {},
    },
  }
}

const CRLF = '\r\n'

describe('ingestMessage salvage path (strict parser failure)', () => {
  it('stores + announces a salvaged meta for a header-messy message', async () => {
    const raw = Buffer.from(
      [
        'From: Broken Sender <salvage-me@example.com>',
        'To: box@example.com',
        'Subject: =?UTF-8?Q?Retornados_Caf=C3=A9?=',
        'Subject: duplicate subject loses',
        'garbage line without a colon',
        '\tand its obs-fold continuation',
        'X-Trailed: one',
        'X-Trailed: two',
        'In-Reply-To: parent-99@example.com',
        'References: grandparent-1@example.com parent-99@example.com',
        'Content-Transfer-Encoding: base64',
        '',
        'c2FsdmFnZWQgYm9keSBjb250ZW50',
      ].join(CRLF) + CRLF,
    )
    const meta = await ingestMessage(fakeDeps(), raw, {
      from: 'envelope-from@example.com',
      rcptTo: ['rcpt-1@example.com', 'rcpt-2@example.com'],
    })

    expect(meta.subject).toBe('Retornados Café') // first-wins + encoded-word decoded
    expect(meta.from).toBe('salvage-me@example.com')
    expect(meta.to).toEqual(['box@example.com'])
    expect(meta.messageId).toMatch(new RegExp(`^<.+@${GENERATED_MESSAGE_ID_DOMAIN.replace('.', '\\.')}>$`))
    expect(meta.inReplyTo).toBe('<parent-99@example.com>')
    expect(meta.references).toEqual(['<grandparent-1@example.com>', '<parent-99@example.com>'])
    expect(meta.headers!['x-trailed']).toBe('one, two') // duplicates preserved
    expect(meta.headers!['content-transfer-encoding']).toBe('base64')
    // the colon-less line never became a header field
    expect(Object.keys(meta.headers!).every(k => k.length > 0)).toBe(true)
    expect(meta.bodyText!).toBe('salvaged body content')
    expect(meta.size).toBe(raw.length)

    // raw bytes saved first, meta inserted, bus event fired — same order as the main path
    expect(saved.at(-1)?.raw).toBe(raw)
    expect(inserted.at(-1)).toBe(meta)
    expect(announced.at(-1)).toBe(meta)
    expect(warned.at(-1)).toContain('strict parse failure')
  })

  it('falls back to the SMTP envelope when salvaged headers lack routing info', async () => {
    const raw = Buffer.from('totally headless junk bytes, no colon anywhere' + CRLF)
    const meta = await ingestMessage(fakeDeps(), raw, {
      from: 'env-from@example.com',
      rcptTo: ['env-to@example.com'],
    })
    expect(meta.from).toBe('env-from@example.com')
    expect(meta.to).toEqual(['env-to@example.com'])
    expect(meta.subject).toBe('')
    expect(meta.messageId).toMatch(/@mailcollect\.generated>$/)
  })

  it('storage failures still throw (contract unchanged)', async () => {
    const raw = Buffer.from('From: a@example.com' + CRLF + 'Subject: x' + CRLF + CRLF + 'body')
    await expect(ingestMessage(fakeDeps(true), raw, { from: '', rcptTo: [] })).rejects.toThrow('storage down')
  })
})
