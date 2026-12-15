// SQLite end-to-end run of the shared storage suite (node:sqlite, real file, WAL).
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { openStorage, type StorageHandles } from './index.js'
import { ANONYMOUS_USER_ID } from './constants.js'
import { runStorageSuite } from './test-suite.js'

const testLogger = {
  debug: () => {},
  info: () => {},
  warn: (msg: string, meta?: Record<string, unknown>) => console.warn(`[warn] ${msg}`, meta ?? {}),
  error: (msg: string, meta?: Record<string, unknown>) => console.error(`[error] ${msg}`, meta ?? {}),
}

let dir = ''

runStorageSuite('sqlite', async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'mc-storage-sqlite-'))
  return openStorage({ dbUrl: 'sqlite:mailcollect.db', dataDir: dir }, { logger: testLogger }) as Promise<StorageHandles>
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

// SQLite-only open paths: bootstrap-on-open, reopening an existing file, VACUUM INTO.
describe('openStorage options (sqlite)', () => {
  let optsDir = ''

  afterAll(() => rmSync(optsDir, { recursive: true, force: true }))

  it('bootstraps on open, survives a reopen, and snapshots', async () => {
    optsDir = mkdtempSync(path.join(tmpdir(), 'mc-storage-opts-'))
    const first = await openStorage(
      { dbUrl: 'sqlite:mail.db', dataDir: optsDir },
      { bootstrap: true, adminEmail: 'ops@example.com', adminPassword: 'bootstrap-passw0rd', logger: testLogger },
    )
    expect(first.dialect).toBe('sqlite')
    expect((await first.users.getUserByEmail('ops@example.com'))?.role).toBe('admin')
    expect((await first.users.getUserById(ANONYMOUS_USER_ID))?.email).toBe('anonymous@mailcollect.invalid')
    expect(await first.admin.hasSeedRuleEnabled()).toBe(true)
    expect((await first.folders.listFolders(ANONYMOUS_USER_ID)).map((f) => f.name).sort()).toEqual([
      'Archive',
      'Inbox',
      'Starred',
    ])

    const snapshotPath = path.join(optsDir, 'backup.db')
    await first.snapshot(snapshotPath)
    expect(existsSync(snapshotPath)).toBe(true)
    expect(statSync(snapshotPath).size).toBeGreaterThan(0)
    await first.close()

    // reopening the same file must keep everything (no re-bootstrap needed)
    const second = await openStorage({ dbUrl: 'sqlite:mail.db', dataDir: optsDir }, { logger: testLogger })
    expect((await second.users.listUsers()).length).toBeGreaterThanOrEqual(2)
    expect(await second.health()).toMatchObject({ ok: true, checks: { db: 'ok' } })
    await second.close()
  })

  it('rejects an unsupported DB_URL scheme', async () => {
    optsDir = mkdtempSync(path.join(tmpdir(), 'mc-storage-bad-'))
    await expect(openStorage({ dbUrl: 'mysql://localhost/x', dataDir: optsDir })).rejects.toThrow(/unsupported DB_URL/)
  })
})
