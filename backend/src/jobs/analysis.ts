// Analysis orchestrator + worker (Mailpit Parity analysis wave).
//
// Runs on `message_ingested` WITHOUT blocking ingest (a crashing/analysis
// failure never rejects SMTP acceptance) and stores one JSON document per kind
// in `message_analysis` (migration 0005):
//   compat      — static HTML client-compatibility score (local, always on)
//   links       — Link Check fetch results (honors admin linkCheckEnabled)
//   spam        — Rspamd score + rule hits (only when RSPAMD_URL is set)
//   screenshots — Chromium PNG captures (only when CHROMIUM_CDP_URL is set)
// The rerun route calls runMessageAnalysis() on demand and re-reads the rows.
import { simpleParser } from 'mailparser'
import type {
  CompatReport,
  LinkCheckSummary,
  MessageAnalysisView,
  ScreenshotReport,
  SpamReport,
} from '@mailcollect/shared'
import type { StoredMessageMeta } from '../contracts.js'
import type { InProcessEventBus } from '../core/index.js'
import type { StorageHandles } from '../storage/index.js'
import { SETTINGS_KEYS } from '../storage/constants.js'
import { runLinkCheck } from './linkcheck.js'
import { scoreHtmlCompat } from './compat.js'
import { checkSpam } from './spam.js'
import { captureScreenshots } from './screenshots.js'
import { templateSignature } from './template.js'

export interface AnalysisLogger {
  info(obj?: unknown, msg?: string): void
  warn(obj?: unknown, msg?: string): void
  error(obj?: unknown, msg?: string): void
}

export type AnalysisStorage = Pick<StorageHandles, 'messages' | 'admin' | 'files'>

/** Sidecar configuration + test seams. */
export interface AnalysisRuntime {
  /** Rspamd base URL (RSPAMD_URL); null = spam scoring off. */
  spamUrl: string | null
  /** Chromium CDP HTTP endpoint (CHROMIUM_CDP_URL); null = screenshots off. */
  cdpUrl: string | null
  fetchImpl?: typeof fetch
  linkTimeoutMs?: number
  linkBlockHost?: (hostname: string) => Promise<string | null>
  spamTimeoutMs?: number
  screenshotTimeoutMs?: number
}

export function analysisRuntimeFromEnv(env: Record<string, string | undefined> = process.env): AnalysisRuntime {
  return {
    spamUrl: env.RSPAMD_URL?.trim() || null,
    cdpUrl: env.CHROMIUM_CDP_URL?.trim() || null,
  }
}

/** decoded HTML body: prefer the ingest meta, else parse the raw file. */
async function htmlBodyFor(meta: StoredMessageMeta, storage: AnalysisStorage): Promise<string | undefined> {
  if (meta.htmlBody !== undefined) return meta.htmlBody
  try {
    const raw = await storage.files.readRaw(meta.rawPath)
    const parsed = await simpleParser(raw)
    return typeof parsed.html === 'string' ? parsed.html : undefined
  } catch {
    return undefined
  }
}

/** Run every configured analysis step for one message and store the results. */
export async function runMessageAnalysis(
  storage: AnalysisStorage,
  meta: StoredMessageMeta,
  runtime: AnalysisRuntime,
  logger?: AnalysisLogger,
): Promise<void> {
  // 1. HTML compatibility score — local and cheap, so it always lands first.
  try {
    const html = await htmlBodyFor(meta, storage)
    if (html !== undefined) meta.htmlBody = html
    await storage.messages.setAnalysis(meta.id, 'compat', scoreHtmlCompat(html))
  } catch (err) {
    logger?.warn({ err: String(err), messageId: meta.id }, 'compat scoring failed')
  }

  // 1b. Template detection (post-v1): local structural signature, always on.
  try {
    const sig = templateSignature({
      from: meta.from,
      subject: meta.subject,
      htmlBody: meta.htmlBody,
      bodyText: meta.bodyText,
    })
    await storage.messages.setTemplate(meta.id, sig)
  } catch (err) {
    logger?.warn({ err: String(err), messageId: meta.id }, 'template detection failed')
  }

  // 2. Link Check — honors the per-instance admin toggle (default on).
  try {
    const enabled = await storage.admin.getSetting<boolean>(SETTINGS_KEYS.linkCheckEnabled, true)
    if (enabled) {
      const summary = await runLinkCheck(
        { htmlBody: meta.htmlBody, bodyText: meta.bodyText },
        {
          fetchImpl: runtime.fetchImpl,
          timeoutMs: runtime.linkTimeoutMs,
          blockHost: runtime.linkBlockHost,
        },
      )
      await storage.messages.setAnalysis(meta.id, 'links', summary)
    }
  } catch (err) {
    logger?.warn({ err: String(err), messageId: meta.id }, 'link check failed')
  }

  // 3. Spam scoring — only when a Rspamd sidecar URL is configured.
  if (runtime.spamUrl) {
    try {
      const raw = await storage.files.readRaw(meta.rawPath)
      const report = await checkSpam(raw, { from: meta.from }, {
        url: runtime.spamUrl,
        timeoutMs: runtime.spamTimeoutMs,
        fetchImpl: runtime.fetchImpl,
      })
      await storage.messages.setAnalysis(meta.id, 'spam', report)
    } catch (err) {
      logger?.warn({ err: String(err), messageId: meta.id }, 'spam scoring failed')
    }
  }

  // 4. Screenshots — only when a Chromium CDP sidecar URL is configured.
  if (runtime.cdpUrl) {
    try {
      const report = await captureScreenshots(
        { htmlBody: meta.htmlBody, bodyText: meta.bodyText },
        { cdpUrl: runtime.cdpUrl, timeoutMs: runtime.screenshotTimeoutMs },
      )
      await storage.messages.setAnalysis(meta.id, 'screenshots', report)
    } catch (err) {
      logger?.warn({ err: String(err), messageId: meta.id }, 'screenshot capture failed')
    }
  }
}

