// MessageStore — shared implementation for SQLite and PostgreSQL.
// Visibility rules are compiled into the query (see visibility.ts), soft deletion and
// folder assignment are per-user, and the derived search row is written in the same
// transaction as the message so the index can never drift ahead of the metadata.
import { sql, type Column, type SQL } from 'drizzle-orm'
import type { FilterAction, ListQuery, ListResult, MessageStatePatch, MessageSummary } from '@mailcollect/shared'
import type { MessageStore, StoredMessageMeta, UserStateRow } from '../contracts.js'
import type { Db, Logger, Row } from './db.js'
import type { StorageSchema } from './schema/types.js'
import type { ConditionCtx } from './conditions.js'
import { conditionSql } from './conditions.js'
import { encodeJsonColumn, resolveVisibility, visibilityPredicate } from './visibility.js'
import { upsertSearchRow } from './search.provider.js'
import { andAll, bare, bareCols, excl, intLit, rawIdent } from './sql-dialect.js'
import { newId, nowIso, toIsoUtc } from './ids.js'
import { toBool, toInt, toRecord, toStr, toStrArray, toStrOrNull } from './rows.js'

/** Parsed message plus the derived text storage keeps for rule/search evaluation. */
export interface ParsedMessage extends StoredMessageMeta {
  bodyText: string
  headers: Record<string, string>
}

export class SqlMessageStore implements MessageStore {
  constructor(
    private readonly db: Db,
    private readonly schema: StorageSchema,
    private readonly logger?: Logger,
  ) {}

  async insert(meta: StoredMessageMeta): Promise<void> {
    const m = this.schema.messages
    const a = this.schema.attachments
    const receivedAt = toIsoUtc(meta.receivedAt)
    const size = toInt(meta.size)
    await this.db.transaction(async (tx) => {
      await tx.run(
        sql`insert into ${m} (
              ${bare(m.id)}, ${bare(m.receivedAt)}, ${bare(m.createdAt)}, ${bare(m.fromAddr)}, ${bare(m.toJson)}, ${bare(m.ccJson)},
              ${bare(m.bccJson)}, ${bare(m.subject)}, ${bare(m.messageId)}, ${bare(m.inReplyTo)}, ${bare(m.referencesJson)},
              ${bare(m.size)}, ${bare(m.snippet)}, ${bare(m.rawPath)}, ${bare(m.hasAttachments)}, ${bare(m.namespaceId)}
            )
            values (
              ${meta.id}, ${receivedAt}, ${nowIso()}, ${meta.from}, ${encodeJsonColumn(meta.to ?? [])},
              ${encodeJsonColumn(meta.cc ?? [])}, ${encodeJsonColumn(meta.bcc ?? [])},
              ${meta.subject ?? ''}, ${meta.messageId ?? null}, ${meta.inReplyTo ?? null},
              ${encodeJsonColumn(meta.references ?? [])}, ${size}, ${meta.snippet ?? ''},
              ${meta.rawPath}, ${(meta.attachments?.length ?? 0) > 0}, ${meta.namespaceId ?? 'default'}
            )
            on conflict (${bare(m.id)}) do nothing`,
      )
      for (const att of meta.attachments ?? []) {
        await tx.run(
          sql`insert into ${a} (${bare(a.id)}, ${bare(a.messageId)}, ${bare(a.path)}, ${bare(a.filename)}, ${bare(a.mimeType)}, ${bare(a.size)})
              values (${att.id}, ${meta.id}, ${att.path}, ${att.filename}, ${att.mimeType}, ${toInt(att.size)})
              on conflict (${bare(a.id)}) do nothing`,
        )
      }
      await upsertSearchRow(tx, this.schema, meta)

      // Inbox membership at ingest (app↔backend parity item 6): every identity's
      // system Inbox gets the message, so `GET /messages?folder=inbox` shows
      // SMTP/API captures immediately. Archive membership is what removes a
      // message from the Inbox *view* (see buildListQuery), matching the Gmail
      // label model (ARCHITECTURE §9.3) and the mock's semantics.
      const mf = this.schema.messageFolders
      const fo = this.schema.folders
      await tx.run(
        sql`insert into ${mf} (${bare(mf.userId)}, ${bare(mf.messageId)}, ${bare(mf.folderId)}, ${bare(mf.addedAt)})
            select ${fo.userId}, ${meta.id}, ${fo.id}, ${nowIso()}
            from ${fo}
            where ${fo.system} = ${this.db.f.trueLit} and lower(${fo.name}) = 'inbox'
            on conflict (${bare(mf.userId)}, ${bare(mf.messageId)}, ${bare(mf.folderId)}) do nothing`,
      )
    })
  }

