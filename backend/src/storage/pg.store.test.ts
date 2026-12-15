// PostgreSQL end-to-end run of the shared storage suite.
// Requires a disposable database: MC_TEST_PG_URL=postgres://user:pass@host:port/db
// (the database is reset before the run, so never point it at real data).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, it } from 'vitest'
import { Pool } from 'pg'
import { openStorage } from './index.js'
import { runStorageSuite } from './test-suite.js'

const url = process.env.MC_TEST_PG_URL ?? ''

const testLogger = {
  debug: () => {},
  info: () => {},
  warn: (msg: string, meta?: Record<string, unknown>) => console.warn(`[warn] ${msg}`, meta ?? {}),
  error: (msg: string, meta?: Record<string, unknown>) => console.error(`[error] ${msg}`, meta ?? {}),
}

let dir = ''

async function freshPg() {
  const admin = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 10_000 })
  await admin.query('drop schema if exists public cascade')
  await admin.query('create schema public')
  await admin.end()
  dir = mkdtempSync(path.join(tmpdir(), 'mc-storage-pg-'))
  return openStorage({ dbUrl: url, dataDir: dir }, { logger: testLogger })
}

if (!url) {
  describe('storage e2e (pg)', () => {
    it('skipped — set MC_TEST_PG_URL to run the PostgreSQL suite', () => {
      console.warn('[skip] MC_TEST_PG_URL is not set; the PostgreSQL suite did not run.')
    })
  })
} else {
  runStorageSuite('pg', freshPg)
}

afterAll(async () => {
  if (!url) return
  const admin = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 10_000 })
  await admin.query('drop schema if exists public cascade').catch(() => {})
  await admin.end().catch(() => {})
  rmSync(dir, { recursive: true, force: true })
})
