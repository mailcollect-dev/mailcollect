import { describe, expect, it } from 'vitest'
import { encodeUtf7, decodeUtf7 } from '../utf7.js'
import { literalMarker, tokenizeFragment } from '../parser.js'
import { bodyStructure, envelopeChunks, formatInternalDate, imapQuote, parseRaw, resolveSection } from '../mime.js'
import { readImapSettings } from '../config.js'

describe('imap modified UTF-7', () => {
  it('round-trips ASCII and non-ASCII names', () => {
    for (const name of ['INBOX', 'Work', 'Wörk/Ünï', 'a&b', '日本語', 'Sent Items']) {
      expect(decodeUtf7(encodeUtf7(name))).toBe(name)
    }
  })

  it('matches the RFC 3501 encoding of known values', () => {
    expect(encodeUtf7('é')).toBe('&AOk-')
    expect(decodeUtf7('&AOk-')).toBe('é')
    expect(encodeUtf7('a&b')).toBe('a&-b')
    expect(decodeUtf7('a&-b')).toBe('a&b')
  })
})

describe('imap tokenizer', () => {
  it('splits a FETCH body section as one atom and keeps quoted strings', () => {
    const toks = tokenizeFragment('A1 FETCH 1 (UID BODY.PEEK[HEADER.FIELDS (FROM SUBJECT)]<0.100> FLAGS)')
    const values = toks.map((t) => (t.type === 'atom' ? t.value : t.type === 'string' ? `"${t.value}"` : t.type))
    expect(values).toEqual([
      'A1',
      'FETCH',
      '1',
      'lparen',
      'UID',
      'BODY.PEEK[HEADER.FIELDS (FROM SUBJECT)]<0.100>',
      'FLAGS',
      'rparen',
    ])
  })

  it('handles escapes in quoted strings and literal markers', () => {
    const toks = tokenizeFragment('A1 LOGIN "a\\"b" "c\\\\d"')
    expect(toks[2]).toEqual({ type: 'string', value: 'a"b' })
    expect(toks[3]).toEqual({ type: 'string', value: 'c\\d' })

    expect(literalMarker('A1 APPEND INBOX (\\Seen) {12}')).toEqual({
      head: 'A1 APPEND INBOX (\\Seen) ',
      size: 12,
      plus: false,
    })
    expect(literalMarker('A1 APPEND INBOX {5+}')).toEqual({ head: 'A1 APPEND INBOX ', size: 5, plus: true })
    expect(literalMarker('A1 NOOP')).toBeNull()
  })
})

const MULTIPART_RAW = Buffer.from(
  [
    'From: Alice <alice@example.com>',
    'To: bob@example.com',
    'Subject: multi part',
    'Content-Type: multipart/mixed; boundary="BOUND"',
    '',
    'preamble',
    '--BOUND',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'hello',
    'world',
    '--BOUND',
    'Content-Type: application/pdf; name="doc.pdf"',
    'Content-Transfer-Encoding: base64',
    'Content-Disposition: attachment; filename="doc.pdf"',
    '',
    'QUJD',
    '--BOUND--',
    '',
  ].join('\r\n'),
  'utf8',
)

const PLAIN_RAW = Buffer.from(
  [
    'From: Alice <alice@example.com>',
    'To: bob@example.com',
    'Subject: plain one',
    'Message-ID: <fix1@mailcollect.test>',
    '',
    'first line',
    'second line',
    '',
  ].join('\r\n'),
  'utf8',
)

