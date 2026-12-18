// MailCollect backend perf bench (perf wave).
//
// Starts the REAL stack in-process (startBackend: openStorage + migrations +
// bootstrap + buildApp + HTTP + SMTP listener), seeds N messages through the
// storage API for one user across a few folders, then times over real HTTP:
//   - GET /api/v1/messages?limit=50           (plain)
//   - GET /api/v1/messages?limit=50&query=... (free-text LIKE path)
//   - GET /api/v1/messages?limit=50&folder=.. (folder-filtered path)
//   - GET /api/v1/messages?limit=50&cursor=.. (deep offset page)
//   - GET /api/v1/folders/counts
//   - SMTP ingest -> visible in list (rough end-to-end)
//   - WS fan-out of 100 events (5 clients; state_changed and message_ingested)
//
// Run from backend/:  npx tsx ../docs/reports/perf-backend/bench.mjs --label before
// Flags: --label <name> --iterations <n> --messages <n> --out <file.json>
//        --keep-data (leave the scratch DATA_DIR behind for probing)
//
// Notes: no API contract is exercised beyond public endpoints; every secret
// (admin/user passwords, JWT) is generated randomly at runtime, never stored
// in this file. The scratch DATA_DIR lives in the OS temp dir and is removed
// at exit.
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import net from 'node:net'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { startBackend } from '../../../backend/src/index.js'

// ---------------- args ----------------
const argv = process.argv.slice(2)
function arg(name, dflt) {
  const i = argv.indexOf('--' + name)
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : dflt
}
const LABEL = arg('label', 'run')
const ITERATIONS = Number(arg('iterations', '15'))
const WARMUP = Number(arg('warmup', '4'))
const MSG_COUNT = Number(arg('messages', '2000'))
const WS_CLIENTS = Number(arg('ws-clients', '5'))
const WS_EVENTS = Number(arg('ws-events', '100'))
const KEEP_DATA = argv.includes('--keep-data')
const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT_FILE = arg('out', path.join(HERE, 'results', 'bench-' + LABEL + '.json'))

process.env.LOG_LEVEL = 'warn'
process.env.POP3_PORT = '0'

const HTTP_PORT = 18090
const SMTP_PORT = 11040

// ---------------- stats ----------------
function pct(sorted, p) {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))
  return sorted[idx]
}
function stats(samples) {
  const s = [...samples].sort((a, b) => a - b)
  const sum = s.reduce((a, b) => a + b, 0)
  return {
    n: s.length,
    median: round2(pct(s, 0.5)),
    mean: round2(sum / s.length),
    p95: round2(pct(s, 0.95)),
    min: round2(s[0]),
    max: round2(s[s.length - 1]),
  }
}
function round2(x) { return Math.round(x * 100) / 100 }

const results = { label: LABEL, startedAt: new Date().toISOString(), scenarios: {}, notes: [] }
function record(name, stat, extra) {
  results.scenarios[name] = { ...stat, ...(extra ?? {}) }
  console.log(
    pad(name, 34) +
      ' median=' + pad(String(stat.median), 9) +
      ' mean=' + pad(String(stat.mean), 9) +
      ' p95=' + pad(String(stat.p95), 9) +
      ' min=' + pad(String(stat.min), 9) +
      ' max=' + stat.max + ' ms',
  )
}
function pad(s, n) { return (s + ' '.repeat(n)).slice(0, n) }

// ---------------- scratch data dir ----------------
const dataDir = mkdtempSync(path.join(tmpdir(), 'mc-bench-'))
console.log('DATA_DIR=' + dataDir)

// ---------------- boot the real backend ----------------
const ADMIN_EMAIL = 'bench-admin@perf.local'
const BENCH_EMAIL = 'bench-user@perf.local'
const adminPassword = 'pw-' + randomBytes(12).toString('hex')
const benchPassword = 'pw-' + randomBytes(12).toString('hex')
const jwtSecret = randomBytes(32).toString('base64url')

const env = {
  NODE_ENV: 'bench',
  DATA_DIR: dataDir,
  DB_URL: 'sqlite://' + path.resolve(dataDir).replaceAll('\\', '/') + '/mailcollect.db',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT,
  HTTP_PORT,
  JWT_SECRET: jwtSecret,
  ADMIN_EMAIL,
  ADMIN_PASSWORD: adminPassword,
  MAX_MESSAGE_SIZE: 10 * 1024 * 1024,
  SMTP_AUTH: false,
  TZ: 'UTC',
}

