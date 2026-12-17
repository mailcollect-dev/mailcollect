// L3: 'Move to folder' (REPLACE semantics) unit tests for useMessages —
// payload shape, optimistic eviction, failure rollback, undo (single + batch),
// mirrored by the equivalent archive() (additive) behaviour so the two
// concepts stay distinct at the wire level too.
//
// NB: vitest runs in a plain node environment without the Nuxt runtime, so we
// shim the auto-imported globals (useState/computed/useColorMode/$fetch) here.
// The composables reference them only inside function bodies, so static
// imports of the real sources resolve them at call time.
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

// ---------------------------------------------------------------------------
// Fake backend speaking the same wire as the mock handlers (state.patch.ts
// REPLACE semantics + scopedMessages folder views).
// ---------------------------------------------------------------------------
interface FakeMsg { id: string; folderIds: string[]; read: boolean; starred: boolean }
const INBOX = 'f_u1_inbox'
const ARCHIVE = 'f_u1_archive'
const PROJX = 'f_projx'

const server = {
  msgs: new Map<string, FakeMsg>(),
  patchGate: null as Promise<void> | null,
  failPatch: false,
}
const patches: Array<{ url: string; body: unknown }> = []

g.$fetch = async (url: string, init: { method?: string; body?: unknown; query?: Record<string, unknown> } = {}) => {
  const stateMatch = /^\/api\/v1\/messages\/([^/]+)\/state$/.exec(url)
  if (stateMatch && init.method === 'PATCH') {
    patches.push({ url, body: structuredClone(init.body) })
    if (server.patchGate) await server.patchGate
    if (server.failPatch) {
      throw { statusCode: 500, data: { error: { code: 'INTERNAL', message: 'boom' } } }
    }
    const msg = server.msgs.get(stateMatch[1])
    const body = init.body as { folderIds?: string[] }
    if (msg && body.folderIds !== undefined) msg.folderIds = [...body.folderIds]
    return { id: stateMatch[1] }
  }
  if (url === '/api/v1/messages' && (init.method ?? 'GET') === 'GET') {
    const folder = String(init.query?.folder ?? 'inbox')
    let out = [...server.msgs.values()]
    if (folder === 'inbox') out = out.filter(m => m.folderIds.includes(INBOX) && !m.folderIds.includes(ARCHIVE))
    else if (folder === 'archive') out = out.filter(m => m.folderIds.includes(ARCHIVE))
    else out = out.filter(m => m.folderIds.includes(folder))
    return {
      items: out.map(m => ({
        id: m.id, receivedAt: '2026-12-01T00:00:00.000Z', from: 'a@x.test', to: ['me@x.test'],
        subject: `subj ${m.id}`, snippet: 'snip', hasAttachments: false, size: 10,
        read: m.read, starred: m.starred, folderIds: [...m.folderIds],
      })),
      nextCursor: null, total: out.length,
    }
  }
  throw new Error(`unexpected fetch: ${init.method ?? 'GET'} ${url}`)
}

function summary(id: string, folderIds: string[]) {
  return {
    id, receivedAt: '2026-12-01T00:00:00.000Z', from: 'a@x.test', to: ['me@x.test'],
    subject: `subj ${id}`, snippet: 'snip', hasAttachments: false, size: 10,
    read: true, starred: false, folderIds,
  }
}

let msgs: ReturnType<typeof useMessages>

beforeEach(() => {
  stateMap.clear()
  patches.length = 0
  server.patchGate = null
  server.failPatch = false
  server.msgs = new Map([
    ['m1', { id: 'm1', folderIds: [INBOX], read: true, starred: false }],
    ['m2', { id: 'm2', folderIds: [INBOX], read: true, starred: false }],
  ])

  const { folders } = useFolders()
  folders.value = [
    { id: INBOX, name: 'Inbox', system: true },
    { id: 'f_u1_starred', name: 'Starred', system: true },
    { id: ARCHIVE, name: 'Archive', system: true },
    { id: PROJX, name: 'Proj X', system: false },
  ]
  const { prefs } = usePrefs()
  prefs.value = { ...prefs.value, threadingEnabled: false }

  msgs = useMessages()
  msgs.folder.value = 'inbox'
  msgs.q.value = ''
  msgs.items.value = [summary('m1', [INBOX]), summary('m2', [INBOX])]
  msgs.total.value = 2
})

