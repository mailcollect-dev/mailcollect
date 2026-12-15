// WebSocket push (GET /ws + /api/v1/ws): hello handshake, upgrade auth
// (query_jwt / bearer), per-user visibility fan-out of message_ingested,
// targeted state_changed and broadcast rule_changed — over a REAL listen
// socket with the Node global WebSocket client.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { WsEvent } from '@mailcollect/shared'
import { makeApi, makeUser, seedMessage, type TestApi } from './helpers.js'

interface WsProbe {
  ws: WebSocket
  events: unknown[]
}

function connect(url: string): Promise<WsProbe> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    const probe: WsProbe = { ws, events: [] }
    ws.addEventListener('message', (ev) => probe.events.push(JSON.parse(String((ev as MessageEvent).data))))
    ws.addEventListener('open', () => resolve(probe), { once: true })
    ws.addEventListener('error', (ev) => reject(new Error(`ws error: ${String((ev as Event & { message?: string }).message ?? 'handshake failed')}`)), { once: true })
    setTimeout(() => reject(new Error('ws open timeout')), 3000)
  })
}

async function waitFor<T>(probe: WsProbe, timeoutMs: number): Promise<T | undefined> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (probe.events.length) return probe.events.shift() as T
    await new Promise((r) => setTimeout(r, 20))
  }
  return undefined
}

function hasEvent(probe: WsProbe, type: string, pred?: (ev: any) => boolean): boolean {
  return probe.events.some((e: any) => e.type === type && (!pred || pred(e)))
}

const open: WsProbe[] = []

async function openWs(path: string): Promise<WsProbe> {
  const probe = await connect(`${WS_BASE}${path}`)
  open.push(probe)
  const hello = await waitFor<{ type: string; ok: boolean }>(probe, 2000)
  expect(hello).toMatchObject({ type: 'hello', ok: true })
  return probe
}

let api: TestApi | null = null
let WS_BASE = ''

beforeAll(async () => {
  api = await makeApi()
  await api.app.listen({ port: 0, host: '127.0.0.1' })
  const addr = api.app.server.address()
  if (typeof addr === 'string' || !addr) throw new Error('no address after listen')
  WS_BASE = `ws://127.0.0.1:${addr.port}`
})

afterAll(async () => {
  for (const probe of open) {
    try { probe.ws.close() } catch { /* already dead */ }
  }
  api?.bundle.hub.close()
  if (api) await api.close()
})

describe('ws push', () => {
  it('anonymous upgrade gets hello; invalid query_jwt upgrade is refused', async () => {
    const anon = await openWs('/ws')
    expect(anon.events.length).toBe(0) // hello consumed
    await expect(connect(`${WS_BASE}/ws?access_token=garbage`)).rejects.toThrow()
  })

  it('query_jwt authenticates the upgrade (real access token)', async () => {
    const jwt = api!.app.jwt.sign({ sub: api!.adminId, role: 'admin' }, { expiresIn: '10m' })
    const admin = await openWs(`/api/v1/ws?access_token=${encodeURIComponent(jwt)}`)
    expect(admin).toBeTruthy()
  })

  it('message_ingested fans out with a contract-valid summary to admitted identities', async () => {
    const anon = await openWs('/ws')
    const meta = await seedMessage(api!, { id: 'ws1', from: 'push@x.test', subject: 'pushed over ws', body: 'realtime', receivedAt: new Date().toISOString() })
    api!.bundle.bus.emit('message_ingested', { meta })
    const ev = await waitFor<{ type: string; message: { id: string } }>(anon, 2000)
    expect(ev?.type).toBe('message_ingested')
    expect(ev?.message.id).toBe('ws1')
    const parsed = WsEvent.safeParse(ev)
    expect(parsed.success).toBe(true)
  })

  it('message_ingested respects user visibility: unadmitted user gets nothing, anonymous sees it', async () => {
    const bob = await makeUser(api!, 'bob-ws@api.test')
    // ?access_token= is the JWT escape hatch (mc_ tokens are Bearer-only by design)
    const bobJwt = api!.app.jwt.sign({ sub: bob.id, role: 'user' }, { expiresIn: '10m' })
    const bobProbe = await openWs(`/api/v1/ws?access_token=${encodeURIComponent(bobJwt)}`)
    const anonProbe = await openWs('/ws')
    const meta = await seedMessage(api!, { id: 'ws2', from: 'vis@x.test', subject: 'visible only to anon', body: 'x', receivedAt: new Date().toISOString() })
    api!.bundle.bus.emit('message_ingested', { meta })
    const anonEv = await waitFor<{ type: string; message?: { id: string } }>(anonProbe, 2000)
    expect(anonEv?.message?.id).toBe('ws2')
    const bobEv = await waitFor(bobProbe, 500)
    expect(bobEv).toBeUndefined() // bob matches no allow rule -> no push
  })

  it('state_changed goes only to the affected user; rule_changed reaches everyone', async () => {
    const jwt = api!.app.jwt.sign({ sub: api!.adminId, role: 'admin' }, { expiresIn: '10m' })
    const adminProbe = await openWs(`/api/v1/ws?access_token=${encodeURIComponent(jwt)}`)
    const anonProbe = await openWs('/ws')
    api!.bundle.bus.emit('state_changed', { userId: api!.adminId, messageId: 'whatever' })
    const adminEv = await waitFor<{ type: string }>(adminProbe, 1500)
    expect(adminEv?.type).toBe('state_changed')
    api!.bundle.bus.emit('rule_changed', {})
    const anonEv = await waitFor<{ type: string }>(anonProbe, 1500)
    expect(anonEv?.type).toBe('rule_changed')
    expect(hasEvent(adminProbe, 'rule_changed', (e) => e.type === 'rule_changed')).toBe(true)
    // targeted delivery check: anonymous never saw the admin's state_changed
    expect(anonProbe.events.some((e: any) => e.type === 'state_changed')).toBe(false)
  })
})
