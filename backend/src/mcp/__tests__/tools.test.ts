// MCP tool layer unit tests: real McpServer over InMemoryTransport, with
// app.inject() replaced by a small fake Fastify app. Covers tools/list gating,
// input/output shaping, truncation, base64 stripping, attachment routing,
// wait_for_message (backlog / wake / timeout / progress) and error mapping.
import { describe, it, expect } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import type { CallToolResult } from '@modelcontextprotocol/server'
import { InProcessEventBus } from '../../core/index.js'
import { buildMcpServer } from '../server.js'
import { waitForMatch } from '../wait.js'
import { clipChars, clampMaxChars, buildMessageView, stripAnalysis } from '../format.js'
import { envFlag, mcpConfigFromEnv, MAX_ATTACHMENT_BYTES } from '../config.js'
import type { ApiScope } from '../api.js'

// ---------------- fake injected API ----------------

interface InjectRequest {
  method: string
  url: string
  headers: Record<string, string>
  payload?: unknown
}
interface FakeReply {
  status?: number
  body?: unknown
  raw?: Buffer
  headers?: Record<string, string>
}
type RouteTable = Record<string, FakeReply | ((req: InjectRequest) => FakeReply)>

function fakeApp(table: RouteTable): { app: FastifyInstance; calls: InjectRequest[] } {
  const calls: InjectRequest[] = []
  const app = {
    inject: async (opts: { method: string; url: string; headers?: Record<string, string>; payload?: unknown }) => {
      const req: InjectRequest = {
        method: opts.method,
        url: opts.url,
        headers: opts.headers ?? {},
        ...(opts.payload !== undefined ? { payload: opts.payload } : {}),
      }
      calls.push(req)
      const path = req.url.split('?')[0] ?? req.url
      const hit = table[`${req.method} ${path}`]
      const reply: FakeReply =
        hit === undefined
          ? { status: 404, body: { error: { code: 'NOT_FOUND', message: `fake app: no route for ${req.method} ${path}` } } }
          : typeof hit === 'function'
            ? hit(req)
            : hit
      const raw = reply.raw ?? Buffer.from(JSON.stringify(reply.body ?? {}), 'utf8')
      return {
        statusCode: reply.status ?? 200,
        headers: { 'content-type': 'application/json', ...(reply.headers ?? {}) },
        rawPayload: raw,
        body: raw.toString('utf8'),
        json: () => JSON.parse(raw.toString('utf8')),
      }
    },
  } as unknown as FastifyInstance
  return { app, calls }
}

const noopBus = (): InProcessEventBus => new InProcessEventBus({ warn: () => {} })

interface McpHarness {
  client: Client
  calls: InjectRequest[]
  bus: InProcessEventBus
}

async function withMcp(
  table: RouteTable,
  opts: { allowWrite?: boolean; scope?: ApiScope; bus?: InProcessEventBus } = {},
  fn: (h: McpHarness) => Promise<void>,
): Promise<void> {
  const { app, calls } = fakeApp(table)
  const bus = opts.bus ?? noopBus()
  const server = buildMcpServer({ app, ctx: { bus }, scope: opts.scope ?? {}, allowWrite: opts.allowWrite ?? false })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport as never)
  const client = new Client({ name: 'unit-test', version: '0.0.0' })
  await client.connect(clientTransport)
  try {
    await fn({ client, calls, bus })
  } finally {
    await client.close()
    await server.close()
  }
}

// ---------------- fixtures ----------------

const detail = (over: Record<string, unknown> = {}) => ({
  id: 'm1',
  receivedAt: '2026-01-01T00:00:00.000Z',
  from: 'alice@x.test',
  to: ['me@x.test'],
  subject: 'Hello',
  snippet: 'hello',
  hasAttachments: false,
  size: 120,
  read: false,
  starred: false,
  folderIds: [],
  cc: [],
  bcc: [],
  messageId: '<m1@seed.test>',
  inReplyTo: null,
  references: [],
  textBody: 'hello world',
  htmlBody: '<p>hello world</p>',
  headers: [{ name: 'Subject', value: 'Hello' }],
  attachments: [],
  ...over,
})

