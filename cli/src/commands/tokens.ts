// `tokens` API-token management. Split out of commands.ts; the --scopes gate
// now validates against shared's TokenScope contract instead of a re-spelled
// literal union (same usage message, same exit 2).
import type { Command } from 'commander'
import { TokenScope } from '@mailcollect/shared'
import { CliError, EXIT } from '../exit.js'
import { emitJson, printRecord, status } from '../output.js'
import { clientFor, type Opts } from './common.js'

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
      if (!TokenScope.safeParse(scopes).success) {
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
