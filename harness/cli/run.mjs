// CLI suite (ARCHITECTURE §8 harness/cli): spawns the mailcollect CLI against
// a harness-owned API stub (stub.mjs on an ephemeral port — the runner is
// testable end-to-end on its own, independent of run-all's stub). argv:
//   --out <dir>          where cli.json lands
//   [--base-url <url>]   reuse an already-running stub instead of spawning one
//   [--cli <path.ts>]    CLI entry (default: repo cli/src/main.ts)
// The CLI is a wave-1 scaffold placeholder: when its output carries the known
// placeholder marker, behaviour checks are reported as 'placeholder' (not
// failures) so wave 2 can flip them live without touching this runner.
import { spawn } from 'node:child_process'
import { writeFileSync, mkdirSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ListResult, MessageDetail } from '@mailcollect/shared'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const argv = process.argv.slice(2)
const arg = (name, dflt) => {
  const eq = argv.find(a => a.startsWith(`--${name}=`))
  if (eq) return eq.slice(name.length + 3)
  const i = argv.indexOf(`--${name}`)
  if (i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--')) return argv[i + 1]
  return dflt
}
const OUT = arg('out', '.')
const CLI_MAIN = arg('cli', path.join(ROOT, 'cli', 'src', 'main.ts'))
const PLACEHOLDER_MARKER = 'mailcollect CLI scaffold placeholder'

function run(cmd, args, { env, cwd, timeoutMs = 15_000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => { child.kill('SIGKILL') }, timeoutMs)
    child.stdout.on('data', d => { stdout += d })
    child.stderr.on('data', d => { stderr += d })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      resolve({ code, signal, stdout, stderr })
    })
  })
}

async function spawnStub() {
  const stubPath = path.join(ROOT, 'harness', 'api', 'stub.mjs')
  const child = spawn(process.execPath, [stubPath, '--port=0'], { stdio: ['ignore', 'pipe', 'pipe'] })
  const handshake = await new Promise((resolve, reject) => {
    let buf = ''
    const onData = (d) => {
      buf += d
      const line = buf.split('\n').find(l => l.startsWith('STUB_LISTENING '))
      if (line) { child.stdout.off('data', onData); resolve(JSON.parse(line.slice('STUB_LISTENING '.length))) }
    }
    child.stdout.on('data', onData)
    child.on('close', () => reject(new Error('stub exited before handshake')))
    setTimeout(() => reject(new Error('stub handshake timeout')), 5_000)
  })
  return { child, handshake, baseUrl: `http://127.0.0.1:${handshake.port}` }
}

const results = []
function record(name, status, extra = {}) {
  results.push({ name, status, ...extra })
  const mark = status === 'pass' ? 'PASS' : status === 'fail' ? 'FAIL' : 'SKIP'
  console.log(`  ${mark}  ${name}${extra.note ? ` (${extra.note})` : ''}${extra.error ? `: ${extra.error}` : ''}`)
}
function assert(cond, msg) { if (!cond) throw new Error(msg) }

