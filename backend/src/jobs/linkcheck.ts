// Link Check (PROJECT_NOTES: Mailpit Parity -> Link Check): extract every
// http(s) link from the HTML + text parts on ingest and fetch each one to
// record its status code / redirect chain / errors. Malformed URLs are
// reported without fetching. Outbound requests carry the same link-local /
// metadata-IP guard as webhooks (a catcher must not become an SSRF pivot);
// redirects are followed manually (max 5) so every hop is re-validated and
// recorded in the chain.
import type { LinkCheckResult, LinkCheckSummary } from '@mailcollect/shared'
import type { StoredMessageMeta } from '../contracts.js'
import { blockedLinkLocal } from './webhooks.js'

export const MAX_LINK_CHECKS = 20
export const MAX_LINK_REDIRECTS = 5
export const LINK_CHECK_TIMEOUT_MS = 4_000
const FETCH_CONCURRENCY = 4
const USER_AGENT = 'MailCollect-LinkCheck/1.0'

export interface ExtractedLinks {
  links: string[]
  malformed: string[]
  truncated: boolean
}

function decodeBasicEntities(s: string): string {
  return s
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/g, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
}

/** Extract candidate URLs from HTML (href attributes) and the plain-text part. */
export function extractLinks(html?: string | null, text?: string | null): ExtractedLinks {
  const raw: string[] = []
  if (html) {
    const hrefRe = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi
    let m: RegExpExecArray | null
    while ((m = hrefRe.exec(html)) !== null) {
      const value = m[1] ?? m[2] ?? m[3] ?? ''
      raw.push(decodeBasicEntities(value).trim())
    }
  }
  if (text) {
    const textRe = /https?:\/\/[^\s<>"'`)\]]+/gi
    let m: RegExpExecArray | null
    while ((m = textRe.exec(text)) !== null) raw.push(m[0].replace(/[.,;:!?]+$/g, ''))
  }
  const seen = new Set<string>()
  const links: string[] = []
  const malformed: string[] = []
  for (const candidate of raw) {
    if (!candidate) continue
    const lower = candidate.toLowerCase()
    if (
      candidate.startsWith('#') ||
      lower.startsWith('mailto:') ||
      lower.startsWith('tel:') ||
      lower.startsWith('cid:') ||
      lower.startsWith('data:') ||
      lower.startsWith('javascript:') ||
      candidate.startsWith('//')
    ) {
      continue
    }
    if (!/^https?:\/\//i.test(candidate)) continue // relative links have no external target
    let parsed: URL
    try {
      parsed = new URL(candidate)
    } catch {
      if (!seen.has(candidate)) {
        seen.add(candidate)
        malformed.push(candidate)
      }
      continue
    }
    if (!parsed.hostname) {
      if (!seen.has(candidate)) {
        seen.add(candidate)
        malformed.push(candidate)
      }
      continue
    }
    if (seen.has(candidate)) continue
    seen.add(candidate)
    links.push(candidate)
  }
  const truncated = links.length > MAX_LINK_CHECKS
  return { links: links.slice(0, MAX_LINK_CHECKS), malformed: malformed.slice(0, MAX_LINK_CHECKS), truncated }
}

export interface LinkCheckOptions {
  fetchImpl?: typeof fetch
  timeoutMs?: number
  /** Override the SSRF host guard (tests only). */
  blockHost?: (hostname: string) => Promise<string | null>
}

async function fetchOne(startUrl: string, opts: Required<Pick<LinkCheckOptions, 'timeoutMs'>> & LinkCheckOptions): Promise<LinkCheckResult> {
  const fetchImpl = opts.fetchImpl ?? fetch
  const blockHost = opts.blockHost ?? blockedLinkLocal
  const chain: string[] = []
  let current = startUrl
  for (let hop = 0; hop <= MAX_LINK_REDIRECTS; hop++) {
    let parsedUrl: URL
    try {
      parsedUrl = new URL(current)
    } catch {
      return { url: startUrl, ok: false, malformed: true, error: 'malformed URL' }
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return { url: startUrl, ok: false, error: `unsupported scheme: ${parsedUrl.protocol}` }
    }
    const blocked = await blockHost(parsedUrl.hostname)
    if (blocked) {
      return {
        url: startUrl,
        ok: false,
        ...(chain.length > 0 ? { redirects: chain } : {}),
        error: `blocked: ${blocked}`,
      }
    }
    let res: Response
    try {
      res = await fetchImpl(current, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(opts.timeoutMs),
        headers: { 'user-agent': USER_AGENT },
      })
    } catch (err) {
      const message = err instanceof Error ? (err.name === 'TimeoutError' ? `timeout after ${opts.timeoutMs}ms` : err.message) : String(err)
      return {
        url: startUrl,
        ok: false,
        ...(chain.length > 0 ? { redirects: chain } : {}),
        error: message.slice(0, 200),
      }
    }
    const location = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && location) {
      try {
        await res.body?.cancel()
      } catch {
        // ignore body cancel errors
      }
      let nextUrl: string
      try {
        nextUrl = new URL(location, current).toString()
      } catch {
        return { url: startUrl, ok: false, statusCode: res.status, redirects: chain, error: 'invalid redirect location' }
      }
      chain.push(nextUrl)
      current = nextUrl
      continue
    }
    try {
      await res.body?.cancel()
    } catch {
      // ignore body cancel errors
    }
    return {
      url: startUrl,
      ok: res.status >= 200 && res.status < 400,
      statusCode: res.status,
      ...(current !== startUrl ? { finalUrl: current } : {}),
      ...(chain.length > 0 ? { redirects: chain } : {}),
    }
  }
  return { url: startUrl, ok: false, redirects: chain, error: `too many redirects (> ${MAX_LINK_REDIRECTS})` }
}

async function runPool<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const idx = next++
      if (idx >= items.length) return
      results[idx] = await worker(items[idx]!)
    }
  })
  await Promise.all(runners)
  return results
}

/** Extract + fetch every link in a message; returns the storable summary. */
export async function runLinkCheck(meta: Pick<StoredMessageMeta, 'htmlBody' | 'bodyText'>, opts: LinkCheckOptions = {}): Promise<LinkCheckSummary> {
  const { links, malformed, truncated } = extractLinks(meta.htmlBody, meta.bodyText)
  const timeoutMs = opts.timeoutMs ?? LINK_CHECK_TIMEOUT_MS
  const malformedResults: LinkCheckResult[] = malformed.map((url) => ({
    url,
    ok: false,
    malformed: true,
    error: 'malformed URL',
  }))
  const fetched = await runPool(links, FETCH_CONCURRENCY, (url) => fetchOne(url, { ...opts, timeoutMs }))
  return {
    checkedAt: new Date().toISOString(),
    results: [...malformedResults, ...fetched],
    ...(truncated ? { truncated: true } : {}),
  }
}
