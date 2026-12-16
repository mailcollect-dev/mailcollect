// Command registrations. Every command resolves the global connection options
// (--base-url/--url/--token + MAILCOLLECT_* env), supports --json where it
// makes sense and maps failures onto the exit-code contract via CliError.
import { writeFileSync } from 'node:fs'
import type { Command } from 'commander'
import { ListQuery, ListResult, MessageDetail } from '@mailcollect/shared'
import { Client, FolderItem, normalizeBaseUrl, type Query } from './client.js'
import { ApiError, CliError, EXIT } from './exit.js'
import {
  emitJson, folderLine, printDetail, printRecord, printSummaries, status, summaryLine,
} from './output.js'

// Boolean flags are declared as named keys, so opts['quiet'] & friends type
// as `boolean | undefined` instead of the index-signature union.
type Opts = {
  json?: boolean
  quiet?: boolean
  unread?: boolean
  debug?: boolean
  [key: string]: string | boolean | number | undefined
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export function clientFor(cmd: Command): Client {
  const g = cmd.optsWithGlobals() as Opts
  const raw = g['baseUrl'] ?? g['url'] ?? process.env.MAILCOLLECT_BASE_URL ?? process.env.MAILCOLLECT_URL
  if (!raw) {
    throw new CliError(
      EXIT.USAGE,
      'No server configured: set MAILCOLLECT_URL (or MAILCOLLECT_BASE_URL), or pass --base-url',
    )
  }
  const token = g['token'] ?? process.env.MAILCOLLECT_TOKEN
  return new Client(normalizeBaseUrl(String(raw)), token ? String(token) : undefined)
}

function numOpt(opts: Opts, name: string, dflt: number, ok: (v: number) => boolean): number {
  const raw = opts[name]
  if (raw === undefined) return dflt
  const v = Number(raw)
  if (!Number.isFinite(v) || !ok(v)) {
    throw new CliError(EXIT.USAGE, `--${name} expects a valid number, got '${String(raw)}'`)
  }
  return v
}

// ListQuery.query caps at 300 chars (shared contract). Validate string caps
// client-side exactly like numOpt so oversized args are a usage error (exit 2)
// instead of a raw ZodError dump at exit 5. Values only the SERVER rejects
// (e.g. `search <term>`) keep the ApiError passthrough (exit 1 + envelope code).
const MAX_QUERY_CHARS = 300

function strOpt(opts: Opts, name: string, maxChars: number): string | undefined {
  const raw = opts[name]
  if (raw === undefined) return undefined
  if (String(raw).length > maxChars) {
    throw new CliError(EXIT.USAGE, `--${name} expects at most ${maxChars} characters, got ${String(raw).length}`)
  }
  return String(raw)
}

/** Shared filter flags for messages/wait (notes: wait accepts the same filters). */
function withFilterOptions(cmd: Command): Command {
  return cmd
    .option('--folder <name>', 'restrict to a folder (name or id)')
    .option('--q <text>', 'text match on subject/from/snippet')
    .option('--unread', 'only unread messages')
    .option('--from <address>', 'sender contains')
    .option('--to <address>', 'recipient contains')
    .option('--subject <text>', 'subject contains')
}

function listQuery(opts: Opts): Query {
  return {
    query: strOpt(opts, 'q', MAX_QUERY_CHARS),
    folder: opts['folder'],
    read: opts['unread'] ? 'unread' : undefined,
    from: opts['from'],
    to: opts['to'],
    subject: opts['subject'],
  }
}

/** Client-side ListQuery gate: a violated shared cap is usage (exit 2),
 * never a raw ZodError leaking to the unexpected-error funnel (exit 5). */
function parseListQuery(query: Query): void {
  const parsed = ListQuery.safeParse(Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== ''),
  ))
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const where = issue && issue.path.length ? issue.path.join('.') : 'filter'
    throw new CliError(EXIT.USAGE, `Invalid list filter (${where}): ${issue?.message ?? 'failed shared ListQuery validation'}`)
  }
}

