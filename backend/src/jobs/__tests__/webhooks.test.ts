// WebhookDeliveryWorker: bound-target matching, HMAC-signed POSTs to a REAL
// local node:http receiver, capped-exponential-backoff retries to the attempt
// limit, and a delivery row per attempt. No storage mocks — real openStorage.
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http'
import { createHmac } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { afterAll, describe, expect, it } from 'vitest'
import { WebhookDeliveryWorker, blockedLinkLocal, isLinkLocalAddress } from '../webhooks.js'
import { billingMatch, createAllowRule, makeJobsStack, seedMessage, silentLogger, until } from './helpers.js'

interface Receiver {
  url: string
  hits: Array<{ body: string; signature: string | undefined }>
  close(): Promise<void>
}

const openServers: Receiver[] = []
afterAll(async () => {
  for (const r of openServers) await r.close()
})

async function startReceiver(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<Receiver> {
  const hits: Receiver['hits'] = []
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      hits.push({
        body: Buffer.concat(chunks).toString('utf8'),
        signature: typeof req.headers['x-mailcollect-signature'] === 'string' ? req.headers['x-mailcollect-signature'] : undefined,
      })
      handler(req, res)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  openServers.push({ url: `http://127.0.0.1:${port}/hook`, hits, close: () => new Promise<void>((r) => server.close(() => r())) })
  const rec = openServers[openServers.length - 1]!
  return rec
}

const ok200 = (_req: IncomingMessage, res: ServerResponse): void => {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end('{"ok":true}')
}
const always500 = (_req: IncomingMessage, res: ServerResponse): void => {
  res.writeHead(500)
  res.end('boom')
}

describe('WebhookDeliveryWorker', () => {
  it('delivers a signed POST for messages visible under the bound anonymous target', async () => {
    const stack = await makeJobsStack()
    const worker = new WebhookDeliveryWorker({ storage: stack.storage, bus: stack.bus, rules: stack.rules, logger: silentLogger })
    try {
      const receiver = await startReceiver(ok200)
      const secret = 'unit-test-secret-8+'
      const hook = await stack.storage.admin.createWebhook({
        url: receiver.url,
        secret,
        binding: { kind: 'anonymous' },
        maxAttempts: 3,
      })
      const meta = await seedMessage(stack.storage, { id: 'm-hook', from: 'shop@x.test', subject: 'billing #7', body: 'invoice attached' })
      worker.start()
      stack.bus.emit('message_ingested', { meta })

      const deliveries = await until(
        () => stack.storage.admin.listDeliveries(hook.id),
        (rows) => rows.length >= 1,
      )
      expect(deliveries).toHaveLength(1)
      expect(deliveries[0]!.status).toBe('ok')
      expect(deliveries[0]!.attempt).toBe(1)
      expect(deliveries[0]!.statusCode).toBe(200)
      expect(deliveries[0]!.messageId).toBe(meta.id)

      // The receiver saw exactly one POST, signed with HMAC-SHA256 hex of the body.
      expect(receiver.hits).toHaveLength(1)
      const hit = receiver.hits[0]!
      const expected = createHmac('sha256', secret).update(hit.body, 'utf8').digest('hex')
      expect(hit.signature).toBe(expected)
      const payload = JSON.parse(hit.body) as { event: string; webhookId: string; message: Record<string, unknown> }
      expect(payload.event).toBe('message_ingested')
      expect(payload.webhookId).toBe(hook.id)
      expect(payload.message.id).toBe('m-hook')
      expect(payload.message.subject).toBe('billing #7')
      expect(payload.message.bodyText).toBe('invoice attached')
    } finally {
      await worker.stop()
      await stack.close()
    }
  })

  it('bound target gates delivery: rule match fires, unrelated user visibility does not', async () => {
    const stack = await makeJobsStack()
    const worker = new WebhookDeliveryWorker({ storage: stack.storage, bus: stack.bus, rules: stack.rules, logger: silentLogger })
    try {
      const receiver = await startReceiver(ok200)
      const rule = await createAllowRule(stack.storage, billingMatch())
      const hookRule = await stack.storage.admin.createWebhook({ url: receiver.url, binding: { kind: 'rule', ruleId: rule.id }, maxAttempts: 1 })
      const alice = await stack.storage.users.createUser({ email: 'alice@jobs.test', password: 'alice-pass-123', role: 'user' })
      // No visibility rule targets alice, so the seeded message never fires her webhook.
      const hookUser = await stack.storage.admin.createWebhook({ url: receiver.url, binding: { kind: 'user', userId: alice.id }, maxAttempts: 1 })

      const hit = await seedMessage(stack.storage, { id: 'm-rule', from: 'bill@x.test', subject: 'your BILLING notice' })
      const miss = await seedMessage(stack.storage, { id: 'm-nohit', from: 'news@x.test', subject: 'weekly digest' })

      worker.start()
      stack.bus.emit('message_ingested', { meta: hit })
      stack.bus.emit('message_ingested', { meta: miss })
      await stack.bus.flush()
      await until(() => stack.storage.admin.listDeliveries(hookRule.id), (rows) => rows.length >= 1)
      await new Promise((r) => setTimeout(r, 150)) // grace: a wrong second delivery would land by now

      expect(await stack.storage.admin.listDeliveries(hookRule.id)).toHaveLength(1) // billing only
      expect(receiver.hits).toHaveLength(1)
      expect(await stack.storage.admin.listDeliveries(hookUser.id)).toHaveLength(0)
    } finally {
      await worker.stop()
      await stack.close()
    }
  })

  it('failing receiver: retries to the attempt cap with delivery rows per attempt', async () => {
    const stack = await makeJobsStack()
    const worker = new WebhookDeliveryWorker({
      storage: stack.storage,
      bus: stack.bus,
      rules: stack.rules,
      logger: silentLogger,
      baseDelayMs: 10,
      maxDelayMs: 50,
    })
    try {
      const receiver = await startReceiver(always500)
      const hook = await stack.storage.admin.createWebhook({ url: receiver.url, binding: { kind: 'anonymous' }, maxAttempts: 3 })
      const meta = await seedMessage(stack.storage, { id: 'm-retry', from: 'x@x.test', subject: 'retry me' })
      worker.start()
      stack.bus.emit('message_ingested', { meta })

      const rows = await until(
        () => stack.storage.admin.listDeliveries(hook.id),
        (r) => r.length >= 3,
      )
      expect(rows).toHaveLength(3)
      expect(rows.map((r) => r.attempt).sort()).toEqual([1, 2, 3])
      for (const row of rows) {
        expect(row.status).toBe('failed')
        expect(row.statusCode).toBe(500)
        expect(row.error).toBe('HTTP 500')
      }
      expect(receiver.hits).toHaveLength(3)

      // No attempt beyond the cap, even after more time.
      await new Promise((r) => setTimeout(r, 200))
      expect(await stack.storage.admin.listDeliveries(hook.id)).toHaveLength(3)
    } finally {
      await worker.stop()
      await stack.close()
    }
  })

  it('stop() unsubscribes: arrivals after drain deliver nothing', async () => {
    const stack = await makeJobsStack()
    const worker = new WebhookDeliveryWorker({ storage: stack.storage, bus: stack.bus, rules: stack.rules, logger: silentLogger })
    try {
      const receiver = await startReceiver(ok200)
      const hook = await stack.storage.admin.createWebhook({ url: receiver.url, binding: { kind: 'anonymous' }, maxAttempts: 1 })
      const first = await seedMessage(stack.storage, { id: 'm-live', from: 'a@x.test', subject: 'one' })
      worker.start()
      stack.bus.emit('message_ingested', { meta: first })
      await until(() => stack.storage.admin.listDeliveries(hook.id), (r) => r.length >= 1)
      await worker.stop()

      const second = await seedMessage(stack.storage, { id: 'm-late', from: 'a@x.test', subject: 'two' })
      stack.bus.emit('message_ingested', { meta: second })
      await stack.bus.flush()
      await new Promise((r) => setTimeout(r, 100))
      expect(await stack.storage.admin.listDeliveries(hook.id)).toHaveLength(1)
      expect(receiver.hits).toHaveLength(1)
    } finally {
      await stack.close()
    }
  })

  it('SSRF guard: non-http(s) targets are refused, never dialed', async () => {
    const stack = await makeJobsStack()
    const worker = new WebhookDeliveryWorker({ storage: stack.storage, bus: stack.bus, rules: stack.rules, logger: silentLogger })
    try {
      const hook = await stack.storage.admin.createWebhook({ url: 'ftp://evil.invalid/x', binding: { kind: 'anonymous' }, maxAttempts: 1 })
      const meta = await seedMessage(stack.storage, { id: 'm-scheme', from: 'a@x.test', subject: 'scheme guard' })
      worker.start()
      stack.bus.emit('message_ingested', { meta })
      const rows = await until(() => stack.storage.admin.listDeliveries(hook.id), (r) => r.length >= 1)
      expect(rows).toHaveLength(1)
      expect(rows[0]!.status).toBe('failed')
      expect(rows[0]!.error).toMatch(/non-http\(s\) scheme/)
    } finally {
      await worker.stop()
      await stack.close()
    }
  })

  it('SSRF guard 2 (PT-02): link-local IMDS targets refused before any connect', async () => {
    const stack = await makeJobsStack()
    const worker = new WebhookDeliveryWorker({ storage: stack.storage, bus: stack.bus, rules: stack.rules, logger: silentLogger })
    try {
      const hook = await stack.storage.admin.createWebhook({ url: 'http://169.254.169.254/latest/meta-data/', binding: { kind: 'anonymous' }, maxAttempts: 5 })
      const meta = await seedMessage(stack.storage, { id: 'm-imds', from: 'a@x.test', subject: 'imds guard' })
      worker.start()
      stack.bus.emit('message_ingested', { meta })
      const rows = await until(() => stack.storage.admin.listDeliveries(hook.id), (r) => r.length >= 1)
      expect(rows).toHaveLength(1) // refused once — never retried, never dialed
      expect(rows[0]!.status).toBe('failed')
      expect(rows[0]!.error).toMatch(/link-local/)
    } finally {
      await worker.stop()
      await stack.close()
    }
  })

  it('blockedLinkLocal: direct ranges + metadata name; loopback stays legal', async () => {
    expect(await blockedLinkLocal('169.254.169.254')).toMatch(/link-local/)
    expect(await blockedLinkLocal('fe80::1')).toMatch(/link-local/)
    expect(await blockedLinkLocal('metadata.google.internal')).toMatch(/metadata/)
    expect(await blockedLinkLocal('127.0.0.1')).toBeNull() // self-test story
    expect(await blockedLinkLocal('10.0.0.5')).toBeNull()
    expect(await blockedLinkLocal('no-such-host.invalid')).toBeNull()
  })

  it('blockedLinkLocal: IPv6 spellings that embed 169.254.169.254 are refused (deep-check fix)', async () => {
    // new URL('http://[::ffff:169.254.169.254]/').hostname === '[::ffff:a9fe:a9fe]'
    expect(await blockedLinkLocal('[::ffff:169.254.169.254]')).toMatch(/link-local/)
    expect(await blockedLinkLocal('[::ffff:a9fe:a9fe]')).toMatch(/link-local/)
    expect(await blockedLinkLocal('::ffff:169.254.169.254')).toMatch(/link-local/)
    expect(await blockedLinkLocal('::ffff:a9fe:a9fe')).toMatch(/link-local/)
    expect(await blockedLinkLocal('0:0:0:0:0:ffff:a9fe:a9fe')).toMatch(/link-local/)
    // NAT64 (64:ff9b::/96), 6to4 (2002::/16), IPv4-compatible (::/96)
    expect(await blockedLinkLocal('64:ff9b::a9fe:a9fe')).toMatch(/link-local/)
    expect(await blockedLinkLocal('2002:a9fe:a9fe::1')).toMatch(/link-local/)
    expect(await blockedLinkLocal('::169.254.169.254')).toMatch(/link-local/)
    // embedded non-link-local IPv4 + ordinary public v6 stay legal
    expect(await blockedLinkLocal('::ffff:10.0.0.5')).toBeNull()
    expect(await blockedLinkLocal('::ffff:127.0.0.1')).toBeNull()
    expect(await blockedLinkLocal('64:ff9b::a00:5')).toBeNull()
    expect(await blockedLinkLocal('2606:4700::1111')).toBeNull()
    expect(isLinkLocalAddress('not-an-ip')).toBe(false)
    expect(isLinkLocalAddress('169.254.0.1')).toBe(true)
    expect(isLinkLocalAddress('fe80::1%eth0')).toBe(true)
  })
})
