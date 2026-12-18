// Contract-correct stub of the MailCollect REST API (subset of ARCHITECTURE §3).
// It exists so the api runner has something to prove itself against before the
// real backend is wired (wave 2). Behavior decisions (assumptions):
//  - /api/v1/* requires a Bearer token (team-mode semantics; the zero-config
//    anonymous mode is an app-mock concern, not asserted by this suite yet)
//  - HTTP status mapping comes from shared's ERROR_HTTP_STATUS (the canonical
//    table; the stub no longer re-spells it)
//  - VALIDATION -> 422, AUTH_* -> 401, FORBIDDEN -> 403, NOT_FOUND -> 404
// Self-test hook: MC_STUB_BREAK=<case> deliberately violates the contract so
// the api runner can prove it is not vacuous:
//  - list-shape      summary items get receivedAt: null
//  - detail-shape    detail attachments[].size becomes a string
//  - error-envelope  bad token returns a non-conforming error body
// State + request helpers (stores, send/fail/auth/parseListQuery/…) were split
// verbatim into ./stub-store.mjs; this file is the route table.
import http from 'node:http'
import {
  LoginRequest, MessageStatePatch, Folder, MessageFilter,
  VisibilityRule, VisibilityRuleCreateRequest, VisibilityRuleUpdateRequest,
  MessageReleaseRequest, z,
} from '@mailcollect/shared'
import { perfMessages, stripBytes, buildRaw, GROUPS } from '../fixtures/index.mjs'
import {
  BREAK, byId, users, rules, filters, folders, FilterCreate,
  stateFor, nextId, send, fail, readBody, auth, parseListQuery,
  listItems, applyListQuery, paged, issuesOf,
} from './stub-store.mjs'

