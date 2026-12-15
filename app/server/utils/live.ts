// In-process event bus for live updates (mirrors backend "realtime" + event bus).
// WS clients subscribe; the polling fallback reads the ring buffer.
import type { WsEvent } from '@mailcollect/shared'
import type { LiveEvent } from '#shared/types'

const RING_LIMIT = 200
let seq = 0
const ring: LiveEvent[] = []
const listeners = new Set<(e: LiveEvent) => void>()

export interface LiveSocket { send: (data: string) => void }
const sockets = new Set<LiveSocket>()

export function attachSocket(socket: LiveSocket): void {
  sockets.add(socket)
  try { socket.send(JSON.stringify({ seq, event: { type: 'state_changed', messageId: '__hello__' } })) } catch { /* ignore */ }
}

export function detachSocket(socket: LiveSocket): void {
  sockets.delete(socket)
}

export function emitLive(event: WsEvent): void {
  seq += 1
  const entry: LiveEvent = { seq, event }
  ring.push(entry)
  if (ring.length > RING_LIMIT) ring.shift()
  for (const l of listeners) {
    try { l(entry) } catch { /* fault-isolated subscribers */ }
  }
  const payload = JSON.stringify(entry)
  for (const s of sockets) {
    try { s.send(payload) } catch { /* broken socket; the poller covers it */ }
  }
}

export function eventsSince(since: number): { events: LiveEvent[]; nextSeq: number } {
  return { events: ring.filter(e => e.seq > since), nextSeq: seq }
}

export function subscribeLive(listener: (e: LiveEvent) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