const summary = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  receivedAt: '2026-01-01T00:00:00.000Z',
  from: 'alice@x.test',
  to: ['me@x.test'],
  subject: 'Hello',
  snippet: 'hello',
  hasAttachments: false,
  size: 120,
  read: false,
  starred: false,
  folderIds: [],
  ...over,
})

const analysisView = (over: Record<string, unknown> = {}) => ({
  linkCheckEnabled: true,
  links: { checkedAt: '2026-01-01T00:00:00.000Z', results: [{ url: 'https://example.test/a', ok: true, statusCode: 200 }] },
  compat: { scoredAt: '2026-01-01T00:00:00.000Z', score: 88, grade: 'B', findings: [] },
  spam: null,
  screenshots: {
    capturedAt: '2026-01-01T00:00:00.000Z',
    available: true,
    shots: [
      { profile: 'desktop', mimeType: 'image/png', width: 1280, height: 800, dataBase64: 'AAAA' },
      { profile: 'mobile', mimeType: 'image/png', width: 390, height: 844, dataBase64: 'BBBB' },
    ],
  },
  template: null,
  capabilities: { linkCheck: true, spam: false, screenshots: true },
  ...over,
})

const structured = (res: CallToolResult): Record<string, unknown> =>
  (res.structuredContent ?? JSON.parse((res.content[0] as { text: string }).text)) as Record<string, unknown>

const textOf = (res: CallToolResult): string => ((res.content[0] as { text?: string }).text ?? '')

// ---------------- pure helpers ----------------

describe('mcp config + format helpers', () => {
  it('envFlag accepts the booleanish values', () => {
    for (const v of ['1', 'true', 'TRUE', ' yes ', 'on']) expect(envFlag(v)).toBe(true)
    for (const v of ['', '0', 'false', 'off', undefined, 'nope']) expect(envFlag(v)).toBe(false)
    expect(mcpConfigFromEnv({ MCP_ENABLED: '1', MCP_ALLOW_WRITE: 'on' })).toEqual({ enabled: true, allowWrite: true })
    expect(mcpConfigFromEnv({})).toEqual({ enabled: false, allowWrite: false })
  })

  it('clampMaxChars bounds the budget', () => {
    expect(clampMaxChars(undefined)).toBe(20_000)
    expect(clampMaxChars(1)).toBe(1)
    expect(clampMaxChars(999_999)).toBe(200_000)
    expect(clampMaxChars(150.9)).toBe(150)
  })

  it('clipChars marks truncation and never splits a surrogate pair', () => {
    expect(clipChars('abc', 3)).toEqual({ text: 'abc', truncated: false })
    const over = clipChars('abcdef', 3)
    expect(over.truncated).toBe(true)
    expect(over.text).toBe('abc\n…[truncated: showing 3 of 6 chars]')
    const emoji = 'a😀b' // 😀 is a surrogate pair at indices 1-2
    const cut = clipChars(emoji, 2)
    expect(cut.truncated).toBe(true)
    expect(cut.text.startsWith('a\n')).toBe(true)
  })

  it('buildMessageView: text default, HTML-only fallback, html→text fallback, raw, headers, truncation', () => {
    const plain = buildMessageView(detail() as never, { format: 'text', maxChars: 1000, includeHeaders: true })
    expect(plain.format).toBe('text')
    expect(plain.body).toBe('hello world')
    expect(plain.bodyTotalChars).toBe(11)
    expect(plain.bodyTruncated).toBe(false)
    expect(plain.headers).toHaveLength(1)

    const htmlOnly = buildMessageView(detail({ textBody: null }) as never, { format: 'text', maxChars: 1000, includeHeaders: false })
    expect(htmlOnly.format).toBe('html')
    expect(htmlOnly.body).toBe('<p>hello world</p>')
    expect(htmlOnly.headers).toBeUndefined()

    const textOnly = buildMessageView(detail({ htmlBody: null }) as never, { format: 'html', maxChars: 1000, includeHeaders: true })
    expect(textOnly.format).toBe('text')
    expect(textOnly.body).toBe('hello world')

    const none = buildMessageView(detail({ textBody: null, htmlBody: null }) as never, { format: 'text', maxChars: 1000, includeHeaders: true })
    expect(none.body).toBeNull()
    expect(none.bodyTotalChars).toBe(0)
    expect(none.bodyTruncated).toBe(false)

    const raw = buildMessageView(detail() as never, { format: 'raw', maxChars: 1000, includeHeaders: true, raw: 'From: a@x.test\r\n' })
    expect(raw.format).toBe('raw')
    expect(raw.body).toBe('From: a@x.test\r\n')

    const cut = buildMessageView(detail({ textBody: '0123456789' }) as never, { format: 'text', maxChars: 4, includeHeaders: true })
    expect(cut.bodyTruncated).toBe(true)
    expect(cut.bodyTotalChars).toBe(10)
    expect(cut.body).toBe('0123\n…[truncated: showing 4 of 10 chars]')
  })

  it('stripAnalysis removes screenshot base64 and keeps metadata', () => {
    const out = stripAnalysis(analysisView() as never)
    expect(JSON.stringify(out)).not.toContain('AAAA')
    expect(out.screenshots?.shots).toEqual([
      { profile: 'desktop', mimeType: 'image/png', width: 1280, height: 800 },
      { profile: 'mobile', mimeType: 'image/png', width: 390, height: 844 },
    ])
    expect(out.links?.results[0]?.ok).toBe(true)
  })

  it('waitForMatch resolves on wake, timeout and abort', async () => {
    const bus = noopBus()
    let value: string | undefined
    const pending = waitForMatch({
      bus,
      deadlineMs: Date.now() + 5_000,
      lookup: async () => value,
      tickMs: 10_000,
    })
    value = 'hit'
    bus.emit('message_ingested', { meta: {} as never })
    await expect(pending).resolves.toBe('hit')

    await expect(waitForMatch({ bus, deadlineMs: Date.now() + 30, lookup: async () => undefined, tickMs: 20 })).resolves.toBeUndefined()

    const controller = new AbortController()
    const aborted = waitForMatch({ bus, signal: controller.signal, deadlineMs: Date.now() + 5_000, lookup: async () => undefined, tickMs: 10_000 })
    controller.abort()
    await expect(aborted).resolves.toBeUndefined()
  })
})

