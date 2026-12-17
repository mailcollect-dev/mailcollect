// Lenient RFC5322 header parsing for the SMTP ingest fallback path.
//
// Context (backend critic LOW "MIME leniency"): when mailparser's simpleParser
// throws on a malformed message, ingestMessage still has to produce a usable
// StoredMessageMeta — a catcher that rejects inbound mail has already lost it.
// These helpers are deliberately dumb and total: they never throw, and every
// oddity degrades to "ignore that line" or "keep the raw text".
//
// Documented semantics (aligned with the mailparser main path, verified by
// probe against mailparser 3.7):
//   - obs-fold (RFC5322 3.2.3: CRLF/WSP continuation lines) is UNFOLDED, the
//     fold collapsing to a single space inside the value.
//   - A line without a colon is not a header field: it is ignored, along with
//     any fold continuations hanging off it (mailparser records such lines with
//     an empty key, which ingest's headerRecord already drops).
//   - Duplicate header lines are KEPT in order. For the header record (rule
//     `header(...)` lookups) repeats join with ", " like the main path; for
//     single-value fields (Subject, From, Message-ID) FIRST wins — the
//     RFC2822 convention and what mailparser's parsed.subject does.
//   - encoded-word (RFC2047) values `=?charset?Q|B?text?=` are decoded where
//     possible: Q uses =XX bytes and _ as space, B base64; the charset is fed
//     to TextDecoder (unknown labels decode as UTF-8 per spec); a malformed
//     token is left verbatim rather than throwing.
import type { StoredMessageMeta } from '../contracts.js'
import type { Envelope } from './ingest.js'

export interface HeaderField {
  name: string   // raw case as sent
  value: string  // unfolded, leading/trailing space trimmed
}

/** Split raw message bytes into the header block and the body at the first
 *  blank line (CRLF or bare LF). No blank line: everything is headers, empty
 *  body (a body with no headers at all is not something we can salvage past
 *  that line, and mailparser treats it the same way). */
export function splitHeadBody(raw: Buffer): { headerBlock: string; body: Buffer } {
  const text = raw.toString('latin1') // byte-preserving; headers get re-decoded per field
  const crlf = text.indexOf('\r\n\r\n')
  const lf = text.indexOf('\n\n')
  let cut = -1
  let sepLen = 0
  if (crlf >= 0 && (lf < 0 || crlf <= lf)) { cut = crlf; sepLen = 4 }
  else if (lf >= 0) { cut = lf; sepLen = 2 }
  if (cut < 0) return { headerBlock: text, body: Buffer.alloc(0) }
  return {
    headerBlock: text.slice(0, cut),
    body: raw.subarray(Buffer.byteLength(text.slice(0, cut + sepLen), 'latin1')),
  }
}

/** Parse a header block into fields. Total function: obs-fold unfolded,
 *  colon-less lines (and their continuations) skipped, duplicates preserved
 *  in send order, bare-LF endings accepted. */
export function parseHeaderBlock(headerBlock: string): HeaderField[] {
  const fields: HeaderField[] = []
  let skipping = false // true while ignoring a colon-less line + its folds
  for (const line of headerBlock.split(/\r?\n/)) {
    if (line === '') continue
    const folded = /^[ \t]/.test(line)
    if (folded) {
      // A fold before any field (leading whitespace on line 1) is junk: skip.
      if (fields.length === 0 && skipping === false) { skipping = true; continue }
      if (!skipping) {
        const last = fields[fields.length - 1]!
        last.value = `${last.value} ${line.trim()}`.replace(/\s+/g, ' ').trim()
      }
      continue
    }
    const colon = line.indexOf(':')
    if (colon <= 0) { skipping = true; continue } // no colon (or empty name): not a field
    skipping = false
    fields.push({ name: line.slice(0, colon).trim(), value: line.slice(colon + 1).replace(/\s+/g, ' ').trim() })
  }
  return fields
}

