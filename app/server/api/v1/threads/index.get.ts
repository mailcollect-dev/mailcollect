import type { ThreadSummary } from '#shared/types'
import { currentUser } from '../../../utils/auth'
import { parseListQuery } from '../../../utils/http'
import { scopedMessages } from '../../../utils/query'
import { toSummary } from '../../../utils/mappers'
import { db } from '../../../utils/store'

// Server-assisted grouping (ARCHITECTURE assumption #4): union-find over
// Message-ID / In-Reply-To / References chains, subject fallback otherwise.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const q = parseListQuery(event)
  const msgs = scopedMessages(user, { ...q, limit: 200 }).reverse() // oldest first for assembly
  const d = db()

  const keyOf = new Map<string, string>() // messageId -> canonical node key
  const parent = new Map<string, string>()
  const ensure = (k: string) => { if (!parent.has(k)) parent.set(k, k) }
  const find = (k: string): string => {
    ensure(k)
    let root = k
    while (parent.get(root) !== root) root = parent.get(root) as string
    let cur = k
    while (parent.get(cur) !== root) { const nx = parent.get(cur) as string; parent.set(cur, root); cur = nx }
    return root
  }
  const union = (a: string, b: string) => { parent.set(find(a), find(b)) }

  // first pass: claim message-ids (first claimer wins; duplicate ids chain onto the same node)
  for (const m of msgs) {
    if (m.messageId) {
      ensure(m.id)
      if (keyOf.has(m.messageId)) union(m.id, keyOf.get(m.messageId) as string)
      else keyOf.set(m.messageId, m.id)
    }
  }
  const nodeForMsg = (m: { id: string }) => m.id

  for (const m of msgs) {
    ensure(m.id)
    for (const refId of [...(m.references ?? []), ...(m.inReplyTo ? [m.inReplyTo] : [])]) {
      const ownerId = keyOf.get(refId)
      if (ownerId && ownerId !== m.id) union(m.id, ownerId)
    }
  }

  const groups = new Map<string, typeof msgs>()
  for (const m of msgs) {
    const root = find(nodeForMsg(m))
    const arr = groups.get(root) ?? []
    arr.push(m)
    groups.set(root, arr)
  }

  const threads: ThreadSummary[] = []
  for (const arr of groups.values()) {
    arr.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
    const first = arr[0]
    const last = arr[arr.length - 1]
    if (!first || !last) continue
    threads.push({
      id: first.id,
      subject: last.subject,
      messages: arr.map(m => toSummary(m, user.id)),
      unreadCount: arr.filter(m => !d.states[user.id]?.[m.id]?.read).length,
    })
  }
  threads.sort((a, b) => {
    const la = a.messages[a.messages.length - 1]
    const lb = b.messages[b.messages.length - 1]
    return (lb?.receivedAt ?? '').localeCompare(la?.receivedAt ?? '')
  })
  return threads
})
