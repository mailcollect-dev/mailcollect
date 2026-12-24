// Jobs tests for the post-v1 wave: template signature heuristic, push worker
// delivery/filtering/endpoint cleanup, and personal-webhook owner visibility
// gating (worker).
import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { makeJobsStack, seedMessage, type JobsStack } from './helpers.js'
import { templateSignature, senderDomainOf } from '../template.js'
import { PushWorker, criteriaMatches, loadVapid, pushPayloadFor } from '../push.js'
import { blockedHost, createGuardedLookup, isLinkLocalAddress, isNonPublicAddress } from '../net-guard.js'
import { WebhookDeliveryWorker } from '../webhooks.js'
import { ALLOW_ALL_MATCH } from '../../storage/bootstrap.js'

let stack: JobsStack | null = null
afterEach(async () => {
  if (stack) await stack.close()
  stack = null
})

describe('template detection heuristic', () => {
  it('groups same domain + same structure with different text, splits on domain/structure', () => {
    const a = templateSignature({
      from: 'Shop <orders@shop.test>', subject: 'Order 123 shipped',
      htmlBody: '<table><tr><td>Order 123</td></tr><tr><td>$12.00</td></tr></table>',
    })
    const b = templateSignature({
      from: 'Shop <orders@shop.test>', subject: 'Order 999 shipped',
      htmlBody: '<table><tr><td>Order 999</td></tr><tr><td>$4.50</td></tr></table>',
    })
    const c = templateSignature({
      from: 'other@else.test', subject: 'Order 1 shipped',
      htmlBody: '<table><tr><td>Order 1</td></tr><tr><td>$4.50</td></tr></table>',
    })
    const d = templateSignature({
      from: 'orders@shop.test', subject: 'Order 1 shipped',
      htmlBody: '<div><p>Completely different</p><ul><li>x</li></ul></div>',
    })
    expect(a.templateId).toBe(b.templateId)
    expect(c.templateId).not.toBe(a.templateId)
    expect(d.templateId).not.toBe(a.templateId)
    expect(a.senderDomain).toBe('shop.test')
    expect(senderDomainOf('Name <A@B.Test>')).toBe('b.test')
    expect(senderDomainOf('')).toBeNull()
    expect(a.label).toContain('shop.test')
  })
})

describe('push criteria + payload', () => {
  const meta = { id: 'm1', from: 'CI <ci@x.test>', subject: 'Deploy finished', snippet: 'ok' }
  it('matches all vs from/subject criteria', () => {
    expect(criteriaMatches({ mode: 'all' }, meta)).toBe(true)
    expect(criteriaMatches({ mode: 'criteria', subjectContains: 'deploy' }, meta)).toBe(true)
    expect(criteriaMatches({ mode: 'criteria', fromContains: 'ci@x' }, meta)).toBe(true)
    expect(criteriaMatches({ mode: 'criteria', fromContains: 'ci@x', subjectContains: 'failed' }, meta)).toBe(false)
    expect(criteriaMatches({ mode: 'criteria', subjectContains: 'billing' }, meta)).toBe(false)
    expect(pushPayloadFor(meta)).toEqual({ title: 'CI <ci@x.test> — Deploy finished', body: 'ok', id: 'm1' })
  })
})

