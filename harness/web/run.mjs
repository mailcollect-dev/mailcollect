// Playwright web suite (ARCHITECTURE §8 harness/web). argv:
//   --base-url <url>   e.g. http://localhost:3000 (nuxt app with mock API)
//   --out <dir>        shots land in <out>/shots/, log in <out>/web.json
// Routes at 1440x900 and 390x844: /, /inbox, a seeded message detail
// (html/text/raw tabs), /settings, then an admin login flow for /admin/*.
// Logs per route: console errors, pageerrors, failed/4xx-5xx requests
// (favicon excluded), and document.scrollWidth overflow at the 390 viewport.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { makeArg } from '../lib/args.mjs'

const argv = process.argv.slice(2)
const arg = makeArg(argv)
const BASE = (arg('base-url') ?? '').replace(/\/$/, '')
if (!BASE) { console.error('web runner: --base-url is required'); process.exit(2) }
const OUT = arg('out', '.')
const SHOTS = path.join(OUT, 'shots')
mkdirSync(SHOTS, { recursive: true })

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]
const NAV_TIMEOUT = Number(arg('timeout', 45_000)) // cold nuxt dev compiles lazily

// requests we deliberately ignore (harness noise, not product failures)
function ignorable(url) {
  return /favicon\.(ico|svg|png)$/.test(url) || /\.(map|hot\.update)(\?|$)/.test(url)
}

const records = []
function attachWatchers(page, routeName, viewport) {
  const rec = {
    route: routeName,
    viewport: `${viewport.width}x${viewport.height}`,
    consoleErrors: [],
    pageErrors: [],
    failedRequests: [],
    abortedRequests: [],
    httpErrors: [],
    overflow: null,
  }
  page.on('console', msg => {
    if (msg.type() === 'error') rec.consoleErrors.push(msg.text().slice(0, 400))
  })
  page.on('pageerror', err => rec.pageErrors.push(String(err).slice(0, 400)))
  page.on('requestfailed', req => {
    const url = req.url()
    if (ignorable(url)) return
    const errText = req.failure()?.errorText ?? ''
    // net::ERR_ABORTED = the browser cancelled an in-flight request because a
    // navigation/page-load started — normal browser behavior, not a product
    // failure. Logged for inspection under abortedRequests, excluded from budget.
    // Real failures (DNS/refused/timeout + all HTTP 4xx/5xx) stay fully counted.
    if (errText.includes('ERR_ABORTED')) {
      rec.abortedRequests.push(`${req.method()} ${url}`)
      return
    }
    rec.failedRequests.push(`${req.method()} ${url} — ${errText}`)
  })
  page.on('response', res => {
    if (res.status() >= 400 && !ignorable(res.url())) {
      rec.httpErrors.push(`${res.request().method()} ${res.url()} — ${res.status()}`)
    }
  })
  records.push(rec)
  return rec
}

async function shot(page, rec, suffix) {
  rec.screenshots = rec.screenshots ?? []
  const file = path.join(SHOTS, `${rec.route}-${rec.viewport}${suffix ? `-${suffix}` : ''}.png`)
  await page.screenshot({ path: file })
  rec.screenshots.push(file)
}

async function checkOverflow(page, rec) {
  // settle in-flight fetches before the caller navigates away (aborts count as failures)
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {})
  if (rec.viewport !== '390x844') return
  rec.overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    overflowing: document.documentElement.scrollWidth > window.innerWidth,
  }))
}

async function waitForAppShell(page) {
  // topbar search box renders on every authenticated-style page — stable anchor
  await page.waitForSelector('input[aria-label="Search mail"]', { timeout: NAV_TIMEOUT })
}

async function loginAsAdmin(page) {
  // Cold dev-server hydration can lag the first click — bounded retry, not sleep.
  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
    // middleware redirects /login -> /inbox once a session exists
    if (page.url().includes('/inbox')) return
    await page.waitForSelector('input[type="email"]', { timeout: NAV_TIMEOUT })
    // dev-mode first visit compiles route chunks; the submit handler attaches
    // only after hydration, so fill/click after network settles (not a blind sleep).
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {})
    await page.fill('input[type="email"]', 'admin@mailcollect.dev')
    await page.fill('input[type="password"]', 'admin1234')
    await page.click('button[type="submit"]')
    try {
      await page.waitForURL(/\/(inbox|setup)/, { timeout: 15_000 })
      break
    } catch {
      if (attempt === 3) throw new Error('login did not redirect after 3 attempts')
    }
  }
  // first-login admin warning: not dismissible without a choice — pick Keep
  const keep = page.getByRole('button', { name: 'Keep anonymous access' })
  if (await keep.isVisible({ timeout: 3_000 }).catch(() => false)) {
    await keep.click()
    await page.waitForSelector('input[aria-label="Search mail"]', { timeout: NAV_TIMEOUT })
  }
}

