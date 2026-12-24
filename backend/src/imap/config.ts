// IMAP env config, read HERE rather than through AppEnv: the contracts/AppEnv
// seam is frozen (same fallback pattern as POP3/SMTP_TLS_*).
//
//   IMAP_PORT               default 1143 (dev convention; 0 or unparseable
//                           DISABLES the whole IMAP module, both listeners).
//   IMAP_HOST               default 127.0.0.1
//   IMAP_TLS_PORT           default 1993 — implicit TLS (IMAPS) listener, active
//                           only when IMAP_TLS_CERT and IMAP_TLS_KEY are both set;
//                           0 disables the TLS listener.
//   IMAP_TLS_CERT/KEY       PEM file paths for the implicit-TLS listener and
//                           the STARTTLS upgrade on the plaintext port.
//   IMAP_STARTTLS           default enabled when cert+key are configured;
//                           set 0/false to keep the plaintext port open for
//                           plaintext LOGIN (cert is then implicit-TLS only).
//   IMAP_TIMEOUT_MIN        idle timeout, default 30 minutes (RFC 3501 §5.4
//                           requires at least 30 minutes); fractional accepted for tests.
//   IMAP_MAX_CONNECTIONS    default 64 concurrent sessions.
//   IMAP_MAX_MESSAGE_SIZE   APPEND literal cap, default MAX_MESSAGE_SIZE or 10 MiB.
//   IMAP_ANONYMOUS_PASSWORD shared credential for the anonymous identity
//                           (username "anonymous"); unset = anonymous login disabled.

export interface ImapSettings {
  host: string
  port: number
  tlsPort: number | null
  tlsCert?: string
  tlsKey?: string
  /** Offer STARTTLS on the plaintext port (requires cert+key); auth is refused pre-TLS when true. */
  starttls: boolean
  timeoutMin: number
  maxConnections: number
  maxMessageSize: number
  anonymousPassword?: string
}

export const DEFAULT_IMAP_PORT = 1143
export const DEFAULT_IMAP_HOST = '127.0.0.1'
export const DEFAULT_IMAP_TLS_PORT = 1993
export const DEFAULT_IMAP_TIMEOUT_MIN = 30
export const DEFAULT_IMAP_MAX_CONNECTIONS = 64
export const DEFAULT_IMAP_MAX_MESSAGE_SIZE = 10 * 1024 * 1024

/** null = IMAP disabled (IMAP_PORT=0 or invalid). */
export function readImapSettings(env: Record<string, string | undefined> = process.env): ImapSettings | null {
  const port = Number.parseInt(env.IMAP_PORT ?? String(DEFAULT_IMAP_PORT), 10)
  if (!Number.isFinite(port) || port <= 0) return null

  const host = (env.IMAP_HOST ?? DEFAULT_IMAP_HOST).trim() || DEFAULT_IMAP_HOST

  const timeoutRaw = Number.parseFloat(env.IMAP_TIMEOUT_MIN ?? String(DEFAULT_IMAP_TIMEOUT_MIN))
  const timeoutMin = Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : DEFAULT_IMAP_TIMEOUT_MIN

  const maxRaw = Number.parseInt(env.IMAP_MAX_CONNECTIONS ?? String(DEFAULT_IMAP_MAX_CONNECTIONS), 10)
  const maxConnections = Number.isFinite(maxRaw) && maxRaw > 0 ? maxRaw : DEFAULT_IMAP_MAX_CONNECTIONS

  const sizeRaw = Number.parseInt(
    env.IMAP_MAX_MESSAGE_SIZE ?? env.MAX_MESSAGE_SIZE ?? String(DEFAULT_IMAP_MAX_MESSAGE_SIZE),
    10,
  )
  const maxMessageSize = Number.isFinite(sizeRaw) && sizeRaw > 0 ? sizeRaw : DEFAULT_IMAP_MAX_MESSAGE_SIZE

  const tlsCert = (env.IMAP_TLS_CERT ?? '').trim()
  const tlsKey = (env.IMAP_TLS_KEY ?? '').trim()
  let tlsPort: number | null = null
  if (tlsCert && tlsKey) {
    const raw = Number.parseInt(env.IMAP_TLS_PORT ?? String(DEFAULT_IMAP_TLS_PORT), 10)
    if (Number.isFinite(raw) && raw > 0) tlsPort = raw
  } else {
    const raw = env.IMAP_TLS_PORT
    if (raw !== undefined) tlsPort = null // TLS port explicitly configured but cert/key missing: stay plaintext-only
  }

  const hasCerts = Boolean(tlsCert && tlsKey)
  const starttlsRaw = (env.IMAP_STARTTLS ?? '').trim().toLowerCase()
  const starttls = hasCerts && !['0', 'false', 'no', 'off'].includes(starttlsRaw)

  const anon = (env.IMAP_ANONYMOUS_PASSWORD ?? '').trim()

  return {
    host,
    port,
    tlsPort,
    ...(hasCerts ? { tlsCert, tlsKey } : {}),
    starttls,
    timeoutMin,
    maxConnections,
    maxMessageSize,
    ...(anon ? { anonymousPassword: anon } : {}),
  }
}