describe('PushWorker', () => {
  it('sends only to visible subscriptions whose criteria match; prunes 410 endpoints', async () => {
    stack = await makeJobsStack()
    const storage = stack.storage
    const bob = await storage.users.createUser({ email: 'bob@push.jobs', password: 'password-123', name: 'Bob', role: 'user' })
    const carol = await storage.users.createUser({ email: 'carol@push.jobs', password: 'password-123', name: 'Carol', role: 'user' })
    // bob can see messages matching subject 'deploy'; carol (no rule) cannot see anything
    await storage.admin.createRule({
      id: 'rule-bob-push', kind: 'allow', targets: [{ kind: 'user', userId: bob.id }], match: ALLOW_ALL_MATCH, enabled: true,
    })
    await storage.push.upsert({ userId: bob.id, endpoint: 'https://1.1.1.1/bob-all', p256dh: 'p'.repeat(20), auth: 'a'.repeat(10), criteria: { mode: 'all' } })
    await storage.push.upsert({ userId: bob.id, endpoint: 'https://1.1.1.1/bob-mismatch', p256dh: 'p'.repeat(20), auth: 'a'.repeat(10), criteria: { mode: 'criteria', subjectContains: 'billing' } })
    await storage.push.upsert({ userId: carol.id, endpoint: 'https://1.1.1.1/carol-all', p256dh: 'p'.repeat(20), auth: 'a'.repeat(10), criteria: { mode: 'all' } })

    const meta = await seedMessage(storage, { id: 'push-1', from: 'ci@x.test', subject: 'Deploy finished', body: 'done' })
    const sent: string[] = []
    const worker = new PushWorker({
      storage,
      bus: stack.bus,
      send: async (sub, payload) => {
        sent.push(`${sub.endpoint}:${payload.id}`)
        if (sub.endpoint.endsWith('bob-all')) return { statusCode: 410 }
        return { statusCode: 201 }
      },
    })
    await worker.deliverFor({ ...meta, namespaceId: 'default' })
    expect(sent).toEqual(['https://1.1.1.1/bob-all:push-1'])
    // bob-all pruned after 410; mismatch + carol kept
    const left = (await storage.push.listAll()).map((s) => s.endpoint).sort()
    expect(left).toEqual(['https://1.1.1.1/bob-mismatch', 'https://1.1.1.1/carol-all'])
  })

  it('disabled owner: push subscription is skipped (VH-06)', async () => {
    stack = await makeJobsStack()
    const storage = stack.storage
    const zoe = await storage.users.createUser({ email: 'zoe@push.jobs', password: 'password-123', name: 'Zoe', role: 'user' })
    await storage.admin.createRule({ id: 'rule-zoe-push', kind: 'allow', targets: [{ kind: 'user', userId: zoe.id }], match: ALLOW_ALL_MATCH, enabled: true })
    await storage.push.upsert({ userId: zoe.id, endpoint: 'https://1.1.1.1/zoe', p256dh: 'p'.repeat(20), auth: 'a'.repeat(10), criteria: { mode: 'all' } })
    const meta = await seedMessage(storage, { id: 'push-disabled-1', from: 'ci@x.test', subject: 'hello zoe', body: 'x' })
    const sent: string[] = []
    const worker = new PushWorker({ storage, bus: stack.bus, send: async (sub) => { sent.push(sub.endpoint); return { statusCode: 201 } } })
    await worker.deliverFor({ ...meta, namespaceId: 'default' })
    expect(sent).toEqual(['https://1.1.1.1/zoe'])
    await storage.users.updateUser(zoe.id, { enabled: false })
    await worker.deliverFor({ ...meta, namespaceId: 'default' })
    expect(sent).toEqual(['https://1.1.1.1/zoe'])
  })

  it('loadVapid persists generated keys and honors env overrides', async () => {
    stack = await makeJobsStack()
    const first = await loadVapid(stack.storage.admin, {})
    expect(first.publicKey.length).toBeGreaterThan(20)
    const second = await loadVapid(stack.storage.admin, {})
    expect(second.publicKey).toBe(first.publicKey)
    const env = await loadVapid(stack.storage.admin, { VAPID_PUBLIC_KEY: 'pub-env', VAPID_PRIVATE_KEY: 'priv-env', VAPID_SUBJECT: 'mailto:x@y.test' })
    expect(env).toEqual({ publicKey: 'pub-env', privateKey: 'priv-env', subject: 'mailto:x@y.test' })
  })
})

