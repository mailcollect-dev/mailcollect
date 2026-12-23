// Per-user POP3 mailbox view: exactly the messages MessageStore.list already
// scopes for that user (visibility rules applied at query time + the user's
// soft-deletes excluded). POP3 numbering is oldest-first (receivedAt ASC) and
// the UIDL is the message's storage id — unique, stable, and free of the
// characters POP3 forbids in UIDL tokens.

import type { FileStore, MessageStore } from '../contracts.js'
import { dotStuff } from './wire.js'

export interface Pop3MailboxEntry {
  num: number
  id: string
  /**
   * Post-dot-stuffing octet count — exactly what RETR will emit between its
   * +OK line and the terminating dot (critic-pop3 F1: clients that trust the
   * announced count must not under-read a stuffed body). Falls back to the
   * stored raw size when the raw file cannot be re-read at login.
   */
  octets: number
  deleted: boolean
}

const PAGE_LIMIT = 200 // ListQuery max
const MAX_PAGES = 50 // hard cap: 10k messages per POP3 mailbox view (dev catcher)

/**
 * Snapshot the user's visible mailbox at transaction start. Messages deleted
 * through POP3 (or any other surface) are per-user soft-deletes, so they are
 * already excluded by MessageStore.list.
 */
export async function loadPop3Mailbox(
  messages: MessageStore,
  files: FileStore,
  userId: string,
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
  const entries = collected.map((e, i) => ({ num: i + 1, id: e.id, octets: e.octets, deleted: false }))

  // F1 (critic-pop3): STAT/LIST/+OK must report what RETR actually emits, so
  // recompute each size post-dot-stuffing at transaction start. That is one
  // getDetail + one raw read per message — acceptable for a dev catcher (the
  // view is capped at MAX_PAGES * PAGE_LIMIT = 10k messages) and happens once
  // per login. A raw file that vanished mid-flight keeps its raw-size fallback;
  // RETR will then answer -ERR for it, as before.
  for (const e of entries) {
    try {
      const meta = await messages.getDetail(e.id)
      if (meta) e.octets = dotStuff(await files.readRaw(meta.rawPath)).length
    } catch {
      // keep the raw-size fallback from list()
    }
  }
  return entries
}

// QUIT-committed POP3 deletions are durable per-user soft-deletes (unified
// with DELETE /messages/:id and IMAP EXPUNGE): REST/UI and later POP3 sessions
// all hide the message. The old in-memory POP3 view-only registry is gone.