async function pickSeededMessages(base) {
  // choose real seeded ids: one with attachments, one html+text multipart
  const res = await fetch(`${base}/api/v1/messages?limit=200`)
  if (!res.ok) throw new Error(`mock API list failed: ${res.status}`)
  const list = await res.json()
  const withAtt = list.items.find(s => s.hasAttachments)
  const any = list.items[0]
  if (!withAtt || !any) throw new Error('mock API returned no messages')
  return { detailId: withAtt.id, plainId: any.id }
}

async function visitDetail(page, rec, id) {
  await page.goto(`${BASE}/messages/${id}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('button:has-text("Raw MIME")', { timeout: NAV_TIMEOUT })
  await shot(page, rec, '-html')
  // text tab
  await page.click('button:has-text("Text")')
  await page.waitForSelector('pre', { timeout: 10_000 })
  await shot(page, rec, '-text')
  // raw tab
  await page.click('button:has-text("Raw MIME")')
  await page.waitForFunction(() => {
    const pre = document.querySelector('pre')
    return pre && /Message-ID/i.test(pre.textContent ?? '')
  }, undefined, { timeout: 10_000 })
  rec.rawTabContainsMessageId = true
  // regression guard: an octet-stream-ish raw fetch decoded as Blob renders
  // as "[object Blob]" — the pre must contain real header text, not that.
  rec.rawTabIsText = await page.evaluate(() => !(document.querySelector('pre')?.textContent ?? '').includes('[object Blob)'))
  if (!rec.rawTabIsText) throw new Error('raw tab rendered "[object Blob]" — raw fetch decoded as Blob')
  await shot(page, rec, '-raw')
  // headers tab: structured label + value rows (regression guard for the
  // Headers view: labels are Header-Case, at least From/Subject present)
  await page.click('button:has-text("Headers")')
  await page.waitForSelector('[data-testid="headers-table"]', { timeout: 10_000 })
  rec.headersTabLabels = await page.$$eval('[data-testid="header-name"]', els => els.map(e => e.textContent?.trim() ?? ''))
  if (!rec.headersTabLabels.some(l => /^From$/.test(l)) || !rec.headersTabLabels.some(l => /^Subject$/.test(l))) {
    throw new Error(`headers tab missing From/Subject labels: ${JSON.stringify(rec.headersTabLabels.slice(0, 8))}`)
  }
  await shot(page, rec, '-headers')
  // Let in-flight API fetches settle before the NEXT goto — otherwise the
  // navigation itself aborts them and they get counted as failed requests.
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {})
  await checkOverflow(page, rec)
}

async function main() {
  console.log(`web suite against ${BASE} @ ${VIEWPORTS.map(v => `${v.width}x${v.height}`).join(', ')}`)
  const seeded = await pickSeededMessages(BASE)
  const browser = await chromium.launch()
  try {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({ viewport })
      // anonymous pass: /, /inbox, detail (html/text/raw), /settings
      {
        const page = await context.newPage()
        const rec = attachWatchers(page, 'index', viewport)
        await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' })
        await waitForAppShell(page)
        rec.finalUrl = page.url()
        await shot(page, rec)
        await checkOverflow(page, rec)
        await page.close()
      }
      {
        const page = await context.newPage()
        const rec = attachWatchers(page, 'inbox', viewport)
        await page.goto(`${BASE}/inbox`, { waitUntil: 'domcontentloaded' })
        await waitForAppShell(page)
        // rows: ThreadRow subjects (default threading) and MessageRow subjects —
        // both render `span.text-sm.truncate` as the subject cell
        const rowSel = 'span.text-sm.truncate'
        await page.waitForSelector(rowSel, { timeout: NAV_TIMEOUT })
        rec.messageRows = await page.locator(rowSel).count()
        // batch-delete affordance: select two rows -> toolbar shows count +
        // Delete; confirm modal opens and cancels without deleting anything.
        const checks = page.locator('button[aria-label^="Select"]')
        await checks.nth(0).click()
        await checks.nth(1).click()
        await page.waitForSelector('[data-testid="selection-count"]', { timeout: 5_000 })
        rec.batchCountText = (await page.locator('[data-testid="selection-count"]').textContent() ?? '').trim()
        await page.click('[data-testid="inbox-delete-apply"]')
        await page.waitForSelector('[data-testid="confirm-batch-delete"]', { timeout: 5_000 })
        await shot(page, rec, '-batch-delete')
        await page.click('button:has-text("Cancel")')
        await page.waitForSelector('[data-testid="confirm-batch-delete"]', { state: 'detached', timeout: 5_000 })
        const rowsAfterCancel = await page.locator(rowSel).count()
        if (rowsAfterCancel !== rec.messageRows) {
          throw new Error(`batch-delete modal cancelled but row count changed ${rec.messageRows} -> ${rowsAfterCancel}`)
        }
        await shot(page, rec)
        await checkOverflow(page, rec)
        await page.close()
      }
      {
        const page = await context.newPage()
        const rec = attachWatchers(page, `message-detail-${seeded.detailId}`, viewport)
        await visitDetail(page, rec, seeded.detailId)
        await page.close()
      }
      {
        const page = await context.newPage()
        const rec = attachWatchers(page, 'settings', viewport)
        await page.goto(`${BASE}/settings`, { waitUntil: 'domcontentloaded' })
        await page.waitForSelector('h1:has-text("Settings")', { timeout: NAV_TIMEOUT })
        await shot(page, rec)
        await checkOverflow(page, rec)
        await page.close()
      }
      // authenticated admin pass: login flow + /admin/* (mock gates these)
      {
        const page = await context.newPage()
        const rec = attachWatchers(page, 'admin-users', viewport)
        await loginAsAdmin(page)
        await page.goto(`${BASE}/admin`, { waitUntil: 'domcontentloaded' })
        await page.waitForSelector('h1:has-text("Users")', { timeout: NAV_TIMEOUT })
        rec.finalUrl = page.url() // /admin redirects to /admin/users
        await shot(page, rec)
        await checkOverflow(page, rec)
        await page.close()
      }
      {
        const page = await context.newPage()
        const rec = attachWatchers(page, 'admin-rules', viewport)
        await loginAsAdmin(page)
        await page.goto(`${BASE}/admin/rules`, { waitUntil: 'domcontentloaded' })
        await page.waitForSelector('h1:has-text("Visibility rules")', { timeout: NAV_TIMEOUT })
        await shot(page, rec)
        await checkOverflow(page, rec)
        await page.close()
      }
      await context.close()
    }
  } finally {
    await browser.close()
  }

  const clean = records.every(r =>
    r.consoleErrors.length === 0 && r.pageErrors.length === 0 &&
    r.failedRequests.length === 0 && r.httpErrors.length === 0 &&
    !(r.overflow?.overflowing))
  const summary = {
    suite: 'web',
    status: clean ? 'pass' : 'fail',
    base: BASE,
    seededDetailId: seeded.detailId,
    shotsDir: SHOTS,
    totalIssues: records.reduce((n, r) => n + r.consoleErrors.length + r.pageErrors.length +
      r.failedRequests.length + r.httpErrors.length + (r.overflow?.overflowing ? 1 : 0), 0),
    records,
  }
  writeFileSync(path.join(OUT, 'web.json'), JSON.stringify(summary, null, 2))
  for (const r of records) {
    const issues = r.consoleErrors.length + r.pageErrors.length + r.failedRequests.length + r.httpErrors.length + (r.overflow?.overflowing ? 1 : 0)
    console.log(`  ${issues === 0 ? 'PASS' : 'FAIL'}  ${r.route} @ ${r.viewport} (${issues} issue(s))`)
    for (const e of [...r.consoleErrors, ...r.pageErrors, ...r.failedRequests, ...r.httpErrors]) console.log(`        · ${e}`)
    if (r.overflow?.overflowing) console.log(`        · horizontal overflow: scrollWidth ${r.overflow.scrollWidth} > ${r.overflow.innerWidth}`)
  }
  console.log(`web suite: ${summary.status} -> ${path.join(OUT, 'web.json')}`)
  process.exit(clean ? 0 : 1)
}

main().catch(err => {
  console.error('web runner crashed:', err)
  try {
    writeFileSync(path.join(OUT, 'web.json'), JSON.stringify({ suite: 'web', status: 'crashed', error: String(err), records }, null, 2))
  } catch { /* best effort */ }
  process.exit(1)
})