async function main() {
  if (!existsSync(CLI_MAIN)) {
    mkdirSync(OUT, { recursive: true })
    writeFileSync(path.join(OUT, 'cli.json'), JSON.stringify({ suite: 'cli', status: 'missing', error: `CLI entry not found: ${CLI_MAIN}` }, null, 2))
    console.error(`cli entry not found: ${CLI_MAIN}`)
    process.exit(1)
  }

  let stub = null
  let baseUrl = arg('base-url', '')
  if (!baseUrl) {
    stub = await spawnStub()
    baseUrl = stub.baseUrl
  }
  const env = { MAILCOLLECT_URL: baseUrl, MAILCOLLECT_TOKEN: 'mc_fixture_user' }
  const cli = (args, timeoutMs) => run(process.execPath, ['--import', 'tsx', CLI_MAIN, ...args], { cwd: path.dirname(CLI_MAIN), env, timeoutMs })

  // probe: is the CLI still the scaffold placeholder?
  const probe = await cli(['--version'])
  const isPlaceholder = probe.stdout.includes(PLACEHOLDER_MARKER) || probe.stderr.includes(PLACEHOLDER_MARKER)
  if (isPlaceholder) {
    console.log('  NOTE: CLI is the wave-1 scaffold placeholder — behaviour checks recorded as skipped')
    for (const name of [
      '--help exits 0 with usage text',
      '--version exits 0 with a version string',
      'messages --json parses against ListResult',
      'unknown flag exits 2 (usage error)',
      'wait --timeout 1 with no match exits 3 (timeout)',
      'read <id> --json parses against MessageDetail',
    ]) {
      record(name, 'skip', { note: 'CLI not built yet — scaffold placeholder output; checks activate in wave 2' })
    }
  } else {
    const check = async (name, fn) => {
      try { await fn(); record(name, 'pass') } catch (err) { record(name, 'fail', { error: String(err?.message ?? err) }) }
    }
    await check('--help exits 0 with usage text', async () => {
      const r = await cli(['--help'])
      assert(r.code === 0, `exit ${r.code}`)
      assert(/usage/i.test(r.stdout), 'no usage text on stdout')
    })
    await check('--version exits 0 with a version string', async () => {
      const r = await cli(['--version'])
      assert(r.code === 0, `exit ${r.code}`)
      assert(/\d+\.\d+/.test(r.stdout), `no semver-ish output: ${r.stdout.slice(0, 80)}`)
    })
    let listed = null
    await check('messages --json parses against ListResult', async () => {
      const r = await cli(['messages', '--json'])
      assert(r.code === 0, `exit ${r.code}: ${r.stderr.slice(0, 160)}`)
      const parsed = ListResult.safeParse(JSON.parse(r.stdout))
      assert(parsed.success, `ListResult violation: ${JSON.stringify(parsed.error?.issues?.slice(0, 2))}`)
      listed = parsed.data
    })
    await check('unknown flag exits 2 (usage error)', async () => {
      const r = await cli(['messages', '--totally-bogus'])
      assert(r.code === 2, `expected exit 2, got ${r.code}`)
    })
    await check('wait --timeout 1 with no match exits 3 (timeout)', async () => {
      const r = await cli(['wait', '--from', 'nobody@nowhere.invalid', '--timeout', '1'], 10_000)
      assert(r.code === 3, `expected exit 3, got ${r.code} (${r.stderr.slice(0, 120)})`)
    })
    await check('read <id> --json parses against MessageDetail', async () => {
      assert(listed?.items?.length, 'no message id from the messages check')
      const r = await cli(['read', listed.items[0].id, '--json'])
      assert(r.code === 0, `exit ${r.code}: ${r.stderr.slice(0, 160)}`)
      const parsed = MessageDetail.safeParse(JSON.parse(r.stdout))
      assert(parsed.success, `MessageDetail violation: ${JSON.stringify(parsed.error?.issues?.slice(0, 2))}`)
    })
  }

  if (stub) { stub.child.kill('SIGTERM') }

  const failed = results.filter(r => r.status === 'fail').length
  const status = failed ? 'fail' : results.every(r => r.status === 'skip') ? 'placeholder' : 'pass'
  const summary = { suite: 'cli', status, base: baseUrl, cli: CLI_MAIN, results }
  mkdirSync(OUT, { recursive: true })
  writeFileSync(path.join(OUT, 'cli.json'), JSON.stringify(summary, null, 2))
  console.log(`cli suite: ${status} (${results.filter(r => r.status === 'pass').length} pass / ${failed} fail / ${results.filter(r => r.status === 'skip').length} skip) -> ${path.join(OUT, 'cli.json')}`)
  process.exit(failed ? 1 : 0)
}

main().catch(err => {
  console.error('cli runner crashed:', err)
  try {
    mkdirSync(OUT, { recursive: true })
    writeFileSync(path.join(OUT, 'cli.json'), JSON.stringify({ suite: 'cli', status: 'crashed', error: String(err), results }, null, 2))
  } catch { /* best effort */ }
  process.exit(1)
})
