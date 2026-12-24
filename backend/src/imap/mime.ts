// MIME structure helpers for IMAP FETCH: byte-exact BODY[section] slicing,
// ENVELOPE / BODYSTRUCTURE formatting and response chunk assembly.
//
// Parsing works on latin1 strings so JS string indices equal raw byte offsets;
// every range then maps back to a Buffer slice of the original message. This
// is deliberately a structural parser only (headers, boundaries, part ranges)
// — mailparser already owns the decoded body/metadata in the ingest pipeline.

export type Out = Array<string | Buffer>

export interface HeaderField {
  name: string // lowercase
  value: string // unfolded, decoded as latin1→utf8-ish text
  raw: string // original physical lines joined with CRLF (for HEADER.FIELDS)
}

export interface MimePart {
  /** the full raw message buffer this part belongs to */
  buffer: Buffer
  /** absolute offsets in the raw message buffer */
  start: number
  headerStart: number
  bodyStart: number // first byte after the header/body blank line (== headerEnd)
  bodyEnd: number
  end: number
  type: string // lowercase, e.g. 'text'
  subtype: string // lowercase, e.g. 'plain'
  params: Record<string, string> // lowercased keys
  encoding: string // e.g. '7BIT', 'BASE64', 'QUOTED-PRINTABLE'
  id: string | null
  description: string | null
  disposition: { type: string; params: Record<string, string> } | null
  children: MimePart[] // multipart only
  nested: MimePart | null // message/rfc822 only
  multipart: boolean
  rawBytes(): Buffer
}

export interface RawMessage {
  raw: Buffer
  root: MimePart
}

// ---------------- header parsing ----------------

function parseHeaderBlock(block: string): HeaderField[] {
  const lines = block.split(/\r?\n/)
  const fields: HeaderField[] = []
  let cur: HeaderField | null = null
  for (const line of lines) {
    if (/^[ \t]/.test(line) && cur) {
      cur.raw += `\r\n${line}`
      cur.value += ` ${line.trim()}`
      continue
    }
    const colon = line.indexOf(':')
    if (colon <= 0) {
      cur = null
      continue
    }
    const name = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()
    cur = { name, value, raw: line }
    fields.push(cur)
  }
  return fields
}

function headerField(fields: HeaderField[], name: string): HeaderField | null {
  return fields.find((f) => f.name === name) ?? null
}

/** Split `type/subtype; a=b; c="d"` into its pieces (quote-aware). */
function splitSemicolon(value: string): string[] {
  const out: string[] = []
  let cur = ''
  let inQuote = false
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!
    if (ch === '"') {
      inQuote = !inQuote
      cur += ch
      continue
    }
    if (ch === ';' && !inQuote) {
      out.push(cur)
      cur = ''
      continue
    }
    cur += ch
  }
  out.push(cur)
  return out
}

function unquoteParam(v: string): string {
  const t = v.trim()
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    return t.slice(1, -1).replace(/\\(.)/g, '$1')
  }
  return t
}

interface ParsedContentType {
  type: string
  subtype: string
  params: Record<string, string>
}

function parseContentType(value: string): ParsedContentType | null {
  const parts = splitSemicolon(value)
  const main = (parts[0] ?? '').trim()
  const slash = main.indexOf('/')
  if (slash <= 0) return null
  const type = main.slice(0, slash).trim().toLowerCase()
  const subtype = main.slice(slash + 1).trim().toLowerCase()
  if (!type || !subtype) return null
  const params: Record<string, string> = {}
  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=')
    if (eq <= 0) continue
    const k = p.slice(0, eq).trim().toLowerCase()
    const v = unquoteParam(p.slice(eq + 1))
    if (k) params[k] = v
  }
  return { type, subtype, params }
}

function parseDisposition(value: string): { type: string; params: Record<string, string> } | null {
  const parts = splitSemicolon(value)
  const type = (parts[0] ?? '').trim().toLowerCase()
  if (!type) return null
  const params: Record<string, string> = {}
  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=')
    if (eq <= 0) continue
    const k = p.slice(0, eq).trim().toLowerCase()
    const v = unquoteParam(p.slice(eq + 1))
    if (k) params[k] = v
  }
  return { type, params }
}

// ---------------- message parsing ----------------

function countLines(part: MimePart): number {
  const body = part.rawBytes()
  let lines = 0
  for (let i = 0; i < body.length; i++) if (body[i] === 0x0a) lines++
  if (body.length > 0 && body[body.length - 1] !== 0x0a) lines++
  return lines
}