const backend = await startBackend({ env })
const base = 'http://127.0.0.1:' + HTTP_PORT
await backend.listen()
console.log('backend up: HTTP ' + HTTP_PORT + ' SMTP ' + SMTP_PORT)

const storage = backend.storage

// ---------------- auth ----------------
async function login(email, password) {
  const res = await fetch(base + '/api/v1/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (res.status !== 200) throw new Error('login failed: ' + res.status + ' ' + (await res.text()))
  return (await res.json()).accessToken
}

const benchUser = await storage.users.createUser({
  email: BENCH_EMAIL,
  password: benchPassword,
  name: 'Bench User',
  role: 'user',
})
await storage.folders.ensureSystemFolders(benchUser.id)
const { token: benchToken } = await storage.users.createApiToken(benchUser.id, { label: 'bench', scope: 'user' })
// Allow rule for the bench user (non-admin visibility path).
await storage.admin.createRule({
  kind: 'allow',
  targets: [{ kind: 'user', userId: benchUser.id }],
  match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'starts_with', value: '' }] },
  enabled: true,
})
const benchJwt = await login(BENCH_EMAIL, benchPassword)

// ---------------- seed ----------------
const WORDS = ['shipping', 'invoice', 'standup', 'release', 'notes']
const PADDING = 'Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. '
const NEEDLE = 'needle7zq'

const seedT0 = Date.now()
const baseTime = Date.UTC(2026, 10, 20, 12, 0, 0)
for (let i = 1; i <= MSG_COUNT; i++) {
  const id = 'msg_seed_' + String(i).padStart(5, '0')
  let body = 'Message ' + i + ' about ' + WORDS[i % WORDS.length] + '. ' + PADDING.repeat(5)
  if (i % 40 === 0) body += ' ref ' + NEEDLE + '-' + i + ' archive'
  const from = 'sender' + (i % 7) + '@external.test'
  const subject = 'Mail ' + i + ' re ' + WORDS[i % WORDS.length]
  const messageId = '<' + id + '@bench.local>'
  const raw = Buffer.from(
    [
      'From: ' + from,
      'To: ' + BENCH_EMAIL,
      'Subject: ' + subject,
      'Message-ID: ' + messageId,
      'Date: Thu, 20 Nov 2026 12:00:00 +0000',
      'Content-Type: text/plain; charset=utf-8',
      '',
      body,
    ].join('\r\n'),
    'utf8',
  )
  const rawPath = await storage.files.saveRaw(id, raw)
  await storage.messages.insert({
    id,
    rawPath,
    receivedAt: new Date(baseTime - i * 60000).toISOString(),
    from,
    to: [BENCH_EMAIL],
    cc: [],
    bcc: [],
    subject,
    messageId,
    inReplyTo: null,
    references: [],
    size: raw.byteLength,
    snippet: body.slice(0, 100),
    attachments: [],
    bodyText: body,
    headers: { From: from, To: BENCH_EMAIL, Subject: subject, 'Message-ID': messageId },
  })
  if (i % 500 === 0) console.log('seeded ' + i + '/' + MSG_COUNT + ' (' + (Date.now() - seedT0) + 'ms)')
}

// Per-user state + extra folder memberships (raw SQL batches: seeding speed only).
const nowIso = new Date().toISOString()
const folders = {}
for (const name of ['Work', 'News', 'Misc']) {
  const f = await storage.folders.createFolder(benchUser.id, name)
  folders[name.toLowerCase()] = f.id
}
const folderCycle = [folders.work, folders.news, folders.misc]
{
  let script = ''
  let n = 0
  const flush = async () => { if (script) { await storage.db.execScript(script); script = ''; n = 0 } }
  for (let i = 1; i <= MSG_COUNT; i++) {
    const id = 'msg_seed_' + String(i).padStart(5, '0')
    if (i % 3 === 0) {
      script += "insert into message_state (user_id, message_id, read, deleted, starred, updated_at) values ('" +
        benchUser.id + "', '" + id + "', 1, 0, 0, '" + nowIso + "') on conflict (user_id, message_id) do update set read = 1;\n"
    }
    if (i % 17 === 0) {
      script += "update message_state set starred = 1 where user_id = '" + benchUser.id + "' and message_id = '" + id + "';\n"
    }
    if (i % 3 === 0) {
      script += "insert into message_folders (user_id, message_id, folder_id, added_at) values ('" +
        benchUser.id + "', '" + id + "', '" + folderCycle[i % 3] + "', '" + nowIso +
        "') on conflict (user_id, message_id, folder_id) do nothing;\n"
    }
    if (++n >= 500) await flush()
  }
  await flush()
}
console.log('seed total: ' + (Date.now() - seedT0) + 'ms for ' + MSG_COUNT + ' messages')

