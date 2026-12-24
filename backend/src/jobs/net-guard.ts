// Shared SSRF address classification + DNS-pinned lookup for outbound workers
// (webhooks, Web Push). Created by white-hat round 3 (VH-02/VH-04): personal
// webhooks and push endpoints are user-controlled, so loopback/RFC1918/link-
// local targets must be refused and DNS must be resolved once and pinned to
// the validated address (prevents DNS-rebinding TOCTOU).
import dns from 'node:dns'
import type { LookupFunction } from 'node:net'
import { isIP } from 'node:net'

/** True for a dotted-quad IPv4 literal that is NOT a global unicast address. */
function isNonPublicV4(ip: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip)
  if (!m) return false
  const o = m.slice(1).map(Number)
  if (o.some((n) => n > 255)) return false
  const [a, b] = o
  if (a === 0) return true // 0.0.0.0/8 unspecified
  if (a === 10) return true // RFC1918
  if (a === 100 && b! >= 64 && b! <= 127) return true // CGNAT 100.64/10
  if (a === 127) return true // loopback
  if (a === 169 && b === 254) return true // link-local
  if (a === 172 && b! >= 16 && b! <= 31) return true // RFC1918
  if (a === 192 && b === 168) return true // RFC1918
  if (a === 192 && b === 0 && o[2] === 0) return true // IETF protocol assignments
  if (a === 198 && (b === 18 || b === 19)) return true // benchmarking
  if (a === 198 && b === 51 && o[2] === 100) return true // documentation
  if (a === 203 && b === 0 && o[2] === 113) return true // documentation
  if (a! >= 224) return true // multicast + reserved + broadcast
  return false
}

