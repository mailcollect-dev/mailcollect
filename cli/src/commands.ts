// Command registrations. Every command resolves the global connection options
// (--base-url/--url/--token + MAILCOLLECT_* env), supports --json where it
// makes sense and maps failures onto the exit-code contract via CliError.
import type { Command } from 'commander'
import { Folder, ListQuery, ListResult, MessageDetail, z } from '@mailcollect/shared'
import { Client, normalizeBaseUrl, type Query } from './client.js'
import { ApiError, CliError, EXIT } from './exit.js'
import {
  emitJson, folderLine, printDetail, printRecord, printSummaries, status, summaryLine,
} from './output.js'

type Opts = Record<string, string | boolean | undefined>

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
    query: opts['q'],
    folder: opts['folder'],
    read: opts['unread'] ? 'unread' : undefined,
    from: opts['from'],
    to: opts['to'],
    subject: opts['subject'],
  }
}

async function listMessages(opts: Opts, cmd: Command): Promise<void> {
  const client = clientFor(cmd)
  const query: Query = { ...listQuery(opts) }
  const limit = numOpt(opts, 'limit', 50, v => Number.isInteger(v) && v >= 1 && v <= 200)
  query.limit = limit
  if (opts['cursor'] !== undefined) query.cursor = opts['cursor']
  // ListQuery keeps the shared query contract honest client-side too.
  ListQuery.parse(Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== ''),
  ))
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
    .action(async (_opts: Opts, cmd: Command) => listMessages(cmd.opts(), cmd))

  const listSub = messages
    .command('list')
    .description('list messages (same as bare `messages`)')
  withFilterOptions(listSub)
  listSub
    .option('--limit <n>', 'max results (1-200)', '50')
    .option('--cursor <cursor>', 'pagination cursor')
    .option('--json', 'machine-readable JSON (ListResult)')
    .option('-q, --quiet', 'suppress status lines')
    .action(async (_opts: Opts, cmd: Command) => listMessages(cmd.opts(), cmd))

  messages
    .command('get <id>')
    .description('print one message (alias: `read <id>`)')
    .option('--json', 'machine-readable JSON (MessageDetail)')
    .action(async (id: string, _opts: Opts, cmd: Command) => getMessage(id, cmd.opts(), cmd))

  messages
    .command('raw <id>')
    .description('write raw MIME source to stdout')
    .action(async (id: string, _opts: Opts, cmd: Command) => rawMessage(id, {}, cmd))

  messages
    .command('delete <id>')
    .description('soft-delete a message for this user')
    .option('--json', 'machine-readable JSON')
    .option('-q, --quiet', 'suppress confirmation')
    .action(async (id: string, _opts: Opts, cmd: Command) => deleteMessage(id, cmd.opts(), cmd))

  program
    .command('read <id>')
    .description('print one message (alias of `messages get`)')
    .option('--json', 'machine-readable JSON (MessageDetail)')
    .action(async (id: string, _opts: Opts, cmd: Command) => getMessage(id, cmd.opts(), cmd))
}

export function registerSearch(program: Command): void {
  program
    .command('search <query>')
    .description('full-text search visible messages')
    .option('--limit <n>', 'max results (1-200)', '50')
    .option('--json', 'machine-readable JSON (ListResult)')
    .option('-q, --quiet', 'suppress status lines')
    .action(async (query: string, _opts: Opts, cmd: Command) => {
      const opts = cmd.opts() as Opts
      const client = clientFor(cmd)
      const limit = numOpt(opts, 'limit', 50, v => Number.isInteger(v) && v >= 1 && v <= 200)
      const result = await client.get('/search', ListResult, { q: query, limit })
      if (opts['json']) emitJson(result)
      else printSummaries(result.items, result.total, opts['quiet'])
    })
}

async function listFolders(opts: Opts, cmd: Command): Promise<void> {
  const client = clientFor(cmd)
  const folders = await client.get('/folders', z.array(Folder))
  if (opts['json']) emitJson(folders)
  else for (const f of folders) process.stdout.write(folderLine(f) + '\n')
}

export function registerFolders(program: Command): void {
  const folders = program
    .command('folders')
    .description('list folders (default) — or create/delete one')
    .option('--json', 'machine-readable JSON (Folder[])')
    .action(async (_opts: Opts, cmd: Command) => listFolders(cmd.opts(), cmd))

  folders
    .command('list')
    .description('list folders (same as bare `folders`)')
    .option('--json', 'machine-readable JSON (Folder[])')
    .action(async (_opts: Opts, cmd: Command) => listFolders(cmd.opts(), cmd))

  folders
    .command('create <name>')
    .description('create a user folder')
    .option('--json', 'machine-readable JSON (Folder)')
    .action(async (name: string, _opts: Opts, cmd: Command) => {
      const opts = cmd.opts() as Opts
      const client = clientFor(cmd)
      const created = await client.postJson('/folders', { name })
      const folder = Client.parseWith(Folder, created, 'POST /folders')
      if (opts['json']) emitJson(folder)
      else process.stdout.write(folderLine(folder) + '\n')
    })

  folders
    .command('delete <idOrName>')
    .description('delete a folder by id or name (system folders are rejected)')
    .option('--json', 'machine-readable JSON')
    .option('-q, --quiet', 'suppress confirmation')
    .action(async (idOrName: string, _opts: Opts, cmd: Command) => {
      const opts = cmd.opts() as Opts
      const client = clientFor(cmd)
      const folders = await client.get('/folders', z.array(Folder))
      const needle = idOrName.toLowerCase()
      const folder = folders.find(f => f.id === idOrName || f.name.toLowerCase() === needle)
      if (!folder) throw new ApiError('NOT_FOUND', `No folder matching '${idOrName}'`, 404)
      await client.deleteVoid(`/folders/${encodeURIComponent(folder.id)}`)
      if (opts['json']) emitJson({ deleted: folder.id, name: folder.name })
      else status(opts['quiet'], `deleted folder ${folder.id} (${folder.name})`)
    })
}

async function firstMatch(client: Client, query: Query) {
  const page = await client.get('/messages', ListResult, { ...query, limit: 1 })
  return page.items[0]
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
      const opts = cmd.opts() as Opts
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
      if (opts['json']) emitJson(hit)
      else process.stdout.write(summaryLine(hit) + '\n')
    })
}

export function registerAuth(program: Command): void {
  const auth = program.command('auth').description('authentication helpers')
  auth
    .command('status')
    .description('show the identity behind the current token (GET /auth/me)')
    .option('--json', 'machine-readable JSON (server passthrough)')
    .action(async (_opts: Opts, cmd: Command) => {
      const opts = cmd.opts() as Opts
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
      const opts = cmd.opts() as Opts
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
      const opts = cmd.opts() as Opts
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
      const opts = cmd.opts() as Opts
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
      const opts = cmd.opts() as Opts
      const client = clientFor(cmd)
      await client.deleteVoid(`/auth/tokens/${encodeURIComponent(id)}`)
      if (opts['json']) emitJson({ deleted: id })
      else status(opts['quiet'], `deleted token ${id}`)
    })
}

