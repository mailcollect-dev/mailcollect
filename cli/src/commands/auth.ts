// `auth status` identity passthrough. Split verbatim out of commands.ts.
import type { Command } from 'commander'
import { emitJson, printRecord } from '../output.js'
import { clientFor, type Opts } from './common.js'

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
