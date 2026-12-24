// Full Web Push routes (post-v1 "Per-User Browser Push Notifications").
//
//   GET    /push/config       — VAPID public key + subject (no auth; SW needs it)
//   POST   /push/subscribe    — register a browser PushSubscription (signed-in)
//   PATCH  /push/criteria     — update the per-user notification criteria
//   DELETE /push/subscribe    — unregister a subscription endpoint
//
// Subscriptions are per signed-in user; delivery happens in jobs/push.ts scoped
// by message visibility + criteria.
import type { FastifyInstance } from 'fastify'
import {
  DEFAULT_PUSH_CRITERIA,
  PushSubscribeRequest,
  PushUnsubscribeRequest,
  PushCriteriaPatch,
} from '@mailcollect/shared'
import type { ApiContext } from '../context.js'
import { ApiError } from '../errors.js'
import { requireUser, viewerOf } from '../auth.js'
import { parseInput } from '../validate.js'
import { pushConfigView } from '../../jobs/push.js'

export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 10

export function registerPushRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { storage } = ctx
  const guard = { preHandler: [requireUser] }

  app.get('/push/config', async () => {
    return pushConfigView(storage.admin)
  })

  app.post('/push/subscribe', guard, async (req) => {
    const viewer = viewerOf(req)
    const body = parseInput(PushSubscribeRequest, req.body, 'push subscription')
    const existing = await storage.push.findByEndpoint(body.endpoint)
    if (existing && existing.userId !== viewer.userId) {
      throw new ApiError(409, 'CONFLICT', 'push endpoint already registered to another user')
    }
    // VH-04: cap subscriptions per user — every arrival fans out to all of them.
    if (!existing && (await storage.push.countForUser(viewer.userId)) >= MAX_PUSH_SUBSCRIPTIONS_PER_USER) {
      throw new ApiError(409, 'CONFLICT', `push subscription limit reached (max ${MAX_PUSH_SUBSCRIPTIONS_PER_USER} per user)`)
    }
    const criteria = body.criteria ?? existing?.criteria ?? DEFAULT_PUSH_CRITERIA
    const sub = await storage.push.upsert({
      userId: viewer.userId,
      endpoint: body.endpoint,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
      criteria,
    })
    return { ok: true, endpoint: sub.endpoint, criteria: sub.criteria }
  })

  app.patch('/push/criteria', guard, async (req) => {
    const viewer = viewerOf(req)
    const body = parseInput(PushCriteriaPatch, req.body, 'push criteria')
    const updated = await storage.push.updateCriteriaForUser(viewer.userId, body.criteria)
    return { updated, criteria: body.criteria }
  })

  app.delete('/push/subscribe', guard, async (req) => {
    const viewer = viewerOf(req)
    const body = parseInput(PushUnsubscribeRequest, req.body, 'push unsubscribe')
    const removed = await storage.push.deleteByEndpointForUser(viewer.userId, body.endpoint)
    return { ok: true, removed }
  })
}
