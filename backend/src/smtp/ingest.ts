// mailparser -> StoredMessageMeta, and the ingest side-effects.
//
// Order per PROJECT_NOTES (SMTP Ingestion & Storage): the raw MIME bytes are
// saved to the FileStore FIRST (backs /raw, .eml export, replay), then the
// metadata row (with attachment rows) goes into the MessageStore — which
// upserts the derived search row in the same transaction (storage/message.store.ts),
// so no separate SearchProvider.index call is needed — and only then the
// message_ingested bus event fires. Rules/webhooks/filters react on the bus;
// nothing else runs inline here.
//
// Duplicate Message-IDs are separate rows by design (no dedup): every ingest
// gets a fresh storage id from newId('msg'); Message-ID is just a column.
//
// NOTE (contract change request): StoredMessageMeta has no `ingestUserId`, so
// an authenticated SMTP session's identity is logged but not persisted on the
// message. `date` from the mailparser result is likewise not a contract field —
// receivedAt is the ingest time (catcher semantics), which keeps list ordering
// chronological for re-sent mail with old Date headers.
import { simpleParser } from 'mailparser'
import type { AddressObject, ParsedMail } from 'mailparser'
import type { EventBus, FileStore, MessageStore, StoredMessageMeta } from '../contracts.js'
import { newId } from '../storage/ids.js'
import { salvageMeta } from './headers.js'

/** Generated Message-IDs keep the RFC shape so downstream tooling never chokes. */
export const GENERATED_MESSAGE_ID_DOMAIN = 'mailcollect.generated'

export interface IngestLogger {
  info(obj: Record<string, unknown>, msg?: string): void
  warn(obj: Record<string, unknown>, msg?: string): void
  error(obj: Record<string, unknown>, msg?: string): void
}

export interface IngestDeps {
  files: FileStore
  messages: MessageStore
  bus: EventBus
  logger: IngestLogger
  /** Namespace routing (post-v1): maps RCPT TO domains to a namespace id; absent => 'default'. */
  namespaces?: { resolveByRecipients(recipients: string[]): Promise<string> }
}

export interface Envelope {
  from: string
  rcptTo: string[]
}

/** Flatten a mailparser address group into bare addresses. */
function addresses(value: AddressObject | AddressObject[] | string | string[] | undefined): string[] {
  if (!value) return []
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) {
    const out: string[] = []
    for (const item of value) out.push(...addresses(item))
    return out
  }
  return value.value
    .map((v) => (typeof v.address === 'string' ? v.address : ''))
    .filter((a) => a !== '')
}

/** headerLines -> Record with lowercased names (rule `header(...)` lookups are
 *  case-insensitive at query time; join repeats the way normalizeHeaders does).
 *  mailparser's HeaderLine carries {key, line}; the value is the line after the
 *  first colon, unfolded. */
function headerRecord(parsed: ParsedMail): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of parsed.headerLines ?? []) {
    const key = String(line.key ?? '').toLowerCase()
    if (!key) continue
    const colon = line.line.indexOf(':')
    const value = colon >= 0 ? line.line.slice(colon + 1).replace(/\s+/g, ' ').trim() : ''
    out[key] = out[key] === undefined ? value : `${out[key]}, ${value}`
  }
  return out
}

/** Minimal HTML->text fallback when a message carries no text part. */
function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

function snippetOf(body: string): string {
  return body.replace(/\s+/g, ' ').trim().slice(0, 160)
}

/** Normalise a Message-ID header to angle-bracket form when the header was
 *  malformed (bare text); never throws on odd input. */
function normalizeMessageId(raw: string): string {
  const s = raw.trim()
  if (!s) return ''
  return s.startsWith('<') && s.endsWith('>') ? s : `<${s}>`
}