describe('personal webhook owner visibility gating (worker)', () => {
  it('owner visibility gate + personal-webhook private-target refusal (VH-02)', async () => {
    stack = await makeJobsStack()
    const storage = stack.storage
    const dave = await storage.users.createUser({ email: 'dave@wh.jobs', password: 'password-123', name: 'Dave', role: 'user' })
    const received: string[] = []
    const server: Server = createServer((req, res) => {
      received.push(`${req.method} ${req.url}`)
      res.writeHead(200)
      res.end('ok')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as { port: number }).port
    try {
      const hook = await storage.admin.createWebhook({
        url: `http://127.0.0.1:${port}/hook`,
        binding: { kind: 'anonymous' },
        namespaceId: 'default',
        ownerUserId: dave.id,
      })
      expect(hook.ownerUserId).toBe(dave.id)
      const worker = new WebhookDeliveryWorker({ storage, bus: stack.bus, rules: stack.rules, baseDelayMs: 5, requestTimeoutMs: 2000 })
      const meta = await seedMessage(storage, { id: 'whp-1', from: 'a@b.test', subject: 'hello', body: 'hidden from dave' })
      await worker.deliverFor({ ...meta, namespaceId: 'default' })
      // owner cannot see the message -> nothing recorded, nothing dialed
      expect(await storage.admin.listDeliveries(hook.id)).toHaveLength(0)
      expect(received).toHaveLength(0)

      // grant dave visibility -> gate opens, then the private-target guard refuses
      await storage.admin.createRule({
        id: 'rule-dave-wh', kind: 'allow', targets: [{ kind: 'user', userId: dave.id }], match: ALLOW_ALL_MATCH, enabled: true,
      })
      await worker.deliverFor({ ...meta, namespaceId: 'default' })
      const rows = await storage.admin.listDeliveries(hook.id)
      expect(rows).toHaveLength(1)
      expect(rows[0]!.error).toMatch(/non-public|refused/)
      expect(received).toHaveLength(0)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('disabled owner: personal webhook is skipped (VH-06)', async () => {
    stack = await makeJobsStack()
    const storage = stack.storage
    const eve = await storage.users.createUser({ email: 'eve@wh.jobs', password: 'password-123', name: 'Eve', role: 'user' })
    await storage.admin.createRule({
      id: 'rule-eve-wh', kind: 'allow', targets: [{ kind: 'user', userId: eve.id }], match: ALLOW_ALL_MATCH, enabled: true,
    })
    const hook = await storage.admin.createWebhook({
      url: 'https://example.test/hook', binding: { kind: 'anonymous' }, namespaceId: 'default', ownerUserId: eve.id, maxAttempts: 1,
    })
    await storage.users.updateUser(eve.id, { enabled: false })
    const worker = new WebhookDeliveryWorker({ storage, bus: stack.bus, rules: stack.rules, baseDelayMs: 5, requestTimeoutMs: 1000 })
    const meta = await seedMessage(storage, { id: 'whp-2', from: 'a@b.test', subject: 'hello', body: 'x' })
    await worker.deliverFor({ ...meta, namespaceId: 'default' })
    expect(await storage.admin.listDeliveries(hook.id)).toHaveLength(0)
  })
})

describe('net-guard address classification + DNS-pinned lookup (VH-02/VH-04)', () => {
  it('classifies link-local vs non-public addresses', () => {
    expect(isLinkLocalAddress('169.254.169.254')).toBe(true)
    expect(isLinkLocalAddress('fe80::1')).toBe(true)
    expect(isLinkLocalAddress('::ffff:169.254.169.254')).toBe(true)
    expect(isNonPublicAddress('127.0.0.1')).toBe(true)
    expect(isNonPublicAddress('10.0.0.5')).toBe(true)
    expect(isNonPublicAddress('172.16.0.1')).toBe(true)
    expect(isNonPublicAddress('192.168.1.1')).toBe(true)
    expect(isNonPublicAddress('100.64.0.1')).toBe(true)
    expect(isNonPublicAddress('::1')).toBe(true)
    expect(isNonPublicAddress('fc00::1')).toBe(true)
    expect(isNonPublicAddress('fe80::1')).toBe(true)
    expect(isNonPublicAddress('::ffff:127.0.0.1')).toBe(true)
    expect(isNonPublicAddress('1.1.1.1')).toBe(false)
    expect(isNonPublicAddress('2606:4700:4700::1111')).toBe(false)
  })
  it('blockedHost refuses loopback/RFC1918 for personal policy, link-local for all', async () => {
    expect((await blockedHost('127.0.0.1', { blockPrivate: true }))?.reason).toMatch(/non-public/)
    expect(await blockedHost('127.0.0.1', { blockPrivate: false })).toBeNull()
    expect((await blockedHost('169.254.169.254', { blockPrivate: false }))?.reason).toMatch(/link-local/)
    expect(await blockedHost('1.1.1.1', { blockPrivate: true })).toBeNull()
    expect((await blockedHost('localhost', { blockPrivate: true }))?.reason).toMatch(/link-local|non-public/)
  })
  it('guarded lookup refuses non-public literals', async () => {
    const lookup = createGuardedLookup({ blockPrivate: true })
    const err = await new Promise<Error | null>((resolve) => {
      ;(lookup as unknown as (h: string, o: object, cb: (e: Error | null, a?: string, f?: number) => void) => void)('127.0.0.1', {}, (e) => resolve(e))
    })
    expect(err).toBeTruthy()
    expect(err?.message).toMatch(/non-public/)
  })
})
