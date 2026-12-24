// Module-scoped singleton for the dev mock. Nitro reloads this on file edits
// (fresh seed), which is the intended dev behaviour.
import { createSeedDb, type Db, type StoredMessage, type UserState } from './seed'
import type { NamespaceView, PushCriteria } from '@mailcollect/shared'

let _db: Db | null = null

export function db(): Db {
  if (!_db) _db = createSeedDb()
  return _db
}

export function reseed(): void {
  _db = null
}

export function nextId(prefix: string): string {
  const d = db()
  d.seq += 1
  return `${prefix}_${String(d.seq).padStart(4, '0')}`
}

export function stateFor(userId: string, messageId: string): UserState {
  const d = db()
  const perUser = (d.states[userId] ??= {})
  // L3 parity: fresh per-user state starts with Inbox membership (the real
  // backend's ingest grants it) so folder-ids REPLACE semantics can move a
  // message out of the Inbox view.
  return (perUser[messageId] ??= { read: false, deleted: false, starred: false, folderIds: [`f_${userId}_inbox`] })
}

export function visibleMessages(userId: string): StoredMessage[] {
  const d = db()
  return d.messages.filter(m => {
    const s = d.states[userId]?.[m.id]
    if (s?.deleted) return false
    return true
  })
}

export function userById(id: string) {
  return db().users.find(u => u.id === id)
}

export function messageExists(id: string): boolean {
  return db().messages.some(m => m.id === id)
}

/**
 * Parity with the real storage bootstrap: every user (created via the admin
 * UI included) owns the Inbox/Starred/Archive system folder rows.
 * Idempotent — safe to call on users that already have them.
 */
export function ensureSystemFolders(d: Db, userId: string): void {
  for (const name of ['Inbox', 'Starred', 'Archive'] as const) {
    const id = `f_${userId}_${name.toLowerCase()}`
    if (!d.folders.some(f => f.id === id)) {
      d.folders.push({ id, userId, name, system: true })
    }
  }
}

// ---------- post-v1 mock state: namespaces + push subscriptions ----------
export function namespacesDb(): NamespaceView[] {
  const d = db() as Db & { namespaces?: NamespaceView[] }
  if (!d.namespaces) {
    d.namespaces = [{
      id: 'default',
      slug: 'default',
      name: 'Default',
      recipientDomains: [],
      isDefault: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    }]
  }
  return d.namespaces
}

export interface MockPushSubscription {
  userId: string
  endpoint: string
  p256dh: string
  auth: string
  criteria: PushCriteria
}

export function pushSubsDb(): MockPushSubscription[] {
  const d = db() as Db & { pushSubs?: MockPushSubscription[] }
  if (!d.pushSubs) d.pushSubs = []
  return d.pushSubs
}
