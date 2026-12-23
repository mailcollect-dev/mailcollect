// IMAP mailbox view over MailCollect storage.
//
// Mapping decisions (documented in docs/IMAP.md and the module header of server.ts):
//  * mailboxes = MailCollect folders (system Inbox/Starred/Archive + user folders);
//    the INBOX view keeps the webmail archive exclusion (messages carrying an
//    Archive assignment are hidden from INBOX, exactly like GET /messages?folder=inbox).
//  * UID space lives in imap_uids/imap_mailboxes (migration 0005): UIDs are
//    allocated lazily in arrival order (receivedAt, id) and never reused;
//    UIDVALIDITY is created once per mailbox row and changes only if the
//    mailbox (folder) is deleted and recreated.
//  * Flags: \Seen <-> message_state.read, \Flagged <-> message_state.starred,
//    \Deleted <-> imap_uids.deleted (per mailbox, shared across sessions).
//  * EXPUNGE = delete-for-this-user: softDelete() + drop the mailbox UID row, so
//    the REST/UI view and every folder hide the message (same semantics as
//    DELETE /messages/:id and as POP3 honoring REST soft-deletes).
//  * Starred is a virtual flag mailbox: COPY/MOVE into or out of it toggles the
//    starred flag instead of raw membership rows.

import { randomInt } from 'node:crypto'
import { sql } from 'drizzle-orm'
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
}

export interface ImapMailboxView {
  folder: Folder
  uidvalidity: number
  uidnext: number
  subscribed: boolean
  entries: ImapEntry[]
}

