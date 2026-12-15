import type { WsEvent } from '@mailcollect/shared'
import type { LiveEvent } from '#shared/types'
import { apiFetch } from './useApi'

// Live updates: try the /api/v1/ws WebSocket hub (contract GET /ws). If the
// upgrade fails (proxy), fall back to documented polling of /api/v1/live/events.
export function useLiveUpdates() {
  const mode = useState<'off' | 'ws' | 'polling'>('live-mode', () => 'off')
  const lastSeq = useState<number>('live-seq', () => 0)

  let ws: WebSocket | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let wsTries = 0

  async function pollOnce(handler: (e: WsEvent) => void) {
    try {
      const res = await apiFetch<{ events: LiveEvent[]; nextSeq: number }>(
        '/api/v1/live/events', { query: { since: lastSeq.value } })
      lastSeq.value = res.nextSeq
      for (const ev of res.events) {
        if (ev.event.type === 'state_changed' && ev.event.messageId === '__hello__') continue
        handler(ev.event)
      }
    } catch {
      // transient; next tick retries
    }
  }

  function startPolling(handler: (e: WsEvent) => void) {
    if (pollTimer) return
    mode.value = 'polling'
    void pollOnce(handler)
    pollTimer = setInterval(() => void pollOnce(handler), 3000)
  }

  function start(handler: (e: WsEvent) => void) {
    if (import.meta.server || mode.value !== 'off') return
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      ws = new WebSocket(`${proto}//${window.location.host}/api/v1/ws`)
      ws.onopen = () => { mode.value = 'ws' }
      ws.onmessage = (ev) => {
        try {
          const entry = JSON.parse(String(ev.data)) as LiveEvent
          if (entry.seq >= lastSeq.value) lastSeq.value = entry.seq
          if (entry.event?.type === 'state_changed' && entry.event.messageId === '__hello__') return
          if (entry.event) handler(entry.event)
        } catch { /* ignore malformed */ }
      }
      ws.onerror = () => { /* onclose follows */ }
      ws.onclose = () => {
        ws = null
        wsTries += 1
        if (mode.value === 'ws' || wsTries < 2) {
          setTimeout(() => start(handler), 800)
          return
        }
        startPolling(handler)
      }
    } catch {
      startPolling(handler)
    }
  }

  function stop() {
    ws?.close()
    ws = null
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = null
    mode.value = 'off'
  }

  return { mode, start, stop, pollOnce }
}
