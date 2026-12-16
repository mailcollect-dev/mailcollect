#!/usr/bin/env -S npx tsx
// mailcollect entry point. Exit codes per exit.ts contract; unexpected errors
// print one stderr line (stack only with --debug) — never a bare stack trace.
import { CommanderError, type Command } from 'commander'
import { buildProgram } from './cli.js'
import { CliError, EXIT } from './exit.js'

const program = buildProgram()
if (process.argv.slice(2).length === 0) {
  program.outputHelp()
  process.exit(EXIT.USAGE)
}
const debug = process.argv.includes('--debug')

// Commander's built-in failure path exits 1, and --help/--version call
// process.exit(0) directly. exitOverride turns those into a throw we can
// remap so usage errors follow the contract (ARCHITECTURE §3: 2 = usage
// error). Commander has already written the error/help text to its stream.
// Note: exitOverride does NOT propagate to subcommands — apply it recursively
// so `messages --bogus` exits 2, not commander's default 1.
const throwOnExit = (err: CommanderError): never => { throw err }
const applyExitOverride = (cmd: Command): void => {
  cmd.exitOverride(throwOnExit)
  for (const sub of cmd.commands) applyExitOverride(sub)
}
applyExitOverride(program)

program.parseAsync(process.argv).catch((err: unknown) => {
  if (err instanceof CommanderError) {
    // --help / --version throw with exitCode 0 after having printed their output.
    process.exitCode = err.exitCode === 0 ? EXIT.OK : EXIT.USAGE
    return
  }
  if (err instanceof CliError) {
    process.stderr.write(`mailcollect: ${err.message}\n`)
    process.exitCode = err.exitCode
    return
  }
  process.stderr.write(`mailcollect: unexpected error: ${err instanceof Error ? err.message : String(err)}\n`)
  if (debug && err instanceof Error && err.stack) process.stderr.write(err.stack + '\n')
  process.exitCode = EXIT.UNEXPECTED
})