async function listMessages(opts: Opts, cmd: Command): Promise<void> {
  const client = clientFor(cmd)
  const query: Query = { ...listQuery(opts) }
  const limit = numOpt(opts, 'limit', 50, v => Number.isInteger(v) && v >= 1 && v <= 200)
  query.limit = limit
  if (opts['cursor'] !== undefined) query.cursor = opts['cursor']
  // ListQuery keeps the shared query contract honest client-side too.
  parseListQuery(query)
  const result = await client.get('/messages', ListResult, query)
  if (opts['json']) emitJson(result)
  else printSummaries(result.items, result.total, opts['quiet'])
}

async function getMessage(id: string, opts: Opts, cmd: Command): Promise<void> {
  const client = clientFor(cmd)
  const detail = await client.get(`/messages/${encodeURIComponent(id)}`, MessageDetail)
  if (opts['json']) emitJson(detail)
  else printDetail(detail)
}

async function rawMessage(id: string, _opts: Opts, cmd: Command): Promise<void> {
  const client = clientFor(cmd)
  const bytes = await client.getBytes(`/messages/${encodeURIComponent(id)}/raw`)
  process.stdout.write(bytes)
}

async function deleteMessage(id: string, opts: Opts, cmd: Command): Promise<void> {
  const client = clientFor(cmd)
  await client.deleteVoid(`/messages/${encodeURIComponent(id)}`)
  if (opts['json']) emitJson({ deleted: id })
  else status(opts['quiet'], `deleted ${id}`)
}

export function registerMessages(program: Command): void {
  const messages = program
    .command('messages')
    .description('list messages (default) — or get/raw/delete one')
  withFilterOptions(messages)
  messages
    .option('--limit <n>', 'max results (1-200)', '50')
    .option('--cursor <cursor>', 'pagination cursor from a previous page')
    .option('--json', 'machine-readable JSON (ListResult)')
    .option('-q, --quiet', 'suppress status lines')
    .action(async (_opts: Opts, cmd: Command) => listMessages(cmd.optsWithGlobals(), cmd))

  const listSub = messages
    .command('list')
    .description('list messages (same as bare `messages`)')
  withFilterOptions(listSub)
  listSub
    .option('--limit <n>', 'max results (1-200)', '50')
    .option('--cursor <cursor>', 'pagination cursor')
    .option('--json', 'machine-readable JSON (ListResult)')
    .option('-q, --quiet', 'suppress status lines')
    .action(async (_opts: Opts, cmd: Command) => listMessages(cmd.optsWithGlobals(), cmd))

  messages
    .command('get <id>')
    .description('print one message (alias: `read <id>`)')
    .option('--json', 'machine-readable JSON (MessageDetail)')
    .action(async (id: string, _opts: Opts, cmd: Command) => getMessage(id, cmd.optsWithGlobals(), cmd))

  messages
    .command('raw <id>')
    .description('write raw MIME source to stdout')
    .action(async (id: string, _opts: Opts, cmd: Command) => rawMessage(id, {}, cmd))

  messages
    .command('delete <id>')
    .description('soft-delete a message for this user')
    .option('--json', 'machine-readable JSON')
    .option('-q, --quiet', 'suppress confirmation')
    .action(async (id: string, _opts: Opts, cmd: Command) => deleteMessage(id, cmd.optsWithGlobals(), cmd))

  program
    .command('read <id>')
    .description('print one message (alias of `messages get`)')
    .option('--json', 'machine-readable JSON (MessageDetail)')
    .action(async (id: string, _opts: Opts, cmd: Command) => getMessage(id, cmd.optsWithGlobals(), cmd))
}

export function registerSearch(program: Command): void {
  program
    .command('search <query>')
    .description('full-text search visible messages')
    .option('--limit <n>', 'max results (1-200)', '50')
    .option('--json', 'machine-readable JSON (ListResult)')
    .option('-q, --quiet', 'suppress status lines')
    .action(async (query: string, _opts: Opts, cmd: Command) => {
      const opts = cmd.optsWithGlobals() as Opts
      const client = clientFor(cmd)
      const limit = numOpt(opts, 'limit', 50, v => Number.isInteger(v) && v >= 1 && v <= 200)
      const result = await client.get('/search', ListResult, { q: query, limit })
      if (opts['json']) emitJson(result)
      else printSummaries(result.items, result.total, opts['quiet'])
    })
}

