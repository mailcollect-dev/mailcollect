// Analysis wave unit tests: link extraction/fetch, HTML compat score, Rspamd
// mapping, the worker + stored rows (message_analysis), and the fallback
// behaviours when sidecars are absent.
import { afterEach, describe, expect, it } from 'vitest'
import { MessageAnalysisView } from '@mailcollect/shared'
import { makeJobsStack, seedMessage, type JobsStack } from './helpers.js'
import { extractLinks, runLinkCheck } from '../linkcheck.js'
import { scoreHtmlCompat } from '../compat.js'
import { checkSpam } from '../spam.js'
import { buildScreenshotHtml, captureScreenshots } from '../screenshots.js'
import { AnalysisWorker, buildAnalysisView, runMessageAnalysis, type AnalysisRuntime } from '../analysis.js'
import { SETTINGS_KEYS } from '../../storage/constants.js'

let stack: JobsStack | null = null
afterEach(async () => {
  if (stack) await stack.close()
  stack = null
})

function response(status: number, headers: Record<string, string> = {}, json?: unknown): Response {
  return new Response(json === undefined ? null : JSON.stringify(json), { status, headers })
}

describe('extractLinks', () => {
  it('extracts hrefs + text URLs, skips non-web schemes/relative links, dedupes', () => {
    const html = `
      <a href="https://example.test/a">A</a>
      <a href='http://example.test/b?x=1&amp;y=2'>B</a>
      <a href="mailto:x@y.test">mail</a><a href="#top">top</a><a href="/relative">rel</a>
      <a href="cid:img1">cid</a><a href="https://example.test/a">dup</a>`
    const text = 'See https://text.test/page. Also https://text.test/page'
    const { links, malformed, truncated } = extractLinks(html, text)
    expect(links).toEqual(['https://example.test/a', 'http://example.test/b?x=1&y=2', 'https://text.test/page'])
    expect(malformed).toEqual([])
    expect(truncated).toBe(false)
  })

  it('reports malformed http(s) URLs without dropping them silently', () => {
    const { links, malformed } = extractLinks('<a href="http://[bad">x</a><a href="https://ok.test">ok</a>')
    expect(links).toEqual(['https://ok.test'])
    expect(malformed).toEqual(['http://[bad'])
  })

  it('caps at 20 links and flags truncation', () => {
    const html = Array.from({ length: 25 }, (_, i) => `<a href="https://e${i}.test/">x</a>`).join('')
    const { links, truncated } = extractLinks(html)
    expect(links).toHaveLength(20)
    expect(truncated).toBe(true)
  })
})

describe('runLinkCheck', () => {
  it('records status, redirect chain and errors; blocked hosts are never fetched', async () => {
    const calls: string[] = []
    const fetchImpl = (async (url: string | URL) => {
      const u = String(url)
      calls.push(u)
      if (u === 'https://redir.test/start') return response(301, { location: '/mid' })
      if (u === 'https://redir.test/mid') return response(302, { location: 'https://final.test/done' })
      if (u === 'https://final.test/done') return response(200)
      if (u === 'https://gone.test/') return response(404)
      if (u === 'https://boom.test/') throw new Error('connect ECONNREFUSED')
      return response(200)
    }) as unknown as typeof fetch
    const summary = await runLinkCheck(
      {
        htmlBody:
          '<a href="https://redir.test/start">r</a><a href="https://gone.test/">g</a>' +
          '<a href="https://boom.test/">b</a><a href="http://[bad">m</a><a href="https://internal.test/x">i</a>',
        bodyText: '',
      },
      {
        fetchImpl,
        blockHost: async (host) => (host === 'internal.test' ? 'link-local / private address' : null),
      },
    )
    const byUrl = new Map(summary.results.map((r) => [r.url, r]))
    expect(byUrl.get('http://[bad')).toMatchObject({ ok: false, malformed: true })
    expect(byUrl.get('https://internal.test/x')).toMatchObject({ ok: false })
    expect(byUrl.get('https://internal.test/x')?.error).toContain('blocked')
    expect(calls).not.toContain('https://internal.test/x')
    expect(byUrl.get('https://redir.test/start')).toMatchObject({
      ok: true,
      statusCode: 200,
      finalUrl: 'https://final.test/done',
      redirects: ['https://redir.test/mid', 'https://final.test/done'],
    })
    expect(byUrl.get('https://gone.test/')).toMatchObject({ ok: false, statusCode: 404 })
    expect(byUrl.get('https://boom.test/')).toMatchObject({ ok: false })
  })
})

describe('scoreHtmlCompat', () => {
  it('grades a clean table email A', () => {
    const report = scoreHtmlCompat('<table><tr><td><img src="cid:x" width="10" height="10">Hi</td></tr></table>')
    expect(report.score).toBe(100)
    expect(report.grade).toBe('A')
    expect(report.findings).toEqual([])
  })

  it('penalizes flex/grid, external CSS, scripts, forms and missing image dimensions', () => {
    const html = `<link rel="stylesheet" href="https://x.test/a.css"><script>alert(1)</script>
      <div style="display:flex;position:fixed">x</div><form><input></form>
      <style>@media (max-width: 1px) { } @font-face { }</style><img src="https://x.test/a.png">`
    const report = scoreHtmlCompat(html)
    expect(report.score).toBeLessThan(60)
    const features = report.findings.map((f) => f.feature)
    expect(features).toContain('external_stylesheet')
    expect(features).toContain('flex_grid')
    expect(features).toContain('script')
    expect(features).toContain('images_without_dimensions')
  })

  it('handles a missing HTML body', () => {
    const report = scoreHtmlCompat(undefined)
    expect(report).toMatchObject({ score: 100, grade: 'A' })
  })
})