  async getDetail(id: string): Promise<StoredMessageMeta | null> {
    const row = await this.db.get(this.messageSelectSql().append(sql` where ${this.schema.messages.id} = ${id}`))
    if (!row) return null
    const attachments = await this.db.all(
      sql`select ${this.schema.attachments.id} as id, ${this.schema.attachments.path} as path,
                ${this.schema.attachments.filename} as filename, ${this.schema.attachments.mimeType} as mime_type,
                ${this.schema.attachments.size} as size
         from ${this.schema.attachments} where ${this.schema.attachments.messageId} = ${id} order by id`,
    )
    return rowToMeta(row, attachments)
  }

  /** Beyond the contract: metadata + the indexed body/headers, so the API layer does not
   *  have to re-parse the raw .eml for the detail view. */
  async getParsed(id: string): Promise<ParsedMessage | null> {
    const meta = await this.getDetail(id)
    if (!meta) return null
    const s = this.schema.messageSearch
    const row = await this.db.get(
      sql`select ${s.bodyText} as body, ${s.headersJson} as headers_json from ${s} where ${s.messageId} = ${id}`,
    )
    // text in SQLite, jsonb in PostgreSQL: toRecord() accepts both.
    return { ...meta, bodyText: toStr(row?.body), headers: toRecord(row?.headers_json) }
  }

  async list(userId: string, q: ListQuery, namespaceId = 'default'): Promise<ListResult> {
    const limit = Math.min(200, Math.max(1, toInt(q.limit, 50)))
    const offset = decodeCursor(q.cursor)
    const built = await this.buildListQuery(userId, q, namespaceId)
    if (!built) return { items: [], nextCursor: null, total: 0 }
    const { where, fromSql } = built

    const totalRow = await this.db.get(
      sql`select count(*) as total ${fromSql} where ${andAll(where)}`,
    )
    const total = toInt(totalRow?.total)

    const m = this.schema.messages
    const st = this.schema.messageState
    const f = this.db.f
    const page = await this.db.all(
      sql`select ${m.id} as id, ${m.receivedAt} as received_at, ${m.fromAddr} as from_addr,
                ${m.toJson} as to_json, ${m.subject} as subject, ${m.snippet} as snippet,
                ${m.size} as size, ${m.hasAttachments} as has_attachments,
                coalesce(${st.read}, ${f.falseLit}) as is_read,
                coalesce(${st.starred}, ${f.falseLit}) as is_starred
         ${fromSql}
         where ${andAll(where)}
         order by ${m.receivedAt} desc, ${m.id} desc
         limit ${intLit(limit + 1)} offset ${intLit(offset)}`,
    )
    const hasMore = page.length > limit
    const rows = hasMore ? page.slice(0, limit) : page
    const folderMap = await this.folderIdsForMany(userId, rows.map((r) => String(r.id)))
    const items: MessageSummary[] = rows.map((row) => ({
      id: toStr(row.id),
      receivedAt: toStr(row.received_at),
      from: toStr(row.from_addr),
      to: toStrArray(row.to_json),
      subject: toStr(row.subject),
      snippet: toStr(row.snippet),
      hasAttachments: toBool(row.has_attachments),
      size: toInt(row.size),
      read: toBool(row.is_read),
      starred: toBool(row.is_starred),
      folderIds: folderMap.get(toStr(row.id)) ?? [],
    }))
    return {
      items,
      nextCursor: hasMore ? encodeCursor(offset + limit) : null,
      total,
    }
  }

  async state(userId: string, messageId: string): Promise<UserStateRow | null> {
    const st = this.schema.messageState
    const row = await this.db.get(
      sql`select ${st.read} as is_read, ${st.deleted} as is_deleted, ${st.starred} as is_starred
          from ${st} where ${st.userId} = ${userId} and ${st.messageId} = ${messageId}`,
    )
    if (!row) return null
    const folders = await this.folderIdsForMany(userId, [messageId])
    return {
      read: toBool(row.is_read),
      deleted: toBool(row.is_deleted),
      starred: toBool(row.is_starred),
      folderIds: folders.get(messageId) ?? [],
    }
  }