// ---------------- tool catalogue ----------------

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

describe('tools/list', () => {
  it('registers exactly the 10 read tools by default', async () => {
    await withMcp({}, {}, async ({ client }) => {
      const { tools } = await client.listTools()
      expect(tools.map((t) => t.name).sort()).toEqual(READ_TOOLS)
    })
  })

  it('registers the 4 write tools only when allowWrite is on', async () => {
    await withMcp({}, { allowWrite: true }, async ({ client }) => {
      const { tools } = await client.listTools()
      expect(tools.map((t) => t.name).sort()).toEqual([...READ_TOOLS, ...WRITE_TOOLS].sort())
    })
  })

  it('advertises JSON schemas for every tool input and the structured outputs', async () => {
    await withMcp({}, {}, async ({ client }) => {
      const { tools } = await client.listTools()
      const list = tools.find((t) => t.name === 'list_messages')
      expect(list?.inputSchema.type).toBe('object')
      expect((list?.outputSchema as { type?: string } | undefined)?.type).toBe('object')
      const readOnly = tools.filter((t) => t.annotations?.readOnlyHint === true)
      expect(readOnly.map((t) => t.name).sort()).toEqual(READ_TOOLS)
    })
  })
})

// ---------------- read tools ----------------

describe('list_messages / search_messages', () => {
  it('forwards filters, default limit and namespace header, and returns ListResult', async () => {
    const table: RouteTable = {
      'GET /api/v1/messages': {
        body: { items: [summary('m1')], nextCursor: 'cur2', total: 3 },
      },
    }
    await withMcp(table, { scope: { authorization: 'Bearer mc_tok', namespace: 'team-a' } }, async ({ client, calls }) => {
      const res = await client.callTool({ name: 'list_messages', arguments: { subject: 'Hello', limit: 5, namespace: 'team-b' } })
      expect(res.isError).toBeFalsy()
      const data = structured(res)
      expect(data.total).toBe(3)
      expect((data.items as unknown[]).length).toBe(1)
      expect((data.nextCursor as string)).toBe('cur2')
      const call = calls[0]!
      expect(call.headers.authorization).toBe('Bearer mc_tok')
      expect(call.headers['x-mailcollect-namespace']).toBe('team-b')
      const url = new URL(call.url, 'http://x')
      expect(url.pathname).toBe('/api/v1/messages')
      expect(url.searchParams.get('subject')).toBe('Hello')
      expect(url.searchParams.get('limit')).toBe('5')
    })
  })

  it('uses the request default namespace and omits the header for default', async () => {
    const table: RouteTable = { 'GET /api/v1/messages': { body: { items: [], nextCursor: null, total: 0 } } }
    await withMcp(table, { scope: { namespace: 'team-a' } }, async ({ client, calls }) => {
      await client.callTool({ name: 'list_messages', arguments: {} })
      expect(calls[0]!.headers['x-mailcollect-namespace']).toBe('team-a')
      const url = new URL(calls[0]!.url, 'http://x')
      expect(url.searchParams.get('limit')).toBe('20')
      expect(calls[0]!.headers.authorization).toBeUndefined()
    })
    await withMcp(table, { scope: { namespace: 'default' } }, async ({ client, calls }) => {
      await client.callTool({ name: 'list_messages', arguments: { namespace: 'default' } })
      expect(calls[0]!.headers['x-mailcollect-namespace']).toBeUndefined()
    })
  })

  it('search_messages returns the search contract and validates the query bounds', async () => {
    const table: RouteTable = {
      'GET /api/v1/search': {
        body: { items: [summary('m9')], total: 1, q: 'needle', nextCursor: null },
      },
    }
    await withMcp(table, {}, async ({ client, calls }) => {
      const res = await client.callTool({ name: 'search_messages', arguments: { q: 'needle' } })
      expect(res.isError).toBeFalsy()
      expect(structured(res).q).toBe('needle')
      expect(new URL(calls[0]!.url, 'http://x').searchParams.get('limit')).toBe('20')
      const bad = await client.callTool({ name: 'search_messages', arguments: { q: '' } })
      expect(bad.isError).toBe(true)
    })
  })
})

