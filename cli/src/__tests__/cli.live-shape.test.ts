// Fix-round regression suite against a stub that mirrors the REAL backend's
// response shapes (cli/src/__tests__/fixtures/live-shape-stub.mjs):
//  - BUG-B: GET /folders {items:[…]} envelope — folders + move against the
//    exact shape backend/src/api/routes/folders.ts returns (the harness stub
//    predates the envelope, so it cannot catch this class of bug).
//  - BUG-A: commander v14 parent/child option shadowing — --json/--limit/
//    --cursor/--q must take effect on EVERY subcommand.
//  - BUG-C: over-long --q is a clean usage error (exit 2), never a raw
//    ZodError (exit 5); server-rejected values keep the exit 1 passthrough.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Folder, ListResult, MessageDetail, MessageSummary, z } from '@mailcollect/shared'
import { FolderItem } from '../client.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CLI_DIR = path.resolve(HERE, '..', '..') // cli/
const CLI_MAIN = path.join(CLI_DIR, 'src', 'main.ts')
const STUB = path.join(HERE, 'fixtures', 'live-shape-stub.mjs')
const TOKEN = 'mc_liveshape_test'

let stub: ChildProcess | null = null
let baseUrl = ''

interface Run { code: number; stdout: string; stderr: string }

function runCli(args: string[], env: Record<string, string> = {}): Promise<Run> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ['--import', 'tsx', CLI_MAIN, ...args],
      {
        cwd: CLI_DIR,
        env: { ...process.env, MAILCOLLECT_URL: baseUrl, MAILCOLLECT_TOKEN: TOKEN, ...env },
      },
      (err, stdout, stderr) => {
        const e = err as (NodeJS.ErrnoException & { code?: number | string }) | null
        const code = err === null ? 0 : typeof e?.code === 'number' ? e.code : 1
        resolve({ code, stdout, stderr })
      },
    )
  })
}

/** exit 0 + stdout parses as JSON (+ optional schema check). Returns the value. */
function jsonOf(r: Run, schema?: z.ZodType<unknown>): unknown {
  expect(r.code, `expected exit 0, got ${r.code}\nstderr: ${r.stderr}`).toBe(0)
  const value: unknown = JSON.parse(r.stdout) // throws (test fails) if not machine-parseable
  if (schema) {
    const parsed = schema.safeParse(value)
    expect(parsed.success, `${JSON.stringify((parsed as { error?: { issues: unknown[] } }).error?.issues)}`).toBe(true)
  }
  return value
}

beforeAll(async () => {
  const child = spawn(process.execPath, [STUB, '--port=0'], { stdio: ['ignore', 'pipe', 'pipe'] })
  stub = child
  const handshake = await new Promise<{ port: number }>((resolve, reject) => {
    let buf = ''
    child.stdout.on('data', (d) => {
      buf += d
      const line = buf.split('\n').find(l => l.startsWith('STUB_LISTENING '))
      if (line) resolve(JSON.parse(line.slice('STUB_LISTENING '.length)))
    })
    child.on('close', () => reject(new Error('live-shape stub exited before handshake')))
    setTimeout(() => reject(new Error('live-shape stub handshake timeout')), 5_000)
  })
  baseUrl = `http://127.0.0.1:${handshake.port}`
  for (let i = 0; i < 20; i++) {
    try {
      const res = await fetch(`${baseUrl}/healthz`, { signal: AbortSignal.timeout(1_000) })
      if (res.ok) break
    } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 100))
  }
})

afterAll(() => {
  stub?.kill('SIGTERM')
  stub = null
})

const folderArray = z.array(FolderItem)

describe('folders + move against the real backend envelope (BUG-B)', () => {
  it('folders --json parses {items:[…]} into Folder[] (with counts)', async () => {
    const items = jsonOf(await runCli(['folders', '--json']), folderArray) as z.infer<typeof FolderItem>[]
    expect(items.some(f => f.name === 'Inbox' && f.system)).toBe(true)
    expect(items.some(f => f.name === 'Work' && !f.system)).toBe(true)
    expect(items.every(f => typeof f.count === 'number')).toBe(true)
  })

  it('folders list --json (subcommand) parses the same envelope', async () => {
    const items = jsonOf(await runCli(['folders', 'list', '--json']), folderArray) as z.infer<typeof Folder>[]
    expect(items.length).toBeGreaterThanOrEqual(4)
  })

  it('folders create/delete --json round-trip; system delete keeps the FORBIDDEN passthrough', async () => {
    const created = jsonOf(await runCli(['folders', 'create', 'Triaged', '--json']), Folder) as { id: string; name: string }
    expect(created.name).toBe('Triaged')
    const listed = jsonOf(await runCli(['folders', 'list', '--json']), folderArray) as { name: string }[]
    expect(listed.some(f => f.name === 'Triaged')).toBe(true)
    const del = jsonOf(await runCli(['folders', 'delete', 'Triaged', '--json'])) as Record<string, unknown>
    expect(del).toMatchObject({ deleted: created.id, name: 'Triaged' })

    const sys = await runCli(['folders', 'delete', 'Inbox', '--json'])
    expect(sys.code).toBe(1)
    expect(sys.stderr).toContain('FORBIDDEN')
    expect(sys.stdout).toBe('')
  })

  it('move by folder NAME --json updates MessageDetail and persists server-side', async () => {
    const moved = jsonOf(await runCli(['move', 'lv_msg_5', 'Work', '--json']), MessageDetail) as z.infer<typeof MessageDetail>
    expect(moved.folderIds).toContain('lv_folder_work')

    // server-side reflection: the stored detail now carries the folder
    const detail = jsonOf(await runCli(['messages', 'get', 'lv_msg_5', '--json']), MessageDetail) as z.infer<typeof MessageDetail>
    expect(detail.folderIds).toContain('lv_folder_work')

    // and the --folder filter (subcommand flag — also a BUG-A probe) finds it
    const page = jsonOf(await runCli(['messages', 'list', '--json', '--folder', 'Work']), ListResult) as z.infer<typeof ListResult>
    expect(page.items.some(m => m.id === 'lv_msg_5')).toBe(true)
  })

  it('move by folder ID --json is idempotent', async () => {
    const moved = jsonOf(await runCli(['move', 'lv_msg_5', 'lv_folder_work', '--json']), MessageDetail) as z.infer<typeof MessageDetail>
    expect(moved.folderIds.filter(f => f === 'lv_folder_work')).toHaveLength(1)
  })
})

