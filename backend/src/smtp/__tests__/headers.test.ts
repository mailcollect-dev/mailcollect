// Lenient header parsing for the SMTP salvage path (backend critic LOW:
// "MIME leniency for malformed headers"). Raw bytes go straight through
// ./headers.js: obs-fold unfolded per RFC5322, colon-less lines ignored,
// duplicate lines preserved (first-wins for single-value fields), RFC2047
// encoded-word subjects decoded for the listing subject.
import { describe, expect, it } from 'vitest'
import {
  splitHeadBody, parseHeaderBlock, firstHeader, allHeaders,
  headerRecordFromFields, decodeEncodedWords, extractAddresses,
  salvageMeta, salvageBodyText,
} from '../headers.js'

const CRLF = '\r\n'
const rawOf = (headerLines: string[], body = 'body text') =>
  Buffer.from(headerLines.join(CRLF) + CRLF + CRLF + body + CRLF)

describe('parseHeaderBlock (obs-fold / colon-less / duplicates)', () => {
  it('unfolds obs-folded continuation lines into one value', () => {
    const fields = parseHeaderBlock('From: a@b.c' + CRLF + 'Subject: Quarterly =' + CRLF + ' report' + CRLF + '\tthree quarters')
    expect(firstHeader(fields, 'subject')).toBe('Quarterly = report three quarters')
  })

  it('ignores a colon-less line AND its fold continuations; later headers still parse', () => {
    const fields = parseHeaderBlock(
      ['From: a@b.c', 'this line has no colon at all', '\tand this fold hangs off it', '  (so does this one)', 'X-After: still-parsed'].join(CRLF),
    )
    expect(fields.map(f => f.name.toLowerCase())).toEqual(['from', 'x-after'])
    expect(firstHeader(fields, 'x-after')).toBe('still-parsed')
  })

  it('ignores a stray fold that leads the header block', () => {
    const fields = parseHeaderBlock(['\tstray fold first', 'From: a@b.c', 'Subject: ok'].join(CRLF))
    expect(fields.map(f => f.name.toLowerCase())).toEqual(['from', 'subject'])
  })

  it('keeps duplicate header lines in order; first-wins via firstHeader, joined in the record', () => {
    const fields = parseHeaderBlock(['Subject: first subject', 'Subject: second subject', 'X-Dup: one', 'X-Dup: two'].join(CRLF))
    expect(allHeaders(fields, 'subject')).toEqual(['first subject', 'second subject'])
    expect(firstHeader(fields, 'subject')).toBe('first subject')
    expect(headerRecordFromFields(fields)['x-dup']).toBe('one, two')
  })

  it('accepts bare-LF endings and a leading empty-name field (":junk")', () => {
    const fields = parseHeaderBlock('From: a@b.c\nSubject: bare lf\n:valeless\nX: ok')
    expect(firstHeader(fields, 'subject')).toBe('bare lf')
    expect(fields.map(f => f.name.toLowerCase())).toEqual(['from', 'subject', 'x'])
  })
})

describe('decodeEncodedWords (RFC2047)', () => {
  it('decodes Q-form with _ as space', () => {
    expect(decodeEncodedWords('=?UTF-8?Q?Caf=C3=A9_M=C3=A4dchen?= plain')).toBe('Café Mädchen plain')
  })

  it('decodes B-form and non-UTF-8 charsets', () => {
    expect(decodeEncodedWords('=?UTF-8?B?Q2Fmw6kgSmFwYW4=?=')).toBe('Café Japan')
    expect(decodeEncodedWords('=?iso-8859-1?Q?W=F6rter?=')).toBe('Wörter')
  })

  it('never throws: unknown charset decodes best-effort, malformed tokens pass through verbatim', () => {
    expect(decodeEncodedWords('=?this-is-not-a-charset?Q?Caf=C3=A9?=')).toBe('Café')
    expect(decodeEncodedWords('=?UTF-8?X?nope?=')).toBe('=?UTF-8?X?nope?=')
    expect(decodeEncodedWords('=?UTF-8?Q??=')).toBe('=?UTF-8?Q??=')
    expect(decodeEncodedWords('subject = not =? an encoded word')).toBe('subject = not =? an encoded word')
  })
})