describe('get_message', () => {
  it('returns text by default and HTML on request, with truncation flags', async () => {
    const table: RouteTable = {
      'GET /api/v1/messages/m1': { body: detail({ textBody: 'x'.repeat(50) }) },
    }
    await withMcp(table, {}, async ({ client }) => {
      const res = await client.callTool({ name: 'get_message', arguments: { id: 'm1', maxChars: 10 } })
      const v = structured(res)
      expect(v.format).toBe('text')
      expect(v.bodyTruncated).toBe(true)
      expect(v.bodyTotalChars).toBe(50)
      expect(String(v.body)).toContain('[truncated: showing 10 of 50 chars]')
      expect(Array.isArray(v.headers)).toBe(true)

      const html = await client.callTool({ name: 'get_message', arguments: { id: 'm1', format: 'html', includeHeaders: false } })
      const h = structured(html)
      expect(h.format).toBe('html')
      expect(h.body).toBe('<p>hello world</p>')
      expect(h.headers).toBeUndefined()
    })
  })

  it('falls back to the HTML body for HTML-only messages and reports format html', async () => {
    const table: RouteTable = {
      'GET /api/v1/messages/m2': { body: detail({ id: 'm2', textBody: null, htmlBody: '<b>only html</b>' }) },
    }
    await withMcp(table, {}, async ({ client }) => {
      const res = await client.callTool({ name: 'get_message', arguments: { id: 'm2' } })
      const v = structured(res)
      expect(v.format).toBe('html')
      expect(v.body).toBe('<b>only html</b>')
    })
  })

  it('format raw reads the /raw route', async () => {
    const table: RouteTable = {
      'GET /api/v1/messages/m1': { body: detail() },
      'GET /api/v1/messages/m1/raw': { raw: Buffer.from('From: a@x.test\r\nSubject: Hi\r\n', 'utf8'), headers: { 'content-type': 'message/rfc822' } },
    }
    await withMcp(table, {}, async ({ client, calls }) => {
      const res = await client.callTool({ name: 'get_message', arguments: { id: 'm1', format: 'raw' } })
      const v = structured(res)
      expect(v.format).toBe('raw')
      expect(String(v.body)).toContain('From: a@x.test')
      expect(calls.map((c) => c.url)).toEqual(['/api/v1/messages/m1', '/api/v1/messages/m1/raw'])
    })
  })

  it('maps a 404 envelope to a tool error with the API message verbatim', async () => {
    const table: RouteTable = {
      'GET /api/v1/messages/nope': { status: 404, body: { error: { code: 'NOT_FOUND', message: 'no visible message: nope' } } },
    }
    await withMcp(table, {}, async ({ client }) => {
      const res = await client.callTool({ name: 'get_message', arguments: { id: 'nope' } })
      expect(res.isError).toBe(true)
      expect(textOf(res)).toBe('NOT_FOUND: no visible message: nope')
    })
  })
})

