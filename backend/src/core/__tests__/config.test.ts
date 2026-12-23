import { describe, expect, it } from 'vitest'
import { resolve, join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { ConfigError, loadConfig, parseEnv } from '../config.js'

const base = { JWT_SECRET: 'x'.repeat(32) }

describe('config defaults (local zero-config mode)', () => {
  it('applies the notes\' defaults with a bare env', () => {
    const env = parseEnv(base)
    expect(env.HTTP_PORT).toBe(8080)
    expect(env.SMTP_PORT).toBe(1025)
    expect(env.SMTP_HOST).toBe('127.0.0.1')
    expect(env.DATA_DIR).toBe('./.data')
    expect(env.SMTP_AUTH).toBe(false) // open catcher for local mode
    expect(env.TZ).toBe('UTC')
    expect(env.NODE_ENV).toBe('development')
    expect(env.MAX_MESSAGE_SIZE).toBe(10 * 1024 * 1024)
    expect(env.DB_URL).toBe(`sqlite://${resolve('./.data').replace(/\\/g, '/')}/mailcollect.db`)
    expect(env.ADMIN_EMAIL).toBeUndefined()
    expect(env.ADMIN_PASSWORD).toBeUndefined()
  })
  it('dev JWT secret: random per-instance, persisted under DATA_DIR (WH-01 — never a published constant)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mc-jwt-'))
    try {
      const a = parseEnv({ DATA_DIR: dir })
      expect(a.JWT_SECRET).not.toBe('dev-only-insecure-' + 'jwt-secret-change-me')
      expect(a.JWT_SECRET!.length).toBeGreaterThanOrEqual(32)
      const b = parseEnv({ DATA_DIR: dir })
      expect(b.JWT_SECRET).toBe(a.JWT_SECRET) // stable across restarts
      const other = mkdtempSync(join(tmpdir(), 'mc-jwt-'))
      expect(parseEnv({ DATA_DIR: other }).JWT_SECRET).not.toBe(a.JWT_SECRET)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  it('DB_URL default derives from a custom DATA_DIR (resolved, URL-safe separators)', () => {
    const env = parseEnv({ ...base, DATA_DIR: '/srv/data/' })
    expect(env.DB_URL).toBe(`sqlite://${resolve('/srv/data').replace(/\\/g, '/')}/mailcollect.db`)
    // the derived path must round-trip through the storage URL parser
    expect(env.DB_URL).toMatch(/^sqlite:\/\/[A-Za-z]?:?[\/\\][^?]*mailcollect\.db$/)
  })
})

describe('config overrides + coercion', () => {
  it('parses string env values into typed numbers/booleans', () => {
    const env = parseEnv({
      ...base,
      HTTP_PORT: '9000', SMTP_PORT: '2525', SMTP_HOST: '0.0.0.0',
      DATA_DIR: '/srv/mailcollect', DB_URL: 'postgres://db:5432/mc',
      SMTP_AUTH: 'true', MAX_MESSAGE_SIZE: '524288', TZ: 'Europe/Rome',
      NODE_ENV: 'production',
      ADMIN_EMAIL: 'admin@acme.test', ADMIN_PASSWORD: 'sup3r-secret',
    })
    expect(env).toEqual({
      NODE_ENV: 'production',
      DATA_DIR: '/srv/mailcollect',
      DB_URL: 'postgres://db:5432/mc',
      SMTP_HOST: '0.0.0.0',
      SMTP_PORT: 2525,
      HTTP_PORT: 9000,
      JWT_SECRET: base.JWT_SECRET,
      ADMIN_EMAIL: 'admin@acme.test',
      ADMIN_PASSWORD: 'sup3r-secret',
      MAX_MESSAGE_SIZE: 524288,
      SMTP_AUTH: true,
      TZ: 'Europe/Rome',
      JWT_ACCESS_TTL: '10m',
      MC_TRUST_PROXY: false,
    })
  })
  it.each(['1', 'yes', 'on', 'TRUE'])('SMTP_AUTH truthy for %s', (v) => {
    expect(parseEnv({ ...base, SMTP_AUTH: v }).SMTP_AUTH).toBe(true)
  })
  it.each(['0', 'no', 'off', 'false', ''])('SMTP_AUTH falsy for %s', (v) => {
    expect(parseEnv({ ...base, SMTP_AUTH: v }).SMTP_AUTH).toBe(false)
  })
  it('production requires SMTP_AUTH=true (open-relay guard)', () => {
    // PROJECT_NOTES: "SMTP AUTH: open by default for local mode; AUTH required
    // in team/production mode" — production refuses to boot without AUTH.
    expect(() => parseEnv({ ...base, NODE_ENV: 'production' })).toThrow(ConfigError)
    try {
      parseEnv({ ...base, NODE_ENV: 'production' })
    } catch (err) {
      expect((err as ConfigError).issues.join('\n')).toContain('SMTP_AUTH')
    }
    expect(parseEnv({ ...base, NODE_ENV: 'production', SMTP_AUTH: 'true' }).SMTP_AUTH).toBe(true)
  })
})

describe('config validation failures', () => {
  const bad: Array<[Record<string, string | undefined>, string]> = [
    [{ ...base, HTTP_PORT: '0' }, 'HTTP_PORT'],
    [{ ...base, HTTP_PORT: '70000' }, 'HTTP_PORT'],
    [{ ...base, HTTP_PORT: 'not-a-port' }, 'HTTP_PORT'],
    [{ ...base, SMTP_PORT: '-1' }, 'SMTP_PORT'],
    [{ ...base, MAX_MESSAGE_SIZE: '10' }, 'MAX_MESSAGE_SIZE'], // below 1 KiB floor
    [{ ...base, ADMIN_EMAIL: 'not-an-email', ADMIN_PASSWORD: 'abcdefgh' }, 'ADMIN_EMAIL'],
    [{ ...base, SMTP_AUTH: 'maybe' }, 'SMTP_AUTH'],
    [{ ...base, DATA_DIR: '' }, 'DATA_DIR'],
  ]
  it.each(bad)('rejects %s', (env, field) => {
    expect(() => parseEnv(env)).toThrow(ConfigError)
    try {
      parseEnv(env)
    } catch (err) {
      expect((err as ConfigError).issues.join('\n')).toContain(field)
    }
  })
  it('production without JWT_SECRET is a hard error', () => {
    expect(() => parseEnv({ NODE_ENV: 'production' })).toThrow(ConfigError)
    expect(() => parseEnv({ NODE_ENV: 'production', JWT_SECRET: 'short' })).toThrow(ConfigError)
  })
  it('ADMIN_EMAIL/ADMIN_PASSWORD must come as a pair', () => {
    expect(() => parseEnv({ ...base, ADMIN_EMAIL: 'a@b.test' })).toThrow(/both be set/)
    expect(() => parseEnv({ ...base, ADMIN_PASSWORD: 'abcdefgh' })).toThrow(/both be set/)
  })
  it('loadConfig reads process.env by default and keeps a valid shape', () => {
    const env = loadConfig({ ...process.env, ...base })
    expect(env.HTTP_PORT).toBeGreaterThanOrEqual(1)
    expect(typeof env.DATA_DIR).toBe('string')
  })
})
