// WebSocket hub (implements the frozen RealtimeHub seam). Lives in api/ this
// wave because the WS route, its authed upgrade and per-user fan-out are all
// api concerns; /src/realtime stays the integrator's fold-in point later.
//
// One entry per live connection. Per-connection auth happened in the route
// preHandler (standard Fastify lifecycle), so the hub only knows *who* a
// connection belongs to and how to write to it. Closing is supervisor-safe:
// every send is guarded, a dead socket is dropped, never propagated (§6).
import type { WsEvent } from '@mailcollect/shared'
import type { RealtimeHub } from '../contracts.js'

export interface HubConnection {
  send(text: string): void
  close(code?: number, reason?: string): void
  getReadyState(): number
}

export interface HubClient {
  userId: string
  role: 'admin' | 'user'
  anonymous: boolean
}

interface Entry {
  conn: HubConnection
  client: HubClient
}

const WS_OPEN = 1
/** 1001 Going Away — clean reconnect signal for clients. */
const WS_GOING_AWAY = 1001

export class WsHub implements RealtimeHub {
  private readonly entries = new Set<Entry>()

  register(conn: HubConnection, client: HubClient): () => void {
    const entry: Entry = { conn, client }
    this.entries.add(entry)
    return () => {
      this.entries.delete(entry)
    }
  }

  connections(): readonly Entry[] {
    return Array.from(this.entries)
  }

  get size(): number {
    return this.entries.size
  }

  broadcast(userId: string, ev: WsEvent): void {
    const text = JSON.stringify(ev)
    for (const entry of Array.from(this.entries)) {
      if (entry.client.userId === userId) this.write(entry, text)
    }
  }

  broadcastAll(ev: WsEvent): void {
    const text = JSON.stringify(ev)
    for (const entry of Array.from(this.entries)) {
      this.write(entry, text)
    }
  }

  /** Send to every connection whose client passes `filter` (per-user visibility fan-out). */
  broadcastWhere(ev: WsEvent, filter: (client: HubClient) => boolean): void {
    const text = JSON.stringify(ev)
    for (const entry of Array.from(this.entries)) {
      if (filter(entry.client)) this.write(entry, text)
    }
  }

  /**
   * Async per-client fan-out: awaits `filter` before writing (used by the
   * namespace-aware message_ingested broadcast, VH-03).
   */
  async broadcastWhereAsync(ev: WsEvent, filter: (client: HubClient) => Promise<boolean> | boolean): Promise<void> {
    const text = JSON.stringify(ev)
    for (const entry of Array.from(this.entries)) {
      let ok = false
      try {
        ok = await filter(entry.client)
      } catch {
        ok = false
      }
      if (ok) this.write(entry, text)
    }
  }

  /** Graceful shutdown: close everything, clear the registry (reconnect-clean). */
  close(): void {
    for (const entry of Array.from(this.entries)) {
      try {
        entry.conn.close(WS_GOING_AWAY, 'server shutting down')
      } catch {
        // socket already dead
      }
    }
    this.entries.clear()
  }

  private write(entry: Entry, text: string): void {
    if (entry.conn.getReadyState() !== WS_OPEN) {
      this.entries.delete(entry)
      return
    }
    try {
      entry.conn.send(text)
    } catch {
      this.entries.delete(entry)
    }
  }
}
