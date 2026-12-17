// Shared list/search/thread scoping for the mock (visibility + per-user state).
import type { ListQuery } from '@mailcollect/shared'
import type { StoredMessage, UserRecord } from './seed'
import { db } from './store'
import { isVisibleTo } from './visibility'

export function inSystemFolder(userId: string, msgId: string, kind: 'archive'): boolean {
  const st = db().states[userId]?.[msgId]
  return !!st?.folderIds.includes(`f_${userId}_${kind}`)
}

function systemFolderId(userId: string, name: 'Inbox'): string | undefined {
  return db().folders.find(f => f.userId === userId && f.system && f.name.toLowerCase() === name.toLowerCase())?.id
}

/**
 * L3 parity with the real backend (message.store buildListQuery): the Inbox
 * VIEW is membership-based — ingest grants the Inbox folder id, and a
 * folder-ids REPLACE that drops it (a "move to folder") leaves the Inbox view.
 * The Inbox view additionally excludes archived (integ-fix2 parity item 6).
 */
function inInboxView(userId: string, msgId: string): boolean {
  const inboxId = systemFolderId(userId, 'Inbox')
  const st = db().states[userId]?.[msgId]
  if (!st) return true // never-touched state: backend LEFT JOIN shows it too
  if (inboxId && !st.folderIds.includes(inboxId)) return false
  return !st.folderIds.includes(`f_${userId}_archive`)
}

function containsAll(haystacks: string[], needle: string): boolean {
  const n = needle.toLowerCase()
  return haystacks.some(h => h.toLowerCase().includes(n))
}

export function scopedMessages(user: UserRecord, q: Partial<ListQuery>): StoredMessage[] {
  const d = db()
  let out = d.messages.filter(m => {
    const st = d.states[user.id]?.[m.id]
    if (st?.deleted) return false
    return isVisibleTo(m, user)
  })
  const folder = typeof q.folder === 'string' ? q.folder.toLowerCase() : undefined
  if (folder === 'inbox') out = out.filter(m => inInboxView(user.id, m.id))
  else if (folder === 'archive') out = out.filter(m => inSystemFolder(user.id, m.id, 'archive'))
  else if (folder === 'starred') out = out.filter(m => !!d.states[user.id]?.[m.id]?.starred)
  else if (folder) {
    out = out.filter(m => (d.states[user.id]?.[m.id]?.folderIds ?? []).includes(q.folder as string))
  }
  if (q.read === 'read') out = out.filter(m => d.states[user.id]?.[m.id]?.read)
  if (q.read === 'unread') out = out.filter(m => !d.states[user.id]?.[m.id]?.read)
  if (q.starred === true) out = out.filter(m => d.states[user.id]?.[m.id]?.starred)
  if (q.from) out = out.filter(m => containsAll([m.from], q.from as string))
  if (q.to) out = out.filter(m => containsAll(m.to, q.to as string))
  if (q.subject) out = out.filter(m => containsAll([m.subject], q.subject as string))
  if (q.before) out = out.filter(m => m.receivedAt < (q.before as string))
  if (q.after) out = out.filter(m => m.receivedAt > (q.after as string))
  if (q.query) {
    out = out.filter(m =>
      containsAll([m.subject, m.from, m.snippet, m.textBody ?? '', m.htmlBody ?? ''], q.query as string)
      || containsAll(m.to, q.query as string))
  }
  return [...out].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt) || a.id.localeCompare(b.id))
}

export function paginate(items: StoredMessage[], limit: number, cursor?: string) {
  const start = cursor ? Number(cursor) : 0
  const slice = items.slice(start, start + limit)
  const next = start + limit < items.length ? String(start + limit) : null
  return { slice, next }
}
