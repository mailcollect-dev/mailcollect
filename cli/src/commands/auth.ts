// `auth status` identity passthrough. Split verbatim out of commands.ts.
import type { Command } from 'commander'
import { emitJson, printRecord } from '../output.js'
import { CliError, EXIT } from '../exit.js'
import { clientFor, type Opts } from './common.js'
import { readSecret } from '../secret.js'

interface LoginOpts {
  email: string
  password?: string
  json?: boolean
}

export function registerAuth(program: Command): void {
  const auth = program.command('auth').description('authentication helpers')
  auth
    .command('login')
    .description('exchange email + password for an access token (POST /auth/login)')
    .requiredOption('--email <email>', 'account email')
    .option('--password <password>', 'password (else MAILCOLLECT_PASSWORD, stdin or prompt)')
    .option('--json', 'machine-readable JSON (server passthrough)')
    .action(async (opts: LoginOpts, cmd: Command) => {
      const globals = cmd.optsWithGlobals() as Opts
      const client = clientFor(cmd)
      const password = await readSecret(opts.password, 'MAILCOLLECT_PASSWORD')
      if (!password) {
        throw new CliError(
          EXIT.USAGE,
          'password required: pass --password, set MAILCOLLECT_PASSWORD, or pipe it on stdin',
        )
      }
      const res = await client.postJson('/auth/login', { email: opts.email, password })
      if (opts.json ?? globals['json']) {
        emitJson(res)
      } else {
        const r = res as { accessToken?: string; user?: { email?: string; role?: string } }
        printRecord({
          token: r.accessToken ?? '',
          email: r.user?.email ?? opts.email,
          role: r.user?.role ?? '',
        })
      }
    })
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
