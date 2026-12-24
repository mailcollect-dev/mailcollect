// Public entry point of the storage module.
//
//   const storage = await openStorage({ dbUrl: env.DB_URL, dataDir: env.DATA_DIR })
//   storage.messages / storage.users / storage.folders / storage.search / storage.files
//   satisfy the seams in backend/src/contracts.ts on either dialect.
//
// DB_URL picks the engine: `postgres://…` / `postgresql://…` -> PostgreSQL,
// anything else (optionally `sqlite:`-prefixed) -> SQLite file under DATA_DIR.
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import type { Health, SearchProvider } from '../contracts.js'
import { PgDb, SqliteDb, type Db, type Logger } from './db.js'
import { runMigrations } from './migrate.js'
import { SqlMessageStore } from './message.store.js'
import { SqlUserStore } from './user.store.js'
import { SqlFolderStore } from './folder.store.js'
import { LocalFileStore } from './file.store.js'
import { SqlAdminStore } from './admin.store.js'
import { SqlNamespaceStore } from './namespace.store.js'
import { SqlPushStore } from './push.store.js'
import { PgSearchProvider, SqliteSearchProvider } from './search.provider.js'
import { bootstrapStorage, type BootstrapOptions } from './bootstrap.js'
import * as sqliteSchema from './schema/sqlite.js'
import * as pgSchema from './schema/pg.js'
import type { StorageSchema } from './schema/types.js'
import type { Dialect } from './sql-dialect.js'

export interface StorageOptions extends BootstrapOptions {
  logger?: Logger
  /** Apply pending migrations while opening (default: true). */
  migrate?: boolean
  /** Run the zero-config bootstrap while opening (default: false). */
  bootstrap?: boolean
  pgPoolSize?: number
}

export interface StorageHandles {
  readonly dialect: Dialect
  readonly db: Db
  readonly schema: StorageSchema
  readonly messages: SqlMessageStore
  readonly users: SqlUserStore
  readonly folders: SqlFolderStore
  readonly files: LocalFileStore
  readonly admin: SqlAdminStore
  readonly namespaces: SqlNamespaceStore
  readonly push: SqlPushStore
  readonly search: SearchProvider
  health(): Promise<Health>
  /** SQLite only: consistent copy of the database file (pg_dump for PostgreSQL). */
  snapshot(destinationPath: string): Promise<void>
  close(): Promise<void>
}

export function detectDialect(dbUrl: string): Dialect {
  const url = dbUrl.trim()
  if (/^postgres(ql)?:\/\//i.test(url)) return 'pg'
  if (/^sqlite:/i.test(url) || url === ':memory:' || url === '' || !/^[a-z]+:\/\//i.test(url)) return 'sqlite'
  throw new Error(`unsupported DB_URL scheme: ${url.split(':')[0]}`)
}

export function sqliteFilePath(dbUrl: string, dataDir: string): string {
  let target = dbUrl.trim()
  if (/^sqlite:\/\//i.test(target)) target = target.slice(9)
  else if (/^sqlite:/i.test(target)) target = target.slice(7)
  if (target === '' || target === ':memory:') return ':memory:'
  const abs = path.isAbsolute(target) ? target : path.resolve(dataDir, target)
  mkdirSync(path.dirname(abs), { recursive: true })
  return abs
}

export function schemaFor(dialect: Dialect): StorageSchema {
  const raw = dialect === 'sqlite' ? sqliteSchema.schema : pgSchema.schema
  // The two Drizzle schemas are structural mirrors of each other (schema/types.ts).
  return raw as unknown as StorageSchema
}

export async function openStorage(
  config: { dbUrl: string; dataDir: string },
  options: StorageOptions = {},
): Promise<StorageHandles> {
  const logger = options.logger
  const dialect = detectDialect(config.dbUrl)
  const dataDir = path.resolve(config.dataDir)
  mkdirSync(dataDir, { recursive: true })

  const db: Db =
    dialect === 'sqlite'
      ? new SqliteDb(sqliteFilePath(config.dbUrl, dataDir), logger)
      : new PgDb(config.dbUrl, logger, options.pgPoolSize ?? 10)

  if (options.migrate !== false) {
    const applied = await runMigrations(db, logger)
    if (applied.length > 0) logger?.info?.('storage migrations applied', { count: applied.length, files: applied })
  }

  const schema = schemaFor(dialect)
  const messages = new SqlMessageStore(db, schema, logger)
  const users = new SqlUserStore(db, schema, logger)
  const folders = new SqlFolderStore(db, schema, logger)
  const files = new LocalFileStore(dataDir, db, schema, logger)
  const admin = new SqlAdminStore(db, schema, logger)
  const namespaces = new SqlNamespaceStore(db, schema)
  const push = new SqlPushStore(db, schema)
  const search: SearchProvider =
    dialect === 'sqlite'
      ? new SqliteSearchProvider(db, schema, logger)
      : new PgSearchProvider(db, schema, logger)

  const handles: StorageHandles = {
    dialect,
    db,
    schema,
    messages,
    users,
    folders,
    files,
    admin,
    namespaces,
    push,
    search,
    async health(): Promise<Health> {
      try {
        await db.get(sql`select 1 as ok`)
        return { ok: true, checks: { db: 'ok' } }
      } catch (err) {
        logger?.error('storage health check failed', { error: String(err) })
        return { ok: false, checks: { db: 'down' } }
      }
    },
    snapshot: (destinationPath: string) => db.snapshot(destinationPath),
    close: () => db.close(),
  }

  if (options.bootstrap) {
    await bootstrapStorage(handles, { adminEmail: options.adminEmail, adminPassword: options.adminPassword })
  }
  return handles
}

export { bootstrapStorage, runMigrations, SqliteDb, PgDb }
export type { Db, Logger, Dialect, StorageSchema, BootstrapOptions }
export { ALLOW_ALL_MATCH } from './bootstrap.js'
export { ANONYMOUS_USER_ID, ANONYMOUS_EMAIL, SYSTEM_FOLDERS, SEED_ALLOW_ALL_RULE_ID, SETTINGS_KEYS } from './constants.js'
export { upsertSearchRow } from './search.provider.js'
export { SqlNamespaceStore, type NamespaceResolveViewer } from './namespace.store.js'
export { SqlPushStore, type PushSubscriptionRecord } from './push.store.js'
export { conditionGroupSql, conditionSql } from './conditions.js'
export { resolveVisibility, visibilityPredicate, targetsIdentity } from './visibility.js'
export { encodeCursor, decodeCursor, isValidCursor, newMessageId } from './message.store.js'
export { hashPassword, verifyPassword } from './user.store.js'
export { newId, nowIso } from './ids.js'
