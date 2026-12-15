// FolderStore — per-user folders with multi-assignment (Gmail labels), plus the
// system folders Inbox/Starred/Archive as ordinary rows flagged system=true
// (ARCHITECTURE §9.3). Every user, anonymous included, owns their own set.
import { sql } from 'drizzle-orm'
import type { FolderStore } from '../contracts.js'
import type { Folder } from '@mailcollect/shared'
import type { Db, Logger } from './db.js'
import type { StorageSchema } from './schema/types.js'
import { SYSTEM_FOLDERS } from './constants.js'
import { newId, nowIso } from './ids.js'
import { toBool, toStr } from './rows.js'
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
    for (const name of SYSTEM_FOLDERS) {
      await this.db.run(
        sql`insert into ${f} (${bare(f.id)}, ${bare(f.userId)}, ${bare(f.name)}, ${bare(f.system)}, ${bare(f.createdAt)})
            values (${newId('fld')}, ${userId}, ${name}, ${true}, ${createdAt})
            on conflict do nothing`,
      )
    }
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

  /** Message count per folder, for the sidebar. */
  async folderCounts(userId: string): Promise<Record<string, number>> {
    const mf = this.schema.messageFolders
    const st = this.schema.messageState
    const rows = await this.db.all(
      sql`select ${mf.folderId} as folder_id, count(*) as n
          from ${mf}
          left join ${st} on ${st.userId} = ${userId} and ${st.messageId} = ${mf.messageId}
          where ${mf.userId} = ${userId} and coalesce(${st.deleted}, ${this.db.f.falseLit}) = ${this.db.f.falseLit}
          group by ${mf.folderId}`,
    )
    const out: Record<string, number> = {}
    for (const row of rows) out[toStr(row.folder_id)] = Number(row.n ?? 0)
    return out
  }
}
