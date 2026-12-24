// Minimal mock mirror of the backend template signature (sender domain +
// tag/attribute-name skeleton or normalized text skeleton) so GET /templates
// returns stable groups in mock mode.
import { createHash } from 'node:crypto'

function domainOf(from: string): string | null {
  const m = /@([A-Za-z0-9.-]+)/.exec(from)
  return m && m[1] ? m[1].toLowerCase() : null
}

function htmlSkeleton(html: string): string {
  const tokens: string[] = []
  const re = /<([a-z][a-z0-9:-]*)(\s[^>]*)?\/?>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null && tokens.length < 2000) {
    const attrs = new Set<string>()
    const attrRe = /([a-z_:][-a-z0-9_:.]*)\s*(?:=|(?=\s|$))/gi
    let a: RegExpExecArray | null
    while ((a = attrRe.exec(m[2] ?? '')) !== null) if (a[1]) attrs.add(a[1].toLowerCase())
    tokens.push(attrs.size ? `${m[1]!.toLowerCase()}[${[...attrs].sort().join(',')}]` : m[1]!.toLowerCase())
  }
  return tokens.join(' ')
}

function textSkeleton(text: string): string {
  return text.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>').replace(/https?:\/\/\S+/g, '<url>').replace(/\b\d[\d.,:/-]*\b/g, '#').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 600)
}

export function templateSignature(meta: { from: string; subject: string; htmlBody?: string | null; bodyText?: string | null }) {
  const domain = domainOf(meta.from)
  const structure = meta.htmlBody && meta.htmlBody.trim() ? htmlSkeleton(meta.htmlBody) : textSkeleton(meta.bodyText ?? '')
  return {
    templateId: `tpl_${createHash('sha256').update(`${domain ?? ''}|${structure}`).digest('hex').slice(0, 16)}`,
    senderDomain: domain,
    label: `${domain ?? 'unknown sender'} — ${(meta.subject || '(no subject)').replace(/^\s*((re|fwd?)\s*:\s*)+/i, '').slice(0, 60)}`,
  }
}
