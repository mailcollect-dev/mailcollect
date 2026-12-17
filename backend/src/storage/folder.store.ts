// FolderStore — per-user folders with multi-assignment (Gmail labels), plus the
// system folders Inbox/Starred/Archive as ordinary rows flagged system=true
// (ARCHITECTURE §9.3). Every user, anonymous included, owns their own set.
import { sql } from 'drizzle-orm'
import type { FolderStore } from '../contracts.js'
import type { Folder } from '@mailcollect/shared'
import type { Db, Logger } from './db.js'
import type { StorageSchema } from './schema/types.js'
import { SYSTEM_FOLDERS } from './constants.js'
import type { ConditionCtx } from './conditions.js'
import { resolveVisibility, visibilityPredicate } from './visibility.js'
import { newId, nowIso } from './ids.js'
import { toBool, toStr, toStrOrNull } from './rows.js'
import { bare } from './sql-dialect.js'

export class SqlFolderStore implements FolderStore {
  constructor(
    private readonly db: Db,
    private readonly schema: StorageSchema,
    private readonly logger?: Logger,
  ) {}

  /** Idempotent: creates Inbox/Starred/Archive for the user when missing. */
  async ensureSystemFolders(userId: string): Promise<void> {
    const f = this.schema.folders
    const createdAt = nowIso()
    // Did the Inbox already exist? If not, this user predates existing messages
    // (e.g. an account created after SMTP captures started) — backfill their
    // Inbox membership so the parity-item-6 ingest rule holds retroactively.
    const hadInbox = await this.db.get(
      sql`select 1 as ok from ${f} where ${f.userId} = ${userId} and lower(${f.name}) = 'inbox' limit 1`,
    )
    for (const name of SYSTEM_FOLDERS) {
      await this.db.run(
        sql`insert into ${f} (${bare(f.id)}, ${bare(f.userId)}, ${bare(f.name)}, ${bare(f.system)}, ${bare(f.createdAt)})
            values (${newId('fld')}, ${userId}, ${name}, ${true}, ${createdAt})
            on conflict do nothing`,
      )
    }
    if (!hadInbox) await this.backfillInboxMembership(userId)
  }

  /** Grants Inbox membership for every already-stored message (new-user backfill). */
  private async backfillInboxMembership(userId: string): Promise<void> {
    const f = this.schema.folders
    const mf = this.schema.messageFolders
    const m = this.schema.messages
    await this.db.run(
      sql`insert into ${mf} (${bare(mf.userId)}, ${bare(mf.messageId)}, ${bare(mf.folderId)}, ${bare(mf.addedAt)})
          select ${userId}, ${m.id}, ${f.id}, ${nowIso()}
          from ${m}, ${f}
          where ${f.userId} = ${userId} and ${f.system} = ${this.db.f.trueLit} and lower(${f.name}) = 'inbox'
          on conflict (${bare(mf.userId)}, ${bare(mf.messageId)}, ${bare(mf.folderId)}) do nothing`,
    )
  }

  // ---------------- extras ----------------

  async listFolders(userId: string): Promise<Folder[]> {
    const f = this.schema.folders
    const rows = await this.db.all(
      sql`select ${f.id} as id, ${f.name} as name, ${f.system} as system
          from ${f} where ${f.userId} = ${userId}
          order by ${f.system} desc, ${f.name} asc`,
    )
    return rows.map((row) => ({ id: toStr(row.id), name: toStr(row.name), system: toBool(row.system) }))
  }

  async findFolder(userId: string, idOrName: string): Promise<Folder | null> {
    const f = this.schema.folders
    const row = await this.db.get(
      sql`select ${f.id} as id, ${f.name} as name, ${f.system} as system
          from ${f} where ${f.userId} = ${userId} and (${f.id} = ${idOrName} or lower(${f.name}) = lower(${idOrName}))
          limit 1`,
    )
    if (!row) return null
    return { id: toStr(row.id), name: toStr(row.name), system: toBool(row.system) }
  }

  /** Creates a user folder; an existing folder with the same (case-insensitive) name wins. */
  async createFolder(userId: string, name: string): Promise<Folder> {
    const trimmed = name.trim().slice(0, 100)
    if (!trimmed) throw new Error('folder name required')
    const existing = await this.findFolder(userId, trimmed)
    if (existing) return existing
    const f = this.schema.folders
    const id = newId('fld')
    try {
      await this.db.run(
        sql`insert into ${f} (${bare(f.id)}, ${bare(f.userId)}, ${bare(f.name)}, ${bare(f.system)}, ${bare(f.createdAt)})
            values (${id}, ${userId}, ${trimmed}, ${false}, ${nowIso()})`,
      )
    } catch (err) {
      // Lost a race against an identical name: return the winner instead of failing.
      const found = await this.findFolder(userId, trimmed)
      if (found) return found
      throw err
    }
    return { id, name: trimmed, system: false }
  }