describe('subcommand flags actually take effect (BUG-A shadowing)', () => {
  it('messages list --json emits JSON (was TSV at default limit, exit 0)', async () => {
    jsonOf(await runCli(['messages', 'list', '--json']), ListResult)
  })

  it('messages list --limit 2 respects the limit on the subcommand', async () => {
    const page = jsonOf(await runCli(['messages', 'list', '--json', '--limit', '2']), ListResult) as z.infer<typeof ListResult>
    expect(page.items).toHaveLength(2)
    expect(page.total).toBe(6)
    expect(page.nextCursor).toBeTruthy()
  })

  it('messages list --cursor walks the next page', async () => {
    const page = jsonOf(await runCli(['messages', 'list', '--json', '--limit', '2', '--cursor', 'off:2']), ListResult) as z.infer<typeof ListResult>
    expect(page.items.map(m => m.id)).toEqual(['lv_msg_3', 'lv_msg_4'])
  })

  it('messages list --q filters and -q silences the status line', async () => {
    const noisy = await runCli(['messages', 'list', '--limit', '3'])
    expect(noisy.stderr).toMatch(/message\(s\)/) // status line exists without -q
    const page = jsonOf(await runCli(['messages', 'list', '--json', '--q', 'shadow', '-q']), ListResult) as z.infer<typeof ListResult>
    expect(page.total).toBe(3)
    expect(page.items.every(m => /shadow/i.test(`${m.subject} ${m.from} ${m.snippet}`))).toBe(true)
  })

  it('messages get --json parses MessageDetail', async () => {
    jsonOf(await runCli(['messages', 'get', 'lv_msg_1', '--json']), MessageDetail)
  })

  it('tokens list/create/delete --json all emit parseable JSON', async () => {
    jsonOf(await runCli(['tokens', 'list', '--json']))
    const created = jsonOf(await runCli(['tokens', 'create', 'ci-label', '--json'])) as { id: string }
    expect(typeof created.id).toBe('string')
    const del = jsonOf(await runCli(['tokens', 'delete', created.id, '--json'])) as Record<string, unknown>
    expect(del).toEqual({ deleted: created.id })
  })

  it('bare-parent aliases still emit JSON: tokens, auth status, search, wait, read, folders', async () => {
    jsonOf(await runCli(['tokens', '--json']))
    jsonOf(await runCli(['auth', 'status', '--json']))
    jsonOf(await runCli(['search', 'shadow', '--json']), ListResult)
    jsonOf(await runCli(['wait', '--json', '--timeout', '0']), MessageSummary)
    jsonOf(await runCli(['read', 'lv_msg_1', '--json']), MessageDetail)
    jsonOf(await runCli(['folders', '--json']), folderArray)
  })

  it('messages delete / top-level delete --json emit {deleted} and take effect', async () => {
    const a = jsonOf(await runCli(['messages', 'delete', 'lv_msg_2', '--json'])) as Record<string, unknown>
    expect(a).toEqual({ deleted: 'lv_msg_2' })
    const b = jsonOf(await runCli(['delete', 'lv_msg_3', '--json'])) as Record<string, unknown>
    expect(b).toEqual({ deleted: 'lv_msg_3' })
    const gone = await runCli(['messages', 'get', 'lv_msg_2', '--json'])
    expect(gone.code).toBe(1)
    expect(gone.stderr).toContain('NOT_FOUND')
  })
})

describe('over-long string args are usage errors, not ZodError dumps (BUG-C)', () => {
  const long = 'x'.repeat(301)

  it('messages list --q <301 chars> exits 2 with a clean cap message', async () => {
    const r = await runCli(['messages', 'list', '--q', long])
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('--q expects at most 300 characters, got 301')
    expect(r.stderr).not.toContain('ZodError')
    expect(r.stderr).not.toMatch(/"code"\s*:\s*"too_big"/)
    expect(r.stdout).toBe('')
  })

  it('bare `messages --q <301>` also exits 2', async () => {
    const r = await runCli(['messages', '--q', long])
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('at most 300 characters')
  })

  it('wait --q <301> exits 2 before any polling', async () => {
    const r = await runCli(['wait', '--q', long, '--timeout', '0'])
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('at most 300 characters')
  })

  it('server-side rejections stay passthrough: search <301> exits 1 with the VALIDATION envelope', async () => {
    const r = await runCli(['search', long, '--json'])
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('VALIDATION')
    expect(r.stdout).toBe('')
  })
})