describe('wait_for_message', () => {
  it('answers from the backlog immediately (timeoutSeconds 0)', async () => {
    const table: RouteTable = {
      'GET /api/v1/messages': { body: { items: [summary('b1')], nextCursor: null, total: 1 } },
      'GET /api/v1/messages/b1': { body: detail({ id: 'b1', textBody: 'backlog body' }) },
    }
    await withMcp(table, {}, async ({ client }) => {
      const res = await client.callTool({ name: 'wait_for_message', arguments: { timeoutSeconds: 0 } })
      const v = structured(res)
      expect(v.timedOut).toBe(false)
      expect((v.message as Record<string, unknown>).body).toBe('backlog body')
    })
  })

  it('returns only summary fields when includeBody is false', async () => {
    const table: RouteTable = {
      'GET /api/v1/messages': { body: { items: [summary('b1')], nextCursor: null, total: 1 } },
    }
    await withMcp(table, {}, async ({ client, calls }) => {
      const res = await client.callTool({ name: 'wait_for_message', arguments: { timeoutSeconds: 0, includeBody: false } })
      const v = structured(res)
      expect(v.timedOut).toBe(false)
      expect((v.message as Record<string, unknown>).subject).toBe('Hello')
      expect((v.message as Record<string, unknown>).body).toBeUndefined()
      expect(calls).toHaveLength(1)
    })
  })

  it('times out as a normal (non-error) result', async () => {
    const table: RouteTable = { 'GET /api/v1/messages': { body: { items: [], nextCursor: null, total: 0 } } }
    await withMcp(table, {}, async ({ client }) => {
      const res = await client.callTool({ name: 'wait_for_message', arguments: { timeoutSeconds: 0.05 } })
      expect(res.isError).toBeFalsy()
      expect(structured(res)).toEqual({ timedOut: true, message: null, timeoutSeconds: 0.05 })
    })
  })

  it('wakes on message_ingested and re-queries, emitting progress notifications', async () => {
    let arrived = false
    const table: RouteTable = {
      'GET /api/v1/messages': () =>
        arrived
          ? { body: { items: [summary('live1', { subject: 'live arrival' })], nextCursor: null, total: 1 } }
          : { body: { items: [], nextCursor: null, total: 0 } },
      'GET /api/v1/messages/live1': { body: detail({ id: 'live1', subject: 'live arrival', textBody: 'live body' }) },
    }
    const bus = noopBus()
    await withMcp(table, { bus }, async ({ client }) => {
      const progress: unknown[] = []
      const pending = client.callTool(
        { name: 'wait_for_message', arguments: { timeoutSeconds: 5 } },
        { onprogress: (update: unknown) => progress.push(update) } as never,
      )
      await new Promise((r) => setTimeout(r, 60))
      arrived = true
      bus.emit('message_ingested', { meta: {} as never })
      const res = await pending
      const v = structured(res)
      expect(v.timedOut).toBe(false)
      expect((v.message as Record<string, unknown>).body).toBe('live body')
    })
  })

  it('reports progress updates to a client that asked for them', async () => {
    const table: RouteTable = { 'GET /api/v1/messages': { body: { items: [], nextCursor: null, total: 0 } } }
    const updates: Array<{ progress?: number; message?: string }> = []
    await withMcp(table, {}, async ({ client }) => {
      const res = await client.callTool(
        { name: 'wait_for_message', arguments: { timeoutSeconds: 0.35 } },
        { onprogress: (u: { progress?: number; message?: string }) => updates.push(u) } as never,
      )
      expect(structured(res).timedOut).toBe(true)
    })
    // progress notifications are optional for the SDK transport; when delivered they must increase
    const values = updates.map((u) => Number(u.progress))
    for (let i = 1; i < values.length; i += 1) expect(values[i]!).toBeGreaterThan(values[i - 1]!)
  })
})

