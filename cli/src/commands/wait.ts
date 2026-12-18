// `wait` — backlog-first single-message poller. Split verbatim out of commands.ts.
import type { Command } from 'commander'
import { MessageDetail } from '@mailcollect/shared'
import { EXIT } from '../exit.js'
import { emitJson, printDetail, status } from '../output.js'
import { clientFor, firstMatch, listQuery, numOpt, sleep, withFilterOptions, type Opts } from './common.js'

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
