// Spam scoring via an optional Rspamd sidecar (PROJECT_NOTES: Mailpit Parity
// -> Spam scoring: "Rspamd sidecar; score + rule hits in message detail; UI
// degrades gracefully when absent"). RSPAMD_URL unset = feature off. Calls
// Rspamd's /checkv2 HTTP API with the raw RFC822 message and maps the JSON
// response to SpamReport; any network/parse failure becomes available:false
// (the catcher never fails ingest because the sidecar is down).
import type { SpamReport, SpamRuleHit } from '@mailcollect/shared'

export interface SpamCheckOptions {
  url: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

interface RspamdSymbol {
  name?: string
  score?: number
  description?: string
  options?: unknown
}

function messageOf(err: unknown): string {
  if (err instanceof Error) return err.name === 'TimeoutError' ? 'rspamd request timed out' : err.message
  return String(err)
}

export async function checkSpam(raw: Buffer, meta: { from?: string }, opts: SpamCheckOptions): Promise<SpamReport> {
  const checkedAt = new Date().toISOString()
  const endpoint = `${opts.url.replace(/\/+$/, '')}/checkv2`
  const fetchImpl = opts.fetchImpl ?? fetch
  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        from: meta.from || 'unknown@mailcollect.local',
        ip: '127.0.0.1',
        helo: 'mailcollect',
      },
      body: new Uint8Array(raw),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 5_000),
    })
    if (!res.ok) {
      return { checkedAt, available: false, error: `rspamd responded ${res.status}` }
    }
    const json = (await res.json()) as Record<string, unknown>
    const score = typeof json.score === 'number' ? json.score : null
    const action = typeof json.action === 'string' ? json.action : null
    const rules: SpamRuleHit[] = []
    const symbols = json.symbols
    if (symbols && typeof symbols === 'object') {
      for (const [name, value] of Object.entries(symbols as Record<string, RspamdSymbol>)) {
        if (rules.length >= 60) break
        const sym = value && typeof value === 'object' ? value : {}
        rules.push({
          name,
          score: typeof sym.score === 'number' ? sym.score : null,
          description: typeof sym.description === 'string' ? sym.description : null,
        })
      }
    }
    return { checkedAt, available: true, score, action, rules }
  } catch (err) {
    return { checkedAt, available: false, error: messageOf(err).slice(0, 200) }
  }
}
