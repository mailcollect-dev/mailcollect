// Modified UTF-7 for IMAP mailbox names (RFC 3501 §5.1.3).
//
// Printable US-ASCII except '&' maps to itself; '&' maps to '&-'; any run of
// other characters is encoded as modified BASE64 of UTF-16BE between '&' and '-'
// (',' instead of '/', no padding).

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+,'

function b64Encode(bytes: Buffer): string {
  let out = ''
  let i = 0
  while (i + 2 < bytes.length) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]! + B64[n & 63]!
    i += 3
  }
  const rem = bytes.length - i
  if (rem === 1) {
    const n = bytes[i]! << 16
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]!
  } else if (rem === 2) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8)
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]!
  }
  return out
}

function b64Decode(str: string): Buffer {
  const bytes: number[] = []
  let acc = 0
  let bits = 0
  for (const ch of str) {
    const val = B64.indexOf(ch === ',' ? ',' : ch)
    if (val === -1) continue
    acc = (acc << 6) | val
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes.push((acc >> bits) & 0xff)
    }
  }
  return Buffer.from(bytes)
}

/** Encode a UTF-8 mailbox name to IMAP modified UTF-7. */
export function encodeUtf7(name: string): string {
  let out = ''
  let pending: number[] = []
  const flush = (): void => {
    if (pending.length === 0) return
    const buf = Buffer.alloc(pending.length)
    for (let i = 0; i < pending.length; i++) buf[i] = pending[i]!
    out += `&${b64Encode(buf)}-`
    pending = []
  }
  for (const ch of name) {
    const cp = ch.codePointAt(0)!
    if (cp >= 0x20 && cp <= 0x7e) {
      flush()
      if (ch === '&') out += '&-'
      else out += ch
    } else {
      // UTF-16BE code units (surrogate pairs included)
      for (let i = 0; i < ch.length; i++) {
        const u = ch.charCodeAt(i)
        pending.push((u >> 8) & 0xff, u & 0xff)
      }
    }
  }
  flush()
  return out
}

/** Decode IMAP modified UTF-7 to UTF-8. Invalid sequences are left verbatim. */
export function decodeUtf7(name: string): string {
  let out = ''
  let i = 0
  while (i < name.length) {
    const ch = name[i]!
    if (ch !== '&') {
      out += ch
      i++
      continue
    }
    const end = name.indexOf('-', i + 1)
    if (end === -1) {
      out += name.slice(i)
      break
    }
    const body = name.slice(i + 1, end)
    if (body === '') {
      out += '&'
      i = end + 1
      continue
    }
    const buf = b64Decode(body)
    for (let j = 0; j + 1 < buf.length; j += 2) {
      out += String.fromCharCode((buf[j]! << 8) | buf[j + 1]!)
    }
    i = end + 1
  }
  return out
}
