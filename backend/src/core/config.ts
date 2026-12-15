// App config loader: process.env -> contracts.AppEnv, zod-validated.
// Defaults per PROJECT_NOTES (local zero-config mode): HTTP 8080, SMTP 1025,
// DATA_DIR ./.data, open SMTP (no AUTH) locally, keep-forever implicit here.
// NOTE: the backend package does not declare `zod` directly (pnpm strict
// node_modules); we consume it through the additive `z` re-export in shared.
import { z } from '@mailcollect/shared'
import { resolve } from 'node:path'
import type { AppEnv } from '../contracts.js'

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
})

export class ConfigError extends Error {
  readonly issues: string[]
  constructor(issues: string[]) {
    super(`invalid configuration:\n  ${issues.join('\n  ')}`)
    this.name = 'ConfigError'
    this.issues = issues
  }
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
  // silent auth backdoor; fail fast instead. Local dev gets a fixed warning dev
  // secret so zero-config `docker run` still boots (logged by the loader owner).
  const jwtSecret = e.JWT_SECRET ?? (e.NODE_ENV === 'production'
    ? undefined
    : 'dev-only-insecure-jwt-secret-change-me')
  if (!jwtSecret) {
    throw new ConfigError(['JWT_SECRET: required when NODE_ENV=production (min 16 chars)'])
  }
  if ((e.ADMIN_EMAIL === undefined) !== (e.ADMIN_PASSWORD === undefined)) {
    throw new ConfigError(['ADMIN_EMAIL and ADMIN_PASSWORD must both be set or both unset'])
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
  }
}

/** Load the live process environment. Throws ConfigError on invalid input. */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppEnv {
  return parseEnv(env)
}
