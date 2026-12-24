// Shaping helpers: body selection + explicit truncation, and the analysis view
// without screenshot base64. Truncation always tells the caller it happened.
import type { MessageAnalysisView, MessageDetail } from '@mailcollect/shared'
import { MAX_CHARS_CAP, MAX_CHARS_DEFAULT } from './config.js'
import type { AnalysisOut, MessageView } from './schemas.js'

export type BodyFormat = 'text' | 'html' | 'raw'

/** Clamp a requested maxChars to the supported range (default 20 000, ceiling 200 000). */
export function clampMaxChars(raw: number | undefined): number {
  if (raw === undefined) return MAX_CHARS_DEFAULT
  const n = Math.floor(raw)
  if (!Number.isFinite(n)) return MAX_CHARS_DEFAULT
  return Math.min(MAX_CHARS_CAP, Math.max(1, n))
}

/** Truncate at maxChars without splitting a surrogate pair; appends an explicit marker. */
export function clipChars(source: string, maxChars: number): { text: string; truncated: boolean } {
  if (source.length <= maxChars) return { text: source, truncated: false }
  let cut = maxChars
  const code = source.charCodeAt(cut - 1)
  if (code >= 0xd800 && code <= 0xdbff) cut -= 1
  return {
    text: `${source.slice(0, cut)}\n…[truncated: showing ${cut} of ${source.length} chars]`,
    truncated: true,
  }
}

export interface BuildViewOptions {
  format: BodyFormat
  maxChars: number
  includeHeaders: boolean
  /** Raw RFC-822 text — required when format === 'raw'. */
  raw?: string
}

/**
 * MessageDetail → MessageView. HTML-only messages have textBody: null (the
 * detail route never fabricates text from HTML), so `format: 'text'` falls back
 * to the HTML body and reports `format: 'html'`; symmetrically a requested
 * `html` falls back to text. `body: null` only when the message has neither.
 */
export function buildMessageView(detail: MessageDetail, opts: BuildViewOptions): MessageView {
  let format: BodyFormat = opts.format
  let source: string | null
  if (opts.format === 'raw') {
    source = opts.raw ?? null
  } else if (opts.format === 'html') {
    if (detail.htmlBody !== null) {
      source = detail.htmlBody
    } else if (detail.textBody !== null) {
      source = detail.textBody
      format = 'text'
    } else {
      source = null
    }
  } else if (detail.textBody !== null) {
    source = detail.textBody
  } else if (detail.htmlBody !== null) {
    source = detail.htmlBody
    format = 'html'
  } else {
    source = null
  }

  const bodyTotalChars = source === null ? 0 : source.length
  const clipped = source === null ? null : clipChars(source, opts.maxChars)
  return {
    id: detail.id,
    receivedAt: detail.receivedAt,
    from: detail.from,
    to: detail.to,
    subject: detail.subject,
    snippet: detail.snippet,
    hasAttachments: detail.hasAttachments,
    size: detail.size,
    read: detail.read,
    starred: detail.starred,
    folderIds: detail.folderIds,
    cc: detail.cc,
    bcc: detail.bcc,
    messageId: detail.messageId,
    inReplyTo: detail.inReplyTo,
    references: detail.references,
    attachments: detail.attachments,
    ...(opts.includeHeaders ? { headers: detail.headers } : {}),
    format,
    body: clipped === null ? null : clipped.text,
    bodyTotalChars,
    bodyTruncated: clipped?.truncated ?? false,
  }
}

/** MessageAnalysisView with screenshot dataBase64 stripped (metadata only). */
export function stripAnalysis(view: MessageAnalysisView): AnalysisOut {
  const screenshots =
    view.screenshots === null
      ? null
      : {
          capturedAt: view.screenshots.capturedAt,
          available: view.screenshots.available,
          ...(view.screenshots.shots
            ? {
                shots: view.screenshots.shots.map(({ profile, mimeType, width, height }) => ({
                  profile,
                  mimeType,
                  width,
                  height,
                })),
              }
            : {}),
          ...(view.screenshots.error !== undefined ? { error: view.screenshots.error } : {}),
        }
  return {
    linkCheckEnabled: view.linkCheckEnabled,
    links: view.links,
    compat: view.compat,
    spam: view.spam,
    screenshots,
    ...(view.template !== undefined ? { template: view.template } : {}),
    capabilities: view.capabilities,
  }
}