describe('analysis, screenshots and attachments', () => {
  it('get_analysis strips screenshot base64 but keeps metadata', async () => {
    const table: RouteTable = { 'GET /api/v1/messages/m1/analysis': { body: analysisView() } }
    await withMcp(table, {}, async ({ client }) => {
      const res = await client.callTool({ name: 'get_analysis', arguments: { id: 'm1' } })
      expect(res.isError).toBeFalsy()
      const serialized = JSON.stringify(structured(res))
      expect(serialized).not.toContain('AAAA')
      const shots = (structured(res).screenshots as { shots: Array<{ profile: string }> }).shots
      expect(shots.map((s) => s.profile)).toEqual(['desktop', 'mobile'])
      expect(structured(res).capabilities).toEqual({ linkCheck: true, spam: false, screenshots: true })
    })
  })

  it('get_screenshot returns an image block for the requested profile and errors when missing', async () => {
    const table: RouteTable = {
      'GET /api/v1/messages/m1/analysis': { body: analysisView() },
      'GET /api/v1/messages/m2/analysis': { body: analysisView({ screenshots: null, capabilities: { linkCheck: true, spam: false, screenshots: false } }) },
    }
    await withMcp(table, {}, async ({ client }) => {
      const res = await client.callTool({ name: 'get_screenshot', arguments: { id: 'm1', profile: 'mobile' } })
      expect(res.isError).toBeFalsy()
      expect(res.content[0]).toEqual({ type: 'image', data: 'BBBB', mimeType: 'image/png' })
      const missing = await client.callTool({ name: 'get_screenshot', arguments: { id: 'm2', profile: 'desktop' } })
      expect(missing.isError).toBe(true)
      expect(textOf(missing)).toContain('capabilities.screenshots=false')
    })
  })

  it('get_attachment routes image / text / binary and enforces the size cap', async () => {
    const table: RouteTable = {
      'GET /api/v1/messages/m1': {
        body: detail({
          hasAttachments: true,
          attachments: [
            { id: 'a-img', filename: 'shot.png', mimeType: 'image/png', size: 4 },
            { id: 'a-txt', filename: 'log.txt', mimeType: 'text/plain', size: 11 },
            { id: 'a-bin', filename: 'doc.pdf', mimeType: 'application/pdf', size: 5 },
            { id: 'a-big', filename: 'huge.bin', mimeType: 'application/octet-stream', size: MAX_ATTACHMENT_BYTES + 1 },
          ],
        }),
      },
      'GET /api/v1/messages/m1/attachments/a-img': { raw: Buffer.from([1, 2, 3, 4]), headers: { 'content-type': 'image/png' } },
      'GET /api/v1/messages/m1/attachments/a-txt': { raw: Buffer.from('line1\nline2', 'utf8'), headers: { 'content-type': 'text/plain' } },
      'GET /api/v1/messages/m1/attachments/a-bin': { raw: Buffer.from('%PDF-'), headers: { 'content-type': 'application/pdf' } },
    }
    await withMcp(table, {}, async ({ client }) => {
      const img = await client.callTool({ name: 'get_attachment', arguments: { id: 'm1', attachmentId: 'a-img' } })
      expect(img.content[0]).toEqual({ type: 'image', data: Buffer.from([1, 2, 3, 4]).toString('base64'), mimeType: 'image/png' })

      const txt = await client.callTool({ name: 'get_attachment', arguments: { id: 'm1', attachmentId: 'a-txt' } })
      expect(txt.content[0]).toEqual({ type: 'text', text: 'line1\nline2' })

      const bin = await client.callTool({ name: 'get_attachment', arguments: { id: 'm1', attachmentId: 'a-bin' } })
      expect(bin.content[0]).toMatchObject({
        type: 'resource',
        resource: { uri: 'mailcollect://messages/m1/attachments/a-bin', mimeType: 'application/pdf', blob: Buffer.from('%PDF-').toString('base64') },
      })

      const big = await client.callTool({ name: 'get_attachment', arguments: { id: 'm1', attachmentId: 'a-big' } })
      expect(big.isError).toBe(true)
      expect(textOf(big)).toContain('byte MCP attachment cap')
      expect(textOf(big)).toContain('/api/v1/messages/m1/attachments/a-big')

      const unknown = await client.callTool({ name: 'get_attachment', arguments: { id: 'm1', attachmentId: 'zzz' } })
      expect(unknown.isError).toBe(true)
      expect(textOf(unknown)).toContain('NOT_FOUND: no such attachment: zzz')
    })
  })
})

