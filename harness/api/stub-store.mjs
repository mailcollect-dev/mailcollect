// In-memory state + request helpers for harness/api/stub.mjs (split out of
// stub.mjs, pure move — no behavior change). The HTTP server and routes stay
// in stub.mjs; this module owns the fixture-backed stores and the shared
// request plumbing they use.
import {
  ListQuery, MessageFilter, VisibilityRule, z, ERROR_HTTP_STATUS,
} from '@mailcollect/shared'
import {
  coreMessages, summaryOf, USERS, TOKENS, RULES, FILTERS,
  systemFoldersFor, EXTRA_FOLDERS,
} from '../fixtures/index.mjs'

// Self-test hook: MC_STUB_BREAK=<case> deliberately violates the contract so
// the api runner can prove it is not vacuous. Routes read this too.
export const BREAK = process.env.MC_STUB_BREAK ?? ''

// ---------------- in-memory state ----------------
export const details = coreMessages() // MessageDetail (+ attachment bytes)
export const byId = new Map(details.map(d => [d.id, d]))
export const users = new Map(USERS.map(u => [u.id, u]))
export const tokens = new Map(TOKENS.map(t => [t.token, t]))
export const rules = RULES.map(r => VisibilityRule.parse(r))
export const filters = FILTERS.map(f => MessageFilter.parse(f))
let seq = 0
export const nextId = p => `${p}_${String(++seq).padStart(4, '0')}`
/** per-user state: userId -> messageId -> {read,deleted,starred,folderIds} */
export const states = new Map()
/** per-user folders: userId -> Folder[] */
export const folders = new Map()
for (const u of USERS) {
  folders.set(u.id, [...systemFoldersFor(u.id), ...EXTRA_FOLDERS.map(f => ({ ...f }))])
}

export function stateFor(userId, messageId) {
  const perUser = states.get(userId) ?? states.set(userId, new Map()).get(userId)
  let s = perUser.get(messageId)
  if (!s) {
    s = { read: false, deleted: false, starred: false, folderIds: [] }
    perUser.set(messageId, s)
  }
  return s
}

// zod issue → ErrorEnvelope.details shape (was inlined at 10 fail() sites)
export const issuesOf = (parsed) =>
  parsed.error.issues.map(i => ({ path: i.path.join('.'), message: i.message }))

// ---------------- helpers ----------------
export function send(res, status, body, headers = {}) {
  const payload = body === undefined ? '' : JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(payload)
}
export function fail(res, code, message, details) {
  const envelope = { error: { code, message, ...(details === undefined ? {} : { details }) } }
  send(res, ERROR_HTTP_STATUS[code] ?? 500, envelope)
}
export function readBody(req) {
  return new Promise((resolve, reject) => {
    let buf = ''
    req.on('data', c => { buf += c; if (buf.length > 1e6) reject(new Error('body too large')) })
    req.on('end', () => {
      if (buf === '') return resolve(undefined)
      try { resolve(JSON.parse(buf)) } catch { reject(new Error('invalid json')) }
    })
    req.on('error', reject)
  })
}
export function auth(req) {
  const h = req.headers.authorization ?? ''
  if (!h.startsWith('Bearer ')) {
    return { error: ['AUTH_REQUIRED', 'A Bearer token is required'] }
  }
  const t = tokens.get(h.slice(7).trim())
  if (!t) return { error: ['AUTH_INVALID', 'Unknown API token'] }
  if (t.expired) return { error: ['AUTH_TOKEN_EXPIRED', 'Token has expired'] }
  const user = users.get(t.userId)
  if (!user || !user.enabled) return { error: ['AUTH_INVALID', 'Token owner missing or disabled'] }
  return { user }
}

export function parseListQuery(url) {
  const q = Object.fromEntries(url.searchParams.entries())
  const coerced = {}
  for (const k of ['query', 'folder', 'read', 'from', 'to', 'subject', 'before', 'after', 'cursor']) {
    if (typeof q[k] === 'string' && q[k] !== '') coerced[k] = q[k]
  }
  if (q.limit) coerced.limit = Number(q.limit)
  if (q.starred) coerced.starred = q.starred === 'true'
  const parsed = ListQuery.safeParse(coerced)
  if (!parsed.success) {
    return { error: ['VALIDATION', 'Invalid query parameters', issuesOf(parsed)] }
  }
  return { query: parsed.data }
}

export function listItems(user) {
  const store = [...byId.values()]
  const visible = store.filter(m => !stateFor(user.id, m.id).deleted)
  return visible.map(m => summaryOf(m))
}

export function applyListQuery(summaries, q) {
  let items = summaries
  if (q.query) {
    const needle = q.query.toLowerCase()
    items = items.filter(s =>
      s.subject.toLowerCase().includes(needle) ||
      s.from.toLowerCase().includes(needle) ||
      s.snippet.toLowerCase().includes(needle))
  }
  if (q.from) items = items.filter(s => s.from.toLowerCase().includes(q.from.toLowerCase()))
  if (q.to) items = items.filter(s => s.to.some(t => t.toLowerCase().includes(q.to.toLowerCase())))
  if (q.subject) items = items.filter(s => s.subject.toLowerCase().includes(q.subject.toLowerCase()))
  if (q.read === 'read') items = items.filter(s => s.read)
  if (q.read === 'unread') items = items.filter(s => !s.read)
  if (q.starred !== undefined) items = items.filter(s => s.starred === q.starred)
  if (q.before) items = items.filter(s => s.receivedAt < q.before)
  if (q.after) items = items.filter(s => s.receivedAt > q.after)
  if (q.folder) {
    items = items.filter(s => s.folderIds.some(id =>
      id === q.folder || id.endsWith(`_${q.folder}`) ||
      folders.get('fx_admin')?.some(f => f.id === id && f.name.toLowerCase() === q.folder.toLowerCase())))
  }
  return items
}

export function paged(items, q) {
  const offset = q.cursor ? Number(q.cursor.replace('off:', '')) || 0 : 0
  const page = items.slice(offset, offset + q.limit)
  const next = offset + q.limit < items.length ? `off:${offset + q.limit}` : null
  let out = page
  if (BREAK === 'list-shape') out = page.map(s => ({ ...s, receivedAt: null }))
  return { items: out, nextCursor: next, total: items.length }
}

// Filter create/PATCH body shape, derived from the shared MessageFilter
// (previously re-declared inside every request).
export const FilterCreate = z.object({
  order: MessageFilter.shape.order,
  stop: MessageFilter.shape.stop.optional(),
  match: MessageFilter.shape.match,
  actions: MessageFilter.shape.actions,
})
