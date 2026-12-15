// Dialect-specific SQL fragments. Everything that differs between SQLite (node:sqlite)
// and PostgreSQL lives here, so query construction stays single-sourced.
//
// Comparisons are case-insensitive by design (dev-tool ergonomics, matches Mailpit);
// `matches_regex` is case-insensitive in both engines too. Substring operators use
// instr()/strpos() rather than LIKE so user-supplied values can never act as wildcards.
import { sql, type Column, type SQL, type SQLWrapper } from 'drizzle-orm'
import type { ConditionOp } from '@mailcollect/shared'

export type Dialect = 'sqlite' | 'pg'

export interface Fragments {
  readonly dialect: Dialect
  readonly trueLit: SQL
  readonly falseLit: SQL
  readonly zero: SQL

  lower(expr: SQLWrapper): SQL
  contains(expr: SQLWrapper, value: string): SQL
  startsWith(expr: SQLWrapper, value: string): SQL
  endsWith(expr: SQLWrapper, value: string): SQL
  equals(expr: SQLWrapper, value: string): SQL
  regex(expr: SQLWrapper, value: string): SQL

  /** JSON string-array guard + element source: exposes `<alias>.value` per array element. */
  arrayGuard(column: Column): SQL
  /** Guard for a JSON *object* column (headers_json): arrays and objects differ here. */
  objectGuard(column: Column): SQL
  arraySource(column: Column, alias: string): SQL

  /** JSON object guard + entry source: exposes `<alias>.key` / `<alias>.value`. */
  objectSource(column: Column, alias: string): SQL

  /** Concatenation of text fragments (search index building). */
  concat(parts: SQLWrapper[]): SQL
  coalesceEmpty(expr: SQLWrapper): SQL
  count(): SQL
}

const sqliteFragments: Fragments = {
  dialect: 'sqlite',
  trueLit: sql`1`,
  falseLit: sql`0`,
  zero: sql`0`,

  lower: (e) => sql`lower(${e})`,
  contains: (e, v) => sql`instr(${sql`lower(${e})`}, lower(${v})) > 0`,
  startsWith: (e, v) =>
    sql`(length(lower(${v})) = 0 or substr(lower(${e}), 1, length(lower(${v}))) = lower(${v}))`,
  endsWith: (e, v) =>
    sql`(length(lower(${v})) = 0 or substr(lower(${e}), -length(lower(${v}))) = lower(${v}))`,
  equals: (e, v) => sql`lower(${e}) = lower(${v})`,
  regex: (e, v) => sql`coalesce(regexp(${v}, ${e}), 0) = 1`,

  arrayGuard: (c) => sql`json_valid(${c})`,
  objectGuard: (c) => sql`json_valid(${c})`,
  arraySource: (c, alias) => sql`json_each(${c}) ${sql.raw(alias)}`,
  objectSource: (c, alias) => sql`json_each(${c}) ${sql.raw(alias)}`,

  concat: (parts) => sql.join(parts, sql` || ' ' || `),
  coalesceEmpty: (e) => sql`coalesce(${e}, '')`,
  count: () => sql`count(*)`,
}

const pgFragments: Fragments = {
  dialect: 'pg',
  trueLit: sql`true`,
  falseLit: sql`false`,
  zero: sql`0`,

  lower: (e) => sql`lower(${e})`,
  contains: (e, v) => sql`strpos(${sql`lower(${e})`}, lower(${v})) > 0`,
  startsWith: (e, v) => sql`substr(lower(${e}), 1, length(lower(${v}))) = lower(${v})`,
  endsWith: (e, v) => sql`right(lower(${e}), length(lower(${v}))) = lower(${v})`,
  equals: (e, v) => sql`lower(${e}) = lower(${v})`,
  regex: (e, v) => sql`(${e}) ~* ${v}`,

  arrayGuard: (c) => sql`jsonb_typeof(${c}) = 'array'`,
  objectGuard: (c) => sql`jsonb_typeof(${c}) = 'object'`,
  arraySource: (c, alias) => sql`jsonb_array_elements_text(${c}) as ${sql.raw(alias)}(value)`,
  objectSource: (c, alias) => sql`jsonb_each_text(${c}) as ${sql.raw(alias)}(key, value)`,

  concat: (parts) => sql.join(parts, sql` || ' ' || `),
  coalesceEmpty: (e) => sql`coalesce(${e}, '')`,
  count: () => sql`count(*)`,
}

export function fragmentsFor(dialect: Dialect): Fragments {
  return dialect === 'sqlite' ? sqliteFragments : pgFragments
}

/** Apply a shared ConditionOp to a text expression. */
export function applyOp(f: Fragments, expr: SQLWrapper, op: ConditionOp, value: string): SQL {
  switch (op) {
    case 'contains':
      return f.contains(expr, value)
    case 'not_contains':
      return sql`not (${f.contains(expr, value)})`
    case 'equals':
      return f.equals(expr, value)
    case 'starts_with':
      return f.startsWith(expr, value)
    case 'ends_with':
      return f.endsWith(expr, value)
    case 'matches_regex':
      return f.regex(expr, value)
    default: {
      const _exhaustive: never = op
      return _exhaustive
    }
  }
}

export function andAll(parts: SQL[]): SQL {
  if (parts.length === 0) return sql`1 = 1`
  if (parts.length === 1) return sql`(${parts[0]})`
  return sql.join(parts, sql` and `)
}

export function orAny(parts: SQL[]): SQL {
  if (parts.length === 0) return sql`1 = 0`
  if (parts.length === 1) return sql`(${parts[0]})`
  return sql.join(parts, sql` or `)
}

/** Quote a raw identifier for ORDER BY / LIMIT fragments built by hand. */
export function rawIdent(name: string): SQL {
  return sql.raw(`"${name.replaceAll('"', '""')}"`)
}

/**
 * A column name WITHOUT its table qualifier, quoted.
 *
 * Interpolating a Drizzle column into an `sql` template renders `"table"."column"`,
 * which SQL rejects in an INSERT column list, as the target of an UPDATE ... SET, and
 * after `excluded.`. Those positions must use the bare name; every other position
 * (SELECT list, WHERE, ORDER BY, expressions) can keep the qualified form.
 */
export function quotedName(column: Column): string {
  return `"${column.name.replaceAll('"', '""')}"`
}

export function bare(column: Column): SQL {
  return sql.raw(quotedName(column))
}

export function bareCols(columns: Column[]): SQL {
  return sql.join(columns.map(bare), sql`, `)
}

/** `excluded."col"` — the new row in an INSERT ... ON CONFLICT DO UPDATE. */
export function excl(column: Column): SQL {
  return sql.raw(`excluded.${quotedName(column)}`)
}

export type Assignment = readonly [column: Column, value: unknown]

/** `set "a" = ?, "b" = ?` pairs (values stay bound parameters). */
export function assign(pairs: Assignment[]): SQL {
  return sql.join(pairs.map(([column, value]) => sql`${bare(column)} = ${value}`), sql`, `)
}

/** Integer-only interpolation (LIMIT/OFFSET) — never string-interpolate user input. */
export function intLit(n: number): SQL {
  if (!Number.isInteger(n) || n < 0) throw new RangeError(`invalid integer literal: ${n}`)
  return sql.raw(String(n))
}
