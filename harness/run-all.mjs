// MailCollect verification orchestrator (ARCHITECTURE §8). Usage:
//   node harness/run-all.mjs --mode mock                 # stub-backed api+cli suites
//   node harness/run-all.mjs --mode live --base-url URL  # api+cli against real backend
//   node harness/run-all.mjs --mode web  --base-url URL  # Playwright suite (nuxt dev server)
// Writes docs/reports/<UTC timestamp>/report.json (+ per-suite artifacts) and
// prints a summary table. Exit non-zero if any suite fails or crashes.
// Note: web needs the Nuxt app (mock API on :3000), so it runs only in
// --mode web (or --mode live with --web-base-url pointing at the app).
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')

const argv = process.argv.slice(2)
// supports both --name value and --name=value
const arg = (name, dflt) => {
  const eq = argv.find(a => a.startsWith(`--${name}=`))
  if (eq) return eq.slice(name.length + 3)
  const i = argv.indexOf(`--${name}`)
  if (i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--')) return argv[i + 1]
  return dflt
}
const MODE = arg('mode', '')
const BASE = arg('base-url', '')
const WEB_BASE = arg('web-base-url', BASE)
const SKIP_PERF = argv.includes('--no-perf')
if (!['mock', 'live', 'web'].includes(MODE)) {
  console.error('usage: node harness/run-all.mjs --mode mock|live|web [--base-url <url>] [--web-base-url <url>] [--out <dir>] [--no-perf]')
  process.exit(2)
}
if ((MODE === 'live' || MODE === 'web') && !BASE) {
  console.error(`--mode ${MODE} requires --base-url`)
  process.exit(2)
}

const TS = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + 'Z'
// resolve --out against the CALLER's cwd (pnpm runs package scripts from the
// package dir); children are spawned with cwd=ROOT, so a raw relative --out
// would otherwise write artifacts outside the repo while readSuite() looks for
// them under the caller's cwd. Always hand children an absolute path.
const OUT = path.resolve(process.cwd(), arg('out', path.join(ROOT, 'docs', 'reports', TS)))
mkdirSync(OUT, { recursive: true })

function runNode(args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], ...opts })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', d => { stdout += d; process.stdout.write(d) })
    child.stderr.on('data', d => { stderr += d })
    child.on('close', code => resolve({ code, stdout, stderr }))
  })
}

async function spawnStub() {
  const child = spawn(process.execPath, [path.join(ROOT, 'harness', 'api', 'stub.mjs'), '--port=0'], { stdio: ['ignore', 'pipe', 'pipe'] })
  const handshake = await new Promise((resolve, reject) => {
    let buf = ''
    const onData = (d) => {
      buf += d
      const line = buf.split('\n').find(l => l.startsWith('STUB_LISTENING '))
      if (line) resolve(JSON.parse(line.slice('STUB_LISTENING '.length)))
    }
    child.stdout.on('data', onData)
    child.on('close', () => reject(new Error('stub exited before handshake')))
    setTimeout(() => reject(new Error('stub handshake timeout (5s)')), 5_000)
  })
  // readiness gate: healthz must answer before suites start
  const base = `http://127.0.0.1:${handshake.port}`
  for (let i = 0; i < 20; i++) {
    try {
      const res = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(1_000) })
      if (res.ok) break
    } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 150))
  }
  return { child, base, handshake }
}

function readSuite(file) {
  if (!existsSync(file)) return { status: 'missing', error: `artifact not written: ${file}` }
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch (err) { return { status: 'unreadable', error: String(err) } }
}

const suites = {}
let stub = null
try {
  if (MODE === 'mock') {
    console.log('== booting harness API stub (mock mode) ==')
    stub = await spawnStub()
    const apiArgs = [path.join(ROOT, 'harness', 'api', 'run.mjs'), `--base-url=${stub.base}`, `--out=${OUT}`]
    if (!SKIP_PERF) apiArgs.push('--perf')
    await runNode(apiArgs)
    // cli runner spawns its own stub when given no --base-url (self-contained)
    await runNode([path.join(ROOT, 'harness', 'cli', 'run.mjs'), `--out=${OUT}`])
  } else if (MODE === 'live') {
    await runNode([path.join(ROOT, 'harness', 'api', 'run.mjs'), `--base-url=${BASE}`, `--out=${OUT}`, ...(SKIP_PERF ? [] : ['--perf'])])
    await runNode([path.join(ROOT, 'harness', 'cli', 'run.mjs'), `--out=${OUT}`, `--base-url=${BASE}`])
    if (WEB_BASE) {
      await runNode([path.join(ROOT, 'harness', 'web', 'run.mjs'), `--base-url=${WEB_BASE}`, `--out=${OUT}`])
    }
  } else {
    await runNode([path.join(ROOT, 'harness', 'web', 'run.mjs'), `--base-url=${BASE}`, `--out=${OUT}`])
  }
} finally {
  if (stub) stub.child.kill('SIGTERM')
}

suites.api = MODE === 'web' ? { status: 'skipped' } : readSuite(path.join(OUT, 'api.json'))
suites.cli = MODE === 'web' ? { status: 'skipped' } : readSuite(path.join(OUT, 'cli.json'))
suites.web = MODE === 'mock' ? { status: 'skipped', note: 'web needs a running Nuxt app — run --mode web --base-url http://localhost:3000' } : readSuite(path.join(OUT, 'web.json'))

function suiteStatus(s) {
  if (s.status) return s.status
  if (s.crashed) return 'crashed'
  if (s.failed) return 'fail'
  return 'pass'
}
const report = {
  project: 'mailcollect-harness',
  mode: MODE,
  startedAt: new Date().toISOString(),
  base: BASE || (stub ? stub.base : null),
  outDir: OUT,
  suites: {
    api: { status: suiteStatus(suites.api), passed: suites.api.passed ?? null, failed: suites.api.failed ?? null, total: suites.api.total ?? null, artifact: 'api.json' },
    cli: { status: suites.cli.status ?? suiteStatus(suites.cli), artifact: 'cli.json' },
    web: { status: suites.web.status ?? suiteStatus(suites.web), totalIssues: suites.web.totalIssues ?? null, artifact: 'web.json', shots: suites.web.shotsDir ?? null },
  },
}
const anyFailure = Object.values(report.suites).some(s => ['fail', 'crashed', 'missing', 'unreadable'].includes(s.status))
report.overall = anyFailure ? 'fail' : 'pass'
writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2))

// summary table
const rows = Object.entries(report.suites).map(([name, s]) => [name, s.status, s.artifact ?? '-'])
const head = ['suite', 'status', 'artifact']
const widths = head.map((h, i) => Math.max(h.length, ...rows.map(r => String(r[i]).length)))
const line = cells => '| ' + cells.map((c, i) => String(c).padEnd(widths[i])).join(' | ') + ' |'
console.log('\n== harness summary ==')
console.log(line(head))
console.log('|' + widths.map(w => '-'.repeat(w + 2)).join('|') + '|')
for (const r of rows) console.log(line(r))
console.log(`\noverall: ${report.overall}  report: ${path.join(OUT, 'report.json')}`)
process.exit(anyFailure ? 1 : 0)
