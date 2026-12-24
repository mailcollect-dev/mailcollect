// Shared option parsing + lookup helpers for the cli command groups
// (split out of commands.ts, pure move — no behavior change). Every command
// group resolves the global connection options through clientFor and maps
// failures onto the exit-code contract via CliError.
import type { Command } from 'commander'
import { ListQuery, ListResult, MAX_QUERY_CHARS } from '@mailcollect/shared'
import { Client, FolderItem, normalizeBaseUrl, type Query } from '../client.js'
import { ApiError, CliError, EXIT } from '../exit.js'

// Boolean flags are declared as named keys, so opts['quiet'] & friends type
// as `boolean | undefined` instead of the index-signature union.
export type Opts = {
  json?: boolean
  quiet?: boolean
  unread?: boolean
  debug?: boolean
  [key: string]: string | boolean | number | undefined
}

export const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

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
  const ns = g['namespace'] ?? process.env.MAILCOLLECT_NAMESPACE
  const extraHeaders: Record<string, string> = {}
  if (ns && String(ns).trim() && String(ns).trim().toLowerCase() !== 'default') {
    extraHeaders['X-MailCollect-Namespace'] = String(ns).trim().toLowerCase()
  }
  return new Client(normalizeBaseUrl(String(raw)), token ? String(token) : undefined, extraHeaders)
}

export function numOpt(opts: Opts, name: string, dflt: number, ok: (v: number) => boolean): number {
  const raw = opts[name]
  if (raw === undefined) return dflt
  const v = Number(raw)
  if (!Number.isFinite(v) || !ok(v)) {
    throw new CliError(EXIT.USAGE, `--${name} expects a valid number, got '${String(raw)}'`)
  }
  return v
}

// ListQuery.query caps at MAX_QUERY_CHARS (shared contract — single source).
// Validate string caps client-side exactly like numOpt so oversized args are a
// usage error (exit 2) instead of a raw ZodError dump at exit 5. Values only
// the SERVER rejects (e.g. `search <term>`) keep the ApiError passthrough
// (exit 1 + envelope code).
export function strOpt(opts: Opts, name: string, maxChars: number): string | undefined {
  const raw = opts[name]
  if (raw === undefined) return undefined
  if (String(raw).length > maxChars) {
    throw new CliError(EXIT.USAGE, `--${name} expects at most ${maxChars} characters, got ${String(raw).length}`)
  }
  return String(raw)
}

/** Shared filter flags for messages/wait (notes: wait accepts the same filters). */
export function withFilterOptions(cmd: Command): Command {
  return cmd
    .option('--folder <name>', 'restrict to a folder (name or id)')
    .option('--q <text>', 'text match on subject/from/snippet')
    .option('--unread', 'only unread messages')
    .option('--from <address>', 'sender contains')
    .option('--to <address>', 'recipient contains')
    .option('--subject <text>', 'subject contains')
}

export function listQuery(opts: Opts): Query {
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
export function parseListQuery(query: Query): void {
  const parsed = ListQuery.safeParse(Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== ''),
  ))
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const where = issue && issue.path.length ? issue.path.join('.') : 'filter'
    throw new CliError(EXIT.USAGE, `Invalid list filter (${where}): ${issue?.message ?? 'failed shared ListQuery validation'}`)
  }
}

export async function firstMatch(client: Client, query: Query) {
  const page = await client.get('/messages', ListResult, { ...query, limit: 1 })
  return page.items[0]
}

/** Folder lookup by id or case-insensitive name (shared by move / folder delete). */
export async function resolveFolder(client: Client, idOrName: string): Promise<FolderItem> {
  const folders = await client.listFolders()
  const needle = idOrName.toLowerCase()
  const folder = folders.find(f => f.id === idOrName || f.name.toLowerCase() === needle)
  if (!folder) throw new ApiError('NOT_FOUND', `No folder matching '${idOrName}'`, 404)
  return folder
}
