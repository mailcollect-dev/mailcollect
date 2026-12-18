// `messages` (list/get/raw/delete + list alias) and `search`. Split verbatim
// out of commands.ts — no behavior change.
import type { Command } from 'commander'
import { ListResult, MessageDetail } from '@mailcollect/shared'
import type { Query } from '../client.js'
import {
  emitJson, printDetail, printSummaries, status,
} from '../output.js'
import {
  clientFor, listQuery, numOpt, parseListQuery, withFilterOptions, type Opts,
} from './common.js'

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

export async function deleteMessage(id: string, opts: Opts, cmd: Command): Promise<void> {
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
