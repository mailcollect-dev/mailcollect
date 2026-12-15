// Database facade: one execution surface for both dialects, so every store is written once.
//
// SQLite  — node:sqlite (built-in, FTS5 enabled) driven through drizzle's sqlite-proxy
//           session: drizzle renders dialect-correct `?` placeholders and parameters, the
//           proxy callback executes them on a cached node:sqlite statement and returns
//           object rows. A single connection is shared, so transactions take a process-local
//           lock: no other statement can interleave inside an open transaction.
// Postgres — node-postgres pool through drizzle's node-postgres session; transactions get
//           their own pooled connection.
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres'
import { drizzle as drizzleSqliteProxy } from 'drizzle-orm/sqlite-proxy'
import type { SQL } from 'drizzle-orm'
import { Pool, type QueryResult } from 'pg'
import { SQLITE_BUSY_TIMEOUT_MS } from './constants.js'
import { fragmentsFor, type Dialect, type Fragments } from './sql-dialect.js'

export type Row = Record<string, unknown>

export interface RunResult {
  changes: number
}

export interface Db {
  readonly dialect: Dialect
  readonly f: Fragments
  all(query: SQL): Promise<Row[]>
  get(query: SQL): Promise<Row | undefined>
  run(query: SQL): Promise<RunResult>
  /** Atomic multi-statement block. Nested calls join the enclosing transaction. */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>
  /** Multi-statement DDL (migrations only). */
  execScript(script: string): Promise<void>
  /** SQLite only: `VACUUM INTO <path>` (PostgreSQL throws; use pg_dump). */
  snapshot(destinationPath: string): Promise<void>
  close(): Promise<void>
}

export interface Logger {
  debug?(msg: string, meta?: Record<string, unknown>): void
  info?(msg: string, meta?: Record<string, unknown>): void
  warn(msg: string, meta?: Record<string, unknown>): void
  error(msg: string, meta?: Record<string, unknown>): void
}

const NOOP_LOGGER: Logger = { warn: () => {}, error: () => {} }

/** node:sqlite refuses booleans/objects; normalise every bound value. */
function bindValue(value: unknown): unknown {
  if (value === undefined || value === null) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'bigint') return value
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return value
  if (Array.isArray(value)) return JSON.stringify(value)
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

interface SqliteExec {
  all(query: SQL): Promise<unknown>
  get(query: SQL): Promise<unknown>
  run(query: SQL): Promise<unknown>
}

type SqliteProxyCallback = (sql: string, params?: unknown[], method?: string) => Promise<{ rows: unknown[] }>

export class SqliteDb implements Db {
  readonly dialect = 'sqlite' as const
  readonly f: Fragments = fragmentsFor('sqlite')

  private readonly raw: DatabaseSync
  private readonly statements = new Map<string, ReturnType<DatabaseSync['prepare']>>()
  private readonly q: SqliteExec
  private locked = false
  private txDepth = 0
  private readonly waiters: Array<() => void> = []
  private closed = false

  constructor(filePath: string, private readonly logger: Logger = NOOP_LOGGER) {
    this.raw = new DatabaseSync(filePath)
    this.raw.exec(`pragma foreign_keys = on`)
    this.raw.exec(`pragma busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS}`)
    if (filePath !== ':memory:' && !filePath.endsWith(':memory:')) {
      // PROJECT_NOTES: WAL + busy_timeout at startup — SMTP writes while HTTP handlers read.
      this.raw.exec(`pragma journal_mode = WAL`)
      this.raw.exec(`pragma synchronous = NORMAL`)
    }
    registerRegexp(this.raw, this.logger)
    // drizzle's proxy session renders dialect-correct placeholders/params; the callback
    // shape is typed as { rows: unknown[] } there, the get/run branches return scalars.
    const callback = (sqlText: string, params?: unknown[], method?: string): Promise<{ rows: unknown }> =>
      this.execute(sqlText, params ?? [], method ?? 'run')
    const proxy = drizzleSqliteProxy(callback as unknown as SqliteProxyCallback)
    this.q = proxy as unknown as SqliteExec
  }

  /** Cached prepared statement (the same SQL text is reused on every list/search page). */
  private prepare(sqlText: string): ReturnType<DatabaseSync['prepare']> {
    let stmt = this.statements.get(sqlText)
    if (!stmt) {
      stmt = this.raw.prepare(sqlText)
      this.statements.set(sqlText, stmt)
    }
    return stmt
  }

  private async execute(sqlText: string, params: unknown[], method: string): Promise<{ rows: unknown }> {
    const run = () => {
      const stmt = this.prepare(sqlText)
      const bound = params.map(bindValue) as SQLInputValue[]
      if (method === 'all') return { rows: stmt.all(...bound) as unknown[] }
      if (method === 'get') return { rows: stmt.get(...bound) as unknown | undefined }
      if (method === 'values') return { rows: stmt.run(...bound) }
      const res = stmt.run(...bound)
      return { rows: { changes: Number(res.changes), lastInsertRowid: res.lastInsertRowid } }
    }
    // Inside a transaction the connection is already ours; otherwise take the lock for
    // exactly this statement, so nothing can interleave inside an open transaction.
    if (this.txDepth === 0) await this.acquire()
    try {
      return run()
    } finally {
      if (this.txDepth === 0) this.release()
    }
  }

  async all(query: SQL): Promise<Row[]> {
    return (await this.q.all(query)) as Row[]
  }

