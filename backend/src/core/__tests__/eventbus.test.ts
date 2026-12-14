import { describe, expect, it, vi } from 'vitest'
import type { StoredMessageMeta } from '../../contracts.js'
import { createEventBus, InProcessEventBus } from '../eventbus.js'
import type { CoreLogger } from '../eventbus.js'

function meta(id: string): StoredMessageMeta {
  return {
    id, rawPath: `/raw/${id}.eml`, receivedAt: '2026-01-01T00:00:00Z',
    from: 'a@b.test', to: ['c@d.test'], cc: [], bcc: [], subject: 's',
    messageId: null, inReplyTo: null, references: [], size: 1, snippet: '', attachments: [],
  }
}

function busWithWarn(): { bus: InProcessEventBus; warn: ReturnType<typeof vi.fn> } {
  const warn = vi.fn()
  const logger: CoreLogger = { warn }
  return { bus: new InProcessEventBus(logger), warn }
}

describe('InProcessEventBus — delivery', () => {
  it('delivers payload to subscriber', () => {
    const bus = createEventBus()
    const seen: unknown[] = []
    bus.on('message_ingested', (p) => {
      seen.push(p)
    })
    bus.emit('message_ingested', { meta: meta('m1') })
    expect(seen).toEqual([{ meta: meta('m1') }])
  })
  it('multiple subscribers fire in registration order', () => {
    const bus = createEventBus()
    const order: string[] = []
    bus.on('rule_changed', () => {
      order.push('first')
    })
    bus.on('rule_changed', () => {
      order.push('second')
    })
    bus.emit('rule_changed', {})
    expect(order).toEqual(['first', 'second'])
  })
  it('events are isolated per channel', () => {
    const bus = createEventBus()
    const spy = vi.fn()
    bus.on('state_changed', spy)
    bus.emit('message_ingested', { meta: meta('m1') })
    bus.emit('rule_changed', {})
    expect(spy).not.toHaveBeenCalled()
    bus.emit('state_changed', { userId: 'u1', messageId: 'm1' })
    expect(spy).toHaveBeenCalledTimes(1)
  })
  it('emit with no subscribers is a no-op', () => {
    const bus = createEventBus()
    expect(() => bus.emit('message_ingested', { meta: meta('m1') })).not.toThrow()
  })
  it('off removes a handler; clear removes all', () => {
    const bus = createEventBus()
    const spy = vi.fn()
    bus.on('webhook_due', spy)
    expect(bus.listenerCount('webhook_due')).toBe(1)
    expect(bus.off('webhook_due', spy)).toBe(true)
    expect(bus.off('webhook_due', spy)).toBe(false)
    bus.emit('webhook_due', { webhookId: 'w1', meta: meta('m1') })
    expect(spy).not.toHaveBeenCalled()
    const other = vi.fn()
    bus.on('webhook_due', other)
    bus.clear()
    bus.emit('webhook_due', { webhookId: 'w1', meta: meta('m1') })
    expect(other).not.toHaveBeenCalled()
    expect(bus.listenerCount('webhook_due')).toBe(0)
  })
  it('a handler subscribing during dispatch is not invoked for the same emit', () => {
    const bus = createEventBus()
    const late = vi.fn()
    bus.on('rule_changed', () => bus.on('rule_changed', late))
    bus.emit('rule_changed', {})
    expect(late).not.toHaveBeenCalled()
  })
})

describe('InProcessEventBus — fault isolation', () => {
  it('sync-throwing subscriber is caught, logged, others still run, emit does not throw', () => {
    const { bus, warn } = busWithWarn()
    const after = vi.fn()
    bus.on('message_ingested', () => { throw new Error('sync boom') })
    bus.on('message_ingested', after)
    expect(() => bus.emit('message_ingested', { meta: meta('m1') })).not.toThrow()
    expect(after).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toMatchObject({ event: 'message_ingested', err: 'sync boom' })
  })
  it('async-rejecting subscriber is caught, logged, others still run', async () => {
    const { bus, warn } = busWithWarn()
    const after = vi.fn()
    bus.on('message_ingested', async () => { await Promise.resolve(); throw new Error('async boom') })
    bus.on('message_ingested', after)
    bus.emit('message_ingested', { meta: meta('m1') })
    await bus.flush()
    expect(after).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toMatchObject({ err: 'async boom' })
  })
  it('a throwing handler does not skip handlers registered later in the same emit chain order', () => {
    const { bus } = busWithWarn()
    const hits: number[] = []
    bus.on('state_changed', () => { hits.push(1) })
    bus.on('state_changed', () => { throw new Error('middle') })
    bus.on('state_changed', () => { hits.push(3) })
    bus.emit('state_changed', { userId: 'u', messageId: 'm' })
    expect(hits).toEqual([1, 3])
  })
})

describe('InProcessEventBus — async completion tracking', () => {
  it('flush awaits in-flight async handlers, including nested emits', async () => {
    const bus = createEventBus()
    const done: string[] = []
    bus.on('message_ingested', async () => {
      await new Promise((r) => setTimeout(r, 10))
      bus.emit('webhook_due', { webhookId: 'w1', meta: meta('m1') })
    })
    bus.on('webhook_due', async () => {
      await new Promise((r) => setTimeout(r, 10))
      done.push('webhook')
    })
    bus.emit('message_ingested', { meta: meta('m1') })
    expect(done).toEqual([])
    await bus.flush()
    expect(done).toEqual(['webhook'])
  })
  it('flush on idle bus resolves immediately', async () => {
    const bus = createEventBus()
    await expect(bus.flush()).resolves.toBeUndefined()
  })
  it('sync handlers need no flush', async () => {
    const bus = createEventBus()
    const spy = vi.fn()
    bus.on('rule_changed', spy)
    bus.emit('rule_changed', {})
    await bus.flush()
    expect(spy).toHaveBeenCalledTimes(1)
  })
})
