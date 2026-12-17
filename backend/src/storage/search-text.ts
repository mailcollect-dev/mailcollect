// Text that backs the SearchProvider index and the `body` / `header(...)` rule fields.
//
// StoredMessageMeta (frozen contract) carries no body or headers, so this module tolerates
// the fields the ingest pipeline is expected to add (see contractChangeRequests in the build
// report): `bodyText`/`textBody`/`htmlBody` and `headers`. With none present, subject,
// sender and recipients are still indexed — search degrades instead of breaking.
import type { StoredMessageMeta } from '../contracts.js'

export interface HeaderPair {
  name: string
  value: string
}

export interface SearchableMeta extends Omit<StoredMessageMeta, 'headers'> {
  bodyText?: string
  textBody?: string
  htmlBody?: string
  headers?: HeaderPair[] | Record<string, string>
}

export interface SearchRowValues {
  subject: string
  sender: string
  recipients: string
  body: string
  headers: Record<string, string>
}

/** Collapse anything that is not a letter/digit so both engines tokenize identically. */
export function normalizeWords(value: string): string {
  return value.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeHeaders(headers: SearchableMeta['headers']): Record<string, string> {
  const out: Record<string, string> = {}
  if (!headers) return out
  if (Array.isArray(headers)) {
    for (const pair of headers) {
      if (!pair || typeof pair.name !== 'string') continue
      const key = pair.name.toLowerCase()
      const value = typeof pair.value === 'string' ? pair.value : String(pair.value ?? '')
      out[key] = out[key] === undefined ? value : `${out[key]}, ${value}`
    }
    return out
  }
  for (const [name, value] of Object.entries(headers)) {
    out[name.toLowerCase()] = typeof value === 'string' ? value : String(value ?? '')
  }
  return out
}

export function deriveSearchValues(meta: SearchableMeta): SearchRowValues {
  const body =
    meta.bodyText ??
    meta.textBody ??
    (meta.htmlBody ? stripHtml(meta.htmlBody) : '') ??
    ''
  return {
    subject: meta.subject ?? '',
    sender: normalizeWords(meta.from ?? ''),
    recipients: normalizeWords([...(meta.to ?? []), ...(meta.cc ?? []), ...(meta.bcc ?? [])].join(' ')),
    body,
    headers: normalizeHeaders(meta.headers),
  }
}

const MAX_TERMS = 12

/**
 * Search term -> phrase tokens, split on whitespace. A double-quoted run stays
 * ONE token (`"report 2"` keeps phrase semantics); everything else is a bare
 * token. Punctuation inside a bare token stays part of it — the engines'
 * tokenizers align the words (see normalizeWords) so `stripe.com` still matches
 * `noreply@stripe.com`.
 */
export function searchTokens(term: string): string[] {
  const out: string[] = []
  const re = /"([^"]*)"|([^\s"]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(term)) !== null) {
    const raw = (m[1] ?? m[2] ?? '').trim()
    if (raw.length > 0) out.push(raw)
    if (out.length >= MAX_TERMS) break
  }
  return out
}

/** Words inside one token, aligned with normalizeWords (what both engines index). */
function tokenWords(token: string): string[] {
  return normalizeWords(token).toLowerCase().split(/\s+/).filter((w) => w.length > 0)
}

/**
 * FTS5 MATCH expression: one quoted phrase per token, AND-ed.
 * NB the AND keyword MUST be uppercase — FTS5 parses lowercase `and` as a
 * regular search term, so `"a"* and "b"*` silently matches nothing
 * (app↔backend parity item 7: every multi-word query returned 0).
 * Inner double quotes are doubled; the quoting itself neutralises FTS
 * special characters (`*`, `-`, `(`, `:` ...) inside tokens.
 */
export function buildFtsMatch(term: string): string {
  const phrases = searchTokens(term)
    // tokens whose words all vanish under the tokenizer (pure punctuation) can
    // never match — drop them rather than emit an empty FTS phrase
    .filter((t) => tokenWords(t).length > 0)
    .map((t) => `"${t.replaceAll('"', '""')}"*`)
  if (phrases.length === 0) return ''
  return phrases.join(' AND ')
}

/**
 * Postgres tsquery text mirroring buildFtsMatch: multi-word tokens become
 * `<->` phrases with a prefix on the last word, single words stay prefix
 * lexemes, tokens are AND-ed with `&`. Single quotes are doubled.
 */
export function buildTsQuery(term: string): string {
  const parts: string[] = []
  for (const token of searchTokens(term)) {
    const words = tokenWords(token)
    if (words.length === 0) continue
    const q = words.map((w) => `'${w.replaceAll("'", "''")}'`)
    const last = q.length - 1
    q[last] = `${q[last]}:*`
    parts.push(q.join(' <-> '))
  }
  if (parts.length === 0) return ''
  return parts.join(' & ')
}