// ---------------- routes ----------------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://stub')
  const p = url.pathname
  const method = req.method ?? 'GET'

  try {
    if (method === 'GET' && p === '/healthz') {
      return send(res, 200, { ok: true, service: 'mailcollect-harness-stub' })
    }

    if (method === 'POST' && p === '/api/v1/auth/login') {
      let body
      try { body = await readBody(req) } catch { return fail(res, 'VALIDATION', 'Body must be valid JSON') }
      const parsed = LoginRequest.safeParse(body)
      if (!parsed.success) {
        return fail(res, 'VALIDATION', 'Request body failed validation', issuesOf(parsed))
      }
      const user = [...users.values()].find(u => u.email.toLowerCase() === parsed.data.email.toLowerCase())
      if (!user || user.password !== parsed.data.password) {
        return fail(res, 'AUTH_INVALID', 'Invalid email or password')
      }
      if (!user.enabled) return fail(res, 'AUTH_REQUIRED', 'This account has been disabled')
      return send(res, 200, {
        accessToken: `mc_fixture_${user.id}`,
        user: { id: user.id, email: user.email, name: user.name, role: user.role },
      })
    }

    if (p === '/api/v1/admin/seed-perf' && method === 'POST') {
      const a = auth(req)
      if (a.error) return fail(res, a.error[0], a.error[1])
      if (a.user.role !== 'admin') return fail(res, 'FORBIDDEN', 'Administrator role required')
      let body
      try { body = await readBody(req) } catch { return fail(res, 'VALIDATION', 'Body must be valid JSON') }
      const count = z.number().int().min(0).max(50000).parse(body?.count ?? 10000)
      let added = 0
      for (const summary of perfMessages(count)) {
        const detail = { ...summary, cc: [], bcc: [], messageId: `<${summary.id}-42@perf.test>`,
          inReplyTo: null, references: [], textBody: summary.snippet, htmlBody: null,
          headers: [{ name: 'Subject', value: summary.subject }], attachments: [] }
        byId.set(detail.id, detail)
        added++
      }
      return send(res, 200, { seeded: added })
    }

    // everything below requires auth
    const a = auth(req)
    if (a.error) {
      if (BREAK === 'error-envelope' && a.error[0] === 'AUTH_INVALID') {
        return send(res, 401, { error: { code: 'OOPS', msg: 'non-conforming envelope' } })
      }
      return fail(res, a.error[0], a.error[1], a.error[2])
    }
    const user = a.user
    const isAdmin = user.role === 'admin'

    // ---- messages ----
    if (method === 'GET' && p === '/api/v1/messages') {
      const q = parseListQuery(url)
      if (q.error) return fail(res, q.error[0], q.error[1], q.error[2])
      const all = listItems(user)
      return send(res, 200, paged(applyListQuery(all, q.query), q.query))
    }

    let m = /^\/api\/v1\/messages\/([^/]+)$/.exec(p)
    if (m) {
      const id = decodeURIComponent(m[1])
      const detail = byId.get(id)
      if (!detail || stateFor(user.id, id).deleted) return fail(res, 'NOT_FOUND', `No such message: ${id}`)
      if (method === 'GET') {
        const out = stripBytes(detail)
        if (BREAK === 'detail-shape') out.attachments = out.attachments.map(att => ({ ...att, size: 'not-a-number' }))
        return send(res, 200, out)
      }
      if (method === 'DELETE') {
        stateFor(user.id, id).deleted = true
        return send(res, 204, undefined)
      }
      return fail(res, 'NOT_FOUND', 'Method not allowed on message')
    }

    m = /^\/api\/v1\/messages\/([^/]+)\/raw$/.exec(p)
    if (m && method === 'GET') {
      const id = decodeURIComponent(m[1])
      const detail = byId.get(id)
      if (!detail || stateFor(user.id, id).deleted) return fail(res, 'NOT_FOUND', `No such message: ${id}`)
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
      return res.end(buildRaw(detail))
    }

    m = /^\/api\/v1\/messages\/([^/]+)\/attachments\/([^/]+)$/.exec(p)
    if (m && method === 'GET') {
      const detail = byId.get(decodeURIComponent(m[1]))
      const att = detail?.attachments.find(x => x.id === decodeURIComponent(m[2]))
      if (!att) return fail(res, 'NOT_FOUND', 'No such attachment')
      res.writeHead(200, { 'content-type': att.mimeType, 'content-disposition': `attachment; filename="${att.filename}"` })
      return res.end(att.bytes)
    }

    m = /^\/api\/v1\/messages\/([^/]+)\/state$/.exec(p)
    if (m && method === 'PATCH') {
      const id = decodeURIComponent(m[1])
      const detail = byId.get(id)
      if (!detail || stateFor(user.id, id).deleted) return fail(res, 'NOT_FOUND', `No such message: ${id}`)
      let body
      try { body = await readBody(req) } catch { return fail(res, 'VALIDATION', 'Body must be valid JSON') }
      const parsed = MessageStatePatch.safeParse(body)
      if (!parsed.success) {
        return fail(res, 'VALIDATION', 'Request body failed validation', issuesOf(parsed))
      }
      const s = stateFor(user.id, id)
      if (parsed.data.read !== undefined) s.read = parsed.data.read
      if (parsed.data.starred !== undefined) s.starred = parsed.data.starred
      if (parsed.data.folderIds !== undefined) s.folderIds = parsed.data.folderIds
      const mine = new Map(byId)
      const updated = { ...detail, read: s.read, starred: s.starred, folderIds: [...s.folderIds] }
      mine.set(id, updated)
      byId.clear()
      for (const [k, v] of mine) byId.set(k, v)
      return send(res, 200, stripBytes(updated))
    }

    m = /^\/api\/v1\/messages\/([^/]+)\/release$/.exec(p)
    if (m && method === 'POST') {
      if (!isAdmin) return fail(res, 'FORBIDDEN', 'Administrator role required to release')
      const detail = byId.get(decodeURIComponent(m[1]))
      if (!detail) return fail(res, 'NOT_FOUND', 'No such message')
      let body
      try { body = await readBody(req) } catch { return fail(res, 'VALIDATION', 'Body must be valid JSON') }
      const parsed = MessageReleaseRequest.safeParse(body)
      if (!parsed.success) {
        return fail(res, 'VALIDATION', 'Request body failed validation', issuesOf(parsed))
      }
      return send(res, 200, { ok: true, mode: parsed.data.mode })
    }

    // ---- search / threads ----
    if (method === 'GET' && p === '/api/v1/search') {
      const q = url.searchParams.get('q')
      if (!q) return fail(res, 'VALIDATION', 'Query parameter q is required')
      const items = applyListQuery(listItems(user), { query: q })
      return send(res, 200, { items, nextCursor: null, total: items.length })
    }

    if (method === 'GET' && p === '/api/v1/threads') {
      const all = listItems(user)
      const byMsgId = new Map(all.map(s => [byId.get(s.id)?.messageId, s]))
      const roots = new Map()
      for (const s of all) {
        const d = byId.get(s.id)
        const rootId = d?.references[0] ?? d?.messageId ?? s.id
        if (!roots.has(rootId)) roots.set(rootId, { id: rootId, subject: s.subject, messages: [] })
        roots.get(rootId).messages.push(s)
      }
      return send(res, 200, { items: [...roots.values()] })
    }

    // ---- folders ----
    if (p === '/api/v1/folders' && method === 'GET') {
      return send(res, 200, folders.get(user.id) ?? [])
    }
    if (p === '/api/v1/folders' && method === 'POST') {
      let body
      try { body = await readBody(req) } catch { return fail(res, 'VALIDATION', 'Body must be valid JSON') }
      const parsed = z.object({ name: Folder.shape.name }).safeParse(body)
      if (!parsed.success) {
        return fail(res, 'VALIDATION', 'Request body failed validation', issuesOf(parsed))
      }
      const folder = { id: nextId('fx_folder'), name: parsed.data.name, system: false }
      folders.get(user.id).push(folder)
      return send(res, 201, folder)
    }
    m = /^\/api\/v1\/folders\/([^/]+)$/.exec(p)
    if (m) {
      const list = folders.get(user.id) ?? []
      const folder = list.find(f => f.id === decodeURIComponent(m[1]))
      if (!folder) return fail(res, 'NOT_FOUND', 'No such folder')
      if (method === 'PATCH') {
        let body
        try { body = await readBody(req) } catch { return fail(res, 'VALIDATION', 'Body must be valid JSON') }
        const parsed = z.object({ name: Folder.shape.name }).safeParse(body)
        if (!parsed.success) {
          return fail(res, 'VALIDATION', 'Request body failed validation', issuesOf(parsed))
        }
        folder.name = parsed.data.name
        return send(res, 200, folder)
      }
      if (method === 'DELETE') {
        if (folder.system) return fail(res, 'CONFLICT', 'System folders cannot be deleted')
        list.splice(list.indexOf(folder), 1)
        return send(res, 204, undefined)
      }
    }

    // ---- filters ---- (FilterCreate shape lives in stub-store.mjs)
    if (p === '/api/v1/filters' && method === 'GET') {
      return send(res, 200, filters.filter(f => f.userId === user.id))
    }
    if (p === '/api/v1/filters' && method === 'POST') {
      let body
      try { body = await readBody(req) } catch { return fail(res, 'VALIDATION', 'Body must be valid JSON') }
      const parsed = FilterCreate.safeParse(body)
      if (!parsed.success) {
        return fail(res, 'VALIDATION', 'Request body failed validation', issuesOf(parsed))
      }
      const created = MessageFilter.parse({ ...parsed.data, stop: parsed.data.stop ?? false, id: nextId('fx_filter'), userId: user.id })
      filters.push(created)
      return send(res, 201, created)
    }
    if (p === '/api/v1/filters/run' && method === 'POST') {
      // integ-fix2 L1: canonical FiltersRunResult (same as the real backend and
      // the nitro mock) — {applied} is gone from every implementation.
      let messagesProcessed = 0
      let messagesChanged = 0
      let filtersApplied = 0
      for (const s of listItems(user)) {
        messagesProcessed++
        const d = byId.get(s.id)
        let fired = 0
        for (const f of filters.filter(x => x.userId === user.id)) {
          const hit = f.match.conditions.some(c =>
            (c.field.kind === 'from' && d.from.includes(c.value)) ||
            (c.field.kind === 'subject' && d.subject.includes(c.value)))
          if (hit) { fired++; stateFor(user.id, s.id).read = true }
        }
        if (fired > 0) { messagesChanged++; filtersApplied += fired }
      }
      return send(res, 200, { messagesProcessed, messagesChanged, filtersApplied })
    }
    m = /^\/api\/v1\/filters\/([^/]+)$/.exec(p)
    if (m) {
      const id = decodeURIComponent(m[1])
      const f = filters.find(x => x.id === id && x.userId === user.id)
      if (!f) return fail(res, 'NOT_FOUND', 'No such filter')
      if (method === 'PATCH') {
        let body
        try { body = await readBody(req) } catch { return fail(res, 'VALIDATION', 'Body must be valid JSON') }
        const parsed = FilterCreate.partial().safeParse(body)
        if (!parsed.success) {
          return fail(res, 'VALIDATION', 'Request body failed validation', issuesOf(parsed))
        }
        Object.assign(f, parsed.data)
        return send(res, 200, MessageFilter.parse(f))
      }
      if (method === 'DELETE') {
        filters.splice(filters.indexOf(f), 1)
        return send(res, 204, undefined)
      }
    }

    // ---- admin rules ----
    if (p.startsWith('/api/v1/admin/')) {
      if (!isAdmin) return fail(res, 'FORBIDDEN', 'Administrator role required')
      if (p === '/api/v1/admin/rules' && method === 'GET') return send(res, 200, rules)
      if (p === '/api/v1/admin/rules' && method === 'POST') {
        let body
        try { body = await readBody(req) } catch { return fail(res, 'VALIDATION', 'Body must be valid JSON') }
        const parsed = VisibilityRuleCreateRequest.safeParse(body)
        if (!parsed.success) {
          return fail(res, 'VALIDATION', 'Request body failed validation', issuesOf(parsed))
        }
        const rule = VisibilityRule.parse({ ...parsed.data, enabled: parsed.data.enabled ?? true, id: nextId('fx_rule') })
        rules.push(rule)
        return send(res, 201, rule)
      }
      m = /^\/api\/v1\/admin\/rules\/([^/]+)$/.exec(p)
      if (m) {
        const rule = rules.find(r => r.id === decodeURIComponent(m[1]))
        if (!rule) return fail(res, 'NOT_FOUND', 'No such rule')
        if (method === 'PATCH') {
          let body
          try { body = await readBody(req) } catch { return fail(res, 'VALIDATION', 'Body must be valid JSON') }
          const parsed = VisibilityRuleUpdateRequest.safeParse(body)
          if (!parsed.success) {
            return fail(res, 'VALIDATION', 'Request body failed validation', issuesOf(parsed))
          }
          Object.assign(rule, parsed.data)
          return send(res, 200, VisibilityRule.parse(rule))
        }
        if (method === 'DELETE') {
          rules.splice(rules.indexOf(rule), 1)
          return send(res, 204, undefined)
        }
      }
      if (p === '/api/v1/admin/groups' && method === 'GET') return send(res, 200, GROUPS)
      return fail(res, 'NOT_FOUND', `Stub does not implement ${method} ${p}`)
    }

    return fail(res, 'NOT_FOUND', `No route: ${method} ${p}`)
  } catch (err) {
    return fail(res, 'INTERNAL', String(err?.message ?? err))
  }
})

const portArg = Number(process.argv.find(a => a.startsWith('--port='))?.slice(7) ?? process.argv[2] ?? 0)
server.listen(Number.isFinite(portArg) ? portArg : 0, '127.0.0.1', () => {
  const addr = server.address()
  // machine-readable handshake consumed by run-all / cli runner
  console.log(`STUB_LISTENING ${JSON.stringify({
    port: addr.port,
    adminToken: 'mc_fixture_admin',
    userToken: 'mc_fixture_user',
    broken: BREAK || null,
  })}`)
})

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)))
