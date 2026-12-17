import type { WsEvent } from '@mailcollect/shared'
import type { LiveEvent } from '#shared/types'
import { apiFetch } from './useApi'

// Live updates: try the /api/v1/ws WebSocket hub (contract GET /ws). If the
// upgrade fails (proxy), fall back to documented polling of /api/v1/live/events.
//
// integ-fix2 L4: the transport is a MODULE SINGLETON with a handler registry.
// The layout keeps one no-op subscription alive app-wide (so the topbar
// live/polling/offline badge reflects reality on every page, not just the
// inbox), while pages add/remove their own handlers without tearing the
// socket down. Last handler leaving closes the transport.
const handlers = new Set<(e: WsEvent) => void>()
let ws: WebSocket | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null
let wsTries = 0
let transportUp = false
// refs captured from the first composable instance (useState-backed)
let modeRef: { value: 'off' | 'ws' | 'polling' } | null = null
let seqRef: { value: number } | null = null

function dispatch(e: WsEvent): void {
  for (const h of [...handlers]) {
    try { h(e) } catch { /* one bad handler must not kill the rest */ }
  }
}

export function useLiveUpdates() {
  const mode = useState<'off' | 'ws' | 'polling'>('live-mode', () => 'off')
  const lastSeq = useState<number>('live-seq', () => 0)
  if (!modeRef) modeRef = mode
  if (!seqRef) seqRef = lastSeq

  async function pollOnce() {
    const seq = seqRef!
    try {
      const res = await apiFetch<{ events: LiveEvent[]; nextSeq: number }>(
        '/api/v1/live/events', { query: { since: seq.value } })
      seq.value = res.nextSeq
      for (const ev of res.events) {
        if (ev.event.type === 'state_changed' && ev.event.messageId === '__hello__') continue
        dispatch(ev.event)
      }
    } catch {
      // transient; next tick retries
    }
  }

  function startPolling() {
    if (pollTimer) return
    modeRef!.value = 'polling'
    void pollOnce()
    pollTimer = setInterval(() => void pollOnce(), 3000)
  }

  function connect() {
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      ws = new WebSocket(`${proto}//${window.location.host}/api/v1/ws`)
      ws.onopen = () => { modeRef!.value = 'ws' }
      ws.onmessage = (ev) => {
        try {
          const entry = JSON.parse(String(ev.data)) as LiveEvent
          if (entry.seq >= seqRef!.value) seqRef!.value = entry.seq
          if (entry.event?.type === 'state_changed' && entry.event.messageId === '__hello__') return
          if (entry.event) dispatch(entry.event)
        } catch { /* ignore malformed */ }
      }
      ws.onerror = () => { /* onclose follows */ }
      ws.onclose = () => {
        ws = null
        if (!transportUp) return
        wsTries += 1
        if (modeRef!.value === 'ws' || wsTries < 2) {
          setTimeout(() => { if (transportUp) connect() }, 800)
          return
        }
        startPolling()
      }
    } catch {
      startPolling()
    }
  }

  function ensureTransport() {
    if (transportUp || import.meta.server) return
    transportUp = true
    connect()
  }

  function start(handler?: (e: WsEvent) => void) {
    if (import.meta.server) return
    if (handler) handlers.add(handler)
    ensureTransport()
  }

  /** Remove THIS handler; when the registry empties, close the transport. */
  function stop(handler?: (e: WsEvent) => void) {
    if (handler) handlers.delete(handler)
    if (handlers.size > 0) return
    transportUp = false
    ws?.close()
    ws = null
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = null
    wsTries = 0
    if (modeRef) modeRef.value = 'off'
  }

  return { mode, start, stop, pollOnce }
}
