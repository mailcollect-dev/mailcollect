// Minimal API stub that mirrors the REAL backend's response shapes, unlike
// harness/api/stub.mjs (which predates the {items:[…]} envelope and has no
// /auth/me or /auth/tokens). Purpose: cli e2e tests must not paper over
// BUG-B — folders/move are exercised against backend-shaped JSON here:
//   GET    /api/v1/folders        -> {items:[Folder & count]}   (envelope!)
//   POST   /api/v1/folders        -> 201 Folder
//   DELETE /api/v1/folders/:id    -> {ok:true} (system: 403 FORBIDDEN)
//   GET    /api/v1/messages       -> ListResult (ListQuery-validated, q>300 -> VALIDATION)
//   PATCH  /api/v1/messages/:id/state -> updated MessageDetail (server-side state)
//   GET    /api/v1/search         -> ListResult (q cap enforced server-side)
//   GET    /api/v1/auth/me        -> identity object
//   GET    /api/v1/auth/tokens    -> {items:[…]}  (envelope!)
//   POST   /api/v1/auth/tokens    -> 201 {token, id, …}
//   DELETE /api/v1/auth/tokens/:id-> {ok:true}
import http from 'node:http'
import { ListQuery, ListResult, MessageStatePatch, z } from '@mailcollect/shared'

const TOKEN = 'mc_liveshape_test'
const USER = { id: 'lv_user', email: 'live@shape.test', name: 'Live', role: 'admin' }

const MSGS = []
for (let i = 1; i <= 6; i++) {
  const shadow = i <= 3
  const id = `lv_msg_${i}`
  MSGS.push({
    id,
    receivedAt: `2026-12-1${i}T10:00:00.000Z`,
    from: shadow ? `shadow${i}@corp.test` : `plain${i}@corp.test`,
    to: ['box@mailcollect.test'], cc: [], bcc: [],
    subject: shadow ? `Shadow report ${i}` : `Routine note ${i}`,
    snippet: shadow ? `shadow body ${i}` : `routine body ${i}`,
    hasAttachments: false, size: 100 + i,
    messageId: `<${id}@shape.test>`, inReplyTo: null, references: [],
    textBody: `body ${i}`, htmlBody: null, headers: [], attachments: [],
  })
}

/** per-message mutable server state (what `move` must land in) */
const state = new Map(MSGS.map(m => [m.id, { read: false, starred: false, folderIds: [], deleted: false }]))

let folders = [
  { id: 'lv_folder_inbox', name: 'Inbox', system: true },
  { id: 'lv_folder_starred', name: 'Starred', system: true },
  { id: 'lv_folder_archive', name: 'Archive', system: true },
  { id: 'lv_folder_work', name: 'Work', system: false },
]
let folderSeq = 0
let tokens = [{ id: 'tk_seed', label: 'seed', scope: 'user', prefix: 'mc_se', createdAt: '2026-12-01T00:00:00.000Z', expiresAt: null }]
let tokenSeq = 0

const send = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json' })
  res.end(body === undefined ? '' : JSON.stringify(body))
}
const fail = (res, code, message, status = 400) =>
  send(res, status, { error: { code, message } })

function readBody(req) {
  return new Promise((resolve, reject) => {
    let buf = ''
    req.on('data', d => { buf += d })
    req.on('end', () => resolve(buf ? JSON.parse(buf) : {}))
    req.on('error', reject)
  })
}

const visible = () => MSGS.filter(m => !state.get(m.id).deleted)
const summaryOf = (m) => {
  const s = state.get(m.id)
  return { id: m.id, receivedAt: m.receivedAt, from: m.from, to: m.to, subject: m.subject,
    snippet: m.snippet, hasAttachments: m.hasAttachments, size: m.size,
    read: s.read, starred: s.starred, folderIds: [...s.folderIds] }
}
const detailOf = (m) => ({ ...m, ...((() => { const s = state.get(m.id); return { read: s.read, starred: s.starred, folderIds: [...s.folderIds] } })()) })

