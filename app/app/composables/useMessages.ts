import type { ListResult, MessageSummary } from '@mailcollect/shared'
import type { ThreadSummary } from '#shared/types'
import { apiFetch, asItems, errMessage } from './useApi'
import { usePrefs } from './usePrefs'
import { useFolders } from './useFolders'

// Real backend thread row (parity items 1/4): ids only, summaries resolved
// client-side from the folder page — so both mock and backend feed the same wire.
interface ThreadRowWire { id: string; subject: string; messageIds: string[]; count: number; receivedAt: string }

export function useMessages() {
  const folder = useState<string>('view-folder', () => 'inbox')
  const q = useState<string>('view-q', () => '')
  const items = useState<MessageSummary[]>('msg-items', () => [])
  const threads = useState<ThreadSummary[]>('msg-threads', () => [])
  const loading = useState<boolean>('msg-loading', () => false)
  const error = useState<string>('msg-error', () => '')
  const total = useState<number>('msg-total', () => 0)
  const newCount = useState<number>('msg-new', () => 0)

  const { prefs } = usePrefs()
  const { archiveId } = useFolders()
  const threading = computed(() => prefs.value.threadingEnabled && q.value === '')

  async function load() {
    loading.value = true
    error.value = ''
    try {
      if (q.value) {
        const res = await apiFetch<ListResult>('/api/v1/search', {
          query: { q: q.value, ...(folder.value !== 'inbox' ? { folder: folder.value } : {}) },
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
          apiFetch('/api/v1/threads', { query: { folder: folder.value, limit: 100 } }),
          apiFetch<ListResult>('/api/v1/messages', { query: { folder: folder.value, limit: 200 } }),
        ])
        const rows = asItems<ThreadRowWire>(rawRows)
        const byId = new Map(page.items.map(m => [m.id, m]))
        const missing = [...new Set(rows.flatMap(r => r.messageIds))].filter(id => !byId.has(id)).slice(0, 60)
        await Promise.all(missing.map(async (id) => {
          try {
            const d = await apiFetch<MessageSummary>(`/api/v1/messages/${id}`)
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
        })
        items.value = res.items
        threads.value = []
        total.value = res.total
      }
      newCount.value = 0
    } catch (e) {
      error.value = errMessage(e)
    } finally {
      loading.value = false
    }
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

  async function remove(id: string) {
    items.value = items.value.filter(m => m.id !== id)
    threads.value = threads.value
      .map(t => ({ ...t, messages: t.messages.filter(m => m.id !== id) }))
      .filter(t => t.messages.length > 0)
    try {
      await apiFetch<MessageSummary>(`/api/v1/messages/${id}`, { method: 'DELETE' })
    } catch (e) {
      await load()
      throw new Error(errMessage(e))
    }
  }

  /** ordered target ids for j/k navigation (threads resolve to newest msg) */
  const orderedIds = computed<string[]>(() => {
    if (threading.value) return threads.value.map(t => t.messages[t.messages.length - 1]?.id ?? t.id)
    return items.value.map(m => m.id)
  })

  function onIngested() {
    newCount.value += 1
  }

  return {
    folder, q, items, threads, loading, error, total, newCount, threading,
    load, findItem, orderedIds, onIngested,
    localUpdate, toggleStar, setRead, archive, restoreFolders, remove,
  }
}
