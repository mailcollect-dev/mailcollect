import type { ListResult, MessageSummary } from '@mailcollect/shared'
import type { ThreadSummary } from '#shared/types'
import { apiFetch, asItems, errMessage } from './useApi'
import { usePrefs } from './usePrefs'
import { useFolders } from './useFolders'

// Real backend thread row (parity items 1/4): ids only, summaries resolved
// client-side from the folder page — so both mock and backend feed the same wire.
interface ThreadRowWire { id: string; subject: string; messageIds: string[]; count: number; receivedAt: string }

// PERF: shared load lifecycle for the message view state (module singleton so
// every useMessages() caller — inbox page, MessageList, MessageView — shares
// one in-flight registry over the same useState-backed state).
// - seq guard: results from a superseded load never overwrite newer state
//   (folder/q/threading watchers could previously interleave responses).
// - same-view in-flight dedupe: refresh storms (live rule_changed events,
//   refresh button + timer, double watch fires) collapse into the running
//   fetch plus ONE trailing re-run for a view that is still current.
// - different-view supersede: the running fetch is aborted, so abandoned
//   search queries die immediately instead of racing the new query
//   (search-as-you-type: every debounced keystroke supersedes the last).
let loadSeq = 0
let loadInflight: Promise<void> | null = null
let loadInflightKey = ''
let loadQueued = false
let loadAbort: AbortController | null = null

