// MCP endpoint integration tests — the REAL stack (temp SQLite storage, the
// committed buildApp, real HTTP listen) driven by the real SDK client
// (StreamableHTTPClientTransport over /api/v1/mcp). Covers the opt-in route,
// auth/origin at the HTTP layer, the read surface against seeded messages,
// wait_for_message (backlog / live wake / timeout / progress), namespace
// scoping, read-only vs MCP_ALLOW_WRITE tool sets, and visibility errors.
import { describe, it, expect, afterEach } from 'vitest'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { makeApi, makeUser, issueToken, call, seedMessage, type TestApi } from './helpers.js'

const READ_TOOLS = [
  'get_analysis',
  'get_attachment',
  'get_message',
  'get_screenshot',
  'list_folders',
  'list_messages',
  'list_namespaces',
  'list_templates',
  'search_messages',
  'wait_for_message',
]
const WRITE_TOOLS = ['delete_message', 'move_message', 'rerun_analysis', 'set_message_state']

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

interface Session {
  client: Client
  close: () => Promise<void>
}

describe('MCP endpoint (/api/v1/mcp)', () => {
  let api: TestApi | null = null
  let base = ''
  const sessions: Session[] = []

  afterEach(async () => {
    for (const s of sessions.splice(0)) await s.close().catch(() => undefined)
    if (api) await api.close()
    api = null
    base = ''
  })

  async function boot(opts: Parameters<typeof makeApi>[0] = {}): Promise<TestApi> {
    api = await makeApi({ mcp: { enabled: true, allowWrite: false }, ...opts })
    base = await api.app.listen({ port: 0, host: '127.0.0.1' })
    return api
  }

  async function connect(headers: Record<string, string> = {}): Promise<Session> {
    const transport = new StreamableHTTPClientTransport(new URL(`${base}/api/v1/mcp`), {
      requestInit: { headers },
    })
    const client = new Client({ name: 'mcp-integration', version: '0.0.0' })
    await client.connect(transport)
    const session: Session = { client, close: async () => Promise.resolve(client.close()).then(() => undefined) }
    sessions.push(session)
    return session
  }

  const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` })

  function structured(res: { structuredContent?: unknown; content: unknown[] }): Record<string, unknown> {
    if (res.structuredContent && typeof res.structuredContent === 'object') {
      return res.structuredContent as Record<string, unknown>
    }
    const first = res.content[0] as { text?: string } | undefined
    return JSON.parse(first?.text ?? '{}') as Record<string, unknown>
  }
  function textOf(res: { content: unknown[] }): string {
    return ((res.content[0] as { text?: string })?.text ?? '') as string
  }

  // ---------------- opt-in route ----------------

  it('does not exist when MCP_ENABLED is off (404)', async () => {
    api = await makeApi({ mcp: { enabled: false, allowWrite: false } })
    const res = await call(api.app, 'POST', '/api/v1/mcp', {
      headers: { accept: 'application/json, text/event-stream' },
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    })
    expect(res.statusCode).toBe(404)
  })

  it('mounts when enabled and advertises the 10 read tools with JSON schemas', async () => {
    await boot()
    const token = await issueToken(api!, api!.adminId, 'admin')
    const s = await connect(bearer(token))
    const { tools } = await s.client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(READ_TOOLS)
    const list = tools.find((t) => t.name === 'list_messages')
    expect(list?.inputSchema.type).toBe('object')
    expect((list?.outputSchema as { type?: string } | undefined)?.type).toBe('object')
  })

  // ---------------- auth + origin at the HTTP layer ----------------

  it('rejects a bad token with the API 401 envelope and refuses cross-origin browser calls', async () => {
    await boot()
    const token = await issueToken(api!, api!.adminId, 'admin')
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })

    const bad = await fetch(`${base}/api/v1/mcp`, { method: 'POST', headers: { ...headers, authorization: 'Bearer mc_definitely_not_valid' }, body })
    expect(bad.status).toBe(401)
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe('AUTH_INVALID')

    const evil = await fetch(`${base}/api/v1/mcp`, { method: 'POST', headers: { ...headers, ...bearer(token), origin: 'http://evil.example' }, body })
    expect(evil.status).toBe(403)
    expect(((await evil.json()) as { error: { code: string } }).error.code).toBe('FORBIDDEN')

    const sameOrigin = await fetch(`${base}/api/v1/mcp`, { method: 'POST', headers: { ...headers, ...bearer(token), origin: new URL(base).origin }, body })
    expect(sameOrigin.status).toBe(200)
  })

  // ---------------- read surface ----------------

  it('serves list / search / get / attachments / analysis / folders / namespaces over real HTTP', async () => {
    await boot()
    const token = await issueToken(api!, api!.adminId, 'admin')
    await seedMessage(api!, { id: 'm1', from: 'alice@x.test', subject: 'Quarterly report', body: 'numbers inside needleword', receivedAt: '2026-01-02T00:00:00Z' })
    await seedMessage(api!, {
      id: 'm2',
      from: 'ci@x.test',
      subject: 'Build failed',
      body: 'pipeline exploded',
      receivedAt: '2026-01-01T00:00:00Z',
      attachments: [{ filename: 'log.txt', mimeType: 'text/plain', data: Buffer.from('line1\nline2\n') }],
    })
    const s = await connect(bearer(token))

    const all = await s.client.callTool({ name: 'list_messages', arguments: {} })
    expect(all.isError).toBeFalsy()
    const allData = structured(all)
    expect((allData.items as Array<{ id: string }>).map((i) => i.id)).toEqual(['m1', 'm2'])
    expect(allData.total).toBe(2)

    const filtered = await s.client.callTool({ name: 'list_messages', arguments: { query: 'needleword' } })
    expect((structured(filtered).items as Array<{ id: string }>).map((i) => i.id)).toEqual(['m1'])

    const got = await s.client.callTool({ name: 'get_message', arguments: { id: 'm2' } })
    const view = structured(got)
    expect(view.format).toBe('text')
    expect(String(view.body)).toContain('pipeline exploded')
    expect((view.attachments as Array<{ filename: string }>)[0]!.filename).toBe('log.txt')
    const attId = (view.attachments as Array<{ id: string }>)[0]!.id

    const attachment = await s.client.callTool({ name: 'get_attachment', arguments: { id: 'm2', attachmentId: attId } })
    expect(attachment.content[0]).toEqual({ type: 'text', text: 'line1\nline2\n' })

    const search = await s.client.callTool({ name: 'search_messages', arguments: { q: 'needleword' } })
    expect((structured(search).items as Array<{ id: string }>).map((i) => i.id)).toEqual(['m1'])

    const analysis = await s.client.callTool({ name: 'get_analysis', arguments: { id: 'm1' } })
    expect(analysis.isError).toBeFalsy()
    expect(structured(analysis).capabilities).toBeDefined()

    const folders = await s.client.callTool({ name: 'list_folders', arguments: {} })
    expect((structured(folders).items as Array<{ name: string }>).some((f) => f.name === 'Inbox')).toBe(true)

    const namespaces = await s.client.callTool({ name: 'list_namespaces', arguments: {} })
    expect((structured(namespaces).items as Array<{ slug: string }>).some((n) => n.slug === 'default')).toBe(true)

    const templates = await s.client.callTool({ name: 'list_templates', arguments: {} })
    expect(structured(templates).totalGroups).toBe(0)
  })

  it('passes 404s through verbatim for invisible messages (non-admin user sees nothing)', async () => {
    await boot()
    const adminToken = await issueToken(api!, api!.adminId, 'admin')
    await seedMessage(api!, { id: 'secret1', from: 'a@x.test', subject: 'Secret', body: 'hidden' })
    const user = await makeUser(api!, 'plain@x.test')
    const userToken = await issueToken(api!, user.id, 'user')
    const s = await connect(bearer(userToken))

    const got = await s.client.callTool({ name: 'get_message', arguments: { id: 'secret1' } })
    expect(got.isError).toBe(true)
    expect(textOf(got)).toBe('NOT_FOUND: no visible message: secret1')

    const list = await s.client.callTool({ name: 'list_messages', arguments: {} })
    expect(structured(list).total).toBe(0)

    // admin sees it (sanity check that the seed is visible to someone)
    const admin = await connect(bearer(adminToken))
    const adminList = await admin.client.callTool({ name: 'list_messages', arguments: {} })
    expect(structured(adminList).total).toBe(1)
  })

  // ---------------- wait_for_message ----------------

  it('wait_for_message: backlog-first, live wake on ingest, and timeout result', async () => {
    await boot()
    const token = await issueToken(api!, api!.adminId, 'admin')
    await seedMessage(api!, { id: 'b1', from: 'a@x.test', subject: 'backlog mail', body: 'old body', receivedAt: '2026-01-01T00:00:00Z' })
    const s = await connect(bearer(token))

    const backlog = await s.client.callTool({ name: 'wait_for_message', arguments: { subject: 'backlog', timeoutSeconds: 0 } })
    expect(structured(backlog).timedOut).toBe(false)
    expect((structured(backlog).message as Record<string, unknown>).subject).toBe('backlog mail')

    const pending = s.client.callTool({ name: 'wait_for_message', arguments: { subject: 'live arrival', timeoutSeconds: 10 } })
    pending.catch(() => undefined)
    await sleep(100)
    const meta = await seedMessage(api!, { id: 'live1', from: 'live@x.test', subject: 'live arrival', body: 'fresh body', receivedAt: new Date().toISOString() })
    api!.bundle.bus.emit('message_ingested', { meta })
    const live = await pending
    expect(live.isError).toBeFalsy()
    expect(structured(live).timedOut).toBe(false)
    const message = structured(live).message as Record<string, unknown>
    expect(message.id).toBe('live1')
    expect(String(message.body)).toContain('fresh body')

    const timeout = await s.client.callTool({ name: 'wait_for_message', arguments: { subject: 'never-arrives', timeoutSeconds: 0.2 } })
    expect(timeout.isError).toBeFalsy()
    expect(structured(timeout)).toEqual({ timedOut: true, message: null, timeoutSeconds: 0.2 })
  })

  it('wait_for_message streams progress notifications over SSE when the client asks', async () => {
    await boot()
    const token = await issueToken(api!, api!.adminId, 'admin')
    const s = await connect(bearer(token))
    const updates: Array<{ progress?: number }> = []
    const res = await s.client.callTool(
      { name: 'wait_for_message', arguments: { subject: 'progress-check', timeoutSeconds: 1.3 } },
      { onprogress: (u: { progress?: number }) => updates.push(u) } as never,
    )
    expect(structured(res).timedOut).toBe(true)
    expect(updates.length).toBeGreaterThanOrEqual(1)
    expect(updates[0]!.progress).toBeGreaterThanOrEqual(1)
  })

  // ---------------- namespaces ----------------

  it('resolves namespaces from the arg and the request header, and 404s for non-members', async () => {
    const a = await boot()
    const adminToken = await issueToken(a, a.adminId, 'admin')
    const member = await makeUser(a, 'member@x.test')
    const memberToken = await issueToken(a, member.id, 'user')
    const outsider = await makeUser(a, 'outsider@x.test')
    const outsiderToken = await issueToken(a, outsider.id, 'user')

    const created = await call(a.app, 'POST', '/api/v1/admin/namespaces', {
      token: adminToken,
      body: { slug: 'team-a', name: 'Team A', recipientDomains: [] },
    })
    expect(created.statusCode).toBe(201)
    const ns = created.json() as { id: string }
    const members = await call(a.app, 'POST', `/api/v1/admin/namespaces/${ns.id}/members`, {
      token: adminToken,
      body: { userIds: [member.id] },
    })
    expect(members.statusCode).toBe(200)

    await seedMessage(a, { id: 'default1', from: 'd@x.test', subject: 'default ns', body: 'd', receivedAt: '2026-01-01T00:00:00Z' })
    await seedMessage(a, { id: 'team1', from: 't@x.test', subject: 'team ns', body: 't', receivedAt: '2026-01-02T00:00:00Z', namespaceId: ns.id })

    const admin = await connect(bearer(adminToken))
    const inDefault = await admin.client.callTool({ name: 'list_messages', arguments: {} })
    expect((structured(inDefault).items as Array<{ id: string }>).map((i) => i.id)).toEqual(['default1'])
    const inTeam = await admin.client.callTool({ name: 'list_messages', arguments: { namespace: 'team-a' } })
    expect((structured(inTeam).items as Array<{ id: string }>).map((i) => i.id)).toEqual(['team1'])

    // request-header default namespace (no per-call arg)
    const teamHeader = await connect({ ...bearer(adminToken), 'x-mailcollect-namespace': 'team-a' })
    const viaHeader = await teamHeader.client.callTool({ name: 'list_messages', arguments: {} })
    expect((structured(viaHeader).items as Array<{ id: string }>).map((i) => i.id)).toEqual(['team1'])

    // member may target the namespace through the tool arg
    const memberSession = await connect(bearer(memberToken))
    const asMember = await memberSession.client.callTool({ name: 'list_messages', arguments: { namespace: 'team-a' } })
    expect(asMember.isError).toBeFalsy()
    expect(structured(asMember).items).toEqual([])

    // non-member and unknown slug both answer the route's 404 text
    const outsiderSession = await connect(bearer(outsiderToken))
    for (const [session, slug] of [
      [outsiderSession, 'team-a'],
      [admin, 'no-such-ns'],
    ] as const) {
      const res = await session.client.callTool({ name: 'list_messages', arguments: { namespace: slug } })
      expect(res.isError).toBe(true)
      expect(textOf(res)).toBe(`NOT_FOUND: unknown namespace: ${slug}`)
    }
  })

  // ---------------- anonymous zero-config ----------------

  it('works without a token on a zero-config instance (anonymous allow-all seed)', async () => {
    const a = await boot({ noAdmin: true })
    await seedMessage(a, { id: 'anon1', from: 'x@x.test', subject: 'anon visible', body: 'open inbox' })
    const s = await connect()
    const list = await s.client.callTool({ name: 'list_messages', arguments: {} })
    expect(structured(list).total).toBe(1)
    const got = await s.client.callTool({ name: 'get_message', arguments: { id: 'anon1' } })
    expect(String(structured(got).body)).toContain('open inbox')
  })

  // ---------------- write tools ----------------

  it('keeps the write tools off the wire unless MCP_ALLOW_WRITE is on; when on they mutate through the routes', async () => {
    const readOnly = await boot()
    const adminToken = await issueToken(readOnly, readOnly.adminId, 'admin')
    await seedMessage(readOnly, { id: 'w0', from: 'a@x.test', subject: 's', body: 'b' })
    const ro = await connect(bearer(adminToken))
    await expect(ro.client.callTool({ name: 'delete_message', arguments: { id: 'w0' } })).rejects.toThrow()
    await ro.close()

    // Fresh instance with writes on.
    await api!.close()
    api = null
    const a = await boot({ mcp: { enabled: true, allowWrite: true } })
    const token = await issueToken(a, a.adminId, 'admin')
    await seedMessage(a, { id: 'w1', from: 'a@x.test', subject: 'write me', body: 'body one', receivedAt: '2026-01-02T00:00:00Z' })
    await seedMessage(a, { id: 'w2', from: 'b@x.test', subject: 'keep me', body: 'body two', receivedAt: '2026-01-01T00:00:00Z' })
    const s = await connect(bearer(token))
    const { tools } = await s.client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual([...READ_TOOLS, ...WRITE_TOOLS].sort())

    const folderRes = await call(a.app, 'POST', '/api/v1/folders', { token, body: { name: 'Work' } })
    expect(folderRes.statusCode).toBe(201)
    const folder = folderRes.json() as { id: string; name: string }

    const moved = await s.client.callTool({ name: 'move_message', arguments: { id: 'w1', folder: 'work' } })
    expect(moved.isError).toBeFalsy()
    expect(structured(moved).folder).toEqual({ id: folder.id, name: 'Work' })
    expect((structured(moved).folderIds as string[]).includes(folder.id)).toBe(true)

    const state = await s.client.callTool({ name: 'set_message_state', arguments: { id: 'w1', read: true, starred: true } })
    expect(state.isError).toBeFalsy()
    expect((structured(state).state as Record<string, unknown>).read).toBe(true)
    expect((structured(state).state as Record<string, unknown>).starred).toBe(true)

    const rerun = await s.client.callTool({ name: 'rerun_analysis', arguments: { id: 'w1' } })
    expect(rerun.isError).toBeFalsy()
    expect(structured(rerun).capabilities).toBeDefined()

    const del = await s.client.callTool({ name: 'delete_message', arguments: { id: 'w1' } })
    expect(structured(del)).toEqual({ ok: true })
    const gone = await s.client.callTool({ name: 'get_message', arguments: { id: 'w1' } })
    expect(gone.isError).toBe(true)
    expect(textOf(gone)).toBe('NOT_FOUND: no visible message: w1')
  })
})
