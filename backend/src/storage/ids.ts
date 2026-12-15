import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'

let idCounter = 0

/**
 * Prefixed id: `<prefix>_<base36 ms>_<base36 counter>_<random>`.
 *
 * The counter keeps ids created inside the same millisecond strictly increasing, which is
 * what makes `order by created_at, id` a stable, chronological tie-break (delivery logs,
 * audit log, list pagination). The random tail keeps ids unguessable across processes.
 */
export function newId(prefix: string): string {
  idCounter = (idCounter + 1) % 0xffffff
  const stamp = Date.now().toString(36)
  const seq = idCounter.toString(36).padStart(5, '0')
  return `${prefix}_${stamp}${seq}${randomBytes(3).toString('hex')}`
}

export function newUuid(): string {
  return randomUUID()
}

/** Fixed-format UTC ISO-8601 with milliseconds — the only timestamp format stored anywhere. */
export function nowIso(): string {
  return new Date().toISOString()
}

/** Normalise any accepted timestamp to the canonical `YYYY-MM-DDTHH:MM:SS.sssZ` form. */
export function toIsoUtc(value: string | number | Date): string {
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) {
    // Keep the raw value only if it already is canonical (defensive, never throws on ingest).
    const s = String(value)
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(s)) {
      return s.endsWith('Z') && s.includes('.') ? s : `${s.replace('Z', '.000Z')}`
    }
    return new Date(0).toISOString()
  }
  return d.toISOString()
}

export function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex')
}

/** URL-safe random secret (high entropy -> sha256 storage is the right hash). */
export function randomSecret(bytes = 32): string {
  return randomBytes(bytes).toString('base64url')
}

export function constantTimeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  if (ab.length !== bb.length) return false
  return timingSafeEqual(ab, bb)
}