describe('splitHeadBody / extractAddresses / salvageBodyText', () => {
  it('splits at the first blank line, CRLF and bare-LF alike', () => {
    const a = splitHeadBody(Buffer.from('A: 1' + CRLF + CRLF + 'body'))
    expect(a.headerBlock).toBe('A: 1')
    expect(a.body.toString()).toBe('body')
    const b = splitHeadBody(Buffer.from('A: 1\n\nbody2'))
    expect(b.body.toString()).toBe('body2')
  })

  it('extracts addresses preferring <angle-addr>', () => {
    expect(extractAddresses('Person Two <two@x.test>, three@x.test')).toEqual(['two@x.test', 'three@x.test'])
    expect(extractAddresses('plain@x.test')).toEqual(['plain@x.test'])
    expect(extractAddresses('')).toEqual([])
  })

  it('decodes base64 and quoted-printable bodies best-effort', () => {
    const fields = parseHeaderBlock('Content-Transfer-Encoding: base64')
    expect(salvageBodyText(Buffer.from('SGVsbG8gd29ybGQ='), fields)).toBe('Hello world')
    const qp = parseHeaderBlock('Content-Transfer-Encoding: quoted-printable')
    expect(salvageBodyText(Buffer.from('caf=C3=A9 =\r\nwrapped'), qp)).toBe('café wrapped')
  })
})

describe('salvageMeta (combined malformed message)', () => {
  const envelope = { from: 'envelope@x.test', rcptTo: ['rcpt@x.test'] }

  it('salvages subject (first-wins + encoded-word + fold), headers, body and ids from raw bytes', () => {
    const raw = rawOf([
      'From: Sender Person <broken-salvage@example.com>',
      'Subject: =?UTF-8?Q?Salvaged_W=C3=A4chter?=',
      'Subject: duplicate must not win',
      'this line has no colon and gets ignored',
      '\tand neither does this fold',
      'X-Trace: one',
      'X-Trace: two',
      'Message-ID: salvage-1@example.com',
      'Content-Transfer-Encoding: base64',
    ], 'SGVsbG8gc2FsdmFnZSBib2R5')
    const meta = salvageMeta(raw, envelope, k => `gen-${k}`, 'mailcollect.generated')
    expect(meta.subject).toBe('Salvaged Wächter')
    expect(meta.from).toBe('broken-salvage@example.com')
    expect(meta.to).toEqual(['rcpt@x.test']) // no To: header -> envelope fallback
    expect(meta.messageId).toBe('<salvage-1@example.com>') // normalized to angle form
    expect(meta.headers['x-trace']).toBe('one, two')
    expect(meta.headers['subject']).toBe('=?UTF-8?Q?Salvaged_W=C3=A4chter?=, duplicate must not win')
    expect(meta.bodyText).toBe('Hello salvage body')
    expect(meta.snippet).toBe('Hello salvage body')
    expect(meta.attachments).toEqual([])
    expect(meta.size).toBe(raw.length)
  })

  it('generates a Message-ID when absent and folds an obs-folded subject into one line', () => {
    const raw = rawOf([
      'From: f@x.test',
      'To: t@x.test',
      'Subject: =?UTF-8?Q?Folded?=',
      '  =?UTF-8?Q?_subject?=',
    ], 'plain body')
    const meta = salvageMeta(raw, envelope, k => `gen-${k}`, 'mailcollect.generated')
    expect(meta.messageId).toBe('<gen-gen@mailcollect.generated>')
    expect(meta.subject).toBe('Folded subject')
    expect(meta.bodyText).toBe('plain body')
  })

  it('handles a message with no recognizable headers at all without throwing', () => {
    const meta = salvageMeta(Buffer.from('just some bytes without structure'), envelope, k => `gen-${k}`, 'mailcollect.generated')
    expect(meta.subject).toBe('')
    expect(meta.from).toBe('envelope@x.test')
    expect(meta.to).toEqual(['rcpt@x.test'])
    expect(meta.messageId).toMatch(/^<gen-gen@mailcollect\.generated>$/)
  })
})