  async renameFolder(userId: string, folderId: string, name: string): Promise<Folder | null> {
    const f = this.schema.folders
    const folder = await this.findFolder(userId, folderId)
    if (!folder) return null
    if (folder.system) {
      this.logger?.warn('refused to rename a system folder', { userId, folderId })
      return folder
    }
    const trimmed = name.trim().slice(0, 100)
    if (!trimmed) return folder
    await this.db.run(sql`update ${f} set ${bare(f.name)} = ${trimmed} where ${f.id} = ${folder.id} and ${f.userId} = ${userId}`)
    return { ...folder, name: trimmed }
  }

  /** System folders cannot be deleted; assignments go with the folder. */
  async deleteFolder(userId: string, folderId: string): Promise<boolean> {
    const f = this.schema.folders
    const folder = await this.findFolder(userId, folderId)
    if (!folder || folder.system) return false
    await this.db.run(sql`delete from ${f} where ${f.id} = ${folder.id} and ${f.userId} = ${userId}`)
    return true
  }

  /**
   * Per-folder totals + unread counts, visibility-scoped like GET /folders
   * (parity item 3): a message the caller cannot see must not inflate counts,
   * and the caller's own soft-deleted messages never count.
   * { counts: unread per folder, totals: total per folder } keyed by folder id.
   */
  async folderCountsDetailed(userId: string): Promise<{ counts: Record<string, number>; totals: Record<string, number> }> {
    const mf = this.schema.messageFolders
    const st = this.schema.messageState
    const m = this.schema.messages
    const s = this.schema.messageSearch
    const f = this.db.f
    const vis = await resolveVisibility(this.db, this.schema, userId, this.logger)
    const ctx: ConditionCtx = {
      messages: m,
      search: s,
      f,
      warn: this.logger?.warn,
    }
    const rows = await this.db.all(
      sql`select ${mf.folderId} as folder_id,
                 count(*) as total,
                 sum(case when coalesce(${st.read}, ${f.falseLit}) = ${f.falseLit} then 1 else 0 end) as unread
          from ${mf}
          join ${m} on ${m.id} = ${mf.messageId}
          left join ${st} on ${st.userId} = ${userId} and ${st.messageId} = ${mf.messageId}
          left join ${s} on ${s.messageId} = ${mf.messageId}
          where ${mf.userId} = ${userId}
            and coalesce(${st.deleted}, ${f.falseLit}) = ${f.falseLit}
            and ${visibilityPredicate(ctx, vis)}
          group by ${mf.folderId}`,
    )
    const counts: Record<string, number> = {}
    const totals: Record<string, number> = {}
    for (const row of rows) {
      const id = toStr(row.folder_id)
      totals[id] = Number(row.total ?? 0)
      counts[id] = Number(row.unread ?? 0)
    }

    // Inbox totals must match the Inbox LIST view (parity item 6): archived
    // messages keep their Inbox membership but leave the view, so subtract the
    // messages that also carry an Archive membership.
    const fo = this.schema.folders
    const inboxRow = await this.db.get(
      sql`select ${fo.id} as id from ${fo} where ${fo.userId} = ${userId} and ${fo.system} = ${this.db.f.trueLit} and lower(${fo.name}) = 'inbox' limit 1`,
    )
    const archiveRow = await this.db.get(
      sql`select ${fo.id} as id from ${fo} where ${fo.userId} = ${userId} and lower(${fo.name}) = 'archive' limit 1`,
    )
    const inboxId = toStrOrNull(inboxRow?.id)
    const archiveId = toStrOrNull(archiveRow?.id)
    if (inboxId && archiveId && totals[inboxId]) {
      // self-join via a plain SQL alias (the Db helper layer has no alias())
      const adj = await this.db.get(
        sql`select count(*) as total,
                   sum(case when coalesce(${st.read}, ${this.db.f.falseLit}) = ${this.db.f.falseLit} then 1 else 0 end) as unread
            from ${mf}
            join ${m} on ${m.id} = ${mf.messageId}
            join message_folders mf_a
              on mf_a.user_id = ${userId} and mf_a.message_id = ${mf.messageId} and mf_a.folder_id = ${archiveId}
            left join ${st} on ${st.userId} = ${userId} and ${st.messageId} = ${mf.messageId}
            left join ${s} on ${s.messageId} = ${mf.messageId}
            where ${mf.userId} = ${userId} and ${mf.folderId} = ${inboxId}
              and coalesce(${st.deleted}, ${this.db.f.falseLit}) = ${this.db.f.falseLit}
              and ${visibilityPredicate(ctx, vis)}`,
      )
      totals[inboxId] = Math.max(0, (totals[inboxId] ?? 0) - Number(adj?.total ?? 0))
      counts[inboxId] = Math.max(0, (counts[inboxId] ?? 0) - Number(adj?.unread ?? 0))
    }
    return { counts, totals }
  }

  /** Total message count per folder (sidebar rows), visibility-scoped. */
  async folderCounts(userId: string): Promise<Record<string, number>> {
    return (await this.folderCountsDetailed(userId)).totals
  }
}
