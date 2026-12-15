// Module-scoped singleton for the dev mock. Nitro reloads this on file edits
// (fresh seed), which is the intended dev behaviour.
import { createSeedDb, type Db, type StoredMessage, type UserState } from './seed'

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
  return (perUser[messageId] ??= { read: false, deleted: false, starred: false, folderIds: [] })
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