  async get(query: SQL): Promise<Row | undefined> {
    return (await this.q.get(query)) as Row | undefined
  }

  async run(query: SQL): Promise<RunResult> {
    const res = (await this.q.run(query)) as { rows?: { changes?: number } } | undefined
    return { changes: Number(res?.rows?.changes ?? 0) }
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    if (this.txDepth > 0) return fn(this)
    await this.acquire()
    this.raw.exec('begin immediate')
    this.txDepth += 1
    try {
      const result = await fn(this)
      this.raw.exec('commit')
      return result
    } catch (err) {
      try {
        this.raw.exec('rollback')
      } catch (rollbackErr) {
        this.logger.error('sqlite rollback failed', { error: String(rollbackErr) })
      }
      throw err
    } finally {
      this.txDepth -= 1
      this.release()
    }
  }

  async execScript(script: string): Promise<void> {
    await this.acquire()
    try {
      this.raw.exec(script)
    } finally {
      this.release()
    }
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.statements.clear()
    this.raw.close()
  }

  /**
   * Consistent point-in-time copy of the database file (PROJECT_NOTES Operations:
   * backup story = copy the volume, plus `VACUUM INTO` for a live-safe snapshot).
   */
  async snapshot(destinationPath: string): Promise<void> {
    await this.acquire()
    try {
      this.raw.prepare('vacuum into ?').run(destinationPath)
    } finally {
      this.release()
    }
  }

  private async acquire(): Promise<void> {
    if (!this.locked) {
      this.locked = true
      return
    }
    await new Promise<void>((resolve) => this.waiters.push(resolve))
    // ownership of the lock was handed to us; `locked` stays true
  }

  private release(): void {
    const next = this.waiters.shift()
    if (next) next()
    else this.locked = false
  }
}

/** `matches_regex` support for SQLite: REGEXP is not built in, so register it. */
function registerRegexp(db: DatabaseSync, logger: Logger): void {
  db.function(
    'regexp',
    { deterministic: false },
    (pattern: unknown, value: unknown): number | null => {
      if (pattern === null || pattern === undefined || value === null || value === undefined) return null
      try {
        return new RegExp(String(pattern), 'i').test(String(value)) ? 1 : 0
      } catch {
        logger.warn('invalid regex in stored rule', { pattern: String(pattern) })
        return 0
      }
    },
  )
}

interface TxExec {
  execute(query: SQL): Promise<unknown>
}

interface TxCapable {
  transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T>
}

export class PgDb implements Db {
  readonly dialect = 'pg' as const
  readonly f: Fragments = fragmentsFor('pg')

  private readonly pool: Pool
  private readonly q: TxExec
  private closed = false

  constructor(connectionString: string, private readonly logger: Logger = NOOP_LOGGER, poolSize = 10) {
    this.pool = new Pool({ connectionString, max: poolSize })
    const db = drizzlePg(this.pool)
    this.q = db as unknown as TxExec
  }

  private rows(result: unknown): Row[] {
    const qr = result as QueryResult
    return (qr.rows ?? []) as Row[]
  }

  async all(query: SQL): Promise<Row[]> {
    return this.rows(await this.q.execute(query))
  }

  async get(query: SQL): Promise<Row | undefined> {
    const rows = this.rows(await this.q.execute(query))
    return rows[0]
  }

  async run(query: SQL): Promise<RunResult> {
    const qr = (await this.q.execute(query)) as QueryResult
    return { changes: Number(qr.rowCount ?? 0) }
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    const outer = this.q as unknown as TxCapable
    return outer.transaction(async (tx: unknown) => fn(new PgTx(tx as TxExec, this.logger)))
  }

  async execScript(script: string): Promise<void> {
    await this.pool.query(script)
  }

  /** PostgreSQL has no in-process snapshot; `pg_dump` is the supported path. */
  async snapshot(): Promise<void> {
    throw new Error('sqlite-only snapshot: use pg_dump for PostgreSQL')
  }

  close(): Promise<void> {
    if (this.closed) return Promise.resolve()
    this.closed = true
    return this.pool.end()
  }
}

class PgTx implements Db {
  readonly dialect = 'pg' as const
  readonly f: Fragments = fragmentsFor('pg')
  constructor(private readonly q: TxExec, private readonly logger: Logger) {}

  private rows(result: unknown): Row[] {
    return ((result as QueryResult).rows ?? []) as Row[]
  }
  async all(query: SQL): Promise<Row[]> {
    return this.rows(await this.q.execute(query))
  }
  async get(query: SQL): Promise<Row | undefined> {
    return this.rows(await this.q.execute(query))[0]
  }
  async run(query: SQL): Promise<RunResult> {
    const qr = (await this.q.execute(query)) as QueryResult
    return { changes: Number(qr.rowCount ?? 0) }
  }
  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    // PostgreSQL savepoints would be needed for real nesting; stores avoid nested tx blocks.
    return fn(this)
  }
  async execScript(): Promise<void> {
    throw new Error('execScript is not supported inside a transaction')
  }
  async snapshot(): Promise<void> {
    throw new Error('snapshot is not supported inside a transaction')
  }
  async close(): Promise<void> {
    this.logger.debug?.('pg tx close is a no-op')
  }
}

// A PgDb transaction hands out a PgTx bound to its own pooled connection; stores never
// nest transactions, so PgTx.transaction simply reuses the open transaction.
