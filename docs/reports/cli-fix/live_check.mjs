// LIVE spot-check driver: real backend (HTTP 18087, zero-config anonymous
// seed rule) + real CLI. Verifies exit codes, --json parseability, flag
// effects, and that `move` lands SERVER-SIDE (raw API read, not via CLI).
// Usage: node docs/reports/cli-fix/live_check.mjs
import { execFile } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const CLI_MAIN = path.join(ROOT, 'cli', 'src', 'main.ts')
const BASE = 'http://127.0.0.1:18087'

const run = (args) => new Promise((resolve) => {
  execFile(process.execPath, ['--import', 'tsx', CLI_MAIN, '--base-url', BASE, ...args],
    { cwd: path.join(ROOT, 'cli') },
    (err, stdout, stderr) => resolve({
      code: err === null ? 0 : (err.code ?? 1), stdout, stderr,
    }))
})

let failures = 0
const check = (name, cond, extra = '') => {
  const ok = cond === true
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`)
}
const json = (s) => { try { return JSON.parse(s) } catch { return undefined } }
const api = async (p) => (await fetch(BASE + '/api/v1' + p)).json()

// 1. folders list — envelope server, exit 0, parseable
let r = await run(['folders', 'list', '--json'])
let folders = json(r.stdout)
check('folders list --json exit 0 + JSON array', r.code === 0 && Array.isArray(folders),
  `exit=${r.code} items=${Array.isArray(folders) ? folders.length : 'n/a'} stderr=${r.stderr.trim()}`)
check('folders carry per-folder count from server', Array.isArray(folders) && folders.every(f => typeof f.count === 'number'))

// 2. folders create
r = await run(['folders', 'create', 'LiveCheck', '--json'])
const folder = json(r.stdout)
check('folders create LiveCheck --json exit 0 + Folder', r.code === 0 && folder?.name === 'LiveCheck', `exit=${r.code}`)
const folderId = folder?.id

// 3. messages list --json --limit 2 (flag respected on subcommand)
r = await run(['messages', 'list', '--json', '--limit', '2'])
const page = json(r.stdout)
check('messages list --json --limit 2 -> 2 items', r.code === 0 && Array.isArray(page?.items) && page.items.length === 2,
  `exit=${r.code} items=${page?.items?.length} total=${page?.total}`)
const msgId = page?.items?.[0]?.id

// 4. --q filter takes effect
r = await run(['messages', 'list', '--json', '--q', 'liveseed'])
const filtered = json(r.stdout)
check('messages list --q liveseed filters', r.code === 0 && filtered?.total >= 5 &&
  filtered.items.every(m => /liveseed/i.test(m.subject)), `exit=${r.code} total=${filtered?.total}`)

// 5. move by folder name, then verify SERVER-SIDE via raw API (no CLI)
r = await run(['move', msgId, 'LiveCheck', '--json'])
const moved = json(r.stdout)
check('move <id> LiveCheck --json exit 0 + folderIds', r.code === 0 && Array.isArray(moved?.folderIds) && moved.folderIds.includes(folderId), `exit=${r.code} stderr=${r.stderr.trim()}`)
const serverSide = await api(`/messages/${encodeURIComponent(msgId)}`)
check('move reflected SERVER-SIDE (raw GET /messages/:id)', Array.isArray(serverSide?.folderIds) && serverSide.folderIds.includes(folderId),
  `server folderIds=${JSON.stringify(serverSide?.folderIds)}`)
// folder count moved too (server-side envelope)
const foldersAfter = (await api('/folders')).items.find(f => f.id === folderId)
check('server folder count reflects the moved message', (foldersAfter?.count ?? 0) >= 1, `count=${foldersAfter?.count}`)

// 6. search <term> -q --json
r = await run(['search', 'liveseed', '-q', '--json'])
const sr = json(r.stdout)
check('search liveseed -q --json exit 0 + ListResult', r.code === 0 && Array.isArray(sr?.items) && sr.total >= 5, `exit=${r.code} total=${sr?.total}`)

// 7. auth status --json (anonymous zero-config viewer)
r = await run(['auth', 'status', '--json'])
check('auth status --json exit 0 + parseable', r.code === 0 && json(r.stdout) !== undefined, `exit=${r.code}`)

// 8. BUG-C live: over-long --q -> exit 2 clean, not exit 5 ZodError
r = await run(['messages', 'list', '--q', 'x'.repeat(301)])
check('messages list --q <301> exit 2 clean', r.code === 2 && !r.stderr.includes('ZodError') && r.stderr.includes('at most 300 characters'),
  `exit=${r.code} stderr=${r.stderr.trim().slice(0, 120)}`)

// 9. folders delete (cleanup, machine-readable)
r = await run(['folders', 'delete', 'LiveCheck', '--json'])
const del = json(r.stdout)
check('folders delete LiveCheck --json exit 0 + {deleted}', r.code === 0 && del?.deleted === folderId, `exit=${r.code} stdout=${r.stdout.trim()}`)

console.log(failures === 0 ? '\nLIVE CHECK: ALL PASS' : `\nLIVE CHECK: ${failures} FAILURE(S)`)
process.exit(failures === 0 ? 0 : 1)
