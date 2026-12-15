// Live-mode backend launcher for the harness (ARCHITECTURE §8). Boots the
// REAL backend — committed buildApp + openStorage on a temp SQLite file with
// bootstrap — seeds the deterministic fixture set (harness/fixtures), mints
// mc_ API tokens, then prints one handshake line on stdout:
//   LIVE_LISTENING {"port":N,"adminToken":"mc_..","userToken":"mc_..","expiredToken":"mc_..","seeded":40,"perf":10000}
// Run under tsx (it imports backend TypeScript directly):
//   node --import tsx harness/api/live-server.mjs [--perf] [--perf-count N] [--data-dir DIR]
// Decisions (noted for the report):
//  - admin identity mirrors the fixture identities: admin@mailcollect.test /
//    fixture-admin-pass (same as the stub contract).
//  - the Releaser is injected as a no-op success: outbound relay belongs to
//    the smtp wave, but the release ROUTE contract (200 + audit) is what the
//    api suite asserts; UPSTREAM_UNAVAILABLE-by-default is covered by the
//    backend vitest suite instead.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { coreMessages, buildRaw, perfMessages, CLOCK_MS } from '../fixtures/index.mjs'
import { openStorage } from '../../backend/src/storage/index.js'
import { buildApp } from '../../backend/src/api/app.js'

const argv = process.argv.slice(2)
const flag = (name) => argv.includes(`--${name}`)
const arg = (name, dflt) => {
  const eq = argv.find((a) => a.startsWith(`--${name}=`))
  if (eq) return eq.slice(name.length + 3)
  const i = argv.indexOf(`--${name}`)
  if (i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--')) return argv[i + 1]
  return dflt
}

const ownsDataDir = !arg('data-dir', '')
const dataDir = arg('data-dir', '') || mkdtempSync(path.join(tmpdir(), 'mc-live-harness-'))
const PERF = flag('perf')
const PERF_COUNT = Number(arg('perf-count', '10000'))

const storage = await openStorage(
  { dbUrl: 'live-harness.db', dataDir },
  {
    bootstrap: true,
    adminEmail: 'admin@mailcollect.test',
    adminPassword: 'fixture-admin-pass',
    logger: { info: () => {}, warn: (o, m) => console.error('[live-server warn]', m, o), error: (o, m) => console.error('[live-server error]', m, o) },
  },
)

const env = {
  NODE_ENV: 'test',
  DATA_DIR: dataDir,
  DB_URL: 'live-harness.db',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: 0,
  HTTP_PORT: 0,
  JWT_SECRET: 'harness-live-jwt-secret-0123456789',
  MAX_MESSAGE_SIZE: 10_485_760,
  SMTP_AUTH: false,
  TZ: 'UTC',
}

// relay-simulation releaser (see header note)
const releaser = { async forward() {}, async replay() {} }
const bundle = await buildApp({ env, storage, releaser, logger: undefined })

// ---- core fixture set (40 messages, edge cases included) ----
let seeded = 0
for (const d of coreMessages()) {
  const raw = Buffer.from(buildRaw(d), 'utf8')
  const rawPath = await storage.files.saveRaw(d.id, raw)
  const attachments = []
  for (const a of d.attachments ?? []) {
    const saved = await storage.files.saveAttachment(d.id, a.filename, a.bytes, a.mimeType)
    attachments.push({ id: saved.id, path: saved.path, filename: a.filename, mimeType: a.mimeType, size: saved.size })
  }
  await storage.messages.insert({
    id: d.id,
    rawPath,
    receivedAt: d.receivedAt,
    from: d.from,
    to: d.to,
    cc: d.cc ?? [],
    bcc: d.bcc ?? [],
    subject: d.subject,
    messageId: d.messageId,
    inReplyTo: d.inReplyTo,
    references: d.references ?? [],
    size: d.size ?? raw.byteLength,
    snippet: d.snippet,
    attachments,
    bodyText: d.textBody ?? (d.htmlBody ? String(d.htmlBody).replace(/<[^>]*>/g, ' ') : ''),
    headers: Object.fromEntries((d.headers ?? []).map((h) => [h.name, h.value])),
  })
  seeded++
}

// ---- identities: fixture user, group, an allow rule so the user token has a
//      non-empty inbox, and a per-user filter (mirrors fixtures/identities) ----
const admin = await storage.users.getUserByEmail('admin@mailcollect.test')
if (!admin) throw new Error('bootstrap admin missing')
const user = await storage.users.createUser({ email: 'user@mailcollect.test', password: 'fixture-user-pass', name: 'Sam User', role: 'user' })
await storage.folders.ensureSystemFolders(user.id)
const group = await storage.admin.createGroup('developers', [user.id])
await storage.admin.createRule({
  kind: 'allow',
  targets: [{ kind: 'group', groupId: group.id }],
  match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: '@' }] },
  enabled: true,
})
await storage.admin.createFilter({
  userId: user.id,
  match: { logic: 'ANY', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'ci@mailcollect.test' }] },
  actions: [{ type: 'markRead' }],
  stop: false,
})
await bundle.refreshGroups()

