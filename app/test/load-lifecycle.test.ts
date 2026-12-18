// PERF pass: request-lifecycle unit tests for the in-flight dedupe,
// same-view collapse with trailing re-run, different-view abort of
// superseded fetches (search-as-you-type) and the parallelized, coalesced
// folder refresh. Mirrors the plain-node shims used by move-to-folder.test.
import { describe, expect, it, beforeEach } from 'vitest'
import type { MessageSummary } from '@mailcollect/shared'
import { useMessages } from '../app/composables/useMessages'
import { useFolders } from '../app/composables/useFolders'
import { usePrefs } from '../app/composables/usePrefs'

type Ref<T> = { value: T }

const stateMap = new Map<string, Ref<unknown>>()
const g = globalThis as Record<string, unknown>
g.useState = <T,>(key: string, init: () => T): Ref<T> => {
  if (!stateMap.has(key)) stateMap.set(key, { value: init() })
  return stateMap.get(key) as Ref<T>
}
g.computed = (fn: unknown) =>
  typeof fn === 'function' ? { get value() { return (fn as () => unknown)() } } : fn
g.useColorMode = () => ({ preference: 'system' })

// Controllable fake backend: every request parks until we resolve it, so we
// can observe exactly what starts while something else is in flight.
interface Parked {
  url: string
  method: string
  signal?: AbortSignal
  resolve: (value: unknown) => void
}
let parked: Parked[] = []
const urls = () => parked.map(p => p.url)

g.$fetch = (url: string, init: { method?: string; query?: Record<string, unknown>; signal?: AbortSignal } = {}) =>
  new Promise((resolve, reject) => {
    parked.push({ url, method: init.method ?? 'GET', signal: init.signal, resolve })
    init.signal?.addEventListener('abort', () => {
      const e = new Error('aborted')
      e.name = 'AbortError'
      reject(e)
    })
  })

function listFor(url: string, query?: Record<string, unknown>) {
  const marker = String(query?.q ?? query?.folder ?? 'x')
  return {
    items: [{
      id: `item-${marker}`, receivedAt: '2026-12-01T00:00:00.000Z', from: 'a@x.test',
      to: ['me@x.test'], subject: 's', snippet: 'sn', hasAttachments: false, size: 1,
      read: true, starred: false, folderIds: ['f_inbox'],
    }],
    nextCursor: null, total: 1,
  }
}

let msgs: ReturnType<typeof useMessages>

beforeEach(() => {
  stateMap.clear()
  parked = []
  const { folders } = useFolders()
  folders.value = [
    { id: 'f_inbox', name: 'Inbox', system: true },
    { id: 'f_archive', name: 'Archive', system: true },
  ]
  const { prefs } = usePrefs()
  prefs.value = { ...prefs.value, threadingEnabled: false }
  msgs = useMessages()
  msgs.folder.value = 'inbox'
  msgs.q.value = ''
})

describe('useMessages load lifecycle', () => {
  it('collapses concurrent same-view loads: one request in flight + one trailing re-run', async () => {
    const p1 = msgs.load()
    const p2 = msgs.load()
    const p3 = msgs.load()
    // storm collapsed: exactly ONE GET while the first is in flight
    expect(urls().filter(u => u.startsWith('/api/v1/messages'))).toHaveLength(1)
    parked[0]!.resolve(listFor(parked[0]!.url))
    await new Promise(r => setTimeout(r, 0)) // the trailing re-run parks
    // the coalesced calls trigger exactly ONE trailing re-run (3 calls -> 2 GETs)
    expect(urls().filter(u => u.startsWith('/api/v1/messages'))).toHaveLength(2)
    parked[1]!.resolve(listFor(parked[1]!.url))
    await Promise.all([p1, p2, p3])
    expect(msgs.error.value).toBe('')
  })

  it('supersedes a different view: the stale search request is aborted, only the latest result lands', async () => {
    msgs.q.value = 'one'
    const pA = msgs.load()
    msgs.q.value = 'two'
    const pB = msgs.load()
    const searches = parked.filter(p => p.url.startsWith('/api/v1/search'))
    expect(searches).toHaveLength(2)
    // the abandoned query's request was aborted (no orphan response can overwrite state)
    expect(searches[0]!.signal?.aborted).toBe(true)
    searches[1]!.resolve(listFor(searches[1]!.url, { q: 'two' }))
    await Promise.all([pA, pB])
    await new Promise(r => setTimeout(r, 0))
    expect(msgs.items.value.map((m: MessageSummary) => m.id)).toEqual(['item-two'])
    expect(msgs.error.value).toBe('')
  })

  it('an aborted load is not an error: error state stays clean', async () => {
    msgs.q.value = 'one'
    const pA = msgs.load()
    msgs.q.value = 'two'
    const pB = msgs.load()
    const searches = parked.filter(p => p.url.startsWith('/api/v1/search'))
    searches[1]!.resolve(listFor(searches[1]!.url, { q: 'two' }))
    await Promise.all([pA, pB])
    expect(msgs.error.value).toBe('')
    expect(msgs.loading.value).toBe(false)
  })
})

describe('useFolders refresh lifecycle', () => {
  it('fetches folders and counts in parallel and coalesces concurrent refreshes', async () => {
    const { refresh } = useFolders()
    const p1 = refresh()
    const p2 = refresh()
    const p3 = refresh()
    // NO waterfall: BOTH endpoints are already in flight (old code had only
    // /folders pending here, /counts after /folders resolved)
    expect(urls().filter(u => u === '/api/v1/folders')).toHaveLength(1)
    expect(urls().filter(u => u === '/api/v1/folders/counts')).toHaveLength(1)
    const [f, c] = parked
    f!.resolve({ items: [{ id: 'f_inbox', name: 'Inbox', system: true, count: 1 }] })
    c!.resolve({ counts: { f_inbox: 3 }, totals: { f_inbox: 5 } })
    await new Promise(r => setTimeout(r, 0)) // the trailing re-run parks
    // 3 concurrent callers -> exactly one trailing re-run, not a storm
    expect(urls().filter(u => u === '/api/v1/folders')).toHaveLength(2)
    expect(urls().filter(u => u === '/api/v1/folders/counts')).toHaveLength(2)
    parked[2]!.resolve({ items: [] })
    parked[3]!.resolve({ counts: { f_inbox: 3 }, totals: { f_inbox: 5 } })
    await Promise.all([p1, p2, p3])
    const { counts } = useFolders()
    expect(counts.value).toEqual({ f_inbox: 3 })
  })
})