  async setState(userId: string, messageId: string, patch: MessageStatePatch): Promise<void> {
    const st = this.schema.messageState
    const mf = this.schema.messageFolders
    const fo = this.schema.folders
    const f = this.db.f
    await this.db.transaction(async (tx) => {
      const cols: Column[] = [st.userId, st.messageId, st.updatedAt]
      const vals: SQL[] = [sql`${userId}`, sql`${messageId}`, sql`${nowIso()}`]
      const updates: SQL[] = [sql`${bare(st.updatedAt)} = ${excl(st.updatedAt)}`]
      if (patch.read !== undefined) {
        cols.push(st.read)
        vals.push(sql`${patch.read}`)
        updates.push(sql`${bare(st.read)} = ${excl(st.read)}`)
      }
      if (patch.starred !== undefined) {
        cols.push(st.starred)
        vals.push(sql`${patch.starred}`)
        updates.push(sql`${bare(st.starred)} = ${excl(st.starred)}`)
      }
      if (patch.folderIds !== undefined) {
        // A state row always exists once any per-user flag is touched, so state() stays
        // meaningful for folder-only changes too.
        if (patch.read === undefined && patch.starred === undefined) {
          cols.push(st.read, st.starred)
          vals.push(sql`${f.falseLit}`, sql`${f.falseLit}`)
        }
      }
      await tx.run(
        sql`insert into ${st} (${bareCols(cols)})
            values (${sql.join(vals, sql`, `)})
            on conflict (${bare(st.userId)}, ${bare(st.messageId)}) do update set ${sql.join(updates, sql`, `)}`,
      )

      if (patch.folderIds !== undefined) {
        const requested = [...new Set(patch.folderIds)]
        let allowed: string[] = []
        if (requested.length > 0) {
          const found = await tx.all(
            sql`select ${fo.id} as id from ${fo} where ${fo.userId} = ${userId} and ${fo.id} in (${sql.join(
              requested.map((id) => sql`${id}`),
              sql`, `,
            )})`,
          )
          allowed = found.map((r) => String(r.id))
          const dropped = requested.filter((id) => !allowed.includes(id))
          if (dropped.length > 0) {
            this.logger?.warn('ignored folder ids not owned by user', { userId, messageId, dropped })
          }
        }
        await tx.run(
          sql`delete from ${mf} where ${mf.userId} = ${userId} and ${mf.messageId} = ${messageId}`,
        )
        for (const folderId of allowed) {
          await tx.run(
            sql`insert into ${mf} (${bare(mf.userId)}, ${bare(mf.messageId)}, ${bare(mf.folderId)}, ${bare(mf.addedAt)})
                values (${userId}, ${messageId}, ${folderId}, ${nowIso()})
                on conflict (${bare(mf.userId)}, ${bare(mf.messageId)}, ${bare(mf.folderId)}) do nothing`,
          )
        }
      }

      // Starred system-folder membership mirrors the starred flag (applied AFTER
      // an explicit folderIds replace so flag and membership stay coherent):
      // `GET /messages?folder=starred` and per-folder counts then agree with the
      // flag, exactly like the mock's flag-based starred view (parity item 2/6).
      if (patch.starred !== undefined) {
        const starredRow = await tx.get(
          sql`select ${fo.id} as id from ${fo} where ${fo.userId} = ${userId} and ${fo.system} = ${f.trueLit} and lower(${fo.name}) = 'starred' limit 1`,
        )
        const starredId = toStrOrNull(starredRow?.id)
        if (starredId) {
          if (patch.starred) {
            await tx.run(
              sql`insert into ${mf} (${bare(mf.userId)}, ${bare(mf.messageId)}, ${bare(mf.folderId)}, ${bare(mf.addedAt)})
                  values (${userId}, ${messageId}, ${starredId}, ${nowIso()})
                  on conflict (${bare(mf.userId)}, ${bare(mf.messageId)}, ${bare(mf.folderId)}) do nothing`,
            )
          } else {
            await tx.run(
              sql`delete from ${mf} where ${mf.userId} = ${userId} and ${mf.messageId} = ${messageId} and ${mf.folderId} = ${starredId}`,
            )
          }
        }
      }
    })
  }

  async softDelete(userId: string, messageId: string): Promise<void> {
    const st = this.schema.messageState
    await this.db.run(
      sql`insert into ${st} (${bare(st.userId)}, ${bare(st.messageId)}, ${bare(st.deleted)}, ${bare(st.updatedAt)})
          values (${userId}, ${messageId}, ${true}, ${nowIso()})
          on conflict (${bare(st.userId)}, ${bare(st.messageId)}) do update set
            ${bare(st.deleted)} = ${true}, ${bare(st.updatedAt)} = ${excl(st.updatedAt)}`,
    )
  }