async function listFolders(opts: Opts, cmd: Command): Promise<void> {
  const client = clientFor(cmd)
  const folders = await client.listFolders()
  if (opts['json']) emitJson(folders)
  else for (const f of folders) process.stdout.write(folderLine(f) + '\n')
}

export function registerFolders(program: Command): void {
  const folders = program
    .command('folders')
    .description('list folders (default) — or create/delete one')
    .option('--json', 'machine-readable JSON (Folder[] with per-folder count)')
    .action(async (_opts: Opts, cmd: Command) => listFolders(cmd.optsWithGlobals() as Opts, cmd))

  folders
    .command('list')
    .description('list folders (same as bare `folders`)')
    .option('--json', 'machine-readable JSON (Folder[] with per-folder count)')
    .action(async (_opts: Opts, cmd: Command) => listFolders(cmd.optsWithGlobals() as Opts, cmd))

  folders
    .command('create <name>')
    .description('create a user folder')
    .option('--json', 'machine-readable JSON (Folder)')
    .action(async (name: string, _opts: Opts, cmd: Command) => {
      const opts = cmd.optsWithGlobals() as Opts
      const client = clientFor(cmd)
      const created = await client.postJson('/folders', { name })
      const folder = Client.parseWith(FolderItem, created, 'POST /folders')
      if (opts['json']) emitJson(folder)
      else process.stdout.write(folderLine(folder) + '\n')
    })

  folders
    .command('delete <idOrName>')
    .description('delete a folder by id or name (system folders are rejected)')
    .option('--json', 'machine-readable JSON')
    .option('-q, --quiet', 'suppress confirmation')
    .action(async (idOrName: string, _opts: Opts, cmd: Command) => {
      const opts = cmd.optsWithGlobals() as Opts
      const client = clientFor(cmd)
      const folder = await resolveFolder(client, idOrName)
      await client.deleteVoid(`/folders/${encodeURIComponent(folder.id)}`)
      if (opts['json']) emitJson({ deleted: folder.id, name: folder.name })
      else status(opts['quiet'], `deleted folder ${folder.id} (${folder.name})`)
    })
}

async function firstMatch(client: Client, query: Query) {
  const page = await client.get('/messages', ListResult, { ...query, limit: 1 })
  return page.items[0]
}

/** Folder lookup by id or case-insensitive name (shared by move / folder delete). */
async function resolveFolder(client: Client, idOrName: string): Promise<FolderItem> {
  const folders = await client.listFolders()
  const needle = idOrName.toLowerCase()
  const folder = folders.find(f => f.id === idOrName || f.name.toLowerCase() === needle)
  if (!folder) throw new ApiError('NOT_FOUND', `No folder matching '${idOrName}'`, 404)
  return folder
}

export function registerWait(program: Command): void {
  const wait = program
    .command('wait')
    .description('backlog-first: print the first matching stored message, else poll until one arrives')
  withFilterOptions(wait)
  wait
    .option('--timeout <seconds>', 'give up after N seconds', '30')
    .option('--poll <ms>', 'poll interval in milliseconds', '500')
    .option('--json', 'machine-readable JSON (MessageSummary, or {"timedOut":true})')
    .option('-q, --quiet', 'suppress status lines')
    .action(async (_opts: Opts, cmd: Command) => {
      const opts = cmd.optsWithGlobals() as Opts
      const client = clientFor(cmd)
      const timeoutSec = numOpt(opts, 'timeout', 30, v => v >= 0)
      const pollMs = numOpt(opts, 'poll', 500, v => v >= 50)
      const query = listQuery(opts)

      // BACKLOG-FIRST (spec-locked): existing matches answer immediately.
      let hit = await firstMatch(client, query)
      if (!hit && timeoutSec > 0) {
        let interrupted = false
        const onSignal = () => { interrupted = true }
        process.on('SIGINT', onSignal)
        process.on('SIGBREAK', onSignal)
        const deadline = Date.now() + timeoutSec * 1000
        while (!hit && !interrupted && Date.now() < deadline) {
          await sleep(Math.min(pollMs, Math.max(0, deadline - Date.now())))
          hit = await firstMatch(client, query)
        }
        process.off('SIGINT', onSignal)
        process.off('SIGBREAK', onSignal)
        if (interrupted) {
          status(opts['quiet'], 'wait: interrupted')
          process.exit(EXIT.SIGINT)
        }
      }
      if (!hit) {
        if (opts['json']) emitJson({ timedOut: true })
        status(opts['quiet'], `wait: no matching message within ${timeoutSec}s`)
        process.exitCode = EXIT.WAIT_TIMEOUT
        return
      }
      if (opts['json']) {
        emitJson(hit)
      } else {
        // Notes: wait "exits with the message content on stdout" — human mode
        // prints the full message, not just the summary line.
        const detail = await client.get(`/messages/${encodeURIComponent(hit.id)}`, MessageDetail)
        printDetail(detail)
      }
    })
}

