// GET /live/events?since=<seq> — the polling fallback the app client uses when
// the WS upgrade is unavailable (e.g. behind the Nuxt proxy). The ring mirrors
// exactly what hub.ts pushes over WS, fed from the same in-process bus, so both
// transports deliver the same WsEvent payloads.
//
// v1 SEMANTICS (noted deliberately): the ring is PROCESS-LOCAL and
// best-effort — last LIVE_RING_LIMIT events in memory, seq restarts on boot.
// Multi-process deployments (docker split) would need a shared journal; the
// client tolerates seq resets (it refetches its views on any event).
import type { FastifyInstance } from 'fastify'
import { z } from '@mailcollect/shared'
import type { WsEvent } from '@mailcollect/shared'
import type { ApiContext } from './context.js'
import { viewerOf } from './auth.js'

export const LIVE_RING_LIMIT = 500

interface RingEntry {
  seq: number
  event: WsEvent
  /** who may see this entry, decided at read time (query-time visibility) */
  audience: { kind: 'all' } | { kind: 'user'; userId: string } | { kind: 'visible'; messageId: string }
}

export class LiveRing {
  private seq = 0
  private ring: RingEntry[] = []

  push(event: WsEvent, audience: RingEntry['audience']): void {
    this.seq += 1
    this.ring.push({ seq: this.seq, event, audience })
    if (this.ring.length > LIVE_RING_LIMIT) this.ring.shift()
  }

  currentSeq(): number {
    return this.seq
  }

  since(since: number): RingEntry[] {
    return this.ring.filter((e) => e.seq > since)
  }
}

/**
 * Feed the ring from the domain bus — mirror of wireRealtime's hub fan-out
 * (message_ingested is visibility-filtered per reader at READ time via the
 * storage predicate, state_changed goes to the acting user only,
 * rule_changed to everyone).
 */
export function wireLiveRing(ctx: ApiContext, ring: LiveRing): void {
  const { bus } = ctx
  bus.on('message_ingested', async ({ meta }) => {
    // Same summary shape the WS hub broadcasts (per-user state unknown at
    // ingest; the client refetches so placeholders are fine).
    ring.push(
      {
        type: 'message_ingested',
        message: {
          id: meta.id,
          receivedAt: meta.receivedAt,
          from: meta.from,
          to: meta.to ?? [],
          subject: meta.subject ?? '',
          snippet: meta.snippet ?? '',
          hasAttachments: (meta.attachments?.length ?? 0) > 0,
          size: meta.size ?? 0,
          read: false,
          starred: false,
          folderIds: [],
        },
      },
      { kind: 'visible', messageId: meta.id },
    )
  })
  bus.on('state_changed', ({ userId, messageId }) => {
    ring.push({ type: 'state_changed', messageId }, { kind: 'user', userId })
  })
  bus.on('rule_changed', () => {
    ring.push({ type: 'rule_changed' }, { kind: 'all' })
  })
}

const SinceQuery = z.object({ since: z.coerce.number().int().min(0).default(0) })

export function registerLiveRoutes(app: FastifyInstance, ctx: ApiContext, ring: LiveRing): void {
  app.get('/live/events', async (req) => {
    const parsed = SinceQuery.safeParse(req.query)
    const since = parsed.success ? parsed.data.since : 0
    const viewer = viewerOf(req)
    const events: Array<{ seq: number; event: WsEvent }> = []
    for (const entry of ring.since(since)) {
      if (entry.audience.kind === 'user' && entry.audience.userId !== viewer.userId) continue
      if (entry.audience.kind === 'visible') {
        // admin bypass included in visibleTo; matches the WS per-client rule check
        if (!(await ctx.storage.messages.visibleTo(viewer.userId, entry.audience.messageId))) continue
      }
      events.push({ seq: entry.seq, event: entry.event })
    }
    // Client contract (useLiveUpdates): { events: [{seq, event}], nextSeq }.
    return { events, nextSeq: ring.currentSeq() }
  })
}