function parseListQuery(url) {
  const params = Object.fromEntries(url.searchParams)
  if (params.limit) params.limit = Number(params.limit)
  const parsed = ListQuery.safeParse(params)
  if (!parsed.success) {
    return { error: ['VALIDATION', 'Invalid query parameters',
      parsed.error.issues.map(i => ({ path: i.path.join('.'), message: i.message }))] }
  }
  return { query: parsed.data }
}

function applyList(items, q) {
  let out = items
  if (q.query) {
    const needle = q.query.toLowerCase()
    out = out.filter(s => s.subject.toLowerCase().includes(needle) ||
      s.from.toLowerCase().includes(needle) || s.snippet.toLowerCase().includes(needle))
  }
  if (q.from) out = out.filter(s => s.from.toLowerCase().includes(q.from.toLowerCase()))
  if (q.subject) out = out.filter(s => s.subject.toLowerCase().includes(q.subject.toLowerCase()))
  if (q.folder) {
    out = out.filter(s => s.folderIds.some(id => {
      if (id === q.folder) return true
      const f = folders.find(x => x.id === id)
      return f && f.name.toLowerCase() === q.folder.toLowerCase()
    }))
  }
  return out
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://liveshape')
  const p = url.pathname
  const method = req.method ?? 'GET'
  try {
    if (method === 'GET' && p === '/healthz') return send(res, 200, { ok: true, service: 'cli-live-shape-stub' })
    const auth = (req.headers.authorization ?? '')
    if (auth !== `Bearer ${TOKEN}`) return fail(res, 'AUTH_INVALID', 'Invalid API token', 401)

    let m
    if (p === '/api/v1/folders' && method === 'GET') {
      // REAL backend shape: {items: [{...Folder, count}]}
      const counts = {}
      for (const msg of visible()) for (const fid of state.get(msg.id).folderIds) counts[fid] = (counts[fid] ?? 0) + 1
      return send(res, 200, { items: folders.map(f => ({ ...f, count: counts[f.id] ?? 0 })) })
    }
    if (p === '/api/v1/folders' && method === 'POST') {
      let body
      try { body = await readBody(req) } catch { return fail(res, 'VALIDATION', 'Body must be valid JSON') }
      const parsed = z.object({ name: z.string().min(1).max(100) }).safeParse(body)
      if (!parsed.success) return fail(res, 'VALIDATION', 'Request body failed validation', 422)
      const folder = { id: `lv_folder_u${++folderSeq}`, name: parsed.data.name, system: false }
      folders.push(folder)
      return send(res, 201, folder)
    }
    m = /^\/api\/v1\/folders\/([^/]+)$/.exec(p)
    if (m) {
      const folder = folders.find(f => f.id === decodeURIComponent(m[1]))
      if (!folder) return fail(res, 'NOT_FOUND', 'no such folder', 404)
      if (method === 'DELETE') {
        if (folder.system) return fail(res, 'FORBIDDEN', 'system folders cannot be deleted', 403)
        folders = folders.filter(f => f !== folder)
        return send(res, 200, { ok: true })
      }
    }

    if (p === '/api/v1/messages' && method === 'GET') {
      const q = parseListQuery(url)
      if (q.error) return fail(res, q.error[0], q.error[1], 422)
      const items = applyList(visible().map(summaryOf), q.query)
      const offset = q.query.cursor ? Number(q.query.cursor.replace('off:', '')) || 0 : 0
      const page = items.slice(offset, offset + q.query.limit)
      const nextCursor = offset + q.query.limit < items.length ? `off:${offset + q.query.limit}` : null
      return send(res, 200, { items: page, nextCursor, total: items.length })
    }
    m = /^\/api\/v1\/messages\/([^/]+)$/.exec(p)
    if (m) {
      const id = decodeURIComponent(m[1])
      const msg = MSGS.find(x => x.id === id)
      if (!msg || state.get(id).deleted) return fail(res, 'NOT_FOUND', `no visible message: ${id}`, 404)
      if (method === 'GET') return send(res, 200, detailOf(msg))
      if (method === 'DELETE') { state.get(id).deleted = true; return send(res, 204, undefined) }
    }
    m = /^\/api\/v1\/messages\/([^/]+)\/raw$/.exec(p)
    if (m && method === 'GET') {
      const msg = MSGS.find(x => x.id === decodeURIComponent(m[1]))
      if (!msg) return fail(res, 'NOT_FOUND', 'no such message', 404)
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
      return res.end(`Subject: ${msg.subject}\r\nFrom: ${msg.from}\r\n\r\n${msg.textBody}`)
    }
    m = /^\/api\/v1\/messages\/([^/]+)\/state$/.exec(p)
    if (m && method === 'PATCH') {
      const id = decodeURIComponent(m[1])
      const msg = MSGS.find(x => x.id === id)
      if (!msg || state.get(id).deleted) return fail(res, 'NOT_FOUND', 'no such message', 404)
      let body
      try { body = await readBody(req) } catch { return fail(res, 'VALIDATION', 'Body must be valid JSON') }
      const parsed = MessageStatePatch.safeParse(body)
      if (!parsed.success) return fail(res, 'VALIDATION', 'Request body failed validation', 422)
      const s = state.get(id)
      if (parsed.data.read !== undefined) s.read = parsed.data.read
      if (parsed.data.starred !== undefined) s.starred = parsed.data.starred
      if (parsed.data.folderIds !== undefined) s.folderIds = parsed.data.folderIds
      // REAL backend shape: {messageId, state} — NOT MessageDetail.
      return send(res, 200, { messageId: id, state: { read: s.read, starred: s.starred, folderIds: [...s.folderIds] } })
    }

    if (p === '/api/v1/search' && method === 'GET') {
      const q = url.searchParams.get('q')
      if (!q) return fail(res, 'VALIDATION', 'Query parameter q is required', 422)
      if (q.length > 300) return fail(res, 'VALIDATION', 'Invalid search query', 422)
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 50) || 50, 1), 200)
      const items = applyList(visible().map(summaryOf), { query: q }).slice(0, limit)
      return send(res, 200, { items, total: items.length, q, nextCursor: null })
    }

    if (p === '/api/v1/auth/me' && method === 'GET') {
      return send(res, 200, { ...USER, anonymous: false, preferences: null })
    }
    if (p === '/api/v1/auth/tokens' && method === 'GET') {
      return send(res, 200, { items: tokens }) // envelope, like the real backend
    }
    if (p === '/api/v1/auth/tokens' && method === 'POST') {
      const body = await readBody(req)
      const id = `tk_${++tokenSeq}`
      tokens.push({ id, label: body.label ?? null, scope: body.scopes ?? 'user', prefix: 'mc_liv', createdAt: '2026-12-16T00:00:00.000Z', expiresAt: body.expiresAt ?? null })
      return send(res, 201, { token: 'mc_live_newtoken', id, label: body.label ?? null, scope: body.scopes ?? 'user', prefix: 'mc_liv', createdAt: '2026-12-16T00:00:00.000Z', expiresAt: body.expiresAt ?? null })
    }
    m = /^\/api\/v1\/auth\/tokens\/([^/]+)$/.exec(p)
    if (m && method === 'DELETE') {
      const id = decodeURIComponent(m[1])
      if (!tokens.find(t => t.id === id)) return fail(res, 'NOT_FOUND', 'no such token for this account', 404)
      tokens = tokens.filter(t => t.id !== id)
      return send(res, 200, { ok: true })
    }

    return fail(res, 'NOT_FOUND', `No route: ${method} ${p}`, 404)
  } catch (err) {
    return fail(res, 'INTERNAL', String(err?.message ?? err), 500)
  }
})

const portArg = Number(process.argv.find(a => a.startsWith('--port='))?.slice(7) ?? 0)
server.listen(portArg, '127.0.0.1', () => {
  console.log(`STUB_LISTENING ${JSON.stringify({ port: server.address().port, token: TOKEN })}`)
})
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)))
