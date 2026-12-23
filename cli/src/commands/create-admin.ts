// `mailcollect create-admin` — PROJECT_NOTES (User Management #3): the
// create-admin CLI command must be available at any time regardless of
// existing users.
//
//   * no admin exists  -> POST /auth/create-admin (setup bootstrap, no auth)
//   * an admin exists  -> pass an admin-scope API token (--token /
//     MAILCOLLECT_TOKEN) and the command calls POST /admin/users with
//     role=admin, which adds another admin at any time.
//
// A 409 from the bootstrap path is surfaced with that exact instruction.
import type { Command } from 'commander'
import { emitJson, printRecord } from '../output.js'
import { ApiError, CliError, EXIT } from '../exit.js'
import { clientFor, type Opts } from './common.js'
import { readSecret } from '../secret.js'

interface CreateAdminOpts {
  email: string
  password?: string
  name?: string
  json?: boolean
}

export function registerCreateAdmin(program: Command): void {
  program
    .command('create-admin')
    .description('create an admin account (bootstraps when no admin exists, or adds one with an admin --token)')
    .requiredOption('--email <email>', 'admin email address')
    .option('--password <password>', 'password (min 8 chars; else MAILCOLLECT_ADMIN_PASSWORD, stdin or prompt)')
    .option('--name <name>', 'display name (default: Administrator)')
    .option('--json', 'machine-readable JSON output')
    .action(async (opts: CreateAdminOpts, cmd: Command) => {
      const globals = cmd.optsWithGlobals() as Opts
      const client = clientFor(cmd)
      const password = await readSecret(opts.password, 'MAILCOLLECT_ADMIN_PASSWORD')
      if (!password) {
        throw new CliError(
          EXIT.USAGE,
          'password required: pass --password, set MAILCOLLECT_ADMIN_PASSWORD, or pipe it on stdin',
        )
      }
      const payload = {
        email: opts.email,
        password,
        ...(opts.name ? { name: opts.name } : {}),
      }
      try {
        const created = client.token
          ? await client.postJson('/admin/users', { ...payload, role: 'admin' })
          : await client.postJson('/auth/create-admin', payload)
        if (opts.json ?? globals['json']) emitJson(created)
        else printRecord(created as Record<string, unknown>)
      } catch (err) {
        if (err instanceof ApiError && !client.token && err.httpStatus === 409) {
          throw new CliError(
            EXIT.API,
            `${err.message} — pass an admin API token via --token / MAILCOLLECT_TOKEN to add another admin`,
          )
        }
        throw err
      }
    })
}