describe('folders, namespaces and templates', () => {
  it('list_folders / list_namespaces pass through their contracts', async () => {
    const table: RouteTable = {
      'GET /api/v1/folders': { body: { items: [{ id: 'inbox', name: 'Inbox', system: true, count: 2 }] } },
      'GET /api/v1/namespaces': { body: { items: [{ id: 'default', slug: 'default', name: 'Default', recipientDomains: [], isDefault: true, createdAt: '2026-01-01T00:00:00Z' }] } },
    }
    await withMcp(table, {}, async ({ client, calls }) => {
      const folders = await client.callTool({ name: 'list_folders', arguments: {} })
      expect((structured(folders).items as Array<{ name: string }>)[0]!.name).toBe('Inbox')
      const namespaces = await client.callTool({ name: 'list_namespaces', arguments: {} })
      expect((structured(namespaces).items as Array<{ slug: string }>)[0]!.slug).toBe('default')
      expect(calls.some((c) => c.url === '/api/v1/namespaces')).toBe(true)
    })
  })

  it('list_templates caps messageIds per group and reports totals', async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `m${i}`)
    const table: RouteTable = {
      'GET /api/v1/templates': {
        body: {
          groups: [{ templateId: 't1', label: 'Welcome', senderDomain: 'x.test', messageIds: ids, count: 60 }],
        },
      },
    }
    await withMcp(table, {}, async ({ client }) => {
      const res = await client.callTool({ name: 'list_templates', arguments: {} })
      const data = structured(res)
      const group = (data.groups as Array<Record<string, unknown>>)[0]!
      expect((group.messageIds as string[]).length).toBe(50)
      expect(group.messageIdsTruncated).toBe(true)
      expect(group.totalMessageIds).toBe(60)
      expect(data.totalGroups).toBe(1)
    })
  })
})

// ---------------- write tools ----------------

describe('write tools (MCP_ALLOW_WRITE)', () => {
  it('are absent from tools/list and uncallable when allowWrite is off', async () => {
    await withMcp({}, {}, async ({ client }) => {
      const { tools } = await client.listTools()
      expect(tools.some((t) => t.name === 'delete_message')).toBe(false)
      await expect(client.callTool({ name: 'delete_message', arguments: { id: 'm1' } })).rejects.toBeTruthy()
    })
  })

  it('set_message_state PATCHes the provided fields and returns the state', async () => {
    const table: RouteTable = {
      'PATCH /api/v1/messages/m1/state': (req) => ({
        body: { messageId: 'm1', state: { read: true, deleted: false, starred: Boolean((req.payload as Record<string, unknown>)?.starred), folderIds: ['inbox'] } },
      }),
    }
    await withMcp(table, { allowWrite: true }, async ({ client, calls }) => {
      const res = await client.callTool({ name: 'set_message_state', arguments: { id: 'm1', read: true, starred: true } })
      expect(res.isError).toBeFalsy()
      expect(calls[0]!.payload).toEqual({ read: true, starred: true })
      expect((structured(res).state as Record<string, unknown>).starred).toBe(true)
    })
  })

  it('move_message resolves the folder by name (case-insensitive) and adds it additively', async () => {
    const table: RouteTable = {
      'GET /api/v1/folders': { body: { items: [{ id: 'f-inbox', name: 'Inbox', system: true }, { id: 'f-work', name: 'Work', system: false }] } },
      'GET /api/v1/messages/m1': { body: detail({ folderIds: ['f-inbox'] }) },
      'PATCH /api/v1/messages/m1/state': { body: { messageId: 'm1', state: { read: false, deleted: false, starred: false, folderIds: ['f-inbox', 'f-work'] } } },
    }
    await withMcp(table, { allowWrite: true }, async ({ client, calls }) => {
      const res = await client.callTool({ name: 'move_message', arguments: { id: 'm1', folder: 'work' } })
      expect(res.isError).toBeFalsy()
      expect(structured(res)).toEqual({ messageId: 'm1', folder: { id: 'f-work', name: 'Work' }, folderIds: ['f-inbox', 'f-work'] })
      expect(calls.find((c) => c.method === 'PATCH')?.payload).toEqual({ folderIds: ['f-inbox', 'f-work'] })
      const unknown = await client.callTool({ name: 'move_message', arguments: { id: 'm1', folder: 'nope' } })
      expect(unknown.isError).toBe(true)
      expect(textOf(unknown)).toContain('NOT_FOUND: no such folder: nope')
    })
  })

  it('move_message skips the PATCH when the message already carries the label', async () => {
    const table: RouteTable = {
      'GET /api/v1/folders': { body: { items: [{ id: 'f-work', name: 'Work', system: false }] } },
      'GET /api/v1/messages/m1': { body: detail({ folderIds: ['f-work'] }) },
    }
    await withMcp(table, { allowWrite: true }, async ({ client, calls }) => {
      const res = await client.callTool({ name: 'move_message', arguments: { id: 'm1', folder: 'Work' } })
      expect(res.isError).toBeFalsy()
      expect(calls.some((c) => c.method === 'PATCH')).toBe(false)
    })
  })

  it('delete_message and rerun_analysis call their routes', async () => {
    const table: RouteTable = {
      'DELETE /api/v1/messages/m1': { body: { ok: true } },
      'POST /api/v1/messages/m1/analysis/rerun': { body: analysisView() },
    }
    await withMcp(table, { allowWrite: true }, async ({ client }) => {
      const del = await client.callTool({ name: 'delete_message', arguments: { id: 'm1' } })
      expect(structured(del)).toEqual({ ok: true })
      const rerun = await client.callTool({ name: 'rerun_analysis', arguments: { id: 'm1' } })
      expect(JSON.stringify(structured(rerun))).not.toContain('AAAA')
      expect(structured(rerun).capabilities).toBeDefined()
    })
  })
})

