// WebSocket hub (contract: GET /ws -> message_ingested | state_changed | rule_changed).
//
// Mock mode: serves the in-process mock hub (attachSocket).
// Proxy mode (MC_BACKEND_URL set): bridges the browser socket to the real
// backend's WS endpoint so live updates work through the app server without
// publishing a second port (the backend is loopback-only in compose). crossws
// exposes the upgrade request; the access token is forwarded as
// ?access_token= (backend routes/ws.ts accepts it). A failed upstream connect
// closes with 1011 so the client falls back to /api/v1/live/events polling.
import { attachSocket, detachSocket, type LiveSocket } from '../../utils/live'
import { isCrossOriginRequest } from '../../utils/wsOrigin'

interface UpgradeLike {
  headers?: { get?: (name: string) => string | null; cookie?: string } | Record<string, unknown>
}

function cookieHeader(request: unknown): string {
  const headers = (request as UpgradeLike | undefined)?.headers
  if (!headers) return ''
  const withGet = headers as { get?: (name: string) => string | null }
  if (typeof withGet.get === 'function') return withGet.get('cookie') ?? ''
  for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
    if (k.toLowerCase() === 'cookie' && typeof v === 'string') return v
  }
  return ''
}

function accessTokenFromCookie(cookie: string): string | null {
  for (const part of cookie.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    if (part.slice(0, eq).trim() === 'mc_at') return decodeURIComponent(part.slice(eq + 1).trim())
  }
  return null
}

const upstreams = new Map<object, WebSocket>()

export default defineWebSocketHandler({
  open(peer) {
    // VH-01: enforce the same-origin rule on the browser-facing upgrade before
    // bridging upstream (the upstream socket carries no Origin header and
    // authenticates with the mc_at cookie as ?access_token=, so without this
    // check any Origin passed). Mirrors backend routes/ws.ts (close 4403).
    if (isCrossOriginRequest((peer as unknown as { request?: unknown }).request)) {
      try {
        peer.close(4403, 'cross-origin websocket refused')
      } catch {
        /* socket already gone */
      }
      return
    }
    const base = backendBaseUrl()
    if (!base) {
      attachSocket(peer as unknown as LiveSocket)
      return
    }
    const token = accessTokenFromCookie(cookieHeader((peer as unknown as { request?: unknown }).request))
    const wsBase = base.replace(/^http/i, 'ws').replace(/\/+$/, '')
    const url = `${wsBase}/api/v1/ws${token ? `?access_token=${encodeURIComponent(token)}` : ''}`
    let upstream: WebSocket
    try {
      upstream = new WebSocket(url)
    } catch {
      try {
        peer.close(1011, 'upstream websocket unavailable')
      } catch {
        /* socket already gone */
      }
      return
    }
    upstreams.set(peer as object, upstream)
    upstream.addEventListener('message', (ev) => {
      try {
        peer.send(typeof ev.data === 'string' ? ev.data : String(ev.data))
      } catch {
        /* peer closed */
      }
    })
    upstream.addEventListener('close', () => {
      upstreams.delete(peer as object)
      try {
        peer.close(1000, 'upstream closed')
      } catch {
        /* already closed */
      }
    })
    upstream.addEventListener('error', () => {
      try {
        peer.close(1011, 'upstream error')
      } catch {
        /* already closed */
      }
    })
  },
  message(peer, message) {
    const up = upstreams.get(peer as object)
    if (up && up.readyState === WebSocket.OPEN) {
      try {
        up.send(message.text())
      } catch {
        /* upstream closed */
      }
    }
  },
  close(peer) {
    const up = upstreams.get(peer as object)
    upstreams.delete(peer as object)
    try {
      up?.close()
    } catch {
      /* already closed */
    }
    detachSocket(peer as unknown as LiveSocket)
  },
})
