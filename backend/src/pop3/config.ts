// POP3 env config, read HERE rather than through AppEnv: the contracts/AppEnv
// seam is frozen for this wave (integrator-owned), so POP3_* vars follow the
// documented fallback pattern the SMTP wave used for SMTP_TLS_CERT/KEY —
// module-local process.env reads, no config.ts/contracts.ts edits.
//
//   POP3_PORT            default 1100 (dev convention; privileged 110 belongs
//                        to a reverse proxy / root container in prod).
//                        0 (or unparseable) DISABLES the listener entirely.
//   POP3_HOST            default 127.0.0.1 (localhost by default per notes;
//                        team deployments front it with TLS, see server.ts).
//   POP3_TIMEOUT_MIN     per-connection idle timeout, default 10 (RFC 1939
//                        mandates at least 10 minutes; fractional values are
//                        accepted so tests can shrink it).
//   POP3_MAX_CONNECTIONS default 64 concurrent sessions.

export interface Pop3Settings {
  host: string
  port: number
  timeoutMin: number
  maxConnections: number
}

export const DEFAULT_POP3_PORT = 1100
export const DEFAULT_POP3_HOST = '127.0.0.1'
export const DEFAULT_POP3_TIMEOUT_MIN = 10
export const DEFAULT_POP3_MAX_CONNECTIONS = 64

/** null = POP3 disabled (POP3_PORT=0 or invalid). */
export function readPop3Settings(env: Record<string, string | undefined> = process.env): Pop3Settings | null {
  const port = Number.parseInt(env.POP3_PORT ?? String(DEFAULT_POP3_PORT), 10)
  if (!Number.isFinite(port) || port <= 0) return null

  const host = (env.POP3_HOST ?? DEFAULT_POP3_HOST).trim() || DEFAULT_POP3_HOST

  const timeoutRaw = Number.parseFloat(env.POP3_TIMEOUT_MIN ?? String(DEFAULT_POP3_TIMEOUT_MIN))
  const timeoutMin = Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : DEFAULT_POP3_TIMEOUT_MIN

  const maxRaw = Number.parseInt(env.POP3_MAX_CONNECTIONS ?? String(DEFAULT_POP3_MAX_CONNECTIONS), 10)
  const maxConnections = Number.isFinite(maxRaw) && maxRaw > 0 ? maxRaw : DEFAULT_POP3_MAX_CONNECTIONS

  return { host, port, timeoutMin, maxConnections }
}
