// POP3 wire framing helpers. Multi-line responses terminate with
// <CRLF>.<CRLF> and every content line that starts with '.' must carry an
// extra leading '.' (RFC 1939 §3). Byte-preservation rules:
//   - RETR emits the stored .eml bytes verbatim apart from dot-stuffing;
//     the latin1 round-trip below maps bytes 1:1 so UTF-8 content survives.
//   - TOP re-emits each line's bytes verbatim but frames lines with CRLF.

const CRLF_BUF = Buffer.from('\r\n', 'latin1')

/** Dot-stuff every line of a raw buffer that begins with '.' (both EOL kinds). */
export function dotStuff(raw: Buffer): Buffer {
  if (raw.length === 0) return raw
  const s = raw.toString('latin1')
  // original '.' is part of the match -> re-emit it plus the stuffing dot
  const stuffed = s.replace(/(^|\r\n|\n)\./g, (_m, eol: string) => `${eol}..`)
  return stuffed === s ? raw : Buffer.from(stuffed, 'latin1')
}

/** Dot-stuff one single-line response payload (UIDL tokens, LIST rows). */
export function dotStuffLine(line: string): string {
  return line.startsWith('.') ? `.${line}` : line
}

/**
 * Split into lines on CRLF or bare LF, dropping the final empty fragment a
 * trailing EOL would produce. Content bytes are kept verbatim.
 */
export function splitEolLines(buf: Buffer): Buffer[] {
  const lines: Buffer[] = []
  let start = 0
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] !== 0x0a) continue
    const end = i > start && buf[i - 1] === 0x0d ? i - 1 : i
    lines.push(buf.subarray(start, end))
    start = i + 1
  }
  if (start < buf.length) lines.push(buf.subarray(start))
  return lines
}

/** Join Buffer lines into CRLF-framed bytes (each line terminated). */
export function joinCrlf(lines: Buffer[]): Buffer {
  if (lines.length === 0) return Buffer.alloc(0)
  const parts: Buffer[] = []
  for (const l of lines) {
    parts.push(l, CRLF_BUF)
  }
  return Buffer.concat(parts)
}
