// IMAP mailbox view over MailCollect storage.
//
// Mapping decisions (documented in docs/IMAP.md and the module header of server.ts):
//  * mailboxes = MailCollect folders (system Inbox/Starred/Archive + user folders);
//    the INBOX view keeps the webmail archive exclusion (messages carrying an
//    Archive assignment are hidden from INBOX, exactly like GET /messages?folder=inbox).
//  * UID space lives in imap_uids/imap_mailboxes (migrations 0005/0006): UIDs are
//    allocated lazily in arrival order (receivedAt, id) and never reused;
//    UIDVALIDITY is created once per mailbox row and changes only if the
//    mailbox (folder) is deleted and recreated.
//  * Flags: \Seen <-> message_state.read, \Flagged <-> message_state.starred,
//    \Deleted <-> imap_uids.deleted (per mailbox, shared across sessions).
//  * EXPUNGE = delete-for-this-user: softDelete() + mark the mailbox UID row
//    absent + remember the expunged UID with its mod-sequence (QRESYNC). The
//    REST/UI view and every folder hide the message (same semantics as
//    DELETE /messages/:id).
//  * Starred is a virtual flag mailbox: COPY/MOVE into or out of it toggles the
//    starred flag instead of raw membership rows.
//  * CONDSTORE/QRESYNC: every mailbox has a monotonic highestmodseq; every
//    message row caches seen/flagged/present plus its own modseq. syncMailbox
//    reconciles the cached state against the live view, so flag/folder changes
//    made outside IMAP (web UI / REST) get a mod-sequence too.

import { randomInt } from 'node:crypto'
import { sql, type SQL } from 'drizzle-orm'
import type { Folder, MessageSummary } from '@mailcollect/shared'
import type { StorageHandles } from '../storage/index.js'
import type { EventBus } from '../contracts.js'
import { toBool, toInt, toStr } from '../storage/rows.js'
import { bare } from '../storage/sql-dialect.js'
import { nowIso } from '../storage/ids.js'
import { ingestMessage, type IngestLogger } from '../smtp/ingest.js'

export type ImapStorage = Pick<StorageHandles, 'db' | 'schema' | 'messages' | 'folders' | 'files' | 'users'>

const PAGE_LIMIT = 200
const MAX_PAGES = 50 // 10k messages per mailbox view (dev catcher)
export const UID_MAX = 4294967295

export interface ImapEntry {
  seq: number
  uid: number
  id: string // storage message id
  receivedAt: string
  size: number
  subject: string
  from: string
  read: boolean
  starred: boolean
  deleted: boolean // \Deleted flag in this mailbox
  modseq: number // per-message mod-sequence in this mailbox (CONDSTORE)
}

export interface ImapMailboxView {
  folder: Folder
  uidvalidity: number
  uidnext: number
  subscribed: boolean
  highestmodseq: number
  entries: ImapEntry[]
}

// One in-process lock per (user, folder) so concurrent sessions cannot allocate
// overlapping UID sequences or race the sync reconciliation.
const locks = new Map<string, Promise<unknown>>()

async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve()
  const run = prev.then(fn, fn)
  const guard = run.then(
    () => undefined,
    () => undefined,
  )
  locks.set(key, guard)
  try {
    return await run
  } finally {
    if (locks.get(key) === guard) locks.delete(key)
  }
}

export function isSystemFolder(folder: Folder, name: string): boolean {
  return folder.system && folder.name.toLowerCase() === name
}

interface MailboxRow {
  uidvalidity: number
  uidnext: number
  subscribed: boolean
  highestmodseq: number
}

interface Queryable {
  get(query: SQL): Promise<Record<string, unknown> | undefined>
}

/** Atomically bump a mailbox's mod-sequence counter and return the new value. */
async function nextModseq(
  q: Queryable,
  schema: ImapStorage['schema'],
  userId: string,
  folderId: string,
): Promise<number> {
  const mbox = schema.imapMailboxes
  const row = await q.get(
    sql`update ${mbox} set ${bare(mbox.highestmodseq)} = ${bare(mbox.highestmodseq)} + 1
        where ${mbox.userId} = ${userId} and ${mbox.folderId} = ${folderId}
        returning ${mbox.highestmodseq} as highestmodseq`,
  )
  if (!row) throw new Error('imap_mailboxes row missing for modseq bump')
  return toInt(row.highestmodseq, 1)
}

