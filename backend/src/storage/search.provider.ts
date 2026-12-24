// SearchProvider seam — one implementation per dialect (ARCHITECTURE §4).
// SQLite: FTS5 external-content index over message_search (DDL in migrations/sqlite/0002).
// Postgres: generated tsvector column + GIN index (DDL in migrations/pg/0002).
// Both scope results by visibility rules and skip messages the caller soft-deleted.
import { sql } from 'drizzle-orm'
import type { SearchProvider, StoredMessageMeta } from '../contracts.js'
import type { Db, Logger } from './db.js'
import type { StorageSchema } from './schema/types.js'
import type { ConditionCtx } from './conditions.js'
import { encodeJsonColumn, resolveVisibility, visibilityPredicate } from './visibility.js'
import { buildFtsMatch, buildTsQuery, deriveSearchValues, type SearchableMeta } from './search-text.js'
import { bare, excl, intLit } from './sql-dialect.js'

/** Idempotently (re)writes the derived search / rule-evaluation text row for a message. */
export async function upsertSearchRow(
  db: Db,
  schema: StorageSchema,
  meta: StoredMessageMeta,
): Promise<void> {
  const s = schema.messageSearch
  const v = deriveSearchValues(meta as SearchableMeta)
  // Raw (un-normalized) mirrors for the SQLite trigram substring prefilter (migration
  // 0004): sender verbatim, to/cc/bcc element texts joined by single spaces. Element
  // text (not JSON punctuation) is what the list() `to` predicate instr-matches, so
  // this column is a provable superset of every per-element substring.
  const recipientsRaw = [...(meta.to ?? []), ...(meta.cc ?? []), ...(meta.bcc ?? [])].join(' ')
  await db.run(
    sql`insert into ${s} (${bare(s.messageId)}, ${bare(s.subject)}, ${bare(s.sender)}, ${bare(s.recipients)}, ${bare(s.bodyText)}, ${bare(s.headersJson)}, ${bare(s.senderRaw)}, ${bare(s.recipientsRaw)})
        values (${meta.id}, ${v.subject}, ${v.sender}, ${v.recipients}, ${v.body}, ${encodeJsonColumn(v.headers)}, ${meta.from ?? ''}, ${recipientsRaw})
        on conflict (${bare(s.messageId)}) do update set
          ${bare(s.subject)} = ${excl(s.subject)},
          ${bare(s.sender)} = ${excl(s.sender)},
          ${bare(s.recipients)} = ${excl(s.recipients)},
          ${bare(s.bodyText)} = ${excl(s.bodyText)},
          ${bare(s.headersJson)} = ${excl(s.headersJson)},
          ${bare(s.senderRaw)} = ${excl(s.senderRaw)},
          ${bare(s.recipientsRaw)} = ${excl(s.recipientsRaw)}`,
  )
}

abstract class BaseSearchProvider implements SearchProvider {
  constructor(
    protected readonly db: Db,
    protected readonly schema: StorageSchema,
    protected readonly logger?: Logger,
  ) {}

  async index(meta: StoredMessageMeta): Promise<void> {
    await upsertSearchRow(this.db, this.schema, meta)
  }

  abstract search(userId: string, term: string, limit: number, namespaceId?: string): Promise<string[]>

  protected async ctxFor(userId: string, namespaceId = 'default'): Promise<ConditionCtx & {
    predicate: ReturnType<typeof visibilityPredicate>
  }> {
    const vis = await resolveVisibility(this.db, this.schema, userId, this.logger, namespaceId)
    const ctx: ConditionCtx = {
      messages: this.schema.messages,
      search: this.schema.messageSearch,
      f: this.db.f,
      warn: this.logger?.warn,
    }
    return { ...ctx, predicate: visibilityPredicate(ctx, vis) }
  }
}

export class SqliteSearchProvider extends BaseSearchProvider {
  async search(userId: string, term: string, limit: number, namespaceId = 'default'): Promise<string[]> {
    const match = buildFtsMatch(term)
    if (!match) return []
    const ctx = await this.ctxFor(userId, namespaceId)
    const { f } = ctx
    const m = this.schema.messages
    const s = this.schema.messageSearch
    const st = this.schema.messageState
    const rows = await this.db.all(
      sql`select ${s.messageId} as message_id
          from messages_fts
          join ${s} on message_search.rowid = messages_fts.rowid
          join ${m} on ${m.id} = ${s.messageId}
          left join ${st} on ${st.userId} = ${userId} and ${st.messageId} = ${m.id}
          where messages_fts match ${match}
            and ${m.namespaceId} = ${namespaceId}
            and coalesce(${st.deleted}, ${f.falseLit}) = ${f.falseLit}
            and ${ctx.predicate}
          order by bm25(messages_fts)
          limit ${intLit(Math.max(1, Math.trunc(limit)))}`,
    )
    return rows.map((r) => String(r.message_id))
  }
}

export class PgSearchProvider extends BaseSearchProvider {
  async search(userId: string, term: string, limit: number, namespaceId = 'default'): Promise<string[]> {
    const tsq = buildTsQuery(term)
    if (!tsq) return []
    const ctx = await this.ctxFor(userId, namespaceId)
    const { f } = ctx
    const m = this.schema.messages
    const s = this.schema.messageSearch
    const st = this.schema.messageState
    // The generated tsvector column exists only in PostgreSQL (created by migration 0001).
    const tsv = sql.raw('"message_search"."search_tsv"')
    const rows = await this.db.all(
      sql`select ${s.messageId} as message_id
          from ${s}
          join ${m} on ${m.id} = ${s.messageId}
          left join ${st} on ${st.userId} = ${userId} and ${st.messageId} = ${m.id}
          where ${tsv} @@ to_tsquery('simple', ${tsq})
            and ${m.namespaceId} = ${namespaceId}
            and coalesce(${st.deleted}, ${f.falseLit}) = ${f.falseLit}
            and ${ctx.predicate}
          order by ts_rank(${tsv}, to_tsquery('simple', ${tsq})) desc, ${m.receivedAt} desc
          limit ${intLit(Math.max(1, Math.trunc(limit)))}`,
    )
    return rows.map((r) => String(r.message_id))
  }
}
