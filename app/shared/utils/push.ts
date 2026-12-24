// Web Push helpers (post-v1 "Full Web Push"): VAPID key decoding, subscription
// payload building and per-user criteria normalization. Browser-safe and pure.
import type { PushCriteria, PushSubscribeRequest } from '@mailcollect/shared'

/** Base64url -> Uint8Array (applicationServerKey for PushManager.subscribe). */
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

/** Trim criteria fields; criteria mode without any needle falls back to 'all'. */
export function normalizeCriteria(input: Partial<PushCriteria> & { mode?: 'all' | 'criteria' }): PushCriteria {
  if (input.mode !== 'criteria') return { mode: 'all' }
  const fromContains = input.fromContains?.trim() ?? ''
  const subjectContains = input.subjectContains?.trim() ?? ''
  if (!fromContains && !subjectContains) return { mode: 'all' }
  return {
    mode: 'criteria',
    ...(fromContains ? { fromContains } : {}),
    ...(subjectContains ? { subjectContains } : {}),
  }
}

/** Body for POST /push/subscribe from a browser PushSubscription. */
export function buildSubscribeBody(
  sub: { endpoint: string; keys: { p256dh: string; auth: string } },
  criteria: PushCriteria,
): PushSubscribeRequest {
  return {
    endpoint: sub.endpoint,
    keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    criteria,
  }
}
