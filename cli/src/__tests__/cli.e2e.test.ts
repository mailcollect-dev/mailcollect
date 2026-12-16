// End-to-end CLI contract tests (ARCHITECTURE §3 + §8): spawn the harness API
// stub on an ephemeral port, then exec the real CLI (node --import tsx
// src/main.ts — same spawn shape harness/cli/run.mjs uses) and assert exit
// codes, zod-valid --json output, and the error-envelope stderr contract.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Folder, ListResult, MessageDetail, MessageSummary, z } from '@mailcollect/shared'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CLI_DIR = path.resolve(HERE, '..', '..') // cli/
const ROOT = path.resolve(CLI_DIR, '..')
const CLI_MAIN = path.join(CLI_DIR, 'src', 'main.ts')
const STUB = path.join(ROOT, 'harness', 'api', 'stub.mjs')

let stub: ChildProcess | null = null
let baseUrl = ''

interface Run {
  code: number
  stdout: string
  stderr: string
}

/** Foreground exec of the CLI. Never rejects: non-zero exits come back as { code }. */
function runCli(args: string[], env: Record<string, string> = {}): Promise<Run> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ['--import', 'tsx', CLI_MAIN, ...args],
      {
        cwd: CLI_DIR,
        env: { ...process.env, MAILCOLLECT_URL: baseUrl, MAILCOLLECT_TOKEN: 'mc_fixture_user', ...env },
      },
      (err, stdout, stderr) => {
        const e = err as (NodeJS.ErrnoException & { code?: number | string }) | null
        const code = err === null ? 0 : typeof e?.code === 'number' ? e.code : 1
        resolve({ code, stdout, stderr })
      },
    )
  })
}

async function bootStub(): Promise<{ child: ChildProcess; port: number }> {
  const child = spawn(process.execPath, [STUB, '--port=0'], { stdio: ['ignore', 'pipe', 'pipe'] })
  const handshake = await new Promise<{ port: number }>((resolve, reject) => {
    let buf = ''
    child.stdout.on('data', (d) => {
      buf += d
      const line = buf.split('\n').find(l => l.startsWith('STUB_LISTENING '))
      if (line) resolve(JSON.parse(line.slice('STUB_LISTENING '.length)))
    })
    child.on('close', () => reject(new Error('stub exited before handshake')))
    setTimeout(() => reject(new Error('stub handshake timeout')), 5_000)
  })
  const base = `http://127.0.0.1:${handshake.port}`
  for (let i = 0; i < 20; i++) {
    try {
      const res = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(1_000) })
      if (res.ok) break
    } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 100))
  }
  return { child, port: handshake.port }
}

beforeAll(async () => {
  const booted = await bootStub()
  stub = booted.child
  baseUrl = `http://127.0.0.1:${booted.port}`
})

afterAll(() => {
  stub?.kill('SIGTERM')
  stub = null
})