// ---------------- HTTP scenario helper ----------------
// keep-alive agent, NOT global fetch: on this Windows host undici fetch adds a flat
// ~14 ms timer artifact per request (probe: node http keep-alive = 0.5 ms). The bench
// must measure the server, not the client.
const httpAgent = new http.Agent({ keepAlive: true, keepAliveTimeout: 30000 })
function httpGet(urlPath) {
  return new Promise((resolve, reject) => {
    const t0 = performance.now()
    const req = http.request(base + urlPath, { agent: httpAgent, headers: { authorization: 'Bearer ' + benchToken } }, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', (c) => { text += c })
      res.on('end', () => {
        const dt = performance.now() - t0
        if (res.statusCode !== 200) { reject(new Error(urlPath + ' -> ' + res.statusCode + ': ' + text.slice(0, 200))); return }
        resolve({ dt, json: JSON.parse(text) })
      })
    })
    req.on('error', reject)
    req.end()
  })
}
async function scenario(name, urlPath, sanity) {
  for (let i = 0; i < WARMUP; i++) await httpGet(urlPath)
  const samples = []
  let last
  for (let i = 0; i < ITERATIONS; i++) {
    const r = await httpGet(urlPath)
    samples.push(r.dt)
    last = r.json
  }
  record(name, stats(samples))
  if (sanity) results.scenarios[name].sanity = sanity(last)
}

console.log('--- timed scenarios (iterations=' + ITERATIONS + ', warmup=' + WARMUP + ') ---')
await scenario('http_list_plain', '/api/v1/messages?limit=50', (j) => ({ items: j.items.length, total: j.total }))
await scenario('http_list_search', '/api/v1/messages?limit=50&query=' + NEEDLE, (j) => ({ items: j.items.length, total: j.total }))
await scenario('http_list_folder_work', '/api/v1/messages?limit=50&folder=work', (j) => ({ items: j.items.length, total: j.total }))
const deepCursor = Buffer.from(String(MSG_COUNT - 50), 'utf8').toString('base64url')
await scenario('http_list_deep_page', '/api/v1/messages?limit=50&cursor=' + deepCursor, (j) => ({ items: j.items.length, total: j.total }))
await scenario('http_folders_counts', '/api/v1/folders/counts', (j) => ({ folders: Object.keys(j.totals ?? {}).length }))

// ---------------- SMTP ingest -> visible (rough) ----------------
function smtpSend(subject) {
  return new Promise((resolve, reject) => {
    const t0 = performance.now()
    const sock = net.connect(SMTP_PORT, '127.0.0.1')
    let buf = ''
    let stage = 0
    let t354
    const stages = [
      { expect: 220, send: 'EHLO bench.local\r\n' },
      { expect: 250, send: 'MAIL FROM:<bench@perf.local>\r\n' },
      { expect: 250, send: 'RCPT TO:<' + BENCH_EMAIL + '>\r\n' },
      { expect: 250, send: 'DATA\r\n' },
      { expect: 354, send: 'From: bench@perf.local\r\nTo: ' + BENCH_EMAIL + '\r\nSubject: ' + subject +
        '\r\nDate: Thu, 20 Nov 2026 12:00:00 +0000\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n' +
        'SMTP ingest probe body ' + subject + ' ' + PADDING.repeat(4) + '\r\n.\r\n' },
      { expect: 250, send: 'QUIT\r\n' },
    ]
    const onLine = (line) => {
      const code = Number(line.slice(0, 3))
      // Multi-line SMTP replies: "250-text" continues, "250 text" terminates.
      const isLast = line[3] === ' '
      if (!isLast) return
      const want = stages[stage]
      if (code !== want.expect) { reject(new Error('smtp got ' + line + ' wanted ' + want.expect)); sock.destroy(); return }
      if (stage === stages.length - 1) {
        const t250 = performance.now()
        sock.end()
        // tData: DATA body ack (354 already seen) -> final 250: the actual ingest work.
        resolve({ tTotal: t250 - t0, tData: t250 - (t354 ?? t0) })
        return
      }
      if (code === 354) t354 = performance.now()
      stage += 1
      sock.write(stages[stage - 1].send)
    }
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8')
      let idx
      while ((idx = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, idx)
        buf = buf.slice(idx + 2)
        if (line) onLine(line)
      }
    })
    sock.on('error', reject)
    sock.setTimeout(15000, () => { sock.destroy(); reject(new Error('smtp timeout')) })
  })
}
{
  const samplesTotal = []
  const samplesData = []
  const samplesVisible = []
  for (let i = 1; i <= 3; i++) {
    const subject = 'ingestprobe-' + Date.now() + '-' + i
    const r = await smtpSend(subject)
    const t0 = performance.now()
    let seen = 0
    const deadline = Date.now() + 10000
    while (Date.now() < deadline) {
      const res = await httpGet('/api/v1/messages?limit=5&query=' + subject)
      seen = res.json.total
      if (seen >= 1) break
      await new Promise((res2) => setTimeout(res2, 25))
    }
    const tVisible = performance.now() - t0
    samplesTotal.push(r.tTotal)
    samplesData.push(r.tData)
    samplesVisible.push(tVisible)
    if (seen < 1) results.notes.push('ingest probe ' + i + ' never became visible within 10s')
  }
  record('smtp_connect_to_250', stats(samplesTotal))
  record('smtp_data_to_250', stats(samplesData))
  record('smtp_ingest_to_visible', stats(samplesVisible))
}