// One in-process lock per (user, folder) so concurrent sessions cannot allocate
// overlapping UID sequences.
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
      sql`select ${mb.uidvalidity} as uidvalidity, ${mb.uidnext} as uidnext, ${mb.subscribed} as subscribed
          from ${mb} where ${mb.userId} = ${userId} and ${mb.folderId} = ${folderId}`,
    )
    if (!row) return null
    return {
      uidvalidity: toInt(row.uidvalidity, 1),
      uidnext: toInt(row.uidnext, 1),
      subscribed: toBool(row.subscribed),
    }
  }
  const existing = await read()
  if (existing) return existing
  const uidvalidity = randomInt(1, 2147483647)
  await storage.db.run(
    sql`insert into ${mb} (${bare(mb.userId)}, ${bare(mb.folderId)}, ${bare(mb.uidvalidity)}, ${bare(mb.uidnext)}, ${bare(mb.subscribed)})
        values (${userId}, ${folderId}, ${uidvalidity}, ${1}, ${defaultSubscribed})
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

/** Load a folder's IMAP view, allocating UIDs for newly visible messages. */
export async function syncMailbox(
  storage: ImapStorage,
  userId: string,
  folder: Folder,
): Promise<ImapMailboxView> {
  return withLock(`${userId}:${folder.id}`, async () => {
    const meta = await ensureMailboxRow(storage, userId, folder.id)
    const visible = await collectVisible(storage, userId, folder)
    const sorted = [...visible].sort(sortArrival)

    const uidTable = storage.schema.imapUids
    const mbox = storage.schema.imapMailboxes
    const rows = await storage.db.all(
      sql`select ${uidTable.messageId} as message_id, ${uidTable.uid} as uid, ${uidTable.deleted} as deleted
          from ${uidTable} where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id}`,
    )
    const byMessage = new Map<string, { uid: number; deleted: boolean }>()
    for (const r of rows) byMessage.set(toStr(r.message_id), { uid: toInt(r.uid), deleted: toBool(r.deleted) })

    const missing = sorted.filter((m) => !byMessage.has(m.id))
    let uidnext = meta.uidnext
    if (missing.length > 0) {
      await storage.db.transaction(async (tx) => {
        const cur = await tx.get(
          sql`select ${mbox.uidnext} as uidnext from ${mbox}
              where ${mbox.userId} = ${userId} and ${mbox.folderId} = ${folder.id}`,
        )
        const maxRow = await tx.get(
          sql`select max(${uidTable.uid}) as maxuid from ${uidTable}
              where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id}`,
        )
        let next = Math.max(toInt(cur?.uidnext, 1), toInt(maxRow?.maxuid, 0) + 1)
        const created = nowIso()
        for (const m of missing) {
          if (next > UID_MAX) throw new Error('IMAP UID space exhausted')
          const uid = next
          next += 1
          await tx.run(
            sql`insert into ${uidTable} (${bare(uidTable.userId)}, ${bare(uidTable.folderId)}, ${bare(uidTable.messageId)}, ${bare(uidTable.uid)}, ${bare(uidTable.deleted)}, ${bare(uidTable.createdAt)})
                values (${userId}, ${folder.id}, ${m.id}, ${uid}, ${false}, ${created})
                on conflict (${bare(uidTable.userId)}, ${bare(uidTable.folderId)}, ${bare(uidTable.messageId)}) do nothing`,
          )
          byMessage.set(m.id, { uid, deleted: false })
        }
        await tx.run(
          sql`update ${mbox} set ${bare(mbox.uidnext)} = ${next}
              where ${mbox.userId} = ${userId} and ${mbox.folderId} = ${folder.id}`,
        )
        uidnext = next
      })
    }

    const entries: ImapEntry[] = []
    for (const m of sorted) {
      const u = byMessage.get(m.id)
      if (!u) continue
      entries.push({
        seq: 0,
        uid: u.uid,
        id: m.id,
        receivedAt: m.receivedAt,
        size: m.size,
        subject: m.subject,
        from: m.from,
        read: m.read,
        starred: m.starred,
        deleted: u.deleted,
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
      entries,
    }
  })
}

/** Allocate (or fetch) the UID of one message in a folder, even if not currently visible. */
export async function ensureUidForMessage(
  storage: ImapStorage,
  userId: string,
  folder: Folder,
  messageId: string,
): Promise<{ uid: number; uidvalidity: number }> {
  return withLock(`${userId}:${folder.id}`, async () => {
    const meta = await ensureMailboxRow(storage, userId, folder.id)
    const uidTable = storage.schema.imapUids
    const mbox = storage.schema.imapMailboxes
    const existing = await storage.db.get(
      sql`select ${uidTable.uid} as uid from ${uidTable}
          where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id} and ${uidTable.messageId} = ${messageId}`,
    )
    if (existing) return { uid: toInt(existing.uid), uidvalidity: meta.uidvalidity }
    const uid = await storage.db.transaction(async (tx) => {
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
      await tx.run(
        sql`insert into ${uidTable} (${bare(uidTable.userId)}, ${bare(uidTable.folderId)}, ${bare(uidTable.messageId)}, ${bare(uidTable.uid)}, ${bare(uidTable.deleted)}, ${bare(uidTable.createdAt)})
            values (${userId}, ${folder.id}, ${messageId}, ${next}, ${false}, ${nowIso()})
            on conflict (${bare(uidTable.userId)}, ${bare(uidTable.folderId)}, ${bare(uidTable.messageId)}) do nothing`,
      )
      await tx.run(
        sql`update ${mbox} set ${bare(mbox.uidnext)} = ${next + 1}
            where ${mbox.userId} = ${userId} and ${mbox.folderId} = ${folder.id}`,
      )
      return next
    })
    return { uid, uidvalidity: meta.uidvalidity }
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

export async function applyFlagChanges(
  storage: ImapStorage,
  userId: string,
  folder: Folder,
  entry: ImapEntry,
  changes: FlagChanges,
): Promise<void> {
  const patch: { read?: boolean; starred?: boolean } = {}
  if (changes.read !== undefined && changes.read !== entry.read) patch.read = changes.read
  if (changes.starred !== undefined && changes.starred !== entry.starred) patch.starred = changes.starred
  if (Object.keys(patch).length > 0) {
    await storage.messages.setState(userId, entry.id, patch)
  }
  if (changes.deleted !== undefined && changes.deleted !== entry.deleted) {
    const uidTable = storage.schema.imapUids
    await storage.db.run(
      sql`update ${uidTable} set ${bare(uidTable.deleted)} = ${changes.deleted}
          where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id} and ${uidTable.messageId} = ${entry.id}`,
    )
  }
  if (changes.read !== undefined) entry.read = changes.read
  if (changes.starred !== undefined) entry.starred = changes.starred
  if (changes.deleted !== undefined) entry.deleted = changes.deleted
}

/** EXPUNGE semantics: delete-for-this-user (soft delete) + drop the mailbox UID row. */
export async function expungeEntries(
  storage: ImapStorage,
  userId: string,
  folder: Folder,
  entries: ImapEntry[],
): Promise<void> {
  const uidTable = storage.schema.imapUids
  for (const e of entries) {
    await storage.messages.softDelete(userId, e.id)
    await storage.db.run(
      sql`delete from ${uidTable}
          where ${uidTable.userId} = ${userId} and ${uidTable.folderId} = ${folder.id} and ${uidTable.messageId} = ${e.id}`,
    )
  }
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
): Promise<void> {
  if (src.id === dst.id) return
  for (const e of entries) {
    await addToFolder(storage, userId, dst, e.id)
    await removeFromFolder(storage, userId, src, e.id)
  }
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
  // UIDVALIDITY and UID rows ride on the stable folder id — nothing to migrate.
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
): Promise<AppendResult> {
  const meta = await ingestMessage(
    { files: storage.files, messages: storage.messages, bus, logger },
    raw,
    { from: '', rcptTo: [user.email] },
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
    size: parsed.size,
    rawPath: parsed.rawPath,
    bodyText: parsed.bodyText ?? '',
    headers: parsed.headers ?? {},
  }
}