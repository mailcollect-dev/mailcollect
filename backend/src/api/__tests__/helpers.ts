// Shared harness for the api vitest suite: a REAL stack per test — temp-dir
// SQLite storage via openStorage (bootstrap on), the committed buildApp, and
// mc_ API tokens minted straight from the user store. No mocks: the point of
// this suite is that the routes work against the real storage/contract seams.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { FastifyBaseLogger, FastifyInstance } from 'fastify'
import { ErrorEnvelope, z, type ConditionGroup } from '@mailcollect/shared'
import type { AppEnv, StoredMessageMeta } from '../../contracts.js'
import { openStorage, type StorageHandles } from '../../storage/index.js'
import { buildApp, type ApiBundle } from '../app.js'
import type { McpConfig } from '../../mcp/config.js'
import type { Releaser } from '../releaser.js'
import type { RetentionRunner } from '../retention.js'

export const ADMIN_EMAIL = 'admin@api.test'
export const ADMIN_PASSWORD = 'admin-pass-123'

export interface TestApi {
  dir: string
  storage: StorageHandles
  bundle: ApiBundle
  app: FastifyInstance
  adminId: string
  close(): Promise<void>
}

export async function makeApi(
  opts: {
    noAdmin?: boolean
    releaser?: Releaser
    retentionRunner?: RetentionRunner
    logger?: FastifyBaseLogger
    envOptions?: Partial<AppEnv>
    mcp?: McpConfig
  } = {},
): Promise<TestApi> {
  const dir = await mkdtemp(path.join(tmpdir(), 'mc-api-test-'))
  const storage = await openStorage(
    { dbUrl: 'test.db', dataDir: dir },
    opts.noAdmin
      ? { bootstrap: true }
      : { bootstrap: true, adminEmail: ADMIN_EMAIL, adminPassword: ADMIN_PASSWORD },
  )
  const env: AppEnv = {
    NODE_ENV: 'test',
    DATA_DIR: dir,
    DB_URL: 'test.db',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: 0,
    HTTP_PORT: 0,
    JWT_SECRET: 'vitest-jwt-secret-0123456789',
    MAX_MESSAGE_SIZE: 10_485_760,
    SMTP_AUTH: false,
    TZ: 'UTC',
    ...opts.envOptions,
  }
  const bundle = await buildApp({
    env,
    storage,
    ...(opts.releaser ? { releaser: opts.releaser } : {}),
    ...(opts.retentionRunner ? { retentionRunner: opts.retentionRunner } : {}),
    ...(opts.mcp ? { mcp: opts.mcp } : {}),
    ...(opts.logger ? { logger: opts.logger } : {}),
  })
  let adminId = ''
  if (!opts.noAdmin) {
    const admin = await storage.users.getUserByEmail(ADMIN_EMAIL)
    if (!admin) throw new Error('bootstrap admin missing')
    adminId = admin.id
  }
  return {
    dir,
    storage,
    bundle,
    app: bundle.app,
    adminId,
    async close() {
      await bundle.app.close()
      await storage.close()
      await rm(dir, { recursive: true, force: true })
    },
  }
}

export async function makeUser(
  api: TestApi,
  email: string,
  password = 'user-pass-123',
): Promise<{ id: string; email: string }> {
  const created = await api.storage.users.createUser({ email, password, name: email.split('@')[0] ?? email, role: 'user' })
  await api.storage.folders.ensureSystemFolders(created.id)
  return { id: created.id, email: created.email }
}

export async function issueToken(
  api: TestApi,
  userId: string,
  scope: 'user' | 'admin' = 'user',
): Promise<string> {
  const { token } = await api.storage.users.createApiToken(userId, { label: 'test-suite', scope })
  return token
}

// ---------------- inject helpers ----------------

type InjectMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE'
export type ApiRes = Awaited<ReturnType<FastifyInstance['inject']>>

export function call(
  app: FastifyInstance,
  method: InjectMethod,
  url: string,
  opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<ApiRes> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) }
  if (opts.token) headers.authorization = `Bearer ${opts.token}`
  return app.inject({
    method,
    url,
    headers,
    ...(opts.body !== undefined ? { payload: opts.body as string | object | Buffer } : {}),
  })
}

export function body(res: ApiRes): any {
  return res.json()
}

