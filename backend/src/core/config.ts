// App config loader: process.env -> contracts.AppEnv, zod-validated.
// Defaults per PROJECT_NOTES (local zero-config mode): HTTP 8080, SMTP 1025,
// DATA_DIR ./.data, open SMTP (no AUTH) locally, keep-forever implicit here.
// NOTE: the backend package does not declare `zod` directly (pnpm strict
// node_modules); we consume it through the additive `z` re-export in shared.
import { z } from '@mailcollect/shared'
import { resolve, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AppEnv } from '../contracts.js'

/**
 * WH-01: zero-config JWT secret = random per-instance secret persisted at
 * DATA_DIR/jwt.secret (0600 best-effort). Never a published constant. If the
 * directory is unwritable we fall back to an ephemeral random secret — the
 * instance still boots, tokens just reset per process, and nothing known
 * signs auth.
 */
export function devInstanceSecret(dataDir: string): string {
  const file = join(dataDir, 'jwt.secret')
  try {
    if (existsSync(file)) {
      const existing = readFileSync(file, 'utf8').trim()
      if (existing.length >= 32) return existing
    }
    const generated = randomBytes(32).toString('base64url')
    mkdirSync(dataDir, { recursive: true })
    writeFileSync(file, generated + '\n', { mode: 0o600 })
    console.warn(`[config] JWT_SECRET unset: generated per-instance secret at ${file} (zero-config mode). Set JWT_SECRET explicitly for multi-instance setups.`)
    return generated
  } catch {
    return randomBytes(32).toString('base64url')
  }
}

const booleanish = z.preprocess((v) => {
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase()
    if (s === 'true' || s === '1' || s === 'yes' || s === 'on') return true
    if (s === 'false' || s === '0' || s === 'no' || s === 'off' || s === '') return false
  }
  return v
}, z.boolean())

const port = z.coerce.number().int().min(1).max(65535)

const EnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  DATA_DIR: z.string().min(1).default('./.data'),
  DB_URL: z.string().min(1).optional(),
  SMTP_HOST: z.string().min(1).default('127.0.0.1'),
  SMTP_PORT: port.default(1025),
  HTTP_PORT: port.default(8080),
  JWT_SECRET: z.string().min(16).optional(),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(8).optional(),
  MAX_MESSAGE_SIZE: z.coerce.number().int().min(1024).default(10 * 1024 * 1024), // 10 MiB
  SMTP_AUTH: booleanish.default(false),
  TZ: z.string().min(1).default('UTC'),
  // integ-fix2 M1: access-token TTL is env-overridable for testability
  // (live 60s-expiry refresh flows). Formats: '600' (seconds) or '<n>s|m|h|d'.
  // Cookie Max-Age always stays >= this so an EXPIRED mc_at is still sent and
  // surfaces as 401 (the SPA's silent-refresh trigger) instead of vanishing.
  JWT_ACCESS_TTL: z.string().regex(/^\d+([smhd])?$/).default('10m'),
  // integ-fix2 M3: honor X-Forwarded-For for the login/create-admin limiter
  // ONLY when explicitly set. Safe when the backend is reachable only from the
  // single-hop app server (the app appends the real client IP). Leaving it off
  // (default) keeps socket-IP bucketing so a direct client cannot split the
  // limiter by spoofing XFF.
  // CAVEAT (nits N2): when ON, the FIRST XFF entry is fully client-supplied on
  // that hop — a client rotating XFF can mint unlimited limiter buckets. ON is
  // safe ONLY when the sole ingress is the trusted app proxy, which ALWAYS sets
  // XFF itself (app/server/utils/backendProxy.ts); never enable it with the
  // backend directly exposed. Pairing note in docs/DEPLOYMENT.md.
  MC_TRUST_PROXY: booleanish.default(false),
})

export class ConfigError extends Error {
  readonly issues: string[]
  constructor(issues: string[]) {
    super(`invalid configuration:\n  ${issues.join('\n  ')}`)
    this.name = 'ConfigError'
    this.issues = issues
  }
}

/** Parse a JWT_ACCESS_TTL value ('600', '90s', '10m', '2h', '1d') -> seconds. */
export function ttlSeconds(ttl: string): number {
  const m = /^(\d+)([smhd])?$/.exec(ttl.trim())
  if (!m) return 600
  const n = Number(m[1])
  const unit = m[2] ?? 's'
  return n * { s: 1, m: 60, h: 3600, d: 86400 }[unit]!
}

export function parseEnv(env: Record<string, string | undefined>): AppEnv {
  const parsed = EnvSchema.safeParse(env)
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map(
      (i) => `${i.path.map(String).join('.') || '(root)'}: ${i.message}`,
    ))
  }
  const e = parsed.data
  // Team/production hard requirement: an unset JWT secret in production is a
  // silent auth backdoor; fail fast instead.
  // White-hat round WH-01 (2026-12-18): the old fixed dev default
  // ('dev-only-...') was a KNOWN secret — the Docker images run with
  // NODE_ENV=development, so anyone reading the public repo could forge
  // admin tokens on any default `docker run` deployment. Zero-config now
  // means a random per-instance secret, generated once and persisted under
  // DATA_DIR (next to the DB, which is already the backup unit) so tokens
  // survive restarts and nothing secret ships in the image.
  const jwtSecret = e.JWT_SECRET ?? (e.NODE_ENV === 'production'
    ? undefined
    : devInstanceSecret(e.DATA_DIR))
  if (!jwtSecret) {
    throw new ConfigError(['JWT_SECRET: required when NODE_ENV=production (min 16 chars)'])
  }
  if ((e.ADMIN_EMAIL === undefined) !== (e.ADMIN_PASSWORD === undefined)) {
    throw new ConfigError(['ADMIN_EMAIL and ADMIN_PASSWORD must both be set or both unset'])
  }
  // Team/production posture (PROJECT_NOTES: SMTP Ingestion & Storage —
  // "SMTP AUTH: open by default for local mode; AUTH required in
  // team/production mode"): an unauthenticated catcher on a public port is an
  // open spam relay, so production refuses to boot without SMTP_AUTH=true.
  if (e.NODE_ENV === 'production' && !e.SMTP_AUTH) {
    throw new ConfigError(['SMTP_AUTH: must be "true" when NODE_ENV=production (an unauthenticated SMTP catcher is an open relay)'])
  }
  return {
    NODE_ENV: e.NODE_ENV,
    DATA_DIR: e.DATA_DIR,
    DB_URL: e.DB_URL ?? `sqlite://${resolve(e.DATA_DIR).replace(/\\/g, '/')}/mailcollect.db`,
    SMTP_HOST: e.SMTP_HOST,
    SMTP_PORT: e.SMTP_PORT,
    HTTP_PORT: e.HTTP_PORT,
    JWT_SECRET: jwtSecret,
    ADMIN_EMAIL: e.ADMIN_EMAIL,
    ADMIN_PASSWORD: e.ADMIN_PASSWORD,
    MAX_MESSAGE_SIZE: e.MAX_MESSAGE_SIZE,
    SMTP_AUTH: e.SMTP_AUTH,
    TZ: e.TZ,
    JWT_ACCESS_TTL: e.JWT_ACCESS_TTL,
    MC_TRUST_PROXY: e.MC_TRUST_PROXY,
  }
}

/** Load the live process environment. Throws ConfigError on invalid input. */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppEnv {
  return parseEnv(env)
}
