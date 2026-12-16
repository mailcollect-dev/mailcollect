// Per-user POP3 mailbox view: exactly the messages MessageStore.list already
// scopes for that user (visibility rules applied at query time + the user's
// soft-deletes excluded). POP3 numbering is oldest-first (receivedAt ASC) and
// the UIDL is the message's storage id — unique, stable, and free of the
// characters POP3 forbids in UIDL tokens.

import type { MessageStore } from '../contracts.js'

export interface Pop3MailboxEntry {
  num: number
  id: string
  /** Stored raw .eml size in octets (LIST/STAT sizes; pre-dot-stuffing). */
  octets: number
  deleted: boolean
}

const PAGE_LIMIT = 200 // ListQuery max
const MAX_PAGES = 50 // hard cap: 10k messages per POP3 mailbox view (dev catcher)

/**
 * Snapshot the user's visible mailbox at transaction start. `hidden` carries
 * the ids a previous session deleted from the POP3 view (see registry below).
 */
export async function loadPop3Mailbox(
  messages: MessageStore,
  userId: string,
  hidden: ReadonlySet<string>,
): Promise<Pop3MailboxEntry[]> {
  const collected: { id: string; octets: number }[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await messages.list(userId, { limit: PAGE_LIMIT, cursor })
    for (const item of res.items) collected.push({ id: item.id, octets: item.size })
    if (!res.nextCursor) break
    cursor = res.nextCursor
  }
  // list() orders receivedAt DESC; POP3 numbers messages in arrival order.
  collected.reverse()
  return collected
    .filter((e) => !hidden.has(e.id))
    .map((e, i) => ({ num: i + 1, id: e.id, octets: e.octets, deleted: false }))
}

/**
 * QUIT-committed POP3 deletions, per user, for the lifetime of the listener
 * process. Decision (v1): POP3 DELE is view-scoped — it NEVER touches
 * server-side message state (REST/UI keep showing the message), and the
 * registry is in-memory only, so a restart restores the full view. A dev
 * catcher's POP3 delete is client convenience, not source of truth; durable
 * mailbox semantics arrive with the IMAP milestone.
 */
export class Pop3DeletionRegistry {
  private readonly byUser = new Map<string, Set<string>>()

  hiddenFor(userId: string): ReadonlySet<string> {
    return this.byUser.get(userId) ?? EMPTY
  }

  commit(userId: string, ids: Iterable<string>): void {
    let set = this.byUser.get(userId)
    if (!set) {
      set = new Set()
      this.byUser.set(userId, set)
    }
    for (const id of ids) set.add(id)
  }
}

const EMPTY: ReadonlySet<string> = new Set<string>()