export function expectEnvelope(res: ApiRes, status: number, code?: string): void {
  const parsed = ErrorEnvelope.safeParse(res.json())
  if (!parsed.success) {
    throw new Error(`response body is not a valid ErrorEnvelope (${res.statusCode}): ${JSON.stringify(res.json()).slice(0, 300)}`)
  }
  if (res.statusCode !== status) {
    throw new Error(`expected HTTP ${status}, got ${res.statusCode}: ${JSON.stringify(res.json()).slice(0, 300)}`)
  }
  if (code !== undefined) {
    const got = (res.json() as { error?: { code?: string } }).error?.code
    if (got !== code) throw new Error(`expected error code ${code}, got ${String(got)}`)
  }
}

// ---------------- message seeding ----------------

export interface SeedDef {
  id: string
  from: string
  to?: string[]
  cc?: string[]
  subject: string
  body?: string
  receivedAt?: string
  messageId?: string | null
  inReplyTo?: string | null
  references?: string[]
  attachments?: { filename: string; mimeType: string; data: Buffer }[]
  extraHeaders?: Record<string, string>
  namespaceId?: string
}

/** Full-path seed: raw file via FileStore, attachments via FileStore,
 *  metadata via MessageStore.insert (which also upserts the search row). */
export async function seedMessage(api: TestApi, def: SeedDef): Promise<StoredMessageMeta> {
  const receivedAt = def.receivedAt ?? '2026-01-01T00:00:00Z'
  const messageId = def.messageId === undefined ? `<${def.id}@seed.test>` : def.messageId
  const bodyText = def.body ?? ''
  const headers: Record<string, string> = {
    From: def.from,
    To: (def.to ?? ['me@api.test']).join(', '),
    Subject: def.subject,
    'Message-ID': messageId ?? '<none>',
    Date: 'Thu, 01 Jan 2026 00:00:00 +0000',
    ...(def.extraHeaders ?? {}),
  }
  const raw = Buffer.from(
    [
      `From: ${def.from}`,
      `To: ${headers.To}`,
      `Subject: ${def.subject}`,
      `Message-ID: ${headers['Message-ID']}`,
      'Date: Thu, 01 Jan 2026 00:00:00 +0000',
      'Content-Type: text/plain; charset=utf-8',
      '',
      bodyText,
    ].join('\r\n'),
    'utf8',
  )
  const rawPath = await api.storage.files.saveRaw(def.id, raw)
  const attachments: StoredMessageMeta['attachments'] = []
  for (const a of def.attachments ?? []) {
    const saved = await api.storage.files.saveAttachment(def.id, a.filename, a.data, a.mimeType)
    attachments.push({ id: saved.id, path: saved.path, filename: a.filename, mimeType: a.mimeType, size: saved.size })
  }
  const meta: StoredMessageMeta = {
    id: def.id,
    rawPath,
    receivedAt,
    from: def.from,
    to: def.to ?? ['me@api.test'],
    cc: def.cc ?? [],
    bcc: [],
    subject: def.subject,
    messageId,
    inReplyTo: def.inReplyTo ?? null,
    references: def.references ?? [],
    size: raw.byteLength,
    snippet: bodyText.replace(/\s+/g, ' ').trim().slice(0, 100),
    attachments,
    bodyText,
    headers,
    ...(def.namespaceId ? { namespaceId: def.namespaceId } : {}),
  }
  await api.storage.messages.insert(meta)
  return meta
}

// ---------------- visibility rule helpers (storage-side, fast) ----------------

export async function addRule(
  api: TestApi,
  rule: {
    kind: 'allow' | 'deny'
    targets: Array<{ kind: 'anonymous' } | { kind: 'user'; userId: string } | { kind: 'group'; groupId: string }>
    match: ConditionGroup
  },
): Promise<string> {
  const created = await api.storage.admin.createRule({
    kind: rule.kind,
    targets: rule.targets,
    match: rule.match,
    enabled: true,
  })
  return created.id
}

/** Poll `fn` until `pred` passes or the budget runs out (bus handlers are async). */
export async function until<T>(fn: () => Promise<T>, pred: (v: T) => boolean, timeoutMs = 3000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let last: T
  for (;;) {
    last = await fn()
    if (pred(last)) return last
    if (Date.now() >= deadline) return last
    await new Promise((r) => setTimeout(r, 25))
  }
}