/**
 * §3 commands: top-level `delete`, `move <id> <folder>`, `export <id> -o file`,
 * `watch` (continuous stream of new messages).
 */
export function registerMessageActions(program: Command): void {
  program
    .command('delete <id>')
    .description('soft-delete a message for this user (alias of `messages delete`)')
    .option('--json', 'machine-readable JSON')
    .option('-q, --quiet', 'suppress confirmation')
    .action(async (id: string, _opts: Opts, cmd: Command) => deleteMessage(id, cmd.optsWithGlobals() as Opts, cmd))

  program
    .command('move <id> <folder>')
    .description('add a message to a folder (folder by name or id; labels are additive)')
    .option('--json', 'machine-readable JSON (updated MessageDetail)')
    .option('-q, --quiet', 'suppress confirmation')
    .action(async (id: string, folderName: string, _opts: Opts, cmd: Command) => {
      const opts = cmd.optsWithGlobals() as Opts
      const client = clientFor(cmd)
      const folder = await resolveFolder(client, folderName)
      const detail = await client.get(`/messages/${encodeURIComponent(id)}`, MessageDetail)
      let updated = detail
      if (!detail.folderIds.includes(folder.id)) {
        // The real backend answers PATCH /messages/:id/state with
        // {messageId, state}, NOT a MessageDetail — never trust the PATCH
        // body's shape; re-read the (contract-validated) detail so --json
        // output is the updated MessageDetail on every server.
        await client.patchJson(
          `/messages/${encodeURIComponent(id)}/state`,
          { folderIds: [...detail.folderIds, folder.id] },
        )
        updated = await client.get(`/messages/${encodeURIComponent(id)}`, MessageDetail)
      }
      if (opts['json']) emitJson(updated)
      else status(opts['quiet'], `moved ${id} to ${folder.name}`)
    })

  program
    .command('export <id>')
    .description('write the raw MIME source of a message (stdout when -o is omitted)')
    .option('-o, --output <file>', 'write to this .eml file instead of stdout')
    .option('-q, --quiet', 'suppress status lines')
    .action(async (id: string, _opts: Opts, cmd: Command) => {
      const opts = cmd.optsWithGlobals() as Opts
      const client = clientFor(cmd)
      const bytes = await client.getBytes(`/messages/${encodeURIComponent(id)}/raw`)
      const out = opts['output']
      if (typeof out === 'string' && out !== '') {
        writeFileSync(out, bytes)
        status(opts['quiet'], `wrote ${bytes.length} bytes to ${out}`)
      } else {
        process.stdout.write(bytes)
      }
    })

  const watch = program
    .command('watch')
    .description('stream NEW matching messages to stdout as they arrive (Ctrl-C to stop)')
  withFilterOptions(watch)
  watch
    .option('--interval <ms>', 'poll interval in milliseconds', '500')
    .option('--json', 'machine-readable JSON (one MessageSummary per line)')
    .option('-q, --quiet', 'suppress status lines')
    .action(async (_opts: Opts, cmd: Command) => {
      const opts = cmd.optsWithGlobals() as Opts
      const client = clientFor(cmd)
      const intervalMs = numOpt(opts, 'interval', 500, v => v >= 100)
      const query = listQuery(opts)
      const seen = new Set<string>()
      let stopping = false
      const stop = () => { stopping = true }
      process.on('SIGINT', stop)
      process.on('SIGBREAK', stop)
      status(opts['quiet'], 'watch: streaming new messages (Ctrl-C to stop)')
      let primed = false
      while (!stopping) {
        const page = await client.get('/messages', ListResult, { ...query, limit: 200 })
        // The backlog is the baseline: only ids first seen after priming stream out.
        const fresh = primed ? page.items.filter(s => !seen.has(s.id)).reverse() : []
        for (const s of page.items) seen.add(s.id)
        for (const s of fresh) {
          if (opts['json']) emitJson(s)
          else process.stdout.write(summaryLine(s) + '\n')
        }
        primed = true
        const until = Date.now() + intervalMs
        while (!stopping && Date.now() < until) {
          await sleep(Math.min(100, Math.max(1, until - Date.now())))
        }
      }
      process.exit(EXIT.SIGINT)
    })
}