describe('moveToFolders (REPLACE semantics)', () => {
  it('PATCHes exactly { folderIds } and evicts from the Inbox view optimistically', async () => {
    let release!: () => void
    server.patchGate = new Promise<void>(r => { release = r })

    const p = msgs.moveToFolders('m1', [PROJX])
    // PATCH body shape (asserted while the request is still in flight)
    expect(patches).toHaveLength(1)
    expect(patches[0].url).toBe('/api/v1/messages/m1/state')
    expect(patches[0].body).toEqual({ folderIds: [PROJX] })
    // optimistic eviction happened BEFORE the server answered
    expect(msgs.items.value.map((m: MessageSummary) => m.id)).toEqual(['m2'])
    expect(msgs.total.value).toBe(1)

    release()
    await p
    // server-side membership was REPLACED, not unioned
    expect(server.msgs.get('m1')!.folderIds).toEqual([PROJX])
  })

  it('keeps the row when the new membership still matches the current view', async () => {
    await msgs.moveToFolders('m2', [INBOX, PROJX])
    expect(patches[0].body).toEqual({ folderIds: [INBOX, PROJX] })
    expect(msgs.items.value.map((m: MessageSummary) => m.id)).toEqual(['m1', 'm2'])
    expect(msgs.findItem('m2')!.folderIds).toEqual([INBOX, PROJX])
  })

  it('rolls back membership and refetches when the PATCH fails', async () => {
    server.failPatch = true
    await expect(msgs.moveToFolders('m1', [PROJX])).rejects.toThrow('boom')
    // rollback + reload leaves the Inbox row with its original membership
    expect(msgs.items.value.map((m: MessageSummary) => m.id)).toEqual(['m1', 'm2'])
    expect(msgs.findItem('m1')!.folderIds).toEqual([INBOX])
    expect(server.msgs.get('m1')!.folderIds).toEqual([INBOX])
  })

  it('undo (restoreFolders) PATCHes the captured previous set and reloads the view', async () => {
    await msgs.moveToFolders('m1', [PROJX])
    expect(msgs.items.value.map((m: MessageSummary) => m.id)).toEqual(['m2'])
    patches.length = 0

    await msgs.restoreFolders('m1', [INBOX])
    expect(patches[0].body).toEqual({ folderIds: [INBOX] })
    expect(msgs.items.value.map((m: MessageSummary) => m.id)).toEqual(['m1', 'm2'])
  })

  it('batch undo restores every captured set with one list reload', async () => {
    await msgs.moveToFolders('m1', [PROJX])
    await msgs.moveToFolders('m2', [PROJX])
    expect(msgs.items.value).toHaveLength(0)
    patches.length = 0

    await msgs.restoreFoldersAll([
      { id: 'm1', folderIds: [INBOX] },
      { id: 'm2', folderIds: [INBOX] },
    ])
    expect(patches.map(p => p.body)).toEqual([
      { folderIds: [INBOX] },
      { folderIds: [INBOX] },
    ])
    expect(patches.map(p => p.url)).toEqual([
      '/api/v1/messages/m1/state',
      '/api/v1/messages/m2/state',
    ])
    expect(msgs.items.value.map((m: MessageSummary) => m.id).sort()).toEqual(['m1', 'm2'])
  })
})

describe('archive stays additive (distinct from move)', () => {
  it('archive PATCHes prev+Archive and evicts; returns prev for undo', async () => {
    const prev = await msgs.archive('m1')
    expect(prev).toEqual([INBOX])
    expect(patches[0].body).toEqual({ folderIds: [INBOX, ARCHIVE] }) // union, not replace
    expect(msgs.items.value.map((m: MessageSummary) => m.id)).toEqual(['m2'])
    await msgs.restoreFolders('m1', prev!)
    expect(patches[1].body).toEqual({ folderIds: [INBOX] })
    expect(msgs.items.value.map((m: MessageSummary) => m.id)).toEqual(['m1', 'm2'])
  })
})

describe('batch selection state', () => {
  it('toggleChecked adds/removes ids; clearChecked empties', () => {
    msgs.toggleChecked('m1')
    msgs.toggleChecked('m2')
    expect(msgs.checkedIds.value).toEqual(['m1', 'm2'])
    msgs.toggleChecked('m1')
    expect(msgs.checkedIds.value).toEqual(['m2'])
    msgs.clearChecked()
    expect(msgs.checkedIds.value).toEqual([])
  })
})
