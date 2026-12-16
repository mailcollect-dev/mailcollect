// RetentionWorker: age / max-count / max-size caps evict oldest-first with a
// HARD delete — DB row + raw + attachment files actually gone from disk, and
// per-user state rows cascaded away.
import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { RETENTION_SETTING_KEY } from '../../api/index.js'
import { RetentionWorker } from '../retention.js'
import { makeJobsStack, seedMessage, silentLogger } from './helpers.js'

async function withStack(fn: (stack: Awaited<ReturnType<typeof makeJobsStack>>) => Promise<void>): Promise<void> {
  const stack = await makeJobsStack()
  try {
    await fn(stack)
  } finally {
    await stack.close()
  }
}

function worker(stack: Awaited<ReturnType<typeof makeJobsStack>>): RetentionWorker {
  return new RetentionWorker({ storage: stack.storage, logger: silentLogger })
}

async function setPolicy(stack: Awaited<ReturnType<typeof makeJobsStack>>, policy: unknown): Promise<void> {
  await stack.storage.admin.setSetting(RETENTION_SETTING_KEY, policy)
}

function fileExists(stack: Awaited<ReturnType<typeof makeJobsStack>>, relPath: string): boolean {
  return existsSync(stack.storage.files.absolute(relPath))
}

describe('RetentionWorker', () => {
  it('no policy -> keep forever', async () => {
    await withStack(async (stack) => {
      await seedMessage(stack.storage, { id: 'm-ancient', from: 'old@x.test', subject: 'ancient', receivedAt: '2001-01-01T00:00:00Z' })
      const report = await worker(stack).runNow()
      expect(report.policy).toBeNull()
      expect((await stack.storage.messages.stats()).count).toBe(1)
    })
  })

  it('age cap (ttlSeconds): evicts old messages, files gone, state rows cascaded', async () => {
    await withStack(async (stack) => {
      const old = await seedMessage(stack.storage, {
        id: 'm-old',
        from: 'old@x.test',
        subject: 'stale alert',
        receivedAt: new Date(Date.now() - 48 * 3600_000).toISOString(), // 48h ago
        attachments: [{ filename: 'payload.bin', mimeType: 'application/octet-stream', data: Buffer.from('attach-me') }],
      })
      const fresh = await seedMessage(stack.storage, { id: 'm-fresh', from: 'new@x.test', subject: 'fresh' })
      await stack.storage.messages.setState('anonymous', old.id, { read: true, starred: true })
      expect(await stack.storage.messages.state('anonymous', old.id)).not.toBeNull()

      await setPolicy(stack, { ttlSeconds: 3600 }) // 1h
      const report = await worker(stack).runNow()

      expect(report.byAge).toBe(1)
      const stats = await stack.storage.messages.stats()
      expect(stats.count).toBe(1)
      expect(stats.oldestAt).toBe(fresh.receivedAt)

      // Hard delete: raw AND attachment payloads gone from disk.
      expect(fileExists(stack, old.rawPath)).toBe(false)
      expect(old.attachments).toHaveLength(1)
      expect(fileExists(stack, old.attachments[0]!.path)).toBe(false)
      // ...and the file registry dropped its rows.
      expect((await stack.storage.files.registryStats()).files).toBe(1)

      // Per-user state rows cascaded with the message row.
      expect(await stack.storage.messages.state('anonymous', old.id)).toBeNull()
      expect(await stack.storage.messages.getDetail(old.id)).toBeNull()
    })
  })

  it('maxCount cap evicts the oldest first', async () => {
    await withStack(async (stack) => {
      await seedMessage(stack.storage, { id: 'm-1', from: 'a@x.test', subject: 'one', receivedAt: '2026-01-01T00:00:00Z' })
      await seedMessage(stack.storage, { id: 'm-2', from: 'a@x.test', subject: 'two', receivedAt: '2026-01-02T00:00:00Z' })
      await seedMessage(stack.storage, { id: 'm-3', from: 'a@x.test', subject: 'three', receivedAt: '2026-01-03T00:00:00Z' })

      await setPolicy(stack, { maxCount: 2 })
      const report = await worker(stack).runNow()
      expect(report.byCount).toBe(1)

      const stats = await stack.storage.messages.stats()
      expect(stats.count).toBe(2)
      // oldest survivor is m-2 (storage normalizes receivedAt to ms precision)
      expect(stats.oldestAt).toBe((await stack.storage.messages.getDetail('m-2'))?.receivedAt)
      expect(await stack.storage.messages.getDetail('m-1')).toBeNull()
      expect(await stack.storage.messages.getDetail('m-3')).not.toBeNull()
    })
  })

  it('maxSizeBytes cap evicts oldest until under budget', async () => {
    await withStack(async (stack) => {
      const m1 = await seedMessage(stack.storage, { id: 'm-1', from: 'a@x.test', subject: 'big old', receivedAt: '2026-01-01T00:00:00Z', body: 'x'.repeat(400) })
      const m2 = await seedMessage(stack.storage, { id: 'm-2', from: 'a@x.test', subject: 'mid', receivedAt: '2026-01-02T00:00:00Z' })
      const m3 = await seedMessage(stack.storage, { id: 'm-3', from: 'a@x.test', subject: 'newest', receivedAt: '2026-01-03T00:00:00Z' })

      await setPolicy(stack, { maxSizeBytes: m2.size + m3.size })
      const report = await worker(stack).runNow()
      expect(report.bySize).toBe(1)

      const stats = await stack.storage.messages.stats()
      expect(stats.count).toBe(2)
      expect(stats.totalSize).toBe(m2.size + m3.size)
      expect(await stack.storage.messages.getDetail('m-1')).toBeNull()
      expect(fileExists(stack, m1.rawPath)).toBe(false)
      expect(fileExists(stack, m3.rawPath)).toBe(true)
    })
  })

  it('combined caps: age sweep runs before count and size', async () => {
    await withStack(async (stack) => {
      await seedMessage(stack.storage, { id: 'm-ancient', from: 'a@x.test', subject: 'ancient', receivedAt: '2020-01-01T00:00:00Z' })
      await seedMessage(stack.storage, { id: 'm-a', from: 'a@x.test', subject: 'a', receivedAt: new Date(Date.now() - 20_000).toISOString() })
      await seedMessage(stack.storage, { id: 'm-b', from: 'a@x.test', subject: 'b', receivedAt: new Date(Date.now() - 10_000).toISOString() })

      await setPolicy(stack, { ttlSeconds: 60, maxCount: 1 }) // 60s TTL: only 'ancient' is past it
      const report = await worker(stack).runNow()
      expect(report.byAge).toBe(1) // ancient evicted by TTL
      expect(report.byCount).toBe(1) // then 'a' evicted to respect maxCount=1
      const stats = await stack.storage.messages.stats()
      expect(stats.count).toBe(1)
      expect(stats.oldestAt).not.toBeNull()
      expect((await stack.storage.messages.getDetail('m-b'))?.subject).toBe('b')
    })
  })

  it('start/stop tick lifecycle does not hold the process or leak', async () => {
    await withStack(async (stack) => {
      const w = new RetentionWorker({ storage: stack.storage, logger: silentLogger, intervalMs: 1000 })
      w.start()
      w.start() // idempotent
      await w.stop()
      await w.stop()
    })
  })
})