  async visibleTo(userId: string, messageId: string): Promise<boolean> {
    const m = this.schema.messages
    const st = this.schema.messageState
    const f = this.db.f
    const nsRow = await this.db.get(
      sql`select ${m.namespaceId} as namespace_id from ${m} where ${m.id} = ${messageId}`,
    )
    if (!nsRow) return false
    const namespaceId = toStr(nsRow.namespace_id) || 'default'
    if (!(await this.canAccessNamespace(userId, namespaceId))) return false
    const vis = await resolveVisibility(this.db, this.schema, userId, this.logger, namespaceId)
    const ctx = this.conditionCtx()
    const row = await this.db.get(
      sql`select ${m.id} as id ${this.baseFrom(userId)}
          where ${m.id} = ${messageId}
            and ${m.namespaceId} = ${namespaceId}
            and coalesce(${st.deleted}, ${f.falseLit}) = ${f.falseLit}
            and ${visibilityPredicate(ctx, vis)}
          limit 1`,
    )
    return row !== undefined
  }

  /** Namespace access: admins + default namespace open to all; otherwise membership. */
  private async canAccessNamespace(userId: string, namespaceId: string): Promise<boolean> {
    if (!namespaceId || namespaceId === 'default') return true
    const u = this.schema.users
    const row = await this.db.get(sql`select ${u.role} as role from ${u} where ${u.id} = ${userId}`)
    if (row && row.role === 'admin') return true
    const nm = this.schema.namespaceMembers
    const mem = await this.db.get(
      sql`select 1 as ok from ${nm} where ${nm.namespaceId} = ${namespaceId} and ${nm.userId} = ${userId}`,
    )
    return mem !== undefined
  }

  // ---------- extras used by the API / CLI / filter engine ----------

  /** Adds or removes one folder assignment without touching the others. */
  async setFolder(userId: string, messageId: string, folderId: string, add: boolean): Promise<void> {
    const mf = this.schema.messageFolders
    if (add) {
      await this.db.run(
        sql`insert into ${mf} (${bare(mf.userId)}, ${bare(mf.messageId)}, ${bare(mf.folderId)}, ${bare(mf.addedAt)})
            values (${userId}, ${messageId}, ${folderId}, ${nowIso()})
            on conflict (${bare(mf.userId)}, ${bare(mf.messageId)}, ${bare(mf.folderId)}) do nothing`,
      )
    } else {
      await this.db.run(
        sql`delete from ${mf} where ${mf.userId} = ${userId} and ${mf.messageId} = ${messageId} and ${mf.folderId} = ${folderId}`,
      )
    }
  }

  /** Executes per-user filter actions (PROJECT_NOTES: Per-User Filters). */
  async applyFilterActions(userId: string, messageId: string, actions: FilterAction[]): Promise<void> {
    const patch: MessageStatePatch = {}
    const folders: string[] = []
    let markRead = false
    let star = false
    let remove = false
    for (const action of actions) {
      if (action.type === 'markRead') markRead = true
      else if (action.type === 'star') star = true
      else if (action.type === 'moveTo') folders.push(...action.folderIds)
      else if (action.type === 'delete') remove = true
    }
    const current = await this.state(userId, messageId)
    if (folders.length > 0) {
      patch.folderIds = [...new Set([...(current?.folderIds ?? []), ...folders])]
    }
    if (markRead) patch.read = true
    if (star) patch.starred = true
    if (markRead || star || patch.folderIds) await this.setState(userId, messageId, patch)
    if (remove) await this.softDelete(userId, messageId)
  }

  /** Hard delete for the retention job: drops rows and returns file paths to release. */
  async hardDeleteMessage(messageId: string): Promise<{ paths: string[] }> {
    const m = this.schema.messages
    const a = this.schema.attachments
    const row = await this.db.get(sql`select ${m.rawPath} as raw_path from ${m} where ${m.id} = ${messageId}`)
    const atts = await this.db.all(sql`select ${a.path} as path from ${a} where ${a.messageId} = ${messageId}`)
    const paths = [toStr(row?.raw_path), ...atts.map((r) => toStr(r.path))].filter((p) => p.length > 0)
    await this.db.run(sql`delete from ${m} where ${m.id} = ${messageId}`)
    return { paths }
  }

  /** Retention caps (PROJECT_NOTES: Message Retention) — oldest first. */
  async idsOlderThan(iso: string, limit: number): Promise<string[]> {
    const m = this.schema.messages
    const rows = await this.db.all(
      sql`select ${m.id} as id from ${m} where ${m.receivedAt} < ${iso} order by ${m.receivedAt} asc limit ${intLit(Math.max(1, limit))}`,
    )
    return rows.map((r) => String(r.id))
  }