export function registerAuth(program: Command): void {
  const auth = program.command('auth').description('authentication helpers')
  auth
    .command('status')
    .description('show the identity behind the current token (GET /auth/me)')
    .option('--json', 'machine-readable JSON (server passthrough)')
    .action(async (_opts: Opts, cmd: Command) => {
      const opts = cmd.optsWithGlobals() as Opts
      const client = clientFor(cmd)
      const me = await client.getRawJson('/auth/me')
      if (opts['json']) emitJson(me)
      else printRecord(me)
    })
}

export function registerTokens(program: Command): void {
  const tokens = program
    .command('tokens')
    .description('API token management (admin convenience passthrough)')
    .option('--json', 'machine-readable JSON (server passthrough)')
    .action(async (_opts: Opts, cmd: Command) => {
      const opts = cmd.optsWithGlobals() as Opts
      const client = clientFor(cmd)
      const list = await client.getRawJson('/auth/tokens')
      if (opts['json']) emitJson(list)
      else printRecord(list)
    })

  tokens
    .command('list')
    .description('list tokens (same as bare `tokens`)')
    .option('--json', 'machine-readable JSON')
    .action(async (_opts: Opts, cmd: Command) => {
      const opts = cmd.optsWithGlobals() as Opts
      const client = clientFor(cmd)
      const list = await client.getRawJson('/auth/tokens')
      if (opts['json']) emitJson(list)
      else printRecord(list)
    })

  tokens
    .command('create [label]')
    .description('create an API token (plaintext is shown once)')
    .option('--scopes <scope>', "'user' or 'admin'", 'user')
    .option('--expires <isoDateTime>', 'expiry timestamp (omit for no expiry)')
    .option('--json', 'machine-readable JSON')
    .action(async (label: string | undefined, _opts: Opts, cmd: Command) => {
      const opts = cmd.optsWithGlobals() as Opts
      const scopes = opts['scopes']
      if (scopes !== 'user' && scopes !== 'admin') {
        throw new CliError(EXIT.USAGE, `--scopes must be 'user' or 'admin', got '${String(scopes)}'`)
      }
      const client = clientFor(cmd)
      const body: Record<string, unknown> = { scopes }
      if (label !== undefined) body.label = label
      if (opts['expires'] !== undefined) body.expiresAt = opts['expires']
      const created = await client.postJson('/auth/tokens', body)
      if (opts['json']) emitJson(created)
      else printRecord(created)
    })

  tokens
    .command('delete <id>')
    .description('revoke a token by id')
    .option('--json', 'machine-readable JSON')
    .option('-q, --quiet', 'suppress confirmation')
    .action(async (id: string, _opts: Opts, cmd: Command) => {
      const opts = cmd.optsWithGlobals() as Opts
      const client = clientFor(cmd)
      await client.deleteVoid(`/auth/tokens/${encodeURIComponent(id)}`)
      if (opts['json']) emitJson({ deleted: id })
      else status(opts['quiet'], `deleted token ${id}`)
    })
}