/** First value for a header name (case-insensitive); '' when absent. */
export function firstHeader(fields: HeaderField[], name: string): string {
  const lower = name.toLowerCase()
  return fields.find(f => f.name.toLowerCase() === lower)?.value ?? ''
}

/** Every value for a header name in send order (case-insensitive). */
export function allHeaders(fields: HeaderField[], name: string): string[] {
  const lower = name.toLowerCase()
  return fields.filter(f => f.name.toLowerCase() === lower).map(f => f.value)
}

/** lowercased name -> value record; duplicate names joined ", " (same shape
 *  ingest's headerRecord produces on the mailparser path). */
export function headerRecordFromFields(fields: HeaderField[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of fields) {
    const key = f.name.toLowerCase()
    out[key] = out[key] === undefined ? f.value : `${out[key]}, ${f.value}`
  }
  return out
}

/** Naive address extraction for salvage: per comma-separated part (commas
 *  inside <...> protected), prefer <angle-addr>, else the bare email token.
 *  Deliberately not an RFC5322 address parser — this path exists for
 *  messages that broke an RFC parser already. */
export function extractAddresses(value: string): string[] {
  if (!value) return []
  const out: string[] = []
  for (const part of value.split(/,(?![^<]*>)/)) {
    const angle = part.match(/<([^<>\s]+)>/)?.[1]
    if (angle) out.push(angle)
    else {
      const bare = part.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/)?.[0]
      if (bare) out.push(bare)
    }
  }
  return out
}

const ENC_WORD = /=\?([^?\r\n]*)\?([qQbB])\?([^?]*)\?=/g