  async idsBeyondCount(maxCount: number): Promise<string[]> {
    const m = this.schema.messages
    // SQLite needs an explicit "unlimited" LIMIT before OFFSET; PostgreSQL omits LIMIT.
    const limitClause = this.db.dialect === 'sqlite' ? sql`limit -1` : sql.raw('')
    const rows = await this.db.all(
      sql`select ${m.id} as id from ${m} order by ${m.receivedAt} desc, ${m.id} desc
          ${limitClause} offset ${intLit(Math.max(0, maxCount))}`,
    )
    return rows.map((r) => String(r.id))
  }

  async idsBeyondSize(maxBytes: number): Promise<string[]> {
    const m = this.schema.messages
    const rows = await this.db.all(sql`select ${m.id} as id, ${m.size} as size from ${m} order by ${m.receivedAt} desc, ${m.id} desc`)
    let total = 0
    const doomed: string[] = []
    for (const row of rows) {
      total += toInt(row.size)
      if (total > maxBytes) doomed.push(String(row.id))
    }
    return doomed
  }

  async stats(): Promise<{ count: number; totalSize: number; oldestAt: string | null; newestAt: string | null }> {
    const m = this.schema.messages
    const row = await this.db.get(
      sql`select count(*) as count, coalesce(sum(${m.size}), 0) as total_size,
                min(${m.receivedAt}) as oldest_at, max(${m.receivedAt}) as newest_at from ${m}`,
    )
    return {
      count: toInt(row?.count),
      totalSize: toInt(row?.total_size),
      oldestAt: toStrOrNull(row?.oldest_at),
      newestAt: toStrOrNull(row?.newest_at),
    }
  }

  // ---------- internals ----------

  private conditionCtx(): ConditionCtx {
    return {
      messages: this.schema.messages,
      search: this.schema.messageSearch,
      f: this.db.f,
      warn: this.logger?.warn,
    }
  }

  /**
   * One-time probe (per store instance) for the SQLite trigram index from migration
   * 0004. Absent (fresh test DB with migrations skipped, or an operator who dropped
   * it) -> list() keeps the plain scan; never an error path.
   */
  private trigramProbe?: Promise<boolean>
  private trigramReady(): Promise<boolean> {
    this.trigramProbe ??= (async () => {
      if (this.db.dialect !== 'sqlite') return false
      try {
        const row = await this.db.get(
          sql`select name from sqlite_master where type = 'table' and name = 'messages_trig'`,
        )
        return row !== undefined
      } catch {
        return false
      }
    })()
    return this.trigramProbe
  }

  private messageSelectSql(): SQL {
    const m = this.schema.messages
    return sql`select ${m.id} as id, ${m.receivedAt} as received_at, ${m.rawPath} as raw_path,
                 ${m.fromAddr} as from_addr, ${m.toJson} as to_json, ${m.ccJson} as cc_json,
                 ${m.bccJson} as bcc_json, ${m.subject} as subject, ${m.messageId} as message_id,
                 ${m.inReplyTo} as in_reply_to, ${m.referencesJson} as references_json,
                 ${m.size} as size, ${m.snippet} as snippet, ${m.namespaceId} as namespace_id
          from ${m}`
  }

  private baseFrom(userId: string): SQL {
    const m = this.schema.messages
    const st = this.schema.messageState
    const s = this.schema.messageSearch
    return sql`from ${m}
        left join ${st} on ${st.userId} = ${userId} and ${st.messageId} = ${m.id}
        left join ${s} on ${s.messageId} = ${m.id}`
  }

