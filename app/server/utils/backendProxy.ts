// Runtime env-gated passthrough proxy (MC_BACKEND_URL).
//
// When MC_BACKEND_URL is set (non-empty after trim) every guarded handler
// under server/api + server/routes forwards its request VERBATIM to the real
// backend (backend/src/index.ts) instead of answering from the mock store.
// The same built .output runs against either: mock mode = env unset,
// integration mode = MC_BACKEND_URL=http://127.0.0.1:<port>.
//
// Contract (ARCHITECTURE §3):
// - forwards method, full path+query (event.path), body as raw bytes;
// - forwards every request header EXCEPT host/content-length (hop-by-hop
//   connection/upgrade/accept-encoding also dropped — undici re-derives them);
//   cookie + content-type + authorization are preserved, which is what makes
//   the backend's mc_at/mc_rt cookie-session auth work through the app;
// - streams back: status code, content-type, ALL set-cookie values
//   (getSetCookie() — never collapse mc_at + mc_rt into one header) and the
//   body (buffered; JSON passes through byte-identical);
// - upstream unreachable/failed => shared ErrorEnvelope with
//   UPSTREAM_UNAVAILABLE (same shape/error.ts emits).
//
// proxyToBackend returns true when the request was proxied (response already
// sent) — guarded handlers start with `if (await proxyToBackend(event)) return`
// so mock logic never runs in integration mode. Returns false when proxy mode
// is off (MC_BACKEND_URL unset/blank) and the mock handler continues.
import type { H3Event } from 'h3'

export function backendBaseUrl(): string | null {
  const raw = process.env.MC_BACKEND_URL
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  if (!trimmed) return null
  return trimmed.replace(/\/+$/, '')
}

// Hop-by-hop / body-derived request headers: undici re-computes host +
// content-length from the URL/body we hand it; copying them risks mismatch.
const REQ_SKIP = new Set([
  'host', 'content-length', 'connection', 'keep-alive', 'transfer-encoding',
  'upgrade', 'upgrade-insecure-requests', 'accept-encoding',
])
// undici transparently decompresses, so upstream content-encoding /
// content-length describe the wire form, not the body we re-send.
const RES_SKIP = new Set([
  'content-length', 'transfer-encoding', 'content-encoding',
  'connection', 'keep-alive', 'set-cookie',
])

export async function proxyToBackend(event: H3Event): Promise<boolean> {
  const base = backendBaseUrl()
  if (!base) return false

  const method = event.method
  try {
    // h3 v1: event.headers is a web Headers built from the node req —
    // iterables cover cookie/content-type/authorization (all forwarded
    // except host/content-length + hop-by-hop, which undici re-derives).
    const headers: Record<string, string> = {}
    for (const [name, value] of event.headers) {
      if (REQ_SKIP.has(name.toLowerCase())) continue
      headers[name] = value
    }
    const requestHost = event.headers.get('host') ?? ''
    const normalizeHost = (host: string): string => {
      try { return new URL(`http://${host}`).host } catch { return host }
    }
    const ownHost = normalizeHost(requestHost)
    const isOwnOrigin = (value: string): boolean => {
      try { return normalizeHost(new URL(value).host) === ownHost } catch { return false }
    }
    // Reverse-proxy origin normalization (VH-05): rewrite Origin/Referer to the
    // upstream base ONLY when the browser actually sent OUR origin. An earlier
    // version rewrote every Origin unconditionally, which disabled the
    // backend's CSRF origin guard through the proxy (evil Origin → rewritten to
    // backend base → same-origin). Cross-origin Origin values now pass through
    // untouched so the backend rejects them with 403.
    if (headers.origin && isOwnOrigin(headers.origin)) headers.origin = base
    if (headers.referer && isOwnOrigin(headers.referer)) {
      try { headers.referer = base + new URL(headers.referer).pathname }
      catch { headers.referer = base }
    }
    // integ-fix2 M3: append the REAL client socket IP to X-Forwarded-For, like
    // nginx proxy_set_header XFF $remote_addr. The backend consults XFF ONLY
    // for the login/create-admin rate limiters and ONLY when MC_TRUST_PROXY is
    // set (single-hop deployment = this app), so per-client login buckets work
    // behind the proxy while every other IP-dependent behavior (and the
    // default untrusted posture) is unchanged.
    const socketIp = event.node.req.socket?.remoteAddress ?? ''
    if (socketIp) {
      const incoming = headers['x-forwarded-for']
      headers['x-forwarded-for'] = incoming ? `${incoming}, ${socketIp}` : socketIp
    }

    let body: Uint8Array | undefined
    if (method !== 'GET' && method !== 'HEAD') {
      const raw = await readRawBody(event, false)
      if (raw !== undefined) body = new Uint8Array(raw)
    }

    const res = await fetch(base + event.path, {
      method,
      headers,
      // cast: undici's BodyInit rejects Uint8Array<ArrayBufferLike> (TS lib nuance); a BufferSource body is valid at runtime
      ...(body !== undefined ? { body: body as unknown as BufferSource } : {}),
      redirect: 'manual',
    })

    // Replay upstream status + headers on the h3 response. set-cookie is read
    // via getSetCookie() so MULTIPLE cookies (mc_at AND mc_rt with different
    // Path= attributes) survive intact — Headers.entries() would fold them.
    event.node.res.statusCode = res.status
    for (const [name, value] of res.headers) {
      if (RES_SKIP.has(name.toLowerCase())) continue
      event.node.res.setHeader(name, value)
    }
    const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
    if (cookies.length > 0) event.node.res.setHeader('set-cookie', cookies)

    // Buffered body is fine for this app: no SSE endpoint exists (live
    // updates = WS + polling fallback; see docs/reports/app-backend/NOTES.md).
    const buf = Buffer.from(await res.arrayBuffer())
    await send(event, buf)
    return true
  } catch (err) {
    // Upstream down/refused/timeout: same envelope error.ts would produce.
    setResponseStatus(event, 502, 'UPSTREAM_UNAVAILABLE')
    setHeader(event, 'content-type', 'application/json')
    setHeader(event, 'cache-control', 'no-cache')
    const message = `Backend at ${base} unreachable: ${(err as Error)?.message ?? 'unknown error'}`
    await send(event, JSON.stringify({ error: { code: 'UPSTREAM_UNAVAILABLE', message } }, null, 2))
    return true
  }
}