/**
 * Parse + store + announce one message. A mailparser failure no longer rejects
 * the message: the headers are salvaged with the lenient parser in
 * ./headers.js (obs-fold unfolded, colon-less lines ignored, first-wins
 * single-value fields, RFC2047 encoded-words decoded) and the raw .eml on disk
 * still carries everything for replay/export. Only storage failures throw —
 * the caller (SMTP onData) maps those to a 4xx/5xx reply, never a crash.
 */
export async function ingestMessage(
  deps: IngestDeps,
  raw: Buffer,
  envelope: Envelope,
): Promise<StoredMessageMeta> {
  const id = newId('msg')

  // Raw bytes FIRST (content-addressed), before any parsing can fail on them.
  const rawPath = await deps.files.saveRaw(id, raw)

  let parsed: ParsedMail
  let namespaceId = 'default'
  try {
    if (deps.namespaces) namespaceId = (await deps.namespaces.resolveByRecipients(envelope.rcptTo ?? [])) || 'default'
  } catch {
    namespaceId = 'default'
  }
  try {
    parsed = await simpleParser(raw)
  } catch (err) {
    deps.logger.warn({ err: String(err), bytes: raw.length }, 'mime parse failed — salvaging message with lenient header parser')
    const meta: StoredMessageMeta = {
      id,
      rawPath,
      receivedAt: new Date().toISOString(),
      ...salvageMeta(raw, envelope, newId, GENERATED_MESSAGE_ID_DOMAIN),
      namespaceId,
    }
    await deps.messages.insert(meta)
    deps.bus.emit('message_ingested', { meta })
    return meta
  }

  const bodyText =
    (typeof parsed.text === 'string' && parsed.text) ||
    (typeof parsed.html === 'string' ? stripHtml(parsed.html) : '') ||
    ''

  const attachments: StoredMessageMeta['attachments'] = []
  for (const [i, att] of parsed.attachments.entries()) {
    const content = Buffer.isBuffer(att.content) ? att.content : Buffer.alloc(0)
    const filename = typeof att.filename === 'string' && att.filename ? att.filename : `attachment-${i + 1}`
    const mimeType = att.contentType || 'application/octet-stream'
    const saved = await deps.files.saveAttachment(id, filename, content, mimeType)
    attachments.push({ id: saved.id, path: saved.path, filename, mimeType, size: saved.size })
  }

  const messageIdHeader = typeof parsed.messageId === 'string' ? normalizeMessageId(parsed.messageId) : ''
  // `sender` exists at runtime in mailparser >=3.4 but predates @types 3.4.6 — narrow it.
  const sender = (parsed as ParsedMail & { sender?: { address?: string } }).sender
  const meta: StoredMessageMeta = {
    id,
    rawPath,
    receivedAt: new Date().toISOString(),
    from: sender?.address || addresses(parsed.from)[0] || envelope.from || '',
    to: addresses(parsed.to).length ? addresses(parsed.to) : envelope.rcptTo,
    cc: addresses(parsed.cc),
    bcc: addresses(parsed.bcc),
    subject: parsed.subject ?? '',
    messageId: messageIdHeader || `<${newId('gen')}@${GENERATED_MESSAGE_ID_DOMAIN}>`,
    inReplyTo:
      typeof parsed.inReplyTo === 'string' && parsed.inReplyTo.trim()
        ? normalizeMessageId(parsed.inReplyTo)
        : null,
    references: Array.isArray(parsed.references)
      ? parsed.references
      : typeof parsed.references === 'string' && parsed.references
        ? [parsed.references]
        : [],
    size: raw.length,
    snippet: snippetOf(bodyText),
    attachments,
    namespaceId,
    bodyText,
    ...(typeof parsed.html === 'string' && parsed.html ? { htmlBody: parsed.html } : {}),
    headers: headerRecord(parsed),
  }

  // MessageStore.insert also upserts the derived search row in the same
  // transaction (bodyText/headers ride on the meta) — FTS is live on return.
  await deps.messages.insert(meta)

  deps.bus.emit('message_ingested', { meta })
  return meta
}