export async function currentHighestModseq(storage: ImapStorage, userId: string, folderId: string): Promise<number> {
  const row = await ensureMailboxRow(storage, userId, folderId)
  return row.highestmodseq
}

async function ensureMailboxRow(
  storage: ImapStorage,
  userId: string,
  folderId: string,
  defaultSubscribed = true,
): Promise<MailboxRow> {
  const mb = storage.schema.imapMailboxes
  const read = async (): Promise<MailboxRow | null> => {
    const row = await storage.db.get(
      sql`select ${mb.uidvalidity} as uidvalidity, ${mb.uidnext} as uidnext, ${mb.subscribed} as subscribed,
                ${mb.highestmodseq} as highestmodseq
          from ${mb} where ${mb.userId} = ${userId} and ${mb.folderId} = ${folderId}`,
    )
    if (!row) return null
    return {
      uidvalidity: toInt(row.uidvalidity, 1),
      uidnext: toInt(row.uidnext, 1),
      subscribed: toBool(row.subscribed),
      highestmodseq: toInt(row.highestmodseq, 1),
    }
  }
  const existing = await read()
  if (existing) return existing
  const uidvalidity = randomInt(1, 2147483647)
  await storage.db.run(
    sql`insert into ${mb} (${bare(mb.userId)}, ${bare(mb.folderId)}, ${bare(mb.uidvalidity)}, ${bare(mb.uidnext)}, ${bare(mb.subscribed)}, ${bare(mb.highestmodseq)})
        values (${userId}, ${folderId}, ${uidvalidity}, ${1}, ${defaultSubscribed}, ${1})
        on conflict (${bare(mb.userId)}, ${bare(mb.folderId)}) do nothing`,
  )
  const created = await read()
  if (!created) throw new Error('imap_mailboxes row could not be created')
  return created
}

export async function resolveFolder(storage: ImapStorage, userId: string, mailboxName: string): Promise<Folder | null> {
  return storage.folders.findFolder(userId, mailboxName)
}

export async function listMailboxes(storage: ImapStorage, userId: string): Promise<Array<Folder & { subscribed: boolean }>> {
  await storage.folders.ensureSystemFolders(userId)
  const folders = await storage.folders.listFolders(userId)
  const mb = storage.schema.imapMailboxes
  const rows = await storage.db.all(
    sql`select ${mb.folderId} as folder_id, ${mb.subscribed} as subscribed
        from ${mb} where ${mb.userId} = ${userId}`,
  )
  const subscribedByFolder = new Map<string, boolean>()
  for (const r of rows) subscribedByFolder.set(toStr(r.folder_id), toBool(r.subscribed))
  return folders.map((f) => ({ ...f, subscribed: subscribedByFolder.get(f.id) ?? true }))
}

export async function setSubscribed(
  storage: ImapStorage,
  userId: string,
  folder: Folder,
  subscribed: boolean,
): Promise<void> {
  await ensureMailboxRow(storage, userId, folder.id, subscribed)
  const mb = storage.schema.imapMailboxes
  await storage.db.run(
    sql`update ${mb} set ${bare(mb.subscribed)} = ${subscribed}
        where ${mb.userId} = ${userId} and ${mb.folderId} = ${folder.id}`,
  )
}

async function collectVisible(
  storage: ImapStorage,
  userId: string,
  folder: Folder,
): Promise<MessageSummary[]> {
  const collected: MessageSummary[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await storage.messages.list(userId, { folder: folder.id, limit: PAGE_LIMIT, cursor })
    collected.push(...res.items)
    if (!res.nextCursor) break
    cursor = res.nextCursor
  }
  return collected
}