describe('imap MIME structure', () => {
  it('parses multipart parts with params and dispositions', () => {
    const parsed = parseRaw(MULTIPART_RAW)
    expect(parsed.root.multipart).toBe(true)
    expect(parsed.root.children).toHaveLength(2)
    const [text, pdf] = parsed.root.children
    expect(text!.type).toBe('text')
    expect(text!.subtype).toBe('plain')
    expect(text!.params['charset']).toBe('utf-8')
    expect(pdf!.type).toBe('application')
    expect(pdf!.subtype).toBe('pdf')
    expect(pdf!.encoding).toBe('BASE64')
    expect(pdf!.disposition?.type).toBe('attachment')
    expect(pdf!.disposition?.params['filename']).toBe('doc.pdf')
  })

  it('resolves BODY sections byte-exactly', () => {
    const { raw, root } = parseRaw(MULTIPART_RAW)
    expect(resolveSection(raw, root, '')!.equals(raw)).toBe(true)
    expect(resolveSection(raw, root, 'HEADER')!.toString('utf8')).toContain('Subject: multi part\r\n')
    expect(resolveSection(raw, root, 'HEADER')!.toString('utf8').endsWith('\r\n\r\n')).toBe(true)
    expect(resolveSection(raw, root, 'TEXT')!.toString('utf8')).toContain('--BOUND')
    expect(resolveSection(raw, root, '1')!.toString('utf8')).toBe('hello\r\nworld')
    expect(resolveSection(raw, root, '2')!.toString('utf8')).toBe('QUJD')
    expect(resolveSection(raw, root, '2.MIME')!.toString('utf8')).toContain('Content-Type: application/pdf')
    expect(resolveSection(raw, root, '2.MIME')!.toString('utf8').endsWith('\r\n\r\n')).toBe(true)

    const hf = resolveSection(raw, root, 'HEADER.FIELDS (Subject)')!.toString('utf8')
    expect(hf).toBe('Subject: multi part\r\n\r\n')
    const hfn = resolveSection(raw, root, 'HEADER.FIELDS.NOT (Subject From)')!.toString('utf8')
    expect(hfn).toContain('To: bob@example.com')
    expect(hfn).not.toContain('Subject:')
    expect(hfn).not.toContain('From:')
    expect(resolveSection(raw, root, '9')).toBeNull()
  })

  it('resolves part 1 of a non-multipart message to its body', () => {
    const { raw, root } = parseRaw(PLAIN_RAW)
    const body = raw.subarray(raw.indexOf('\r\n\r\n') + 4)
    expect(resolveSection(raw, root, 'TEXT')!.equals(body)).toBe(true)
    expect(resolveSection(raw, root, '1')!.equals(body)).toBe(true)
    expect(resolveSection(raw, root, '1.MIME')!.toString('utf8')).toContain('Subject: plain one')
  })

  it('renders BODYSTRUCTURE and BODY', () => {
    const ext = bodyStructure(MULTIPART_RAW, true)
    expect(ext).toContain('"MIXED"')
    expect(ext).toContain('"TEXT" "PLAIN" ("CHARSET" "utf-8")')
    expect(ext).toContain('"APPLICATION" "PDF"')
    expect(ext).toContain('"BASE64"')
    expect(ext).toContain('("ATTACHMENT" ("FILENAME" "doc.pdf"))')
    const basic = bodyStructure(MULTIPART_RAW, false)
    expect(basic).toContain('"MIXED"')
    expect(basic).not.toContain('ATTACHMENT')
    const plain = bodyStructure(PLAIN_RAW, true)
    expect(plain).toMatch(/^\("TEXT" "PLAIN" \("CHARSET" "us-ascii"\) NIL NIL "7BIT" \d+ \d+ NIL NIL NIL NIL\)$/)
  })

  it('formats ENVELOPE chunks and internal dates', () => {
    const out = envelopeChunks({
      receivedAt: '2026-01-01T10:00:00.000Z',
      subject: 'plain one',
      from: 'alice@example.com',
      to: ['bob@example.com'],
    })
    const text = out.map((c) => (typeof c === 'string' ? c : c.toString('utf8'))).join('')
    expect(text).toContain('"01-Jan-2026 10:00:00 +0000"')
    expect(text).toContain('"plain one"')
    expect(text).toContain('(NIL NIL "alice" "example.com")')
    expect(text).toContain('(NIL NIL "bob" "example.com")')

    const unicode = envelopeChunks({
      receivedAt: '2026-01-01T10:00:00.000Z',
      subject: 'Ünïcödé',
      from: 'a@b.c',
      to: [],
    })
    expect(unicode.some((c) => Buffer.isBuffer(c))).toBe(true)
    expect(unicode.filter((c): c is string => typeof c === 'string').join('')).toContain('NIL')

    expect(formatInternalDate('2026-01-01T10:00:00.000Z')).toBe('"01-Jan-2026 10:00:00 +0000"')
    expect(imapQuote('a"b\\c\r\nd')).toBe('"a\\"b\\\\c??d"')
  })
})

describe('imap env config', () => {
  it('defaults: 1143/127.0.0.1, no TLS without certs, anonymous off', () => {
    const s = readImapSettings({})
    expect(s).not.toBeNull()
    expect(s!.port).toBe(1143)
    expect(s!.host).toBe('127.0.0.1')
    expect(s!.tlsPort).toBeNull()
    expect(s!.starttls).toBe(false)
    expect(s!.timeoutMin).toBe(30)
    expect(s!.maxConnections).toBe(64)
    expect(s!.anonymousPassword).toBeUndefined()
  })

  it('IMAP_PORT=0 or garbage disables the module', () => {
    expect(readImapSettings({ IMAP_PORT: '0' })).toBeNull()
    expect(readImapSettings({ IMAP_PORT: 'nope' })).toBeNull()
    expect(readImapSettings({ IMAP_PORT: '-1' })).toBeNull()
  })

  it('TLS listener only comes up with both cert and key', () => {
    expect(readImapSettings({ IMAP_TLS_CERT: '/tmp/cert.pem' })!.tlsPort).toBeNull()
    const s = readImapSettings({
      IMAP_TLS_CERT: '/tmp/cert.pem',
      IMAP_TLS_KEY: '/tmp/key.pem',
      IMAP_TLS_PORT: '1994',
    })
    expect(s!.tlsPort).toBe(1994)
    expect(s!.tlsCert).toBe('/tmp/cert.pem')
    expect(s!.tlsKey).toBe('/tmp/key.pem')
    // STARTTLS defaults on whenever cert+key are configured; IMAP_STARTTLS=0 turns it off
    expect(s!.starttls).toBe(true)
    expect(
      readImapSettings({ IMAP_TLS_CERT: '/tmp/cert.pem', IMAP_TLS_KEY: '/tmp/key.pem', IMAP_STARTTLS: '0' })!.starttls,
    ).toBe(false)
    expect(
      readImapSettings({ IMAP_TLS_CERT: '/tmp/cert.pem', IMAP_TLS_KEY: '/tmp/key.pem', IMAP_STARTTLS: 'false' })!
        .starttls,
    ).toBe(false)
    expect(readImapSettings({ IMAP_TLS_CERT: '/tmp/cert.pem' })!.starttls).toBe(false)
    const off = readImapSettings({
      IMAP_TLS_CERT: '/tmp/cert.pem',
      IMAP_TLS_KEY: '/tmp/key.pem',
      IMAP_TLS_PORT: '0',
    })
    expect(off!.tlsPort).toBeNull()
  })

  it('reads anonymous credential and message size cap', () => {
    const s = readImapSettings({ IMAP_ANONYMOUS_PASSWORD: 'secret', MAX_MESSAGE_SIZE: '2048' })
    expect(s!.anonymousPassword).toBe('secret')
    expect(s!.maxMessageSize).toBe(2048)
    expect(readImapSettings({ IMAP_MAX_MESSAGE_SIZE: '100' })!.maxMessageSize).toBe(100)
  })
})