export function useMessages() {
  const folder = useState<string>('view-folder', () => 'inbox')
  const q = useState<string>('view-q', () => '')
  const items = useState<MessageSummary[]>('msg-items', () => [])
  const threads = useState<ThreadSummary[]>('msg-threads', () => [])
  const loading = useState<boolean>('msg-loading', () => false)
  const error = useState<string>('msg-error', () => '')
  const total = useState<number>('msg-total', () => 0)
  const newCount = useState<number>('msg-new', () => 0)
  // live-insert placement: the list container reports whether the user is
  // at the top; we only auto-insert when they are, so rows never shift
  // under a reader's scroll position. scrollTopRequest lets the inbox pill
  // ask the list to jump back to the top.
  const listAtTop = useState<boolean>('msg-list-at-top', () => true)
  const scrollTopRequest = useState<number>('msg-scroll-top-req', () => 0)

  const { prefs } = usePrefs()
  const { archiveId, inboxId } = useFolders()
  const threading = computed(() => prefs.value.threadingEnabled && q.value === '')

  // multi-selection for batch actions (Move to folder toolbar); message ids
  const checkedIds = useState<string[]>('msg-checked', () => [])
  function toggleChecked(id: string) {
    checkedIds.value = checkedIds.value.includes(id)
      ? checkedIds.value.filter(x => x !== id)
      : [...checkedIds.value, id]
  }
  function clearChecked() { checkedIds.value = [] }

  async function fetchView(signal: AbortSignal) {
    if (q.value) {
      const res = await apiFetch<ListResult>('/api/v1/search', {
        query: { q: q.value, ...(folder.value !== 'inbox' ? { folder: folder.value } : {}) },
        signal,
      })
      items.value = res.items
      threads.value = []
      total.value = res.total
    } else if (threading.value) {
      // GET /threads is the contract path (item 9); the envelope is
      // { items: [{id, subject, messageIds, count, receivedAt}], total } —
      // resolve message summaries from the flat folder page (one extra
      // list call, bounded per-thread individual fetches for cross-folder
      // members). Mock handlers emit the identical wire shape (item 2).
      const [rawRows, page] = await Promise.all([
        apiFetch('/api/v1/threads', { query: { folder: folder.value, limit: 100 }, signal }),
        apiFetch<ListResult>('/api/v1/messages', { query: { folder: folder.value, limit: 200 }, signal }),
      ])
      const rows = asItems<ThreadRowWire>(rawRows)
      const byId = new Map(page.items.map(m => [m.id, m]))
      const missing = [...new Set(rows.flatMap(r => r.messageIds))].filter(id => !byId.has(id)).slice(0, 60)
      await Promise.all(missing.map(async (id) => {
        try {
          const d = await apiFetch<MessageSummary>(`/api/v1/messages/${id}`, { signal })
          byId.set(id, d)
        } catch { /* deleted/vanished; thread row renders the rest */ }
      }))
      threads.value = rows
        .map(r => {
          const msgs = r.messageIds.map(id => byId.get(id)).filter(Boolean) as MessageSummary[]
          msgs.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
          return {
            id: r.id,
            subject: r.subject,
            messages: msgs,
            unreadCount: msgs.filter(m => !m.read).length,
          } satisfies ThreadSummary
        })
        .filter(t => t.messages.length > 0)
      items.value = []
      total.value = threads.value.reduce((n, t) => n + t.messages.length, 0)
    } else {
      const res = await apiFetch<ListResult>('/api/v1/messages', {
        query: { folder: folder.value, limit: 100 },
        signal,
      })
      items.value = res.items
      threads.value = []
      total.value = res.total
    }
    newCount.value = 0
  }

  async function load(): Promise<void> {
    const key = folder.value + '\u0000' + q.value + '\u0000' + threading.value
    if (loadInflight) {
      if (loadInflightKey === key) {
        // same view while a fetch is in flight: collapse (trailing re-run covers it)
        loadQueued = true
        return loadInflight
      }
      // a different view supersedes the running one: invalidate + abort it
      loadSeq += 1
      loadAbort?.abort()
    }
    const seq = ++loadSeq
    const chain = (async () => {
      try {
        do {
          loadQueued = false
          const ac = new AbortController()
          loadAbort = ac
          loading.value = true
          error.value = ''
          try {
            await fetchView(ac.signal)
          } catch (e) {
            // an aborted (superseded) load is not an error: the newer load owns
            // the state and already surfaces its own failures
            if (!ac.signal.aborted) error.value = errMessage(e)
          }
        } while (loadQueued && seq === loadSeq)
      } finally {
        if (seq === loadSeq) {
          loadInflight = null
          loadInflightKey = ''
          loadAbort = null
          loading.value = false
        }
      }
    })()
    loadInflight = chain
    loadInflightKey = key
    return chain
  }

  function allItems(): MessageSummary[] {
    if (threading.value) return threads.value.flatMap(t => t.messages)
    return items.value
  }

  function findItem(id: string): MessageSummary | undefined {
    return allItems().find(m => m.id === id)
  }

  /** optimistic local mutation across flat list + thread groups */
  function mutate(id: string, fn: (m: MessageSummary) => MessageSummary) {
    items.value = items.value.map(m => (m.id === id ? fn(m) : m))
    threads.value = threads.value.map(t => ({
      ...t,
      messages: t.messages.map(m => (m.id === id ? fn(m) : m)),
    }))
  }

  async function patchState(id: string, body: Record<string, unknown>, local: (m: MessageSummary) => MessageSummary) {
    const prev = findItem(id)
    if (!prev) return
    const snapshot = { ...prev }
    mutate(id, local)
    try {
      await apiFetch<MessageSummary>(`/api/v1/messages/${id}/state`, { method: 'PATCH', body })
    } catch (e) {
      mutate(id, () => snapshot)
      throw new Error(errMessage(e))
    }
  }

  /** merge fields into locally cached copies (list + threads) without an API call */
  function localUpdate(id: string, fields: Partial<MessageSummary>) {
    mutate(id, m => ({ ...m, ...fields }))
  }

  async function toggleStar(id: string) {
    const cur = findItem(id)
    if (!cur) return
    await patchState(id, { starred: !cur.starred }, m => ({ ...m, starred: !m.starred }))
  }

  async function setRead(id: string, read: boolean) {
    await patchState(id, { read }, m => ({ ...m, read }))
  }

  /** remove a message from the flat list + thread groups (membership change) */
  function removeFromLists(id: string) {
    if (!allItems().some(m => m.id === id)) return
    items.value = items.value.filter(m => m.id !== id)
    threads.value = threads.value
      .map(t => ({ ...t, messages: t.messages.filter(m => m.id !== id) }))
      .filter(t => t.messages.length > 0)
    total.value = Math.max(0, total.value - 1)
  }

  /**
   * Archive = add the Archive system folder; the server drops the message from
   * folder-scoped Inbox views, so the row must leave the current list too
   * (otherwise it sits there with an 'Archive' badge until reload).
   * Returns the previous folderIds for undo, or null when the archive is a no-op.
   */
  async function archive(id: string): Promise<string[] | null> {
    const cur = findItem(id)
    if (!cur || !archiveId.value || cur.folderIds.includes(archiveId.value)) return null
    const prev = [...cur.folderIds]
    const next = [...prev, archiveId.value]
    mutate(id, m => ({ ...m, folderIds: next }))
    // the Inbox folder view excludes archived server-side, so the row must go;
    // a search in the inbox view is not folder-scoped (server would still show
    // it after reload), and label/starred views keep the message — no eviction.
    if (!q.value && folder.value === 'inbox') removeFromLists(id)
    try {
      await apiFetch<MessageSummary>(`/api/v1/messages/${id}/state`, { method: 'PATCH', body: { folderIds: next } })
    } catch (e) {
      mutate(id, m => ({ ...m, folderIds: prev }))
      await load().catch(() => {})
      throw new Error(errMessage(e))
    }
    return prev
  }

  /** undo for archive/folder-set mutations: restore, then refetch the view */
  async function restoreFolders(id: string, folderIds: string[]) {
    await apiFetch<MessageSummary>(`/api/v1/messages/${id}/state`, { method: 'PATCH', body: { folderIds } })
    await load()
  }

  /** batch undo: restore every captured set, then ONE list refetch */
  async function restoreFoldersAll(entries: Array<{ id: string; folderIds: string[] }>) {
    for (const e of entries) {
      await apiFetch<MessageSummary>(`/api/v1/messages/${e.id}/state`, { method: 'PATCH', body: { folderIds: e.folderIds } })
    }
    await load()
  }

  /**
   * Would the message still appear in the folder view we are currently
   * showing after the membership replace? Mirrors the server's scoping
   * (mock utils/query scopedMessages == real message.store): the inbox view
   * requires Inbox membership and excludes Archive; archive/user views are
   * membership-based; the starred view follows the star FLAG, not folder ids;
   * searches are not folder-scoped.
   */
  function staysInView(nextFolderIds: string[], starred: boolean): boolean {
    if (q.value) return true
    const f = folder.value
    if (f === 'inbox') return nextFolderIds.includes(inboxId.value) && !nextFolderIds.includes(archiveId.value)
    if (f === 'archive') return nextFolderIds.includes(archiveId.value)
    if (f === 'starred') return starred
    return nextFolderIds.includes(f) // user-label view (folder id)
  }

  /**
   * 'Move to folder' — REPLACE semantics: PATCH folderIds sets the message's
   * exact folder membership (server: PATCH /messages/:id/state). Distinct from
   * archive() (additive Archive membership) and the settings 'Add label'
   * filters. Optimistic: recompute local membership and evict the row when the
   * new set leaves the current folder view (same machinery as archive()).
   * Callers capture the previous folderIds themselves (list row or detail)
   * before calling and offer Undo via restoreFolders/restoreFoldersAll.
   */
  async function moveToFolders(id: string, folderIds: string[]): Promise<void> {
    const cur = findItem(id)
    const prev = cur ? [...cur.folderIds] : null
    if (cur) {
      mutate(id, m => ({ ...m, folderIds }))
      if (!staysInView(folderIds, cur.starred)) removeFromLists(id)
    }
    try {
      await apiFetch<MessageSummary>(`/api/v1/messages/${id}/state`, { method: 'PATCH', body: { folderIds } })
    } catch (e) {
      if (cur) {
        mutate(id, m => ({ ...m, folderIds: prev! }))
        await load().catch(() => {})
      }
      throw new Error(errMessage(e))
    }
  }

  async function remove(id: string) {
    items.value = items.value.filter(m => m.id !== id)
    threads.value = threads.value
      .map(t => ({ ...t, messages: t.messages.filter(m => m.id !== id) }))
      .filter(t => t.messages.length > 0)
    total.value = Math.max(0, total.value - 1)
    try {
      await apiFetch<MessageSummary>(`/api/v1/messages/${id}`, { method: 'DELETE' })
    } catch (e) {
      await load()
      throw new Error(errMessage(e))
    }
  }

  /**
   * Batch delete (per-user soft deletion on the API — there is no bulk
   * endpoint; N is bounded by the page size). Optimistic like remove();
   * returns { ok, failed } so the caller can toast precisely.
   */
  async function removeMany(ids: string[]): Promise<{ ok: number; failed: number }> {
    if (!ids.length) return { ok: 0, failed: 0 }
    const results = await Promise.allSettled(ids.map(id => remove(id)))
    const failed = results.filter(r => r.status === 'rejected').length
    return { ok: ids.length - failed, failed }
  }

  /** ordered target ids for j/k navigation (threads resolve to newest msg) */
  const orderedIds = computed<string[]>(() => {
    if (threading.value) return threads.value.map(t => t.messages[t.messages.length - 1]?.id ?? t.id)
    return items.value.map(m => m.id)
  })

  function matchesView(m: MessageSummary): boolean {
    if (folder.value === 'starred') return m.starred
    if (folder.value === 'inbox') return !!inboxId.value && m.folderIds.includes(inboxId.value)
    if (folder.value === 'archive') return !!archiveId.value && m.folderIds.includes(archiveId.value)
    return m.folderIds.includes(folder.value)
  }

  /**
   * Live ingest: a real mail client inserts arriving mail in place instead
   * of asking the user to refresh. The push payloads (WS hub + /live/events
   * ring) carry a PLACEHOLDER summary — per-user state is unknown at ingest,
   * folderIds is empty — so we refetch the authoritative summary (which the
   * API also enforces visibility on) before touching the list.
   * Rules may have already moved/marked the message, hence the refetch.
   */
  async function onIngested(msg: MessageSummary): Promise<void> {
    // search results are a query snapshot: live events must not mutate them
    if (q.value) return
    // The pushed payload is never authoritative: the real hub sends an
    // ingest-time placeholder (empty folderIds — per-user state unknown),
    // the mock echoes another user's folder context. The per-user summary
    // comes from the API refetch, which also enforces visibility.
    let m: MessageSummary
    try {
      m = await apiFetch<MessageSummary>(`/api/v1/messages/${msg.id}`)
    } catch {
      return // vanished or not visible to this user
    }
    // threaded view is a server-computed grouping we cannot safely splice
    // with one row — silent reload (load() dedupes concurrent storms)
    if (threading.value) {
      await load()
      return
    }
    if (!matchesView(m)) return
    if (items.value.some(x => x.id === m.id)) return
    items.value = [m, ...items.value]
    total.value += 1
  }

  function requestScrollTop() { scrollTopRequest.value += 1 }

  return {
    folder, q, items, threads, loading, error, total, newCount, threading,
    listAtTop, scrollTopRequest, requestScrollTop,
    load, findItem, orderedIds, onIngested,
    checkedIds, toggleChecked, clearChecked,
    localUpdate, toggleStar, setRead, archive, restoreFolders, restoreFoldersAll, moveToFolders, remove, removeMany,
  }
}