function sortArrival(a: { receivedAt: string; id: string }, b: { receivedAt: string; id: string }): number {
  if (a.receivedAt !== b.receivedAt) return a.receivedAt < b.receivedAt ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

interface UidRowState {
  uid: number
  deleted: boolean
  present: boolean
  seen: boolean
  flagged: boolean
  modseq: number
}

/**
 * Load a folder's IMAP view, allocating UIDs for newly visible messages and
 * reconciling mod-sequences against the live view. This is the single place
 * where changes made outside IMAP (web UI / REST / ingest) are turned into
 * mailbox and per-message mod-sequence bumps.
 */
export async function syncMailbox(
  storage: ImapStorage,
  userId: string,
  folder: Folder,
): Promise<ImapMailboxView> {
  return withLock(`${userId}:${folder.id}`, async () => {
    const meta = await ensureMailboxRow(storage, userId, folder.id)
    const visible = await collectVisible(storage, userId, folder)
    const sorted = [...visible].sort(sortArrival)
    const visibleById = new Map(sorted.map((m) => [m.id, m]))

    const uidTable = storage.schema.imapUids
    const mbox = storage.schema.imapMailboxes
    const expTable = storage.schema.imapExpunged
    const rows = await storage.db.all(
      sql`select ${uidTable.messageId} as message_id, ${uidTable.uid} as uid, ${uidTable.deleted} as deleted,
                ${uidTable.present} as present, ${uidTable.seen} as seen, ${uidTable.flagged} as flagged,
                ${uidTable.modseq} as modseq
          from ${uidTable} where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id}`,
    )
    const byMessage = new Map<string, UidRowState>()
    for (const r of rows) {
      byMessage.set(toStr(r.message_id), {
        uid: toInt(r.uid),
        deleted: toBool(r.deleted),
        present: toBool(r.present),
        seen: toBool(r.seen),
        flagged: toBool(r.flagged),
        modseq: toInt(r.modseq, 1),
      })
    }

    let uidnext = meta.uidnext
    let highest = meta.highestmodseq
    await storage.db.transaction(async (tx) => {
      const cur = await tx.get(
        sql`select ${mbox.uidnext} as uidnext, ${mbox.highestmodseq} as highestmodseq from ${mbox}
            where ${mbox.userId} = ${userId} and ${mbox.folderId} = ${folder.id}`,
      )
      const maxRow = await tx.get(
        sql`select max(${uidTable.uid}) as maxuid from ${uidTable}
            where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id}`,
      )
      let nextUid = Math.max(toInt(cur?.uidnext, 1), toInt(maxRow?.maxuid, 0) + 1)
      const startUidnext = toInt(cur?.uidnext, 1)
      highest = Math.max(highest, toInt(cur?.highestmodseq, 1))
      const bump = async (): Promise<number> => {
        const m = await nextModseq(tx, storage.schema, userId, folder.id)
        highest = Math.max(highest, m)
        return m
      }
      const created = nowIso()

      const touchRow = async (
        messageId: string,
        sets: {
          uid?: number
          present?: boolean
          deleted?: boolean
          seen?: boolean
          flagged?: boolean
          modseq: number
          resetDeleted?: boolean
        },
      ): Promise<void> => {
        if (sets.uid !== undefined) {
          await tx.run(
            sql`insert into ${uidTable} (${bare(uidTable.userId)}, ${bare(uidTable.folderId)}, ${bare(uidTable.messageId)}, ${bare(uidTable.uid)}, ${bare(uidTable.deleted)}, ${bare(uidTable.createdAt)}, ${bare(uidTable.present)}, ${bare(uidTable.seen)}, ${bare(uidTable.flagged)}, ${bare(uidTable.modseq)})
                values (${userId}, ${folder.id}, ${messageId}, ${sets.uid}, ${false}, ${created}, ${true}, ${sets.seen ?? false}, ${sets.flagged ?? false}, ${sets.modseq})
                on conflict (${bare(uidTable.userId)}, ${bare(uidTable.folderId)}, ${bare(uidTable.messageId)}) do nothing`,
          )
        } else {
          await tx.run(
            sql`update ${uidTable} set
                  ${bare(uidTable.present)} = ${sets.present ?? true},
                  ${bare(uidTable.deleted)} = ${sets.resetDeleted ? false : (sets.deleted ?? false)},
                  ${bare(uidTable.seen)} = ${sets.seen ?? false},
                  ${bare(uidTable.flagged)} = ${sets.flagged ?? false},
                  ${bare(uidTable.modseq)} = ${sets.modseq}
                where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id} and ${uidTable.messageId} = ${messageId}`,
          )
        }
      }

      // 1. Newly visible messages without a UID row.
      for (const m of sorted) {
        if (byMessage.has(m.id)) continue
        if (nextUid > UID_MAX) throw new Error('IMAP UID space exhausted')
        const uid = nextUid
        nextUid += 1
        const modseq = await bump()
        await touchRow(m.id, { uid, seen: m.read, flagged: m.starred, modseq })
        byMessage.set(m.id, { uid, deleted: false, present: true, seen: m.read, flagged: m.starred, modseq })
      }

      // 2. Existing rows: returning messages, flag drift, vanished messages.
      for (const [msgId, row] of byMessage) {
        const item = visibleById.get(msgId)
        if (item && !row.present) {
          const modseq = await bump()
          await touchRow(msgId, {
            present: true,
            resetDeleted: true,
            seen: item.read,
            flagged: item.starred,
            modseq,
          })
          await tx.run(
            sql`delete from ${expTable} where ${expTable.userId} = ${userId} and ${expTable.folderId} = ${folder.id} and ${expTable.uid} = ${row.uid}`,
          )
          row.present = true
          row.deleted = false
          row.seen = item.read
          row.flagged = item.starred
          row.modseq = modseq
        } else if (item && row.present) {
          if (row.seen !== item.read || row.flagged !== item.starred) {
            const modseq = await bump()
            await tx.run(
              sql`update ${uidTable} set ${bare(uidTable.seen)} = ${item.read}, ${bare(uidTable.flagged)} = ${item.starred}, ${bare(uidTable.modseq)} = ${modseq}
                  where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id} and ${uidTable.messageId} = ${msgId}`,
            )
            row.seen = item.read
            row.flagged = item.starred
            row.modseq = modseq
          }
        } else if (!item && row.present) {
          const modseq = await bump()
          await tx.run(
            sql`update ${uidTable} set ${bare(uidTable.present)} = ${false}, ${bare(uidTable.deleted)} = ${false}, ${bare(uidTable.modseq)} = ${modseq}
                where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id} and ${uidTable.messageId} = ${msgId}`,
          )
          await tx.run(
            sql`insert into ${expTable} (${bare(expTable.userId)}, ${bare(expTable.folderId)}, ${bare(expTable.uid)}, ${bare(expTable.modseq)}, ${bare(expTable.expungedAt)})
                values (${userId}, ${folder.id}, ${row.uid}, ${modseq}, ${nowIso()})
                on conflict (${bare(expTable.userId)}, ${bare(expTable.folderId)}, ${bare(expTable.uid)}) do update set
                  ${bare(expTable.modseq)} = ${modseq}, ${bare(expTable.expungedAt)} = ${nowIso()}`,
          )
          row.present = false
          row.deleted = false
          row.modseq = modseq
        }
      }

      if (nextUid !== startUidnext) {
        await tx.run(
          sql`update ${mbox} set ${bare(mbox.uidnext)} = ${nextUid}
              where ${mbox.userId} = ${userId} and ${mbox.folderId} = ${folder.id}`,
        )
      }
      uidnext = nextUid
    })

    const entries: ImapEntry[] = []
    for (const m of sorted) {
      const row = byMessage.get(m.id)
      if (!row) continue
      entries.push({
        seq: 0,
        uid: row.uid,
        id: m.id,
        receivedAt: m.receivedAt,
        size: m.size,
        subject: m.subject,
        from: m.from,
        read: m.read,
        starred: m.starred,
        deleted: row.deleted,
        modseq: row.modseq,
      })
    }
    entries.sort((a, b) => a.uid - b.uid)
    entries.forEach((e, idx) => {
      e.seq = idx + 1
    })
    return {
      folder,
      uidvalidity: meta.uidvalidity,
      uidnext,
      subscribed: meta.subscribed,
      highestmodseq: highest,
      entries,
    }
  })
}

/**
 * Allocate (or fetch) the UID of one message in a folder, even if not currently
 * visible. Re-adding a message that was marked absent sets present=1, clears
 * its expunged record and bumps the mailbox mod-sequence (CONDSTORE add).
 */
export async function ensureUidForMessage(
  storage: ImapStorage,
  userId: string,
  folder: Folder,
  messageId: string,
): Promise<{ uid: number; uidvalidity: number; modseq: number }> {
  return withLock(`${userId}:${folder.id}`, async () => {
    const meta = await ensureMailboxRow(storage, userId, folder.id)
    const uidTable = storage.schema.imapUids
    const mbox = storage.schema.imapMailboxes
    const expTable = storage.schema.imapExpunged
    const existing = await storage.db.get(
      sql`select ${uidTable.uid} as uid, ${uidTable.present} as present, ${uidTable.modseq} as modseq
          from ${uidTable}
          where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id} and ${uidTable.messageId} = ${messageId}`,
    )
    const state = await storage.messages.state(userId, messageId)
    const seenNow = state?.read ?? false
    const flaggedNow = state?.starred ?? false

    const result = await storage.db.transaction(async (tx) => {
      if (existing) {
        const uid = toInt(existing.uid)
        if (toBool(existing.present)) return { uid, modseq: toInt(existing.modseq, 1) }
        const modseq = await nextModseq(tx, storage.schema, userId, folder.id)
        await tx.run(
          sql`update ${uidTable} set ${bare(uidTable.present)} = ${true}, ${bare(uidTable.deleted)} = ${false},
                ${bare(uidTable.seen)} = ${seenNow}, ${bare(uidTable.flagged)} = ${flaggedNow}, ${bare(uidTable.modseq)} = ${modseq}
              where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id} and ${uidTable.messageId} = ${messageId}`,
        )
        await tx.run(
          sql`delete from ${expTable} where ${expTable.userId} = ${userId} and ${expTable.folderId} = ${folder.id} and ${expTable.uid} = ${uid}`,
        )
        return { uid, modseq }
      }
      const cur = await tx.get(
        sql`select ${mbox.uidnext} as uidnext from ${mbox}
            where ${mbox.userId} = ${userId} and ${mbox.folderId} = ${folder.id}`,
      )
      const maxRow = await tx.get(
        sql`select max(${uidTable.uid}) as maxuid from ${uidTable}
            where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id}`,
      )
      const next = Math.max(toInt(cur?.uidnext, 1), toInt(maxRow?.maxuid, 0) + 1)
      if (next > UID_MAX) throw new Error('IMAP UID space exhausted')
      const modseq = await nextModseq(tx, storage.schema, userId, folder.id)
      await tx.run(
        sql`insert into ${uidTable} (${bare(uidTable.userId)}, ${bare(uidTable.folderId)}, ${bare(uidTable.messageId)}, ${bare(uidTable.uid)}, ${bare(uidTable.deleted)}, ${bare(uidTable.createdAt)}, ${bare(uidTable.present)}, ${bare(uidTable.seen)}, ${bare(uidTable.flagged)}, ${bare(uidTable.modseq)})
            values (${userId}, ${folder.id}, ${messageId}, ${next}, ${false}, ${nowIso()}, ${true}, ${seenNow}, ${flaggedNow}, ${modseq})
            on conflict (${bare(uidTable.userId)}, ${bare(uidTable.folderId)}, ${bare(uidTable.messageId)}) do nothing`,
      )
      await tx.run(
        sql`update ${mbox} set ${bare(mbox.uidnext)} = ${next + 1}
            where ${mbox.userId} = ${userId} and ${mbox.folderId} = ${folder.id}`,
      )
      return { uid: next, modseq }
    })
    return { uid: result.uid, uidvalidity: meta.uidvalidity, modseq: result.modseq }
  })
}

// ---------------- flags / mutations ----------------

export function flagsOf(entry: { read: boolean; starred: boolean; deleted: boolean }): string[] {
  const flags: string[] = []
  if (entry.read) flags.push('\\Seen')
  if (entry.starred) flags.push('\\Flagged')
  if (entry.deleted) flags.push('\\Deleted')
  return flags
}

export interface FlagChanges {
  read?: boolean
  starred?: boolean
  deleted?: boolean
}

/**
 * Apply flag changes to a message in a mailbox. No-op changes do not bump the
 * mod-sequence (RFC 7162 §3.1.11). Returns the new modseq, or null if nothing
 * changed.
 */
export async function applyFlagChanges(
  storage: ImapStorage,
  userId: string,
  folder: Folder,
  entry: ImapEntry,
  changes: FlagChanges,
): Promise<number | null> {
  return withLock(`${userId}:${folder.id}`, async () => {
  const nextRead = changes.read ?? entry.read
  const nextStarred = changes.starred ?? entry.starred
  const nextDeleted = changes.deleted ?? entry.deleted
  const readChanged = nextRead !== entry.read
  const starredChanged = nextStarred !== entry.starred
  const deletedChanged = nextDeleted !== entry.deleted
  if (!readChanged && !starredChanged && !deletedChanged) return null
  const patch: { read?: boolean; starred?: boolean } = {}
  if (readChanged) patch.read = nextRead
  if (starredChanged) patch.starred = nextStarred
  if (Object.keys(patch).length > 0) {
    await storage.messages.setState(userId, entry.id, patch)
  }
  const uidTable = storage.schema.imapUids
  const modseq = await storage.db.transaction(async (tx) => {
    const m = await nextModseq(tx, storage.schema, userId, folder.id)
    await tx.run(
      sql`update ${uidTable} set ${bare(uidTable.seen)} = ${nextRead}, ${bare(uidTable.flagged)} = ${nextStarred},
            ${bare(uidTable.deleted)} = ${nextDeleted}, ${bare(uidTable.modseq)} = ${m}
          where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id} and ${uidTable.messageId} = ${entry.id}`,
    )
    return m
  })
  entry.read = nextRead
  entry.starred = nextStarred
  entry.deleted = nextDeleted
  entry.modseq = modseq
  return modseq

  })
}

export interface ExpungeResult {
  highestmodseq: number
  expunged: Array<{ uid: number; modseq: number }>
}

/**
 * EXPUNGE semantics: delete-for-this-user (soft delete) + mark the mailbox UID
 * row absent + remember the expunged UID with its mod-sequence for QRESYNC.
 */
export async function expungeEntries(
  storage: ImapStorage,
  userId: string,
  folder: Folder,
  entries: ImapEntry[],
): Promise<ExpungeResult> {
  return withLock(`${userId}:${folder.id}`, async () => {
  const uidTable = storage.schema.imapUids
  const expTable = storage.schema.imapExpunged
  const expunged: Array<{ uid: number; modseq: number }> = []
  let highestmodseq = 0
  for (const e of entries) {
    await storage.messages.softDelete(userId, e.id)
    const res = await storage.db.transaction(async (tx) => {
      const row = await tx.get(
        sql`select ${uidTable.uid} as uid from ${uidTable}
            where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id} and ${uidTable.messageId} = ${e.id}`,
      )
      if (!row) return null
      const uid = toInt(row.uid)
      const modseq = await nextModseq(tx, storage.schema, userId, folder.id)
      await tx.run(
        sql`update ${uidTable} set ${bare(uidTable.present)} = ${false}, ${bare(uidTable.deleted)} = ${false}, ${bare(uidTable.modseq)} = ${modseq}
            where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id} and ${uidTable.messageId} = ${e.id}`,
      )
      await tx.run(
        sql`insert into ${expTable} (${bare(expTable.userId)}, ${bare(expTable.folderId)}, ${bare(expTable.uid)}, ${bare(expTable.modseq)}, ${bare(expTable.expungedAt)})
            values (${userId}, ${folder.id}, ${uid}, ${modseq}, ${nowIso()})
            on conflict (${bare(expTable.userId)}, ${bare(expTable.folderId)}, ${bare(expTable.uid)}) do update set
              ${bare(expTable.modseq)} = ${modseq}, ${bare(expTable.expungedAt)} = ${nowIso()}`,
      )
      return { uid, modseq }
    })
    if (res) {
      expunged.push(res)
      e.modseq = res.modseq
      highestmodseq = Math.max(highestmodseq, res.modseq)
    }
  }
  return { highestmodseq, expunged }

  })
}

/**
 * Record that a message left a mailbox without being deleted (MOVE source /
 * membership removal): mark the UID row absent and remember it as expunged.
 */
export async function markVanished(
  storage: ImapStorage,
  userId: string,
  folder: Folder,
  messageId: string,
): Promise<{ uid: number; modseq: number } | null> {
  return withLock(`${userId}:${folder.id}`, async () => {
  const uidTable = storage.schema.imapUids
  const expTable = storage.schema.imapExpunged
  const row = await storage.db.get(
    sql`select ${uidTable.uid} as uid, ${uidTable.present} as present from ${uidTable}
        where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id} and ${uidTable.messageId} = ${messageId}`,
  )
  if (!row) return null
  const uid = toInt(row.uid)
  const modseq = await storage.db.transaction(async (tx) => {
    const m = await nextModseq(tx, storage.schema, userId, folder.id)
    await tx.run(
      sql`update ${uidTable} set ${bare(uidTable.present)} = ${false}, ${bare(uidTable.deleted)} = ${false}, ${bare(uidTable.modseq)} = ${m}
          where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id} and ${uidTable.messageId} = ${messageId}`,
    )
    await tx.run(
      sql`insert into ${expTable} (${bare(expTable.userId)}, ${bare(expTable.folderId)}, ${bare(expTable.uid)}, ${bare(expTable.modseq)}, ${bare(expTable.expungedAt)})
          values (${userId}, ${folder.id}, ${uid}, ${m}, ${nowIso()})
          on conflict (${bare(expTable.userId)}, ${bare(expTable.folderId)}, ${bare(expTable.uid)}) do update set
            ${bare(expTable.modseq)} = ${m}, ${bare(expTable.expungedAt)} = ${nowIso()}`,
    )
    return m
  })
  return { uid, modseq }

  })
}

export interface ExpungedUid {
  uid: number
  modseq: number
}

export async function getExpungedSince(
  storage: ImapStorage,
  userId: string,
  folderId: string,
  modseq: number,
): Promise<ExpungedUid[]> {
  const expTable = storage.schema.imapExpunged
  const rows = await storage.db.all(
    sql`select ${expTable.uid} as uid, ${expTable.modseq} as modseq from ${expTable}
        where ${expTable.userId} = ${userId} and ${expTable.folderId} = ${folderId} and ${expTable.modseq} > ${modseq}
        order by ${expTable.uid} asc`,
  )
  return rows.map((r) => ({ uid: toInt(r.uid), modseq: toInt(r.modseq) }))
}

async function addToFolder(storage: ImapStorage, userId: string, folder: Folder, messageId: string): Promise<void> {
  if (isSystemFolder(folder, 'starred')) {
    await storage.messages.setState(userId, messageId, { starred: true })
  } else {
    await storage.messages.setFolder(userId, messageId, folder.id, true)
  }
}

async function removeFromFolder(storage: ImapStorage, userId: string, folder: Folder, messageId: string): Promise<void> {
  if (isSystemFolder(folder, 'starred')) {
    await storage.messages.setState(userId, messageId, { starred: false })
  } else {
    await storage.messages.setFolder(userId, messageId, folder.id, false)
  }
}

export async function copyMessages(
  storage: ImapStorage,
  userId: string,
  dst: Folder,
  entries: ImapEntry[],
): Promise<void> {
  for (const e of entries) await addToFolder(storage, userId, dst, e.id)
}

export async function moveMessages(
  storage: ImapStorage,
  userId: string,
  src: Folder,
  dst: Folder,
  entries: ImapEntry[],
): Promise<{ expunged: Array<{ uid: number; modseq: number }>; highestmodseq: number }> {
  const expunged: Array<{ uid: number; modseq: number }> = []
  let highestmodseq = 0
  if (src.id === dst.id) return { expunged, highestmodseq }
  for (const e of entries) {
    await addToFolder(storage, userId, dst, e.id)
    await removeFromFolder(storage, userId, src, e.id)
    const gone = await markVanished(storage, userId, src, e.id)
    if (gone) {
      expunged.push(gone)
      highestmodseq = Math.max(highestmodseq, gone.modseq)
    }
  }
  return { expunged, highestmodseq }
}

// ---------------- mailbox management ----------------

export type MailboxOpResult =
  | { ok: true; folder: Folder }
  | { ok: false; code: 'ALREADYEXISTS' | 'NONEXISTENT' | 'CANNOT' }

function validMailboxName(name: string): boolean {
  const t = name.trim()
  if (t.length === 0 || t.length > 100) return false
  if (t.startsWith('/') || t.endsWith('/') || t.includes('//')) return false
  return true
}

export async function createMailbox(storage: ImapStorage, userId: string, name: string): Promise<MailboxOpResult> {
  const trimmed = name.trim()
  if (!validMailboxName(trimmed)) return { ok: false, code: 'CANNOT' }
  if (trimmed.toLowerCase() === 'inbox') return { ok: false, code: 'ALREADYEXISTS' }
  const existing = await storage.folders.findFolder(userId, trimmed)
  if (existing) return { ok: false, code: 'ALREADYEXISTS' }
  const folder = await storage.folders.createFolder(userId, trimmed)
  await ensureMailboxRow(storage, userId, folder.id, false)
  return { ok: true, folder }
}

export async function renameMailbox(
  storage: ImapStorage,
  userId: string,
  fromName: string,
  toName: string,
): Promise<MailboxOpResult> {
  const from = await storage.folders.findFolder(userId, fromName)
  if (!from) return { ok: false, code: 'NONEXISTENT' }
  if (from.system) return { ok: false, code: 'CANNOT' }
  const trimmed = toName.trim()
  if (!validMailboxName(trimmed)) return { ok: false, code: 'CANNOT' }
  if (trimmed.toLowerCase() === 'inbox') return { ok: false, code: 'ALREADYEXISTS' }
  const existing = await storage.folders.findFolder(userId, trimmed)
  if (existing && existing.id !== from.id) return { ok: false, code: 'ALREADYEXISTS' }
  const renamed = await storage.folders.renameFolder(userId, from.id, trimmed)
  if (!renamed) return { ok: false, code: 'NONEXISTENT' }
  // UIDVALIDITY, UID map and mod-sequences ride on the stable folder id.
  return { ok: true, folder: renamed }
}

export async function deleteMailbox(storage: ImapStorage, userId: string, name: string): Promise<MailboxOpResult> {
  const folder = await storage.folders.findFolder(userId, name)
  if (!folder) return { ok: false, code: 'NONEXISTENT' }
  if (folder.system) return { ok: false, code: 'CANNOT' }
  const ok = await storage.folders.deleteFolder(userId, folder.id)
  if (!ok) return { ok: false, code: 'CANNOT' }
  return { ok: true, folder }
}

// ---------------- APPEND ----------------

export interface AppendResult {
  messageId: string
  uid: number
  uidvalidity: number
}

export async function appendMessage(
  storage: ImapStorage,
  bus: EventBus,
  logger: IngestLogger,
  user: { id: string; email: string },
  folder: Folder,
  raw: Buffer,
  flags: { seen: boolean; flagged: boolean },
  options?: { receivedAt?: string },
): Promise<AppendResult> {
  const meta = await ingestMessage(
    { files: storage.files, messages: storage.messages, bus, logger },
    raw,
    { from: '', rcptTo: [user.email] },
    options?.receivedAt ? { receivedAt: options.receivedAt } : undefined,
  )
  // insert() grants Inbox membership for every identity's Inbox; when the
  // client is appending into a different mailbox, move the appender's copy.
  const inbox = await storage.folders.findFolder(user.id, 'inbox')
  if (inbox && folder.id !== inbox.id) {
    await storage.messages.setFolder(user.id, meta.id, inbox.id, false)
  }
  await addToFolder(storage, user.id, folder, meta.id)
  const patch: { read?: boolean; starred?: boolean } = {}
  if (flags.seen) patch.read = true
  if (flags.flagged) patch.starred = true
  if (Object.keys(patch).length > 0) await storage.messages.setState(user.id, meta.id, patch)
  const { uid, uidvalidity } = await ensureUidForMessage(storage, user.id, folder, meta.id)
  return { messageId: meta.id, uid, uidvalidity }
}

// ---------------- detail loader (ENVELOPE / SEARCH) ----------------

export interface ImapDetail {
  id: string
  receivedAt: string
  from: string
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  messageId: string | null
  inReplyTo: string | null
  references: string[]
  size: number
  rawPath: string
  bodyText: string
  headers: Record<string, string>
}

export async function loadDetail(storage: ImapStorage, messageId: string): Promise<ImapDetail | null> {
  const parsed = await storage.messages.getParsed(messageId)
  if (!parsed) return null
  return {
    id: parsed.id,
    receivedAt: parsed.receivedAt,
    from: parsed.from,
    to: parsed.to ?? [],
    cc: parsed.cc ?? [],
    bcc: parsed.bcc ?? [],
    subject: parsed.subject,
    messageId: parsed.messageId,
    inReplyTo: parsed.inReplyTo,
    references: parsed.references ?? [],
    size: parsed.size,
    rawPath: parsed.rawPath,
    bodyText: parsed.bodyText ?? '',
    headers: parsed.headers ?? {},
  }
}