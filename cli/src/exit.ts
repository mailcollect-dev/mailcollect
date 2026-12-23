// Exit-code contract (ARCHITECTURE §3, refined for wave 2 per the brief):
//   0  ok
//   1  runtime/API error (server returned a non-auth error envelope, or a
//      2xx response that violates a shared contract)
//   2  usage error (commander built-in + missing --base-url/env config)
//   3  wait timeout / no match before --timeout
//   4  network or auth failure (server unreachable, AUTH_* envelope)
//   5  unexpected internal CLI failure (stack hidden unless --debug)
//   130 killed by SIGINT (wait)
import { readFileSync } from 'node:fs'
import { AUTH_ERROR_CODES } from '@mailcollect/shared'

// Single source of truth for `--version` (deep-check #10): the CLI version is
// cli/package.json's version, which the release flow bumps and CI verifies
// against the v* tag (scripts/check-version.mjs), so the binary can no longer
// report a stale hardcoded version.
const cliPackage = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string }

export const CLI_VERSION: string = cliPackage.version

export const EXIT = {
  OK: 0,
  API: 1,
  USAGE: 2,
  WAIT_TIMEOUT: 3,
  NETWORK_AUTH: 4,
  UNEXPECTED: 5,
  SIGINT: 130,
} as const

export class CliError extends Error {
  constructor(readonly exitCode: number, message: string) {
    super(message)
    this.name = 'CliError'
  }
}

const AUTH_CODES = new Set<string>(AUTH_ERROR_CODES)

/** An error surfaced from the API ErrorEnvelope ({ error: { code, message, details? } }). */
export class ApiError extends CliError {
  constructor(
    readonly code: string,
    apiMessage: string,
    readonly httpStatus: number,
    readonly details?: unknown,
  ) {
    super(AUTH_CODES.has(code) ? EXIT.NETWORK_AUTH : EXIT.API, `${code}: ${apiMessage}`)
    this.name = 'ApiError'
  }
}

/** Server unreachable (DNS/refused/timeout) — contract exit 4. */
export class NetworkError extends CliError {
  constructor(reason: string) {
    super(EXIT.NETWORK_AUTH, `Cannot reach server: ${reason}`)
    this.name = 'NetworkError'
  }
}
