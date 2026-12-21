// Live-ingest auto-insert (real-client behavior): arriving mail is inserted
// in place instead of raising a "refresh" pill. Plain-node shims mirror
// load-lifecycle.test.ts.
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

interface Req { url: string; resolve: (v: unknown) => void; reject: (e: unknown) => void }
let reqs: Req[] = []
const urls = () => reqs.map(r => r.url)

g.$fetch = (url: string, init: { signal?: AbortSignal } = {}) =>
  new Promise((resolve, reject) => {
    reqs.push({ url, resolve, reject })
    init.signal?.addEventListener('abort', () => {
      const e = new Error('aborted')
      e.name = 'AbortError'
      reject(e)
    })
  })

function msg(id: string, over: Partial<MessageSummary> = {}): MessageSummary {
  return {
    id, receivedAt: '2026-12-21T00:00:00.000Z', from: 'a@x.test', to: ['me@x.test'],
    subject: 's', snippet: 'sn', hasAttachments: false, size: 1,
    read: false, starred: false, folderIds: [], ...over,
  }
}

let msgs: ReturnType<typeof useMessages>

beforeEach(() => {
  stateMap.clear()
  reqs = []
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
  msgs.items.value = [msg('old', { folderIds: ['f_inbox'], read: true })]
  msgs.total.value = 1
})

describe('onIngested live insert', () => {
  it('refetches the placeholder summary and prepends when it lands in the current view', async () => {
    const p = msgs.onIngested(msg('new1'))
    expect(urls()).toEqual(['/api/v1/messages/new1']) // detail refetch only, no list reload
    reqs[0].resolve(msg('new1', { subject: 'arrived', folderIds: ['f_inbox'] }))
    await p
    expect(msgs.items.value.map((m: MessageSummary) => m.id)).toEqual(['new1', 'old'])
    expect(msgs.total.value).toBe(2)
  })

  it('does not insert when a rule already moved the message out of view', async () => {
    const p = msgs.onIngested(msg('mv1'))
    reqs[0].resolve(msg('mv1', { folderIds: ['f_archive'] }))
    await p
    expect(msgs.items.value.map((m: MessageSummary) => m.id)).toEqual(['old'])
    expect(msgs.total.value).toBe(1)
  })

  it('search results are a snapshot: no fetch, no mutation', async () => {
    msgs.q.value = 'anything'
    await msgs.onIngested(msg('s1'))
    expect(urls()).toEqual([])
    expect(msgs.items.value.map((m: MessageSummary) => m.id)).toEqual(['old'])
  })

  it('threaded view reloads silently instead of splicing one row', async () => {
    const { prefs } = usePrefs()
    prefs.value = { ...prefs.value, threadingEnabled: true }
    const p = msgs.onIngested(msg('t1'))
    // placeholder refetch resolves, THEN the threaded load must start
    reqs[0].resolve(msg('t1', { folderIds: ['f_inbox'] }))
    await new Promise(r => setTimeout(r, 0))
    expect(urls().some(u => u === '/api/v1/threads')).toBe(true)
    for (const r of reqs) r.resolve({ items: [], nextCursor: null, total: 0 })
    await p
  })

  it('dedupes a message already present in the list', async () => {
    const p = msgs.onIngested(msg('old'))
    reqs[0].resolve(msg('old', { folderIds: ['f_inbox'], read: true }))
    await p
    expect(msgs.items.value.map((m: MessageSummary) => m.id)).toEqual(['old'])
    expect(msgs.total.value).toBe(1)
  })

  it('a vanished/invisible message leaves the list untouched', async () => {
    const p = msgs.onIngested(msg('gone'))
    reqs[0].reject(new Error('404'))
    await p
    expect(msgs.items.value.map((m: MessageSummary) => m.id)).toEqual(['old'])
  })
})