/** Build the GET /messages/:id/analysis response from stored rows. */
export async function buildAnalysisView(
  storage: AnalysisStorage,
  messageId: string,
  runtime: AnalysisRuntime,
  viewerUserId?: string,
): Promise<MessageAnalysisView> {
  const linkCheckEnabled = await storage.admin.getSetting<boolean>(SETTINGS_KEYS.linkCheckEnabled, true)
  const [links, compat, spam, screenshots] = await Promise.all([
    storage.messages.getAnalysis(messageId, 'links'),
    storage.messages.getAnalysis(messageId, 'compat'),
    storage.messages.getAnalysis(messageId, 'spam'),
    storage.messages.getAnalysis(messageId, 'screenshots'),
  ])
  const tpl = await storage.messages.getTemplate(messageId)
  let template: MessageAnalysisView['template'] = null
  if (tpl) {
    const detail = await storage.messages.getDetail(messageId)
    const namespaceId = detail?.namespaceId ?? 'default'
    // VH-07: when a viewer is known, siblingCount only counts siblings that
    // viewer may see (hidden siblings must not leak their existence).
    const siblingCount = viewerUserId
      ? await storage.messages.countVisibleTemplateSiblings(viewerUserId, tpl.templateId, namespaceId)
      : await storage.messages.countTemplateSiblings(tpl.templateId, namespaceId)
    template = {
      detectedAt: tpl.detectedAt,
      templateId: tpl.templateId,
      senderDomain: tpl.senderDomain,
      label: tpl.label,
      siblingCount,
    }
  }
  return {
    linkCheckEnabled,
    links: (links?.data as LinkCheckSummary | null | undefined) ?? null,
    compat: (compat?.data as CompatReport | null | undefined) ?? null,
    spam: (spam?.data as SpamReport | null | undefined) ?? null,
    screenshots: (screenshots?.data as ScreenshotReport | null | undefined) ?? null,
    template,
    capabilities: {
      linkCheck: linkCheckEnabled,
      spam: runtime.spamUrl !== null,
      screenshots: runtime.cdpUrl !== null,
    },
  }
}

export interface AnalysisWorkerOptions {
  storage: AnalysisStorage
  bus: InProcessEventBus
  logger?: AnalysisLogger
  runtime?: AnalysisRuntime
}

/** Subscribes to message_ingested and runs analysis fire-and-forget. */
export class AnalysisWorker {
  private readonly opts: AnalysisWorkerOptions
  private readonly runtime: AnalysisRuntime
  private readonly inflight = new Set<Promise<unknown>>()
  private subscribed = false

  private readonly handler = (payload: { meta: StoredMessageMeta }): void => {
    const job = runMessageAnalysis(this.opts.storage, payload.meta, this.runtime, this.opts.logger)
      .catch((err: unknown) => {
        this.opts.logger?.warn({ err: String(err), messageId: payload.meta?.id }, 'analysis failed')
      })
      .finally(() => {
        this.inflight.delete(job)
      })
    this.inflight.add(job)
  }

  constructor(opts: AnalysisWorkerOptions) {
    this.opts = opts
    this.runtime = opts.runtime ?? analysisRuntimeFromEnv()
  }

  start(): void {
    if (this.subscribed) return
    this.subscribed = true
    this.opts.bus.on('message_ingested', this.handler)
  }

  /** Unsubscribe and drain in-flight analysis runs. */
  async stop(): Promise<void> {
    if (this.subscribed) {
      this.subscribed = false
      this.opts.bus.off('message_ingested', this.handler)
    }
    if (this.inflight.size > 0) await Promise.allSettled([...this.inflight])
  }
}
