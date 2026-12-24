// §3 commands: top-level `delete`, `move <id> <folder>`, `export <id> -o file`,
// `watch` (continuous stream of new messages). Split verbatim out of commands.ts.
import { writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import type { Command } from 'commander'
import { ListResult, MessageDetail } from '@mailcollect/shared'
import { EXIT } from '../exit.js'
import { emitJson, status, summaryLine } from '../output.js'
import {
  clientFor, listQuery, numOpt, resolveFolder, sleep, withFilterOptions, type Opts,
} from './common.js'
import { deleteMessage } from './messages.js'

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
    .command('open <id>')
    .description('open a message in the web UI (prints the URL; launches the browser unless --no-open)')
    .option('--no-open', 'print the URL only, do not launch a browser')
    .option('--json', 'machine-readable JSON { id, url }')
    .action(async (id: string, opts: { open?: boolean; json?: boolean }, cmd: Command) => {
      const globals = cmd.optsWithGlobals() as Opts
      const client = clientFor(cmd)
      // Validates the id + visibility against the API before opening anything.
      const detail = await client.get(`/messages/${encodeURIComponent(id)}`, MessageDetail)
      const uiBase = client.baseUrl.replace(/\/api\/v\d+$/, '')
      const url = `${uiBase}/messages/${encodeURIComponent(detail.id)}`
      if (opts.json ?? globals['json']) emitJson({ id: detail.id, url })
      else process.stdout.write(`${url}\n`)
      if (opts.open !== false) launchBrowser(url)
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

/** Best-effort default-browser launch (never throws; failures leave the URL printed). */
function launchBrowser(url: string): void {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open'
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url]
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true })
    child.on('error', () => { /* headless: URL was already printed */ })
    child.unref()
  } catch {
    /* ignore */
  }
}