  private async buildListQuery(
    userId: string,
    q: ListQuery,
    namespaceId = 'default',
  ): Promise<{ where: SQL[]; fromSql: SQL } | null> {
    const m = this.schema.messages
    const st = this.schema.messageState
    const mf = this.schema.messageFolders
    const fo = this.schema.folders
    const f = this.db.f
    const ctx = this.conditionCtx()
    const vis = await resolveVisibility(this.db, this.schema, userId, this.logger, namespaceId)

    const where: SQL[] = [
      visibilityPredicate(ctx, vis),
      sql`${m.namespaceId} = ${namespaceId}`,
      sql`coalesce(${st.deleted}, ${f.falseLit}) = ${f.falseLit}`,
    ]

    if (q.folder) {
      const folderRow = await this.db.get(
        sql`select ${fo.id} as id, ${fo.name} as name, ${fo.system} as system from ${fo} where ${fo.userId} = ${userId} and (${fo.id} = ${q.folder} or lower(${fo.name}) = lower(${q.folder})) limit 1`,
      )
      const folderId = toStrOrNull(folderRow?.id) ?? q.folder
      where.push(
        sql`exists (select 1 from ${mf} where ${mf.messageId} = ${m.id} and ${mf.userId} = ${userId} and ${mf.folderId} = ${folderId})`,
      )
      // Inbox view excludes archived (parity item 6): ingest grants Inbox
      // membership, Archive membership stays while archived — the view is what
      // hides it, exactly like the mock and every IMAP/Gmail client expects.
      if (toBool(folderRow?.system) && toStr(folderRow?.name).toLowerCase() === 'inbox') {
        const archiveRow = await this.db.get(
          sql`select ${fo.id} as id from ${fo} where ${fo.userId} = ${userId} and lower(${fo.name}) = 'archive' limit 1`,
        )
        const archiveId = toStrOrNull(archiveRow?.id)
        if (archiveId) {
          where.push(
            sql`not exists (select 1 from ${mf} where ${mf.messageId} = ${m.id} and ${mf.userId} = ${userId} and ${mf.folderId} = ${archiveId})`,
          )
        }
      }
    }
    if (q.read === 'read') where.push(sql`coalesce(${st.read}, ${f.falseLit}) = ${f.trueLit}`)
    else if (q.read === 'unread') where.push(sql`coalesce(${st.read}, ${f.falseLit}) = ${f.falseLit}`)
    if (q.starred !== undefined) {
      where.push(
        sql`coalesce(${st.starred}, ${f.falseLit}) = ${q.starred ? f.trueLit : f.falseLit}`,
      )
    }
    if (q.from) where.push(conditionSql(ctx, { field: { kind: 'from' }, op: 'contains', value: q.from }))
    if (q.to) where.push(conditionSql(ctx, { field: { kind: 'to' }, op: 'contains', value: q.to }))
    if (q.subject) where.push(conditionSql(ctx, { field: { kind: 'subject' }, op: 'contains', value: q.subject }))
    if (q.before) where.push(sql`${m.receivedAt} < ${toIsoUtc(q.before)}`)
    if (q.after) where.push(sql`${m.receivedAt} > ${toIsoUtc(q.after)}`)
    // Set when the free-text scan is narrowed by the trigram index (migration 0004):
    // also flips the message_search join to inner (every message has exactly one search
    // row — insert() writes both in one transaction; FK cascade removes both).
    let trigramPrefilter = false
    if (q.query) {
      // perf wave: trigram prefilter pushed BEFORE the OR group so the planner drives
      // from the FTS rowid list (LIST SUBQUERY + bloom) instead of scanning every
      // message with four instr() legs. Superset argument: every instr(lower(col),
      // lower(t)) hit in the OR group below means col contains t case-insensitively;
      // the trigram MATCH phrase t (case_sensitive 0) then matches the same text in a
      // covering column (subject / sender_raw / recipients_raw / body mirror the exact
      // expressions used below), so AND-ing never drops a row the OR group would keep.
      // Terms shorter than 3 chars cannot form a trigram -> plain scan unchanged.
      if (q.query.length >= 3 && (await this.trigramReady())) {
        const phrase = '"' + q.query.replaceAll('"', '""') + '"'
        // Selectivity guard: max(rowid) is an O(1) upper bound on corpus size, and the
        // hit count is bounded by LIMIT (cost proportional to min(hits, cap)). When the
        // term matches a large slice of the corpus the rowid-list plan costs MORE than
        // the plain scan (bench: 2000/2003 hits -> 18.5ms vs 7.8ms), so keep the scan
        // there. When it narrows (the common case) the prefilter wins ~10x. Zero hits
        // keeps the predicate: an empty rowid list short-circuits the whole query.
        const sizeRow = await this.db.get(sql`select max(rowid) as m from message_search`)
        const cap = Math.max(64, Math.ceil(toInt(sizeRow?.m, 0) / 3))
        const hitsRow = await this.db.get(
          sql`select count(*) as c from (select rowid from messages_trig where messages_trig match ${phrase} limit ${intLit(cap + 1)})`,
        )
        const hits = toInt(hitsRow?.c, 0)
        if (hits === 0 || hits <= cap) {
          trigramPrefilter = true
          // Fixed table name: unaliased in fromSql, identical in both dialect schemas.
          const seName = rawIdent('message_search')
          where.push(
            sql`${seName}.rowid in (select rowid from messages_trig where messages_trig match ${phrase})`,
          )
        }
      }
      // free text across subject / sender / recipients / body, on top of visibility
      where.push(
        sql`(${conditionSql(ctx, { field: { kind: 'subject' }, op: 'contains', value: q.query })}
             or ${conditionSql(ctx, { field: { kind: 'from' }, op: 'contains', value: q.query })}
             or ${conditionSql(ctx, { field: { kind: 'to' }, op: 'contains', value: q.query })}
             or ${conditionSql(ctx, { field: { kind: 'body' }, op: 'contains', value: q.query })})`,
      )
    }

    const searchJoin = trigramPrefilter
      ? sql`join ${this.schema.messageSearch} on ${this.schema.messageSearch.messageId} = ${m.id}`
      : sql`left join ${this.schema.messageSearch} on ${this.schema.messageSearch.messageId} = ${m.id}`
    const fromSql = sql`from ${m}
        left join ${st} on ${st.userId} = ${userId} and ${st.messageId} = ${m.id}
        ${searchJoin}`
    return { where, fromSql }
  }