function makePart(raw: Buffer, start: number, bodyStart: number, bodyEnd: number, fields: HeaderField[]): MimePart {
  const ct = parseContentType(headerField(fields, 'content-type')?.value ?? '') ?? {
    type: 'text',
    subtype: 'plain',
    params: { charset: 'us-ascii' },
  }
  const enc = headerField(fields, 'content-transfer-encoding')?.value ?? '7BIT'
  const disp = headerField(fields, 'content-disposition')
  const part: MimePart = {
    buffer: raw,
    start,
    headerStart: start,
    bodyStart,
    bodyEnd,
    end: bodyEnd,
    type: ct.type,
    subtype: ct.subtype,
    params: ct.params,
    encoding: enc.trim().toUpperCase(),
    id: headerField(fields, 'content-id')?.value ?? null,
    description: headerField(fields, 'content-description')?.value ?? null,
    disposition: disp ? parseDisposition(disp.value) : null,
    children: [],
    nested: null,
    multipart: ct.type === 'multipart',
    rawBytes(): Buffer {
      return raw.subarray(bodyStart, bodyEnd)
    },
  }
  return part
}

function parseRange(raw: Buffer, s: string, start: number, end: number): MimePart {
  let headerEnd: { blankStart: number; bodyStart: number } | null = null
  // inline search so we can respect `end`
  for (let i = start; i < end; i++) {
    if (s[i] === '\r' && s[i + 1] === '\n' && s[i + 2] === '\r' && s[i + 3] === '\n') {
      if (i + 4 <= end) {
        headerEnd = { blankStart: i, bodyStart: i + 4 }
        break
      }
    }
    if (s[i] === '\n' && s[i + 1] === '\n') {
      if (i + 2 <= end) {
        headerEnd = { blankStart: i, bodyStart: i + 2 }
        break
      }
    }
  }
  const blankStart = headerEnd ? headerEnd.blankStart : end
  const bodyStart = headerEnd ? headerEnd.bodyStart : end
  const fields = parseHeaderBlock(s.slice(start, blankStart))
  const part = makePart(raw, start, bodyStart, end, fields)

  if (part.multipart) {
    const boundary = part.params['boundary']
    if (boundary) part.children = parseMultipartChildren(raw, s, part, boundary)
    if (part.children.length === 0) {
      // Malformed multipart: treat as opaque leaf so structure stays valid.
      part.multipart = false
      part.type = 'text'
      part.subtype = 'plain'
    }
  } else if (part.type === 'message' && (part.subtype === 'rfc822' || part.subtype === 'global')) {
    part.nested = parseRange(raw, s, bodyStart, end)
  }
  return part
}

function parseMultipartChildren(raw: Buffer, s: string, part: MimePart, boundary: string): MimePart[] {
  const delim = `--${boundary}`
  const bodyStart = part.bodyStart
  const bodyEnd = part.bodyEnd
  interface Delim {
    lineStart: number // absolute index of `--boundary`
    afterLine: number // absolute index of first byte after the delimiter line
    closing: boolean
  }
  const delims: Delim[] = []
  let pos = bodyStart
  while (pos < bodyEnd) {
    // find next line start at or after pos
    let lineStart: number
    if (pos === bodyStart || pos === 0) lineStart = pos
    else {
      const nl = s.indexOf('\n', pos - 1)
      lineStart = nl === -1 ? -1 : nl + 1
    }
    if (lineStart === -1 || lineStart >= bodyEnd) break
    if (s.startsWith(delim, lineStart) && lineStart + delim.length <= bodyEnd) {
      let after = lineStart + delim.length
      const closing = s.startsWith('--', after)
      if (closing) after += 2
      // optional transport padding, then end of line
      while (after < bodyEnd && (s[after] === ' ' || s[after] === '\t')) after++
      if (s[after] === '\r' && s[after + 1] === '\n') {
        delims.push({ lineStart, afterLine: after + 2, closing })
        pos = after + 2
        if (closing) break
        continue
      }
      if (s[after] === '\n') {
        delims.push({ lineStart, afterLine: after + 1, closing })
        pos = after + 1
        if (closing) break
        continue
      }
    }
    // advance to the next line
    const nextNl = s.indexOf('\n', lineStart)
    if (nextNl === -1) break
    pos = nextNl + 1
  }
  const children: MimePart[] = []
  for (let i = 0; i < delims.length; i++) {
    const d = delims[i]!
    if (d.closing) break
    const next = delims[i + 1]
    const partStart = d.afterLine
    let partEnd: number
    if (next) {
      partEnd = next.lineStart
      // strip the CRLF/LF that belongs to the following boundary delimiter
      if (partEnd > partStart && s[partEnd - 1] === '\n') partEnd--
      if (partEnd > partStart && s[partEnd - 1] === '\r') partEnd--
    } else {
      partEnd = bodyEnd
    }
    if (partEnd < partStart) partEnd = partStart
    children.push(parseRange(raw, s, partStart, partEnd))
  }
  return children
}

/** Parse a raw RFC 822 message into its MIME part tree. */
export function parseRaw(raw: Buffer): RawMessage {
  const s = raw.toString('latin1')
  return { raw, root: parseRange(raw, s, 0, raw.length) }
}

// ---------------- BODYSTRUCTURE / ENVELOPE ----------------

const ASCII_PRINTABLE = /^[\x20-\x7e]*$/

/** Quote an ASCII string for IMAP; non-ASCII/control content is sanitized to '?'. */
export function imapQuote(value: string): string {
  let clean = ''
  for (const ch of value) {
    const cp = ch.codePointAt(0)!
    if (cp >= 0x20 && cp <= 0x7e) clean += ch
    else if (cp === 0x09) clean += ' '
    else clean += '?'
  }
  return `"${clean.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function paramList(params: Record<string, string>): string {
  const keys = Object.keys(params)
  if (keys.length === 0) return 'NIL'
  const parts: string[] = []
  for (const k of keys) parts.push(imapQuote(k.toUpperCase()), imapQuote(params[k] ?? ''))
  return `(${parts.join(' ')})`
}

function dispositionStr(part: MimePart): string {
  if (!part.disposition) return 'NIL'
  const { type, params } = part.disposition
  const keys = Object.keys(params)
  if (keys.length === 0) return `(${imapQuote(type.toUpperCase())} NIL)`
  const parts: string[] = []
  for (const k of keys) parts.push(imapQuote(k.toUpperCase()), imapQuote(params[k] ?? ''))
  return `(${imapQuote(type.toUpperCase())} (${parts.join(' ')}))`
}

function bodyStructureOf(part: MimePart, ext: boolean): string {
  if (part.multipart) {
    const kids = part.children.map((c) => bodyStructureOf(c, ext)).join('')
    let out = `(${kids} ${imapQuote(part.subtype.toUpperCase())}`
    if (ext) out += ` ${paramList(part.params)} ${dispositionStr(part)} NIL NIL`
    out += ')'
    return out
  }
  const size = part.bodyEnd - part.bodyStart
  let out = `(${imapQuote(part.type.toUpperCase())} ${imapQuote(part.subtype.toUpperCase())} ${paramList(part.params)} `
  out += `${part.id === null ? 'NIL' : imapQuote(part.id)} ${part.description === null ? 'NIL' : imapQuote(part.description)} `
  out += `${imapQuote(part.encoding)} ${size}`
  if (part.type === 'text') {
    out += ` ${countLines(part)}`
  } else if (part.type === 'message' && part.subtype === 'rfc822' && part.nested) {
    out += ` ${envelopeString(part.nested)} ${bodyStructureOf(part.nested, ext)} ${countLines(part)}`
  }
  if (ext) out += ` NIL ${dispositionStr(part)} NIL NIL`
  out += ')'
  return out
}

/** BODY (ext=false) or BODYSTRUCTURE (ext=true) for a parsed message. */
export function bodyStructure(raw: Buffer, ext: boolean): string {
  return bodyStructureOf(parseRaw(raw).root, ext)
}

export function formatInternalDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '"01-Jan-1970 00:00:00 +0000"'
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const p2 = (n: number): string => String(n).padStart(2, '0')
  return `"${p2(d.getUTCDate())}-${months[d.getUTCMonth()]}-${d.getUTCFullYear()} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())} +0000"`
}

interface EnvelopeMeta {
  receivedAt: string
  subject: string
  from: string
  to: string[]
  cc: string[]
  bcc: string[]
  inReplyTo: string | null
  messageId: string | null
}

/** A string in a response: quoted when ASCII, literal when it carries non-ASCII. */
export function nstringChunks(value: string | null): Out {
  if (value === null) return ['NIL']
  if (ASCII_PRINTABLE.test(value)) return [imapQuote(value)]
  const buf = Buffer.from(value, 'utf8')
  return [`{${buf.length}}\r\n`, buf]
}

function addrChunks(addr: string): Out {
  // Stored addresses are bare ("user@host"); a display name (if any) is parsed
  // from angle-bracket form when present.
  let name: string | null = null
  let bare = addr
  const m = /^\s*"?(.*?)"?\s*<([^>]+)>\s*$/.exec(addr)
  if (m) {
    name = m[1] || null
    bare = m[2]!
  }
  const at = bare.lastIndexOf('@')
  const mailbox = at > 0 ? bare.slice(0, at) : bare
  const host = at > 0 ? bare.slice(at + 1) : ''
  return ['(', ...nstringChunks(name), ' NIL ', ...nstringChunks(mailbox || null), ' ', ...nstringChunks(host || null), ')']
}

function addressListChunks(addresses: string[]): Out {
  if (addresses.length === 0) return ['NIL']
  const out: Out = ['(']
  for (const a of addresses) out.push(...addrChunks(a))
  out.push(')')
  return out
}

function envelopeChunksOf(meta: EnvelopeMeta): Out {
  const from = meta.from ? [meta.from] : []
  const out: Out = ['(']
  out.push(...nstringChunks(meta.receivedAt ? formatInternalDate(meta.receivedAt).slice(1, -1) : null))
  out.push(' ')
  out.push(...nstringChunks(meta.subject))
  out.push(' ')
  out.push(...addressListChunks(from))
  out.push(' ')
  out.push(...addressListChunks(from))
  out.push(' ')
  out.push(...addressListChunks(from))
  out.push(' ')
  out.push(...addressListChunks(meta.to))
  out.push(' ')
  out.push(...addressListChunks(meta.cc))
  out.push(' ')
  out.push(...addressListChunks(meta.bcc))
  out.push(' ')
  out.push(...nstringChunks(meta.inReplyTo))
  out.push(' ')
  out.push(...nstringChunks(meta.messageId))
  out.push(')')
  return out
}

function envelopeString(part: MimePart): string {
  // Only used for embedded message/rfc822 parts inside BODYSTRUCTURE where the
  // response must be a plain string (header values are sanitized ASCII).
  // `part.rawBytes()` is the BODY only; the envelope comes from the part's own
  // header block (headerStart .. bodyStart, minus the terminating blank line).
  const s = part.buffer.toString('latin1')
  let blockEnd = part.bodyStart
  if (blockEnd >= part.headerStart + 4 && s.slice(blockEnd - 4, blockEnd) === '\r\n\r\n') blockEnd -= 4
  else if (blockEnd >= part.headerStart + 2 && s.slice(blockEnd - 2, blockEnd) === '\n\n') blockEnd -= 2
  const head = s.slice(part.headerStart, Math.max(part.headerStart, blockEnd))
  const fields = parseHeaderBlock(head)
  const pick = (n: string): string => headerField(fields, n)?.value ?? ''
  const addrs = (v: string): string[] => v.split(',').map((x) => x.trim()).filter(Boolean)
  const meta: EnvelopeMeta = {
    receivedAt: pick('date') || '1970-01-01T00:00:00Z',
    subject: pick('subject'),
    from: pick('from'),
    to: addrs(pick('to')),
    cc: addrs(pick('cc')),
    bcc: addrs(pick('bcc')),
    inReplyTo: pick('in-reply-to') || null,
    messageId: pick('message-id') || null,
  }
  // dates from headers are not ISO; render the raw header string quoted instead
  const chunks: Out = ['(', imapQuote(meta.receivedAt.slice(0, 40)), ' ', imapQuote(meta.subject), ' ']
  const fromAddr = addrChunks(meta.from || '')
  chunks.push('(', ...fromAddr, ')', ' ')
  chunks.push('(', ...fromAddr, ')', ' ')
  chunks.push('(', ...fromAddr, ')', ' ')
  const list = (arr: string[]): void => {
    if (arr.length === 0) {
      chunks.push('NIL')
      return
    }
    chunks.push('(')
    for (const a of arr) chunks.push(...addrChunks(a))
    chunks.push(')')
  }
  list(meta.to)
  chunks.push(' ')
  list(meta.cc)
  chunks.push(' ')
  list(meta.bcc)
  chunks.push(' ')
  chunks.push(meta.inReplyTo ? imapQuote(meta.inReplyTo) : 'NIL')
  chunks.push(' ')
  chunks.push(meta.messageId ? imapQuote(meta.messageId) : 'NIL')
  chunks.push(')')
  return chunks.filter((c): c is string => typeof c === 'string').join('')
}

/** ENVELOPE response item chunks for a stored message's metadata. */
export function envelopeChunks(meta: {
  receivedAt: string
  subject: string
  from: string
  to: string[]
  cc?: string[]
  bcc?: string[]
  inReplyTo?: string | null
  messageId?: string | null
}): Out {
  return envelopeChunksOf({
    receivedAt: meta.receivedAt,
    subject: meta.subject,
    from: meta.from,
    to: meta.to,
    cc: meta.cc ?? [],
    bcc: meta.bcc ?? [],
    inReplyTo: meta.inReplyTo ?? null,
    messageId: meta.messageId ?? null,
  })
}

// ---------------- BODY[section] resolution ----------------

function fieldsFromSectionList(rest: string): string[] {
  const m = /\(([^)]*)\)/.exec(rest)
  const body = m ? m[1]! : ''
  return body
    .split(/\s+/)
    .map((s) => s.replace(/^"|"$/g, '').trim().toLowerCase())
    .filter((s) => s.length > 0)
}

function headerFieldsSlice(raw: Buffer, part: MimePart, names: string[], negate: boolean): Buffer {
  const s = raw.toString('latin1')
  // header block is [part.headerStart, part.bodyStart); strip the terminating blank line
  let blockEnd = part.bodyStart
  if (blockEnd >= part.headerStart + 4 && s.slice(blockEnd - 4, blockEnd) === '\r\n\r\n') blockEnd -= 4
  else if (blockEnd >= part.headerStart + 2 && s.slice(blockEnd - 2, blockEnd) === '\n\n') blockEnd -= 2
  const block = s.slice(part.headerStart, Math.max(part.headerStart, blockEnd))
  const fields = parseHeaderBlock(block)
  const wanted = new Set(names)
  const kept = fields.filter((f) => (negate ? !wanted.has(f.name) : wanted.has(f.name)))
  let text = ''
  for (const f of kept) text += `${f.raw}\r\n`
  text += '\r\n'
  return Buffer.from(text, 'latin1')
}

function navigate(root: MimePart, nums: number[]): MimePart | null {
  let cur = root
  let i = 0
  while (i < nums.length) {
    const n = nums[i]!
    if (cur.multipart) {
      const child = cur.children[n - 1]
      if (!child) return null
      cur = child
      i++
      continue
    }
    if (cur.type === 'message' && (cur.subtype === 'rfc822' || cur.subtype === 'global') && cur.nested) {
      const kids = cur.nested.multipart ? cur.nested.children : [cur.nested]
      const child = kids[n - 1]
      if (!child) return null
      cur = child
      i++
      continue
    }
    if (n === 1) {
      i++
      continue
    }
    return null
  }
  return cur
}

/**
 * Resolve an IMAP BODY[section] specifier to raw bytes.
 * Returns null for an unparseable/unknown section.
 */
export function resolveSection(raw: Buffer, root: MimePart, section: string): Buffer | null {
  const sec = section.trim()
  if (sec === '') return raw
  const upper = sec.toUpperCase()

  // HEADER.FIELDS[.NOT] (names) — optional numeric path prefix
  const hf = /^(?:(\d+(?:\.\d+)*)\.)?HEADER\.FIELDS(\.NOT)?\s*(\(.*\))$/.exec(upper)
  if (hf) {
    let target: MimePart | null = root
    if (hf[1]) {
      const nums = hf[1].split('.').map(Number)
      target = navigate(root, nums)
    }
    if (!target) return null
    if (target.type === 'message' && target.nested) target = target.nested
    return headerFieldsSlice(raw, target, fieldsFromSectionList(hf[3]!), Boolean(hf[2]))
  }

  const m = /^(\d+(?:\.\d+)*)?(?:\.?)(MIME|HEADER|TEXT)?$/.exec(upper)
  if (!m || (m[2] === undefined && m[1] === undefined)) return null
  const nums = m[1] ? m[1].split('.').map(Number) : []
  const spec = m[2]
  const part = navigate(root, nums)
  if (!part) return null
  if (spec === 'MIME') return raw.subarray(part.headerStart, part.bodyStart)
  if (spec === 'HEADER') {
    const target = part.type === 'message' && part.nested ? part.nested : part
    return raw.subarray(target.headerStart, target.bodyStart)
  }
  if (spec === 'TEXT') {
    const target = part.type === 'message' && part.nested ? part.nested : part
    return raw.subarray(target.bodyStart, target.bodyEnd)
  }
  return raw.subarray(part.bodyStart, part.bodyEnd)
}

/** Canonical response label for a fetched section (whole spec uppercased). */
export function sectionLabel(section: string): string {
  return section.trim().toUpperCase()
}
