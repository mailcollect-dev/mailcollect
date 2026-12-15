#!/usr/bin/env -S npx tsx
// mailcollect entry point. Exit codes per exit.ts contract; unexpected errors
// print one stderr line (stack only with --debug) — never a bare stack trace.
import { buildProgram } from './cli.js'
import { CliError, EXIT } from './exit.js'

const program = buildProgram()
if (process.argv.slice(2).length === 0) {
  program.outputHelp()
  process.exit(EXIT.USAGE)
}
const debug = process.argv.includes('--debug')

program.parseAsync(process.argv).catch((err: unknown) => {
  if (err instanceof CliError) {
    process.stderr.write(`mailcollect: ${err.message}\n`)
    process.exitCode = err.exitCode
    return
  }
  process.stderr.write(`mailcollect: unexpected error: ${err instanceof Error ? err.message : String(err)}\n`)
  if (debug && err instanceof Error && err.stack) process.stderr.write(err.stack + '\n')
  process.exitCode = EXIT.UNEXPECTED
})