  // ---------- async analysis storage (migration 0005) ----------

  async getAnalysis(messageId: string, kind: string): Promise<{ data: unknown; updatedAt: string } | null> {
    const ma = this.schema.messageAnalysis
    const row = await this.db.get(
      sql`select ${ma.dataJson} as data_json, ${ma.updatedAt} as updated_at
          from ${ma} where ${ma.messageId} = ${messageId} and ${ma.kind} = ${kind}`,
    )
    if (!row) return null
    const raw = row.data_json
    let data: unknown = raw
    if (typeof raw === 'string') {
      try {
        data = JSON.parse(raw) as unknown
      } catch {
        data = null
      }
    }
    return { data, updatedAt: toStr(row.updated_at) }
  }

  async setAnalysis(messageId: string, kind: string, data: unknown): Promise<void> {
    const ma = this.schema.messageAnalysis
    await this.db.run(
      sql`insert into ${ma} (${bare(ma.messageId)}, ${bare(ma.kind)}, ${bare(ma.dataJson)}, ${bare(ma.updatedAt)})
          values (${messageId}, ${kind}, ${encodeJsonColumn(data)}, ${nowIso()})
          on conflict (${bare(ma.messageId)}, ${bare(ma.kind)}) do update set
            ${bare(ma.dataJson)} = ${excl(ma.dataJson)},
            ${bare(ma.updatedAt)} = ${excl(ma.updatedAt)}`,
    )
  }

  // ---------- template detection (migration 0007) ----------

  async setTemplate(
    messageId: string,
    sig: { templateId: string; label: string; senderDomain: string | null },
  ): Promise<void> {
    const t = this.schema.messageTemplates
    await this.db.run(
      sql`insert into ${t} (${bare(t.messageId)}, ${bare(t.templateId)}, ${bare(t.label)}, ${bare(t.senderDomain)}, ${bare(t.detectedAt)})
          values (${messageId}, ${sig.templateId}, ${sig.label}, ${sig.senderDomain}, ${nowIso()})
          on conflict (${bare(t.messageId)}) do update set
            ${bare(t.templateId)} = ${excl(t.templateId)},
            ${bare(t.label)} = ${excl(t.label)},
            ${bare(t.senderDomain)} = ${excl(t.senderDomain)},
            ${bare(t.detectedAt)} = ${excl(t.detectedAt)}`,
    )
  }

  async getTemplate(
    messageId: string,
  ): Promise<{ templateId: string; label: string; senderDomain: string | null; detectedAt: string } | null> {
    const t = this.schema.messageTemplates
    const row = await this.db.get(
      sql`select ${t.templateId} as template_id, ${t.label} as label,
                 ${t.senderDomain} as sender_domain, ${t.detectedAt} as detected_at
          from ${t} where ${t.messageId} = ${messageId}`,
    )
    if (!row) return null
    return {
      templateId: toStr(row.template_id),
      label: toStr(row.label),
      senderDomain: toStrOrNull(row.sender_domain),
      detectedAt: toStr(row.detected_at),
    }
  }

  async countTemplateSiblings(templateId: string, namespaceId: string): Promise<number> {
    const t = this.schema.messageTemplates
    const m = this.schema.messages
    const row = await this.db.get(
      sql`select count(*) as c from ${t}
          join ${m} on ${m.id} = ${t.messageId}
          where ${t.templateId} = ${templateId} and ${m.namespaceId} = ${namespaceId}`,
    )
    return toInt(row?.c)
  }

  async countVisibleTemplateSiblings(userId: string, templateId: string, namespaceId: string): Promise<number> {
    const t = this.schema.messageTemplates
    const m = this.schema.messages
    const st = this.schema.messageState
    const f = this.db.f
    const vis = await resolveVisibility(this.db, this.schema, userId, this.logger, namespaceId)
    const ctx = this.conditionCtx()
    const row = await this.db.get(
      sql`select count(*) as c from ${t}
          join ${m} on ${m.id} = ${t.messageId}
          left join ${st} on ${st.userId} = ${userId} and ${st.messageId} = ${m.id}
          where ${t.templateId} = ${templateId}
            and ${m.namespaceId} = ${namespaceId}
            and coalesce(${st.deleted}, ${f.falseLit}) = ${f.falseLit}
            and ${visibilityPredicate(ctx, vis)}`,
    )
    return toInt(row?.c)
  }