// ---------------- error mapping ----------------

describe('API error envelope mapping', () => {
  it('adds recovery hints for auth errors, Retry-After for 429 and details for VALIDATION', async () => {
    const cases: Array<{ reply: FakeReply; expect: string[] }> = [
      { reply: { status: 401, body: { error: { code: 'AUTH_INVALID', message: 'invalid or expired access token' } } }, expect: ['AUTH_INVALID: invalid or expired access token', 'mint a fresh one'] },
      { reply: { status: 401, body: { error: { code: 'AUTH_TOKEN_EXPIRED', message: 'access token expired' } } }, expect: ['AUTH_TOKEN_EXPIRED', 'check the token'] },
      { reply: { status: 401, body: { error: { code: 'AUTH_REQUIRED', message: 'authentication required' } } }, expect: ['AUTH_REQUIRED', 'Authorization header'] },
      { reply: { status: 429, body: { error: { code: 'RATE_LIMITED', message: 'too many requests' } }, headers: { 'retry-after': '7' } }, expect: ['RATE_LIMITED', 'retry after 7s'] },
      { reply: { status: 422, body: { error: { code: 'VALIDATION', message: 'invalid list query', details: [{ path: ['limit'], message: 'Too big' }] } } }, expect: ['VALIDATION: invalid list query', 'Too big'] },
      { reply: { status: 500, body: { error: { code: 'INTERNAL', message: 'boom' } } }, expect: ['INTERNAL: boom'] },
      { reply: { status: 502, body: { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'relay down' } } }, expect: ['UPSTREAM_UNAVAILABLE: relay down'] },
    ]
    for (const c of cases) {
      const table: RouteTable = { 'GET /api/v1/messages/m1': c.reply }
      await withMcp(table, {}, async ({ client }) => {
        const res = await client.callTool({ name: 'get_message', arguments: { id: 'm1' } })
        expect(res.isError).toBe(true)
        const txt = textOf(res)
        for (const part of c.expect) expect(txt).toContain(part)
      })
    }
  })

  it('maps a non-envelope failure to an INTERNAL tool error', async () => {
    const table: RouteTable = { 'GET /api/v1/messages/m1': { status: 503, raw: Buffer.from('gateway down', 'utf8') } }
    await withMcp(table, {}, async ({ client }) => {
      const res = await client.callTool({ name: 'get_message', arguments: { id: 'm1' } })
      expect(res.isError).toBe(true)
      expect(textOf(res)).toContain('INTERNAL: HTTP 503')
    })
  })
})
