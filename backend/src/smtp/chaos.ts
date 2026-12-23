// SMTP chaos mode (PROJECT_NOTES: Mailpit Parity -> Chaos mode).
//
// Deliberate SMTP failures to exercise a sender's retry / error handling:
//   drop      — connection dropped before DATA is accepted (TCP close, no reply)
//   tempfail  — 451 temporary failure AFTER DATA (sender should retry later)
//   permfail  — 550 permanent rejection at MAIL FROM (sender should bounce)
//   slow      — delayed MAIL FROM response (slow_ms milliseconds, default 2000)
// Probabilities are 0..1; the feature is OFF unless SMTP_CHAOS names at least
// one probability (e.g. `SMTP_CHAOS=drop=0.05,tempfail=0.05,permfail=0.02,slow=0.05,slow_ms=1500`).
// Every injected fault is logged (`smtp chaos injected`).
export interface ChaosConfig {
  drop: number
  tempfail: number
  permfail: number
  slow: number
  slowMs: number
}

const ZERO: ChaosConfig = { drop: 0, tempfail: 0, permfail: 0, slow: 0, slowMs: 2000 }

/** Parse SMTP_CHAOS. Returns null when unset/blank/without a usable probability. */
export function parseChaosConfig(raw: string | undefined): ChaosConfig | null {
  const text = (raw ?? '').trim()
  if (!text) return null
  const cfg: ChaosConfig = { ...ZERO }
  let any = false
  for (const part of text.split(',')) {
    const [k, v] = part.split('=').map((s) => s.trim())
    if (!k || v === undefined) continue
    const n = Number(v)
    if (!Number.isFinite(n)) continue
    switch (k.toLowerCase()) {
      case 'drop':
      case 'tempfail':
      case 'permfail':
      case 'slow': {
        const p = Math.min(1, Math.max(0, n))
        if (p > 0) {
          cfg[k.toLowerCase() as 'drop' | 'tempfail' | 'permfail' | 'slow'] = p
          any = true
        }
        break
      }
      case 'slow_ms':
        if (n > 0) cfg.slowMs = Math.min(30_000, Math.round(n))
        break
      default:
        break
    }
  }
  return any ? cfg : null
}

/** True when a probability roll (rng in [0,1)) fires for `p`. */
export function chaosHits(rng: () => number, p: number): boolean {
  return p > 0 && rng() < p
}
