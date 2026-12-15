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

/** Search term -> words. Non-alphanumerics split, so `stripe.com` and `noreply@x.com` behave alike. */
export function searchWords(term: string): string[] {
  return term
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 0)
    .slice(0, MAX_TERMS)
}

/** FTS5 MATCH expression: every word as a quoted prefix term, AND-ed (empty -> no results). */
export function buildFtsMatch(term: string): string {
  const words = searchWords(term)
  if (words.length === 0) return ''
  return words.map((w) => `"${w.replaceAll('"', '""')}"*`).join(' and ')
}

/** Postgres tsquery text: prefix lexemes AND-ed, matching the SQLite behaviour above. */
export function buildTsQuery(term: string): string {
  const words = searchWords(term)
  if (words.length === 0) return ''
  return words.map((w) => `'${w}':*`).join(' & ')
}
