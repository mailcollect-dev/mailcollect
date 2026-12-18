// Boot helper for the harness API stub (was duplicated in run-all.mjs and
// harness/cli/run.mjs: identical spawn + STUB_LISTENING handshake parsing).
//   await spawnStub({ readiness: true })  → also gates on /healthz before use
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const STUB_PATH = path.join(HERE, '..', 'api', 'stub.mjs')

/** Readiness gate: healthz must answer before suites start. */
export async function waitForHealthz(base, tries = 20, delayMs = 150) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(1_000) })
      if (res.ok) break
    } catch { /* retry */ }
    await new Promise(r => setTimeout(r, delayMs))
  }
}

/** Spawn harness/api/stub.mjs on an ephemeral port and await its handshake. */
export async function spawnStub({ readiness = false } = {}) {
  const child = spawn(process.execPath, [STUB_PATH, '--port=0'], { stdio: ['ignore', 'pipe', 'pipe'] })
  const handshake = await new Promise((resolve, reject) => {
    let buf = ''
    const onData = (d) => {
      buf += d
      const line = buf.split('\n').find(l => l.startsWith('STUB_LISTENING '))
      if (line) { child.stdout.off('data', onData); resolve(JSON.parse(line.slice('STUB_LISTENING '.length))) }
    }
    child.stdout.on('data', onData)
    child.on('close', () => reject(new Error('stub exited before handshake')))
    setTimeout(() => reject(new Error('stub handshake timeout (5s)')), 5_000)
  })
  const baseUrl = `http://127.0.0.1:${handshake.port}`
  if (readiness) await waitForHealthz(baseUrl)
  return { child, handshake, baseUrl }
}
