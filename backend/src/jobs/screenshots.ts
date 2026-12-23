// Screenshots via an optional headless Chromium sidecar (PROJECT_NOTES:
// Mailpit Parity -> Screenshots: "headless Chromium sidecar renders the HTML
// body to PNG (desktop + mobile viewports); UI panel in message detail;
// degrades gracefully when renderer is absent"). CHROMIUM_CDP_URL unset =
// feature off. Connects over CDP (playwright-core, no bundled browser) to a
// long-lived Chromium and captures each message in desktop + mobile profiles.
// Remote resources are blocked in the page (no tracking pixels / no renderer
// SSRF); inline data: URLs still render.
import { chromium, type Browser } from 'playwright-core'
import type { ScreenshotReport, ScreenshotShot } from '@mailcollect/shared'

export interface ScreenshotProfile {
  name: string
  width: number
  height: number
}

export const SCREENSHOT_PROFILES: readonly ScreenshotProfile[] = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
]

export interface ScreenshotOptions {
  cdpUrl: string
  timeoutMs?: number
}

let cached: { url: string; browser: Browser } | null = null

async function browserFor(url: string, timeoutMs: number): Promise<Browser> {
  if (cached && cached.url === url && cached.browser.isConnected()) return cached.browser
  if (cached) {
    await cached.browser.close().catch(() => undefined)
    cached = null
  }
  const browser = await chromium.connectOverCDP(url, { timeout: timeoutMs })
  cached = { url, browser }
  browser.on('disconnected', () => {
    if (cached?.browser === browser) cached = null
  })
  return browser
}

/** Close the cached CDP connection (shutdown / tests). */
export async function closeScreenshotBrowser(): Promise<void> {
  if (!cached) return
  const { browser } = cached
  cached = null
  await browser.close().catch(() => undefined)
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/** HTML document used for rendering (falls back to the text part). */
export function buildScreenshotHtml(html: string | null | undefined, text: string | null | undefined): string {
  if (html && html.trim().length > 0) return html
  const body = escapeHtml(text ?? '')
  return `<!doctype html><html><body><pre style="white-space:pre-wrap;word-break:break-word;font:13px/1.5 ui-monospace,monospace;padding:16px">${body}</pre></body></html>`
}

export async function captureScreenshots(
  meta: { htmlBody?: string; bodyText?: string },
  opts: ScreenshotOptions,
): Promise<ScreenshotReport> {
  const capturedAt = new Date().toISOString()
  const timeoutMs = opts.timeoutMs ?? 10_000
  const shots: ScreenshotShot[] = []
  try {
    const browser = await browserFor(opts.cdpUrl, timeoutMs)
    const context = browser.contexts()[0] ?? (await browser.newContext())
    const html = buildScreenshotHtml(meta.htmlBody, meta.bodyText)
    for (const profile of SCREENSHOT_PROFILES) {
      const page = await context.newPage()
      try {
        await page.route('**/*', (route) => {
          const u = route.request().url()
          if (/^(data|about|blob):/i.test(u)) return route.continue()
          return route.abort()
        })
        await page.setViewportSize({ width: profile.width, height: profile.height })
        await page.setContent(html, { waitUntil: 'load', timeout: timeoutMs })
        const png = await page.screenshot({ type: 'png', timeout: timeoutMs })
        shots.push({
          profile: profile.name,
          mimeType: 'image/png',
          width: profile.width,
          height: profile.height,
          dataBase64: png.toString('base64'),
        })
      } finally {
        await page.close().catch(() => undefined)
      }
    }
    return { capturedAt, available: true, shots }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { capturedAt, available: false, error: message.slice(0, 200) }
  }
}
