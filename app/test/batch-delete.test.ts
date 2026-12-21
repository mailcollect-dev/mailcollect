// Batch delete (removeMany) unit tests. Plain-node shims mirror the other
// composable tests.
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

interface Req { url: string; method: string; resolve: (v: unknown) => void; reject: (e: unknown) => void }
let reqs: Req[] = []

g.$fetch = (url: string, init: { method?: string; signal?: AbortSignal } = {}) =>
  new Promise((resolve, reject) => {
    reqs.push({ url, method: init.method ?? 'GET', resolve, reject })
    init.signal?.addEventListener('abort', () => {
      const e = new Error('aborted')
      e.name = 'AbortError'
      reject(e)
    })
  })

function msg(id: string): MessageSummary {
  return {
    id, receivedAt: '2026-12-21T00:00:00.000Z', from: 'a@x.test', to: ['me@x.test'],
    subject: 's', snippet: 'sn', hasAttachments: false, size: 1,
    read: true, starred: false, folderIds: ['f_inbox'],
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
  msgs.items.value = [msg('m1'), msg('m2'), msg('m3')]
  msgs.total.value = 3
})

describe('removeMany batch delete', () => {
  it('empty selection is a no-op', async () => {
    expect(await msgs.removeMany([])).toEqual({ ok: 0, failed: 0 })
    expect(reqs.length).toBe(0)
  })

  it('removes optimistically and fires one DELETE per id', async () => {
    const p = msgs.removeMany(['m1', 'm3'])
    expect(msgs.items.value.map((m: MessageSummary) => m.id)).toEqual(['m2']) // optimistic
    expect(msgs.total.value).toBe(1)
    const dels = reqs.filter(r => r.method === 'DELETE')
    expect(dels.map(r => r.url)).toEqual(['/api/v1/messages/m1', '/api/v1/messages/m3'])
    for (const r of dels) r.resolve({ ok: true })
    expect(await p).toEqual({ ok: 2, failed: 0 })
  })

  it('reports partial failures and keeps the succeeded removals', async () => {
    const p = msgs.removeMany(['m1', 'm2'])
    const dels = reqs.filter(r => r.method === 'DELETE')
    dels[0].resolve({ ok: true })
    dels[1].reject(new Error('boom'))
    // the failed remove() triggers a list reload; resolve it with the
    // server truth (only m2 remains server-side because m1 was deleted)
    await new Promise(r => setTimeout(r, 0))
    for (const r of reqs.filter(x => x.method === 'GET')) r.resolve({ items: [msg('m3')], nextCursor: null, total: 1 })
    expect(await p).toEqual({ ok: 1, failed: 1 })
  })
})
