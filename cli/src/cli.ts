// Program assembly: global connection options + command registrations.
import { Command } from 'commander'
import {
  registerAuth, registerCreateAdmin, registerFolders, registerMessageActions, registerMessages,
  registerSearch, registerTokens, registerWait,
} from './commands/index.js'
import { CLI_VERSION } from './exit.js'

export function buildProgram(): Command {
  const program = new Command()
  program
    .name('mailcollect')
    .description('MailCollect CLI — inspect a mail-catch instance from scripts and CI')
    .version(CLI_VERSION, '--version', 'print the CLI version')
    .option('--base-url <url>', 'API base URL (env: MAILCOLLECT_BASE_URL, MAILCOLLECT_URL)')
    .option('--url <url>', 'alias of --base-url (notes spelling)')
    .option('--token <token>', 'Bearer API token mc_* (env: MAILCOLLECT_TOKEN)')
    .option('--namespace <slug>', 'namespace to operate in (env: MAILCOLLECT_NAMESPACE; default: default)')
    .option('--debug', 'show stack traces on unexpected errors')

  registerMessages(program)
  registerMessageActions(program)
  registerSearch(program)
  registerFolders(program)
  registerWait(program)
  registerAuth(program)
  registerCreateAdmin(program)
  registerTokens(program)
  return program
}