describe('checkSpam (Rspamd mapping)', () => {
  it('maps score/action/symbols from /checkv2', async () => {
    let calledUrl = ''
    const fetchImpl = (async (url: string | URL) => {
      calledUrl = String(url)
      return response(
        200,
        {},
        {
          score: 6.5,
          action: 'add header',
          symbols: { GTUBE: { score: 1000, description: 'Spam' }, NO_REAL_NAME: { score: 0.1 } },
        },
      )
    }) as unknown as typeof fetch
    const report = await checkSpam(Buffer.from('raw'), { from: 'a@b.test' }, { url: 'http://rspamd:11332/', fetchImpl })
    expect(calledUrl).toBe('http://rspamd:11332/checkv2')
    expect(report).toMatchObject({ available: true, score: 6.5, action: 'add header' })
    expect(report.rules?.map((r) => r.name).sort()).toEqual(['GTUBE', 'NO_REAL_NAME'])
  })

  it('degrades to available:false on network errors', async () => {
    const fetchImpl = (async () => {
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof fetch
    const report = await checkSpam(Buffer.from('raw'), {}, { url: 'http://down:11332', fetchImpl })
    expect(report.available).toBe(false)
    expect(report.error).toContain('ECONNREFUSED')
  })
})

describe('screenshots', () => {
  it('builds the render document from html or falls back to text', () => {
    expect(buildScreenshotHtml('<p>hi</p>', 'ignored')).toBe('<p>hi</p>')
    expect(buildScreenshotHtml(undefined, 'a < b')).toContain('a &lt; b')
  })

  it('returns available:false when the renderer is unreachable (degrades, never throws)', async () => {
    const report = await captureScreenshots({ htmlBody: '<p>x</p>' }, { cdpUrl: 'http://127.0.0.1:9', timeoutMs: 400 })
    expect(report.available).toBe(false)
    expect(report.error).toBeTruthy()
  })
})

describe('runMessageAnalysis + worker + view', () => {
  const noSidecars: AnalysisRuntime = { spamUrl: null, cdpUrl: null }

  it('stores compat + link-check rows, honors the admin toggle, and builds the view', async () => {
    stack = await makeJobsStack()
    const meta = await seedMessage(stack.storage, {
      id: 'an-1',
      from: 'sender@jobs.test',
      subject: 'Analysis target',
      body: 'plain text with no links',
    })
    const fetchImpl = (async () =>
      response(200, { 'content-type': 'text/html' })) as unknown as typeof fetch
    await runMessageAnalysis(
      stack.storage,
      { ...meta, bodyText: 'see https://example.test/page', htmlBody: '<p>see <a href="https://example.test/page">x</a></p>' },
      { spamUrl: null, cdpUrl: null, fetchImpl, linkBlockHost: async () => null },
    )
    const view = MessageAnalysisView.parse(await buildAnalysisView(stack.storage, 'an-1', noSidecars))
    expect(view.linkCheckEnabled).toBe(true)
    expect(view.capabilities).toEqual({ linkCheck: true, spam: false, screenshots: false })
    expect(view.compat).toMatchObject({ score: 100, grade: 'A' })
    expect(view.links?.results[0]).toMatchObject({ url: 'https://example.test/page', ok: true, statusCode: 200 })
    expect(view.spam).toBeNull()
    expect(view.screenshots).toBeNull()

    await stack.storage.admin.setSetting(SETTINGS_KEYS.linkCheckEnabled, false)
    const off = MessageAnalysisView.parse(await buildAnalysisView(stack.storage, 'an-1', noSidecars))
    expect(off.linkCheckEnabled).toBe(false)
    expect(off.capabilities.linkCheck).toBe(false)
  })

  it('AnalysisWorker runs on message_ingested without blocking and drains on stop', async () => {
    stack = await makeJobsStack()
    const fetchImpl = (async () => response(200)) as unknown as typeof fetch
    const worker = new AnalysisWorker({
      storage: stack.storage,
      bus: stack.bus,
      runtime: { spamUrl: null, cdpUrl: null, fetchImpl, linkBlockHost: async () => null },
    })
    worker.start()
    const meta = await seedMessage(stack.storage, { id: 'an-2', from: 's@jobs.test', subject: 'Worker', body: 'hello' })
    stack.bus.emit('message_ingested', { meta: { ...meta, htmlBody: '<p>hello</p>', bodyText: 'hello' } })
    let compat = null
    for (let i = 0; i < 100 && !compat; i++) {
      compat = await stack.storage.messages.getAnalysis('an-2', 'compat')
      if (!compat) await new Promise((r) => setTimeout(r, 20))
    }
    expect(compat?.data).toMatchObject({ score: 100, grade: 'A' })
    await worker.stop()
  })
})