describe('mailcollect CLI contract', () => {
  // Captured by the messages test, reused for backlog-first wait + read + search.
  let listed: z.infer<typeof ListResult> | null = null

  it('--help exits 0 with usage text', async () => {
    const r = await runCli(['--help'])
    expect(r.code, `stderr: ${r.stderr}`).toBe(0)
    expect(r.stdout).toMatch(/usage/i)
  })

  it('--version exits 0 with a semver-ish string', async () => {
    const r = await runCli(['--version'])
    expect(r.code, `stderr: ${r.stderr}`).toBe(0)
    expect(r.stdout).toMatch(/\d+\.\d+/)
  })

  it('messages --json exits 0 and parses against ListResult', async () => {
    const r = await runCli(['messages', '--json'])
    expect(r.code, `stderr: ${r.stderr}`).toBe(0)
    const parsed = ListResult.safeParse(JSON.parse(r.stdout))
    expect(parsed.success, JSON.stringify((parsed as { error?: { issues: unknown[] } }).error?.issues)).toBe(true)
    listed = (parsed as { data: z.infer<typeof ListResult> }).data
    expect(listed.items.length).toBeGreaterThan(0)
  })

  it('unknown flag exits 2 (usage error)', async () => {
    const r = await runCli(['messages', '--totally-bogus'])
    expect(r.code).toBe(2)
  })

  it('bad token exits 4 and surfaces the ErrorEnvelope code on stderr', async () => {
    const r = await runCli(['messages', '--json', '--token', 'mc_not_a_real_token'])
    expect(r.code).toBe(4)
    expect(r.stdout).toBe('') // errors never pollute machine-readable stdout
    expect(r.stderr).toContain('AUTH_INVALID') // the stub's envelope code
  })

  it('no server configured exits 2 (usage error)', async () => {
    const r = await runCli(['messages'], { MAILCOLLECT_URL: '', MAILCOLLECT_BASE_URL: '' })
    expect(r.code).toBe(2)
    expect(r.stderr).toMatch(/no server configured/i)
  })

  it('wait is backlog-first: existing message answers immediately, exit 0', async () => {
    expect(listed?.items.length, 'messages check must run first').toBeTruthy()
    const started = Date.now()
    const r = await runCli(['wait', '--json', '--timeout', '30'])
    const elapsed = Date.now() - started
    expect(r.code, `stderr: ${r.stderr}`).toBe(0)
    const parsed = MessageSummary.safeParse(JSON.parse(r.stdout))
    expect(parsed.success, JSON.stringify((parsed as { error?: { issues: unknown[] } }).error?.issues)).toBe(true)
    const hit = (parsed as { data: z.infer<typeof MessageSummary> }).data
    const knownIds = new Set(listed!.items.map(m => m.id))
    expect(knownIds.has(hit.id), `waited message ${hit.id} is not from the backlog`).toBe(true)
    // The stub has no live ingestion, so any hit proves the backlog path —
    // and it must arrive far before the 30 s timeout.
    expect(elapsed).toBeLessThan(10_000)
  })

  it('wait --timeout 1 with no match exits 3; --json reports timedOut', async () => {
    const r = await runCli(['wait', '--from', 'nobody@nowhere.invalid', '--timeout', '1'])
    expect(r.code).toBe(3)
    const j = await runCli(['wait', '--from', 'nobody@nowhere.invalid', '--timeout', '1', '--json'])
    expect(j.code).toBe(3)
    expect(JSON.parse(j.stdout)).toEqual({ timedOut: true })
  })

  it('read <id> --json exits 0 and parses against MessageDetail', async () => {
    expect(listed?.items.length, 'messages check must run first').toBeTruthy()
    const r = await runCli(['read', listed!.items[0]!.id, '--json'])
    expect(r.code, `stderr: ${r.stderr}`).toBe(0)
    const parsed = MessageDetail.safeParse(JSON.parse(r.stdout))
    expect(parsed.success, JSON.stringify((parsed as { error?: { issues: unknown[] } }).error?.issues)).toBe(true)
  })

  it('search --json exits 0 and parses against ListResult', async () => {
    expect(listed?.items.length, 'messages check must run first').toBeTruthy()
    const target = listed!.items[0]!
    const r = await runCli(['search', target.from, '--json'])
    expect(r.code, `stderr: ${r.stderr}`).toBe(0)
    const parsed = ListResult.safeParse(JSON.parse(r.stdout))
    expect(parsed.success, JSON.stringify((parsed as { error?: { issues: unknown[] } }).error?.issues)).toBe(true)
    const data = (parsed as { data: z.infer<typeof ListResult> }).data
    expect(data.total).toBeGreaterThanOrEqual(1)
    expect(data.items.some(m => m.id === target.id)).toBe(true)
  })

  it('missing message id exits 1 (API error) with NOT_FOUND on stderr', async () => {
    const r = await runCli(['read', 'does_not_exist', '--json'])
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('NOT_FOUND')
  })

  // ---- fix-round regressions (BUG-A / BUG-B) ----

  it('messages list --json emits JSON on the SUBCOMMAND (commander shadowing)', async () => {
    const r = await runCli(['messages', 'list', '--json'])
    expect(r.code, `stderr: ${r.stderr}`).toBe(0)
    const parsed = ListResult.safeParse(JSON.parse(r.stdout))
    expect(parsed.success, JSON.stringify((parsed as { error?: { issues: unknown[] } }).error?.issues)).toBe(true)
  })

  it('messages list --limit 1 returns exactly one item (subcommand flag effective)', async () => {
    const r = await runCli(['messages', 'list', '--json', '--limit', '1'])
    expect(r.code, `stderr: ${r.stderr}`).toBe(0)
    const page = ListResult.parse(JSON.parse(r.stdout))
    expect(page.items).toHaveLength(1)
  })

  it('folders --json works against the legacy bare-array fixture server (tolerant parse)', async () => {
    const r = await runCli(['folders', '--json'])
    expect(r.code, `stderr: ${r.stderr}`).toBe(0)
    const parsed = z.array(Folder).safeParse(JSON.parse(r.stdout))
    expect(parsed.success, JSON.stringify((parsed as { error?: { issues: unknown[] } }).error?.issues)).toBe(true)
    const folders = (parsed as { data: z.infer<typeof Folder>[] }).data
    expect(folders.some(f => f.name === 'Inbox' && f.system)).toBe(true)
    expect(folders.some(f => f.name === 'Finance' && !f.system)).toBe(true)
  })

  it('folders create/delete --json round-trips on the stub', async () => {
    const created = await runCli(['folders', 'create', 'Cli Round Label', '--json'])
    expect(created.code, `stderr: ${created.stderr}`).toBe(0)
    const folder = Folder.parse(JSON.parse(created.stdout))
    expect(folder.name).toBe('Cli Round Label')
    const del = await runCli(['folders', 'delete', 'Cli Round Label', '--json'])
    expect(del.code, `stderr: ${del.stderr}`).toBe(0)
    expect(JSON.parse(del.stdout)).toMatchObject({ deleted: folder.id, name: 'Cli Round Label' })
  })

  it('move <id> <folder-name> --json lands in server state (folders wiring end-to-end)', async () => {
    expect(listed?.items.length, 'messages check must run first').toBeTruthy()
    const id = listed!.items[listed!.items.length - 1]!.id
    const moved = await runCli(['move', id, 'Finance', '--json'])
    expect(moved.code, `stderr: ${moved.stderr}`).toBe(0)
    const detail = MessageDetail.parse(JSON.parse(moved.stdout))
    expect(detail.folderIds).toContain('fx_folder_finance')
    const again = await runCli(['messages', 'get', id, '--json'])
    expect(again.code, `stderr: ${again.stderr}`).toBe(0)
    expect(MessageDetail.parse(JSON.parse(again.stdout)).folderIds).toContain('fx_folder_finance')
  })
})