  async listTemplateGroups(
    userId: string,
    namespaceId: string,
  ): Promise<{ templateId: string; label: string; senderDomain: string | null; messageIds: string[]; count: number }[]> {
    const t = this.schema.messageTemplates
    const m = this.schema.messages
    const st = this.schema.messageState
    const f = this.db.f
    const vis = await resolveVisibility(this.db, this.schema, userId, this.logger, namespaceId)
    const ctx = this.conditionCtx()
    const rows = await this.db.all(
      sql`select ${t.templateId} as template_id, ${t.label} as label,
                 ${t.senderDomain} as sender_domain, ${t.messageId} as message_id
          from ${t}
          join ${m} on ${m.id} = ${t.messageId}
          left join ${st} on ${st.userId} = ${userId} and ${st.messageId} = ${m.id}
          where ${m.namespaceId} = ${namespaceId}
            and coalesce(${st.deleted}, ${f.falseLit}) = ${f.falseLit}
            and ${visibilityPredicate(ctx, vis)}
          order by ${m.receivedAt} desc, ${t.messageId}
          limit 2000`,
    )
    const groups = new Map<string, { templateId: string; label: string; senderDomain: string | null; messageIds: string[] }>()
    for (const row of rows) {
      const templateId = toStr(row.template_id)
      let g = groups.get(templateId)
      if (!g) {
        g = {
          templateId,
          label: toStr(row.label),
          senderDomain: toStrOrNull(row.sender_domain),
          messageIds: [],
        }
        groups.set(templateId, g)
      }
      g.messageIds.push(toStr(row.message_id))
    }
    return [...groups.values()]
      .filter((g) => g.messageIds.length >= 2)
      .map((g) => ({ ...g, count: g.messageIds.length }))
  }

  private async folderIdsForMany(userId: string, messageIds: string[]): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>()
    if (messageIds.length === 0) return map
    const mf = this.schema.messageFolders
    const rows = await this.db.all(
      sql`select ${mf.messageId} as message_id, ${mf.folderId} as folder_id from ${mf}
          where ${mf.userId} = ${userId} and ${mf.messageId} in (${sql.join(
            messageIds.map((id) => sql`${id}`),
            sql`, `,
          )})
          order by ${mf.folderId}`,
    )
    for (const row of rows) {
      const id = String(row.message_id)
      const list = map.get(id) ?? []
      list.push(String(row.folder_id))
      map.set(id, list)
    }
    return map
  }
}

function rowToMeta(row: Row, attachmentRows: Row[]): StoredMessageMeta {
  return {
    id: toStr(row.id),
    rawPath: toStr(row.raw_path),
    receivedAt: toStr(row.received_at),
    from: toStr(row.from_addr),
    to: toStrArray(row.to_json),
    cc: toStrArray(row.cc_json),
    bcc: toStrArray(row.bcc_json),
    subject: toStr(row.subject),
    messageId: toStrOrNull(row.message_id),
    inReplyTo: toStrOrNull(row.in_reply_to),
    references: toStrArray(row.references_json),
    size: toInt(row.size),
    snippet: toStr(row.snippet),
    namespaceId: toStr(row.namespace_id) || 'default',
    attachments: attachmentRows.map((a) => ({
      id: toStr(a.id),
      path: toStr(a.path),
      filename: toStr(a.filename),
      mimeType: toStr(a.mime_type),
      size: toInt(a.size),
    })),
  }
}

export function encodeCursor(offset: number): string {
  return Buffer.from(String(offset), 'utf8').toString('base64url')
}

export function decodeCursor(cursor: string | undefined): number {
  if (!cursor) return 0
  const raw = Buffer.from(cursor, 'base64url').toString('utf8')
  const n = Number(raw)
  return Number.isInteger(n) && n >= 0 ? n : 0
}

/** Strict form of decodeCursor: the API edge rejects bogus cursors instead of
 *  silently restarting at page 1 (critic-backend M3). Storage stays lenient. */
export function isValidCursor(cursor: string): boolean {
  const raw = Buffer.from(cursor, 'base64url').toString('utf8')
  const n = Number(raw)
  return raw !== '' && Number.isInteger(n) && n >= 0
}

export function newMessageId(): string {
  return newId('msg')
}
