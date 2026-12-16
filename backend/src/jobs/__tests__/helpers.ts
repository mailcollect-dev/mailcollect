// Shared harness for the jobs vitest suite: REAL stack (temp-dir SQLite via
// openStorage with bootstrap, in-process bus, DefaultRulesEngine) — no mocks
// of storage, per the task brief. Seeds go through the full FileStore +
// MessageStore.insert path so retention can assert files actually on disk.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ConditionGroup, type VisibilityRule } from '@mailcollect/shared'
import type { StoredMessageMeta } from '../../contracts.js'
import { DefaultRulesEngine, InProcessEventBus } from '../../core/index.js'
import { openStorage, type StorageHandles } from '../../storage/index.js'
import type { JobsLogger } from '../retention.js'

export const silentLogger: JobsLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
}

export interface JobsStack {
  dir: string
  storage: StorageHandles
  bus: InProcessEventBus
  rules: DefaultRulesEngine
  close(): Promise<void>
}

export async function makeJobsStack(): Promise<JobsStack> {
  const dir = await mkdtemp(path.join(tmpdir(), 'mc-jobs-test-'))
  const storage = await openStorage(
    { dbUrl: 'test.db', dataDir: dir },
    { bootstrap: true, adminEmail: 'admin@jobs.test', adminPassword: 'admin-pass-123' },
  )
  const bus = new InProcessEventBus(silentLogger)
  const rules = new DefaultRulesEngine({ logger: silentLogger })
  return {
    dir,
    storage,
    bus,
    rules,
    async close() {
      bus.clear()
      await storage.close()
      await rm(dir, { recursive: true, force: true })
    },
  }
}

export interface SeedDef {
  id: string
  from: string
  to?: string[]
  subject: string
  body?: string
  receivedAt?: string
  attachments?: { filename: string; mimeType: string; data: Buffer }[]
}

/** Full-path seed: raw + attachment files via FileStore, row via MessageStore.insert. */
export async function seedMessage(storage: StorageHandles, def: SeedDef): Promise<StoredMessageMeta> {
  const receivedAt = def.receivedAt ?? new Date().toISOString()
  const messageId = `<${def.id}@jobs.seed>`
  const bodyText = def.body ?? `body of ${def.id}`
  const raw = Buffer.from(
    [
      `From: ${def.from}`,
      `To: ${(def.to ?? ['victim@jobs.test']).join(', ')}`,
      `Subject: ${def.subject}`,
      `Message-ID: ${messageId}`,
      'Date: Thu, 01 Jan 2026 00:00:00 +0000',
      'Content-Type: text/plain; charset=utf-8',
      '',
      bodyText,
    ].join('\r\n'),
    'utf8',
  )
  const rawPath = await storage.files.saveRaw(def.id, raw)
  const attachments: StoredMessageMeta['attachments'] = []
  for (const a of def.attachments ?? []) {
    const saved = await storage.files.saveAttachment(def.id, a.filename, a.data, a.mimeType)
    attachments.push({ id: saved.id, path: saved.path, filename: a.filename, mimeType: a.mimeType, size: saved.size })
  }
  const meta: StoredMessageMeta = {
    id: def.id,
    rawPath,
    receivedAt,
    from: def.from,
    to: def.to ?? ['victim@jobs.test'],
    cc: [],
    bcc: [],
    subject: def.subject,
    messageId,
    inReplyTo: null,
    references: [],
    size: raw.byteLength,
    snippet: bodyText.replace(/\s+/g, ' ').trim().slice(0, 100),
    attachments,
    bodyText,
    headers: { from: def.from, subject: def.subject },
  }
  await storage.messages.insert(meta)
  return meta
}

export async function until<T>(fn: () => Promise<T>, pred: (v: T) => boolean, timeoutMs = 5000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let last: T
  for (;;) {
    last = await fn()
    if (pred(last)) return last
    if (Date.now() >= deadline) return last
    await new Promise((r) => setTimeout(r, 25))
  }
}

export function billingMatch(): ConditionGroup {
  return {
    logic: 'ALL',
    conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'billing' }],
  }
}

export async function createAllowRule(
  storage: StorageHandles,
  match: ConditionGroup,
): Promise<VisibilityRule> {
  return storage.admin.createRule({
    kind: 'allow',
    targets: [{ kind: 'anonymous' }],
    match,
    enabled: true,
  })
}
