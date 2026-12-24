// Template detection heuristic (post-v1 item "Template Detection"):
// group messages that appear to originate from the same email template.
// Async post-ingest: sender domain + normalized structure of the HTML body
// (tag + attribute-name skeleton; text, numbers, URLs and variable attribute
// values dropped) or — for plain-text mail — a normalized text skeleton.
// Two messages with the same (sender domain, skeleton) share a template id.
import { createHash } from 'node:crypto'

export interface TemplateSignature {
  templateId: string
  senderDomain: string | null
  label: string
}

/** Extract the lower-cased sender domain from a From value ("Name <a@b.c>" or "a@b.c"). */
export function senderDomainOf(from: string | null | undefined): string | null {
  if (!from) return null
  const match = /@([A-Za-z0-9.-]+)/.exec(from)
  const rawDomain = match?.[1]
  if (!rawDomain) return null
  const domain = rawDomain.toLowerCase().replace(/[>.]+$/, '')
  return domain || null
}

/** Tag-name + attribute-name skeleton of an HTML body (structure without content). */
function htmlSkeleton(html: string): string {
  const stripped = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
  const tokens: string[] = []
  const tagRe = /<([a-z][a-z0-9:-]*)(\s[^>]*)?\/?>/gi
  let m: RegExpExecArray | null
  while ((m = tagRe.exec(stripped)) !== null && tokens.length < 3000) {
    const tagRaw = m[1]
    if (!tagRaw) continue
    const tag = tagRaw.toLowerCase()
    const attrSrc = m[2] ?? ''
    const attrs = new Set<string>()
    const attrRe = /([a-z_:][-a-z0-9_:.]*)\s*(?:=|(?=\s|$))/gi
    let a: RegExpExecArray | null
    while ((a = attrRe.exec(attrSrc)) !== null) {
      const attrName = a[1]
      if (attrName) attrs.add(attrName.toLowerCase())
    }
    tokens.push(attrs.size ? `${tag}[${[...attrs].sort().join(',')}]` : tag)
  }
  if (tokens.length > 0) return tokens.join(' ')
  // No tags: fall back to normalized text.
  return textSkeleton(stripped)
}

/** Normalized text skeleton: emails, URLs, numbers, punctuation runs collapsed. */
function textSkeleton(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>')
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/\b\d[\d.,:/-]*\b/g, '#')
    .replace(/\s+/g, ' ')
    .slice(0, 600)
    .trim()
    .toLowerCase()
}

/** Human label for the group: sender domain + cleaned subject prefix. */
function labelFor(domain: string | null, subject: string | null | undefined): string {
  const base = (subject ?? '')
    .replace(/^\s*((re|fwd?|aw|sv)\s*:\s*)+/i, '')
    .replace(/\b\d[\d.,:/-]*\b/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
  const who = domain ?? 'unknown sender'
  return base ? `${who} — ${base}` : `${who} — (no subject)`
}

export function templateSignature(meta: {
  from?: string | null
  subject?: string | null
  htmlBody?: string | null
  bodyText?: string | null
}): TemplateSignature {
  const domain = senderDomainOf(meta.from)
  const structSource = meta.htmlBody && meta.htmlBody.trim().length > 0
    ? htmlSkeleton(meta.htmlBody)
    : textSkeleton(meta.bodyText ?? '')
  const templateId = `tpl_${createHash('sha256')
    .update(`${domain ?? ''}|${structSource}`)
    .digest('hex')
    .slice(0, 16)}`
  return { templateId, senderDomain: domain, label: labelFor(domain, meta.subject) }
}