// ---- mc_ API tokens (plaintext shown once; hashed at rest) ----
const { token: adminToken } = await storage.users.createApiToken(admin.id, { label: 'harness-admin', scope: 'admin' })
const { token: userToken } = await storage.users.createApiToken(user.id, { label: 'harness-user', scope: 'user' })
const { token: expiredToken } = await storage.users.createApiToken(user.id, {
  label: 'harness-expired', scope: 'user', expiresAt: '2020-01-01T00:00:00Z',
})

// ---- perf pre-seed (the real API has no seed-perf route; §5 budget run) ----
let perf = 0
if (PERF) {
  for (const s of perfMessages(PERF_COUNT)) {
    // Timestamp the perf set strictly OLDER than the core fixture set (core spans
    // ~40h back from the fixed clock; perf starts at 55h). Otherwise 10k newer
    // perf rows push every core edge case off the first list pages and the
    // suite's fixture-shape checks lose their targets.
    const idx = Number(/fx_perf_(\d+)$/.exec(s.id)?.[1] ?? 0)
    const receivedAt = new Date(CLOCK_MS - (200_000 + idx * 7) * 1000).toISOString()
    const raw = Buffer.from(
      `From: ${s.from}\nTo: ${s.to.join(', ')}\nSubject: ${s.subject}\nMessage-ID: <${s.id}@perf.test>\nDate: Thu, 01 Jan 2026 00:00:00 +0000\n\nDeterministic perf body ${s.id}.`,
      'utf8',
    )
    const rawPath = await storage.files.saveRaw(s.id, raw)
    await storage.messages.insert({
      id: s.id,
      rawPath,
      receivedAt,
      from: s.from,
      to: s.to,
      cc: [],
      bcc: [],
      subject: s.subject,
      messageId: `<${s.id}@perf.test>`,
      inReplyTo: null,
      references: [],
      size: s.size,
      snippet: s.snippet,
      attachments: [],
      bodyText: `Deterministic perf body ${s.id}.`,
      headers: { From: s.from, To: s.to.join(', '), Subject: s.subject, 'Message-ID': `<${s.id}@perf.test>` },
    })
    perf++
  }
}

await bundle.app.listen({ port: Number(arg('port', '0')), host: '127.0.0.1' })
const addr = bundle.app.server.address()
if (typeof addr === 'string' || !addr) throw new Error('listen did not bind a TCP port')

const shutdown = async (sig) => {
  try { await bundle.app.close() } catch { /* already down */ }
  try { await storage.close() } catch { /* already down */ }
  if (ownsDataDir) rmSync(dataDir, { recursive: true, force: true })
  process.exit(sig === 'SIGINT' ? 130 : 0)
}
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))

console.log(`LIVE_LISTENING ${JSON.stringify({ port: addr.port, adminToken, userToken, expiredToken, seeded, perf, dataDir })}`)
