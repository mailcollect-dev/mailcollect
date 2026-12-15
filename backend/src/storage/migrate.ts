// Dialect-aware migration runner. Migration SQL lives next to this file:
//   migrations/sqlite/*.sql   migrations/pg/*.sql
// Applied in filename order, each recorded in _mc_migrations. Engine-specific DDL
// (FTS5 virtual tables/triggers, tsvector + GIN) only ever appears here — never in
// application queries (ARCHITECTURE §4).
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import type { Db, Logger } from './db.js'
import { nowIso } from './ids.js'

const MIGRATIONS_ROOT = fileURLToPath(new URL('./migrations/', import.meta.url))

export function migrationsDir(dialect: Db['dialect']): string {
  return path.join(MIGRATIONS_ROOT, dialect === 'sqlite' ? 'sqlite' : 'pg')
}

export function migrationFiles(db: Db): string[] {
  const dir = migrationsDir(db.dialect)
  return readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
}

/** Applies every not-yet-applied migration. Idempotent; returns the files applied now. */
export async function runMigrations(db: Db, logger?: Logger): Promise<string[]> {
  await db.execScript(
    `create table if not exists _mc_migrations (id text primary key, applied_at text not null)`,
  )
  const applied = new Set(
    (await db.all(sql`select id from _mc_migrations`)).map((r) => String(r.id)),
  )
  const done: string[] = []
  for (const file of migrationFiles(db)) {
    if (applied.has(file)) continue
    const script = readFileSync(path.join(migrationsDir(db.dialect), file), 'utf8')
    logger?.info?.(`applying migration ${file}`)
    await db.execScript(script)
    await db.run(sql`insert into _mc_migrations (id, applied_at) values (${file}, ${nowIso()})`)
    done.push(file)
  }
  return done
}

export async function appliedMigrations(db: Db): Promise<string[]> {
  const rows = await db.all(sql`select id from _mc_migrations order by id`)
  return rows.map((r) => String(r.id))
}