// ---------------- WS fan-out ----------------
async function wsBench(name, emitFn, expectPerClient) {
  const sockets = []
  const counts = []
  let resolveAll
  const allReceived = new Promise((res) => { resolveAll = res })
  let totalExpected = expectPerClient * WS_CLIENTS
  let received = 0
  for (let i = 0; i < WS_CLIENTS; i++) {
    const ws = new WebSocket(base.replace('http://', 'ws://') + '/ws?access_token=' + encodeURIComponent(benchJwt))
    counts.push(0)
    await new Promise((res, rej) => {
      ws.addEventListener('open', res)
      ws.addEventListener('error', (e) => rej(new Error('ws error: ' + (e.message ?? 'unknown'))))
    })
    ws.addEventListener('message', (ev) => {
      let parsed
      try { parsed = JSON.parse(String(ev.data)) } catch { parsed = null }
      if (parsed && parsed.type === 'hello') return
      counts[i] += 1
      received += 1
      if (received >= totalExpected) resolveAll()
    })
    sockets.push(ws)
  }
  // Let all registrations settle before timing.
  await new Promise((res) => setTimeout(res, 100))
  const t0 = performance.now()
  await emitFn()
  await allReceived
  const dt = performance.now() - t0
  for (const ws of sockets) ws.close()
  results.scenarios[name] = { total_ms: round2(dt), events: expectPerClient, clients: WS_CLIENTS }
  console.log(pad(name, 34) + ' total=' + round2(dt) + 'ms for ' + expectPerClient + ' events x ' + WS_CLIENTS + ' clients')
}

await wsBench('ws_fanout_state_changed', async () => {
  for (let k = 0; k < WS_EVENTS; k++) {
    backend.bus.emit('state_changed', { userId: benchUser.id, messageId: 'msg_seed_00001' })
  }
}, WS_EVENTS)

await wsBench('ws_fanout_message_ingested', async () => {
  for (let k = 0; k < WS_EVENTS; k++) {
    backend.bus.emit('message_ingested', {
      meta: {
        id: 'msg_wsprobe_' + k,
        rawPath: 'raw/wsprobe.eml',
        receivedAt: new Date().toISOString(),
        from: 'wsprobe@external.test',
        to: [BENCH_EMAIL],
        cc: [],
        bcc: [],
        subject: 'ws fanout probe ' + k,
        messageId: null,
        inReplyTo: null,
        references: [],
        size: 1000,
        snippet: 'ws fanout probe',
        attachments: [],
        bodyText: 'ws fanout probe body',
        headers: {},
      },
    })
  }
  await backend.bus.flush()
}, WS_EVENTS)
// message_ingested fan-out ALSO drives the ingest-filter + live-ring subscribers.

// ---------------- finish ----------------
const counts = await storage.messages.stats()
results.meta = {
  messages: counts.count,
  iterations: ITERATIONS,
  warmup: WARMUP,
  wsClients: WS_CLIENTS,
  wsEvents: WS_EVENTS,
  node: process.version,
  dialect: storage.dialect,
  seedMs: Date.now() - seedT0,
}
results.finishedAt = new Date().toISOString()

mkdirSync(path.dirname(OUT_FILE), { recursive: true })
writeFileSync(OUT_FILE, JSON.stringify(results, null, 2), 'utf8')
console.log('results -> ' + OUT_FILE)

await backend.shutdown()
if (!KEEP_DATA) rmSync(dataDir, { recursive: true, force: true })
else console.log('kept DATA_DIR=' + dataDir)
process.exit(0)