function decodeOne(charset: string, mode: string, token: string): string {
  let bytes: Buffer
  try {
    if (mode.toLowerCase() === 'q') {
      const withSpaces = token.replace(/_/g, ' ')
      const parts: number[] = []
      for (let i = 0; i < withSpaces.length; i++) {
        const ch = withSpaces[i]!
        if (ch === '=' && /^[0-9a-fA-F]{2}$/.test(withSpaces.slice(i + 1, i + 3))) {
          parts.push(parseInt(withSpaces.slice(i + 1, i + 3), 16))
          i += 2
        } else if (ch === '=') {
          parts.push(0x3d) // stray '=': keep verbatim, do not throw
        } else {
          parts.push(ch.charCodeAt(0))
        }
      }
      bytes = Buffer.from(parts)
    } else {
      bytes = Buffer.from(token, 'base64') // Buffer base64 is lenient: drops bad chars
    }
  } catch {
    return `=?${charset}?${mode}?${token}?=`
  }
  try {
    return new TextDecoder(charset || 'utf-8').decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}

/** Decode RFC2047 encoded-words; malformed tokens pass through untouched. */
export function decodeEncodedWords(value: string): string {
  if (!value.includes('=?')) return value
  return value.replace(ENC_WORD, (whole, charset: string, mode: string, token: string) => {
    if (!charset || !token) return whole
    return decodeOne(charset, mode, token)
  })
}

/** Best-effort body decoding for the salvage path: honors base64 /
 *  quoted-printable CTE on non-multipart content types; anything else lands as
 *  raw text (replacement chars for invalid UTF-8 are acceptable in a snippet). */
export function salvageBodyText(body: Buffer, fields: HeaderField[]): string {
  const contentType = firstHeader(fields, 'content-type').toLowerCase()
  const cte = firstHeader(fields, 'content-transfer-encoding').toLowerCase()
  let text: string
  if (contentType.startsWith('multipart')) {
    // Grab the first text/* section we can find; fall back to raw body text.
    const m = body.toString('latin1').match(/Content-Type:\s*text\/plain[^\r\n]*\r?\n\r?\n([\s\S]*)/i)
    const inner = m ? Buffer.from(m[1]!.replace(/\r\n/g, '\n'), 'latin1') : body
    text = salvageBodyText(inner, fields.filter(f => {
      const n = f.name.toLowerCase()
      return n !== 'content-transfer-encoding' && n !== 'content-type'
    }))
    return text
  }
  if (cte === 'base64') {
    text = Buffer.from(body.toString('latin1').replace(/\s+/g, ''), 'base64').toString('utf8')
  } else if (cte === 'quoted-printable') {
    // Decode =XX to latin1 chars, then reinterpret the bytes as UTF-8 so
    // multi-byte sequences ( =C3 =A9 ) survive intact. Invalid sequences
    // become U+FFFD — fine for a snippet on the salvage path.
    const decoded = body
      .toString('latin1')
      .replace(/=\r?\n/g, '') // soft line breaks
      .replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    text = Buffer.from(decoded, 'latin1').toString('utf8')
  } else {
    text = body.toString('utf8').replace(/\s+$/, '') // drop trailing CRLF for clean snippets
  }
  return text.replace(/\u0000/g, ' ')
}

/** Fields salvageMeta derives from the raw bytes (a strict subset of
 *  StoredMessageMeta — id/rawPath/receivedAt stay with the caller). */
export interface SalvagedFields {
  subject: string; from: string; to: string[]; cc: string[]; bcc: string[]
  messageId: string; inReplyTo: string | null; references: string[]
  snippet: string; bodyText: string; headers: Record<string, string>
  attachments: StoredMessageMeta['attachments']; size: number
}

/**
 * Build a StoredMessageMeta from raw bytes with the lenient parser — the
 * fallback when simpleParser throws. Never throws on input bytes. Subject,
 * From/To/Cc/Bcc, Message-ID, In-Reply-To and References are salvaged from
 * unfolded header fields (encoded-words decoded); attachments are not parsed
 * out of the body on this path (raw .eml on disk still carries them).
 */
export function salvageMeta(
  raw: Buffer,
  envelope: Envelope,
  newId: (kind: string) => string,
  generatedDomain: string,
): SalvagedFields {
  const { headerBlock, body } = splitHeadBody(raw)
  const fields = parseHeaderBlock(headerBlock)

  const subject = decodeEncodedWords(firstHeader(fields, 'subject')).replace(/\s+/g, ' ').trim()
  const from = extractAddresses(firstHeader(fields, 'from'))[0]
    || extractAddresses(firstHeader(fields, 'reply-to'))[0]
    || envelope.from || ''
  const to = extractAddresses(firstHeader(fields, 'to'))
  const cc = extractAddresses(firstHeader(fields, 'cc'))
  const bcc = extractAddresses(firstHeader(fields, 'bcc'))

  const bodyText = salvageBodyText(body, fields)

  const rawMessageId = firstHeader(fields, 'message-id').trim()
  const messageId = rawMessageId
    ? (rawMessageId.startsWith('<') && rawMessageId.endsWith('>') ? rawMessageId : `<${rawMessageId}>`)
    : `<${newId('gen')}@${generatedDomain}>`

  const inReplyToRaw = firstHeader(fields, 'in-reply-to').trim()
  const references = firstHeader(fields, 'references')
    .split(/\s+/)
    .map(r => (r ? (r.startsWith('<') && r.endsWith('>') ? r : `<${r}>`) : ''))
    .filter(Boolean)

  return {
    subject,
    from,
    to: to.length ? to : envelope.rcptTo,
    cc,
    bcc,
    messageId,
    inReplyTo: inReplyToRaw
      ? (inReplyToRaw.startsWith('<') && inReplyToRaw.endsWith('>') ? inReplyToRaw : `<${inReplyToRaw}>`)
      : null,
    references,
    snippet: bodyText.replace(/\s+/g, ' ').trim().slice(0, 160),
    bodyText,
    headers: headerRecordFromFields(fields),
    attachments: [],
    size: raw.length,
  }
}
