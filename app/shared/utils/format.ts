// Pure formatters — unit-tested in app/test/format.test.ts.

export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1000) return `${bytes} B`
  const units = ['kB', 'MB', 'GB', 'TB'] as const
  let value = bytes / 1000
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit++
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2
  return `${value.toFixed(digits)} ${units[unit]}`
}

export interface FormatDateOptions {
  /** reference "now" for deterministic output (tests pass a fixed clock) */
  now?: Date
}

/** Inbox-style compact date: HH:MM today, "Mon D" this year, "Mon D, YYYY" older.
 * Deterministic: formats and comparisons use UTC (API timestamps are UTC ISO). */
export function formatDate(iso: string, opts: FormatDateOptions = {}): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const now = opts.now ?? new Date()
  const key = (x: Date) => `${x.getUTCFullYear()}-${x.getUTCMonth()}-${x.getUTCDate()}`
  if (key(d) === key(now)) {
    return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' })
  }
  if (d.getUTCFullYear() === now.getUTCFullYear()) {
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  }
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

/** Full timestamp for detail views: "Dec 12, 2026, 09:14" (UTC). */
export function formatFullDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC',
  })
}

/** Relative time like "just now", "12m ago", "3h ago", "5d ago". */
export function formatRelative(iso: string, opts: FormatDateOptions = {}): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const now = opts.now ?? new Date()
  const diff = now.getTime() - d.getTime()
  if (diff < 0) return formatDate(iso, opts)
  const sec = Math.floor(diff / 1000)
  if (sec < 45) return 'just now'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h ago`
  const days = Math.floor(hr / 24)
  if (days < 7) return `${days}d ago`
  return formatDate(iso, opts)
}

/** Display name for an address: "Alice Nguyen <alice@x.io>" -> "Alice Nguyen" or the address. */
export function displayName(address: string): string {
  const m = /^\s*(.*?)\s*<([^<>]+)>\s*$/.exec(address)
  const inner = m ? (m[2] ?? '') : address
  const head = m ? (m[1] ?? '') : ''
  if (head) return head.replace(/^["']|["']$/g, '')
  const local = inner.split('@')[0] ?? inner
  return local.charAt(0).toUpperCase() + local.slice(1)
}

export function initials(address: string): string {
  const name = displayName(address)
  const parts = name.split(/\s+/).filter(Boolean)
  const first = parts[0] ?? ''
  const second = parts[1] ?? ''
  if (parts.length >= 2) return ((first[0] ?? '') + (second[0] ?? '')).toUpperCase()
  return name.slice(0, 2).toUpperCase()
}

// Headers tab copy helper: structured header rows -> "Name: value" lines.
// CRLF to match what pasting back into an .eml-ish context expects.
export function headersToText(rows: Array<{ name: string; value: string }>): string {
  return rows.map(h => `${h.name}: ${h.value}`).join('\r\n')
}

// Header labels arrive lowercased from the parser; render them in RFC-ish
// Header-Case with common acronyms uppercased (Message-ID, MIME-Version).
const HEADER_ACRONYMS = new Set(['id', 'mime', 'spf', 'ip', 'url', 'smtp', 'imap', 'pop3', 'dkim', 'smtpip'])
export function headerCase(name: string): string {
  return name.split('-').map(word => {
    if (!word) return word
    const lower = word.toLowerCase()
    if (HEADER_ACRONYMS.has(lower)) return lower.toUpperCase()
    return lower.charAt(0).toUpperCase() + lower.slice(1)
  }).join('-')
}
