// Live-mode orchestration for the API suite (ARCHITECTURE §8): boots the REAL
// backend via harness/api/live-server.mjs (tsx), runs harness/api/run.mjs
// against it on an ephemeral port with real mc_ tokens, kills the server, and
// writes docs/reports/<UTC>/report.json + api.json — same artifact contract
// as run-all.mjs mock mode. Usage:
//   node harness/api/live-run.mjs [--out DIR] [--perf] [--perf-count N]
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')

const argv = process.argv.slice(2)
const arg = (name, dflt) => {
  const eq = argv.find((a) => a.startsWith(`--${name}=`))
  if (eq) return eq.slice(name.length + 3)
  const i = argv.indexOf(`--${name}`)
  if (i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--')) return argv[i + 1]
  return dflt
}
const PERF = argv.includes('--perf')
const PERF_COUNT = arg('perf-count', '10000')
const TS = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + 'Z'
const OUT = arg('out', path.join(ROOT, 'docs', 'reports', TS))
mkdirSync(OUT, { recursive: true })

function runNode(args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], ...opts })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => { stdout += d; process.stdout.write(d) })
    child.stderr.on('data', (d) => { stderr += d })
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })
}

let server = null
let api = { status: 'missing' }
try {
  const serverArgs = ['--import', 'tsx', path.join(HERE, 'live-server.mjs'), ...(PERF ? ['--perf', `--perf-count=${PERF_COUNT}`] : [])]
  server = spawn(process.execPath, serverArgs, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
  let stdoutBuf = ''
  const handshake = await new Promise((resolve, reject) => {
    const onData = (d) => {
      stdoutBuf += d
      const line = String(stdoutBuf).split('\n').find((l) => l.startsWith('LIVE_LISTENING '))
      if (line) resolve(JSON.parse(line.slice('LIVE_LISTENING '.length)))
    }
    server.stdout.on('data', onData)
    server.stderr.on('data', (d) => process.stderr.write(d))
    server.on('close', (code) => reject(new Error(`live-server exited before handshake (code ${code})`)))
    setTimeout(() => reject(new Error('live-server handshake timeout (240s)')), 240_000)
  })
  console.log(`live backend booted: seeded=${handshake.seeded} perf=${handshake.perf} port=${handshake.port}`)

  const base = `http://127.0.0.1:${handshake.port}`
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(1_000) })
      if (res.ok) break
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 150))
  }

  const apiArgs = [
    path.join(HERE, 'run.mjs'),
    `--base-url=${base}`,
    `--out=${OUT}`,
    `--admin-token=${handshake.adminToken}`,
    `--user-token=${handshake.userToken}`,
    `--expired-token=${handshake.expiredToken}`,
    ...(PERF ? ['--perf'] : []),
  ]
  await runNode(apiArgs)
  api = existsSync(path.join(OUT, 'api.json')) ? JSON.parse(readFileSync(path.join(OUT, 'api.json'), 'utf8')) : { status: 'missing' }
} finally {
  if (server) server.kill('SIGTERM')
}

const apiStatus = api.crashed ? 'crashed' : api.failed ? 'fail' : api.status ?? 'pass'
const report = {
  project: 'mailcollect-harness',
  mode: 'live',
  note: 'harness/api against the REAL backend (buildApp + openStorage, fixture-seeded, real mc_ tokens); cli/web out of scope for this live proof',
  startedAt: new Date().toISOString(),
  base: `http://127.0.0.1:${(api.base ?? '').split('//')[1] ?? ''}`,
  outDir: OUT,
  suites: {
    api: { status: apiStatus, passed: api.passed ?? null, failed: api.failed ?? null, total: api.total ?? null, perf: api.perf ?? null, artifact: 'api.json' },
    cli: { status: 'skipped', note: 'cli suite is not part of this api-wave live proof' },
    web: { status: 'skipped', note: 'web suite needs the Nuxt app; not part of this wave' },
  },
}
report.overall = apiStatus === 'pass' ? 'pass' : 'fail'
writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2))
console.log(`\napi suite (live): ${api.passed}/${api.total} passed  overall=${report.overall}\nreport: ${path.join(OUT, 'report.json')}`)
process.exit(report.overall === 'pass' ? 0 : 1)