/** Expand an IPv6 literal (incl. zone id and dotted-quad tail) to 8 groups. */
function ipv6Groups(raw: string): number[] | null {
  let text = raw.replace(/^\[|\]$/g, '').replace(/%.*$/, '')
  const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text)
  if (v4) {
    const o = v4.slice(1).map(Number)
    if (o.some((n) => n > 255)) return null
    text = text.slice(0, v4.index) + `${((o[0]! << 8) | o[1]!).toString(16)}:${((o[2]! << 8) | o[3]!).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const parse = (s: string): number[] => (s === '' ? [] : s.split(':').map((g) => (/^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : NaN)))
  const left = parse(halves[0] ?? '')
  const right = halves.length === 2 ? parse(halves[1] ?? '') : []
  const missing = 8 - left.length - right.length
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null
  const groups = halves.length === 2 ? [...left, ...Array<number>(missing).fill(0), ...right] : left
  if (groups.length !== 8 || groups.some((g) => Number.isNaN(g) || g < 0 || g > 0xffff)) return null
  return groups
}

/** True when an IP literal (v4/v6, canonical, mapped or expanded) is link-local. */
export function isLinkLocalAddress(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, '').replace(/%.*$/, '')
  if (isIP(bare) === 4) {
    const m = /^(\d{1,3})\.(\d{1,3})\./.exec(bare)
    return Boolean(m && Number(m[1]) === 169 && Number(m[2]) === 254)
  }
  const groups = ipv6Groups(bare)
  if (!groups) return false
  // fe80::/10
  if (groups[0]! >= 0xfe80 && groups[0]! <= 0xfebf) return true
  // IPv4-mapped ::ffff:a.b.c.d -> ::ffff:169.254.x.x
  if (groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 0xffff) {
    const hi = groups[6]!, lo = groups[7]!
    const a = hi >> 8, b = hi & 0xff
    return a === 169 && b === 254
  }
  return false
}

/** True when an IP literal is loopback/private/link-local/reserved (not global unicast). */
export function isNonPublicAddress(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, '').replace(/%.*$/, '')
  const fam = isIP(bare)
  if (fam === 4) return isNonPublicV4(bare)
  if (fam !== 6) return false
  const groups = ipv6Groups(bare)
  if (!groups) return false
  // :: and ::1
  if (groups.every((g) => g === 0)) return true
  if (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1) return true
  // IPv4-mapped / IPv4-compatible forms: validate embedded IPv4
  const mapped = groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0
  if (mapped && (groups[5] === 0xffff || groups[5] === 0)) {
    const hi = groups[6]!, lo = groups[7]!
    return isNonPublicV4(`${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`)
  }
  // ULA fc00::/7
  if ((groups[0]! & 0xfe00) === 0xfc00) return true
  // link-local fe80::/10
  if ((groups[0]! & 0xffc0) === 0xfe80) return true
  // multicast ff00::/8
  if ((groups[0]! & 0xff00) === 0xff00) return true
  return false
}

/** Normalize a URL hostname (strip brackets) for classification/lookup. */
export function bareHostname(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '')
}

export interface HostBlock {
  reason: string
  address?: string
}

/**
 * True + reason when `hostname` is (or resolves to) a refused address.
 * `blockPrivate=false` only refuses link-local (admin/legacy behaviour);
 * `blockPrivate=true` refuses every non-public address (loopback, RFC1918, ULA,
 * link-local, multicast, unspecified …).
 */
export async function blockedHost(
  hostname: string,
  opts: { blockPrivate: boolean },
): Promise<HostBlock | null> {
  const host = bareHostname(hostname).toLowerCase()
  if (!host) return { reason: 'refused: empty hostname' }
  if (host === 'metadata.google.internal') return { reason: 'refused link-local metadata host' }
  const check = (address: string) => (opts.blockPrivate ? isNonPublicAddress(address) : isLinkLocalAddress(address))
  if (isIP(host)) {
    if (!check(host)) return null
    return {
      reason: isLinkLocalAddress(host)
        ? `refused: ${host} is a link-local address`
        : `refused: ${host} is a non-public address`,
      address: host,
    }
  }
  let addrs: Array<{ address: string; family: number }>
  try {
    addrs = await dns.promises.lookup(host, { all: true })
  } catch {
    // Unresolvable host: let the actual connect fail normally.
    return null
  }
  for (const a of addrs) {
    if (check(a.address)) {
      return {
        reason: isLinkLocalAddress(a.address)
          ? `refused: ${host} resolves to link-local ${a.address}`
          : `refused: ${host} resolves to non-public ${a.address}`,
        address: a.address,
      }
    }
  }
  return null
}

/** DNS-pinned lookup for http/https request: resolves once, validates, connects to that IP. */
export function createGuardedLookup(opts: { blockPrivate: boolean }): LookupFunction {
  const fn = (
    hostname: string,
    options: unknown,
    callback: (err: NodeJS.ErrnoException | null, address?: string | Array<{ address: string; family: number }>, family?: number) => void,
  ): void => {
    const wantsAll = Boolean((options as { all?: boolean } | undefined)?.all)
    const host = bareHostname(hostname)
    const check = (address: string) => (opts.blockPrivate ? isNonPublicAddress(address) : isLinkLocalAddress(address))
    if (isIP(host)) {
      if (check(host)) {
        callback(new Error(`refused: ${host} is a non-public address`))
        return
      }
      if (wantsAll) callback(null, [{ address: host, family: isIP(host) }])
      else callback(null, host, isIP(host))
      return
    }
    dns.lookup(host, { all: true }, (err, addresses) => {
      if (err) { callback(err); return }
      const list = Array.isArray(addresses) ? addresses : []
      if (list.length === 0) { callback(new Error(`refused: ${host} resolved to no addresses`)); return }
      const blocked = list.find((a) => check(a.address))
      if (blocked) {
        callback(new Error(`refused: ${host} resolves to non-public address ${blocked.address}`))
        return
      }
      if (wantsAll) callback(null, list)
      else callback(null, list[0]!.address, list[0]!.family)
    })
  }
  return fn as unknown as LookupFunction
}
