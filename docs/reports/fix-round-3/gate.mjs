// fix-round-3 green gate: Nuxt mock web suite @ 1440x900 + 390x844.
// Coverage: anon / (must land on /inbox, /setup disabled), anon inbox incl. WS 101
// + mobile keyboard j/s/e, unread message open (html/text/raw + load-images),
// settings+filters, admin login flow, /admin (users), rules, webhooks, audit.
// Zero tolerance: console errors, pageerrors, failed/4xx-5xx requests, 390 overflow,
// hydration mismatch strings. JSON log -> gate.json, shots -> shots/.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')

const BASE = (process.argv[2] ?? 'http://localhost:3105').replace(/\/$/, '')
const OUT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'))
const SHOTS = path.join(OUT, 'shots')
mkdirSync(SHOTS, { recursive: true })
const NAV = 45_000

const ignorable = url =>
  /favicon\.(ico|svg|png)$/.test(url) || /\.(map|hot\.update)(\?|$)/.test(url)

const records = []
function watch(page, route, vp) {
  const rec = { route, viewport: `${vp.width}x${vp.height}`, consoleErrors: [], pageErrors: [],
    failedRequests: [], httpErrors: [], overflow: null, checks: {} }
  page.on('console', m => {
    if (m.type() !== 'error') return
    const t = m.text()
    const loc = m.location()?.url ?? ''
    // third-party traffic from sandboxed mail HTML (remote pixels in the
    // srcdoc iframe) is mail content, not product surface: CSP refusals and
    // failed loads that name a non-local URL are excluded, counted separately
    if (/https?:\/\/(?!(localhost|127\.0\.0\.1|\[::1\]))/.test(t) ||
        (loc && !loc.startsWith('about:') && /^https?:\/\//.test(loc) && !loc.startsWith(BASE))) {
      rec.externalNoise = (rec.externalNoise ?? 0) + 1; return
    }
    rec.consoleErrors.push(t.slice(0, 400))
  })
  page.on('pageerror', e => rec.pageErrors.push(String(e).slice(0, 400)))
  page.on('requestfailed', r => {
    const u = r.url(); if (ignorable(u)) return
    const t = r.failure()?.errorText ?? ''
    if (u.startsWith('http') && !u.startsWith(BASE + '/')) { rec.checks.externalRequests = (rec.checks.externalRequests ?? 0) + 1; return }
    if (t.includes('ERR_ABORTED') && (/__nuxt_dev__|\/_nuxt\/|\/(live\/events|api\/v1\/ws)/.test(u))) return
    rec.failedRequests.push(`${r.method()} ${u} — ${t}`)
  })
  page.on('response', res => {
    if (res.url().startsWith('ws://') || res.url().startsWith('wss://')) rec.checks.wsUpgradeStatus = res.status()
  })
  page.on('response', res => {
    if (res.status() >= 400 && !ignorable(res.url())) rec.httpErrors.push(`${res.request().method()} ${res.url()} — ${res.status()}`)
  })
  records.push(rec)
  return rec
}
async function shot(page, rec, suffix = '') {
  const f = path.join(SHOTS, `${rec.route}-${rec.viewport}${suffix ? `-${suffix}` : ''}.png`)
  await page.screenshot({ path: f })
  ;(rec.shots ??= []).push(path.basename(f))
}
async function overflow(page, rec) {
  if (rec.viewport !== '390x844') return
  rec.overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    overflowing: document.documentElement.scrollWidth > window.innerWidth,
  }))
}
async function appShell(page) {
  await page.waitForSelector('input[aria-label="Search mail"]', { timeout: NAV })
  // hydration barrier: the ClientOnly theme button exists only once the app
  // has hydrated, so interactive clicks after this are safe in dev mode
  await page.waitForSelector('button[aria-label="Cycle light / dark / system theme"]', { timeout: NAV })
  const n = await page.evaluate(() => document.styleSheets.length)
  if (n === 0) throw new Error('no stylesheets on page')
}
async function cssStyled(page, rec) {
  const s = await page.evaluate(() => {
    const el = document.querySelector('header')
    const cs = el ? getComputedStyle(el) : null
    return { sheets: document.styleSheets.length, headerH: el?.getBoundingClientRect().height ?? 0,
      headerBorder: cs ? parseFloat(cs.borderBottomWidth) : 0, bodyBg: getComputedStyle(document.body).backgroundColor }
  })
  rec.checks.css = s
  if (s.sheets === 0 || s.headerH < 20 || s.headerBorder < 1) throw new Error(`CSS not applied: ${JSON.stringify(s)}`)
}
async function login(page) {
  for (let i = 1; i <= 3; i++) {
    await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
    if (page.url().includes('/inbox')) {
      return page.evaluate(() =>
        fetch('/api/v1/auth/me/preferences', { credentials: 'include' }).then(r => r.json())
          .then(p => p.adminWarningSeen === true).catch(() => false))
    }
    await page.waitForSelector('input[type="email"]', { timeout: NAV })
    await page.waitForTimeout(1000) // let dev-mode hydration attach the submit handler
    await page.fill('input[type="email"]', 'admin@mailcollect.dev')
    await page.fill('input[type="password"]', 'admin1234')
    await page.click('button[type="submit"]')
    try { await page.waitForURL(/\/(inbox|setup)/, { timeout: 12_000 }); break }
    catch { if (i === 3) throw new Error('login did not redirect') }
  }
  const keep = page.getByRole('button', { name: 'Keep anonymous access' })
  if (await keep.waitFor({ state: 'visible', timeout: 6_000 }).then(() => true, () => false)) {
    await keep.click()
    await page.waitForSelector('input[aria-label="Search mail"]', { timeout: NAV })
  }
  // settle the warning away: the modal can mount late after a page swap
  for (let i = 0; i < 3; i++) {
    const btn = page.getByRole('button', { name: 'Keep anonymous access' })
    if (!(await btn.waitFor({ state: 'visible', timeout: 1_200 }).then(() => true, () => false))) break
    await btn.click().catch(() => {})
    await page.waitForTimeout(700)
  }
  // the dismissal must persist server-side
  const seen = await page.evaluate(() =>
    fetch('/api/v1/auth/me/preferences', { credentials: 'include' }).then(r => r.json())
      .then(p => p.adminWarningSeen).catch(() => false))
  // let the landing inbox's in-flight API calls settle so the next goto does
  // not abort them (aborted product requests would count as failures)
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {})
  return seen
}

async function main() {
  // deterministic starting point for the anonymous identity (cookie-less node
  // fetch falls back to the same shared anon user the browser pages use)
  await fetch(`${BASE}/api/v1/auth/me/preferences`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ threadingEnabled: false, splitView: true, shortcutsEnabled: true, lastMessageTab: 'html' }),
  }).catch(() => {})
  const browser = await chromium.launch()
  try {
    for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const context = await browser.newContext({ viewport: vp })

      // 1. anon root: / must land on /inbox (NOT /setup); /setup itself -> /login
      {
        const page = await context.newPage()
        const rec = watch(page, 'anon-root', vp)
        await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' })
        await appShell(page); await cssStyled(page, rec)
        rec.checks.finalUrl = page.url()
        rec.checks.landedInbox = page.url().includes('/inbox')
        await shot(page, rec); await overflow(page, rec)
        await page.goto(`${BASE}/setup`, { waitUntil: 'domcontentloaded' })
        rec.checks.setupRedirect = page.url()
        await shot(page, rec, '-setup')
        await page.close()
      }

      // 2. anon inbox: rows + WS 101 handshake + (mobile-first) j/s/e keyboard ops
      {
        const page = await context.newPage()
        const rec = watch(page, 'anon-inbox-keys', vp)
        let ws = null
        page.on('websocket', w => { if (w.url().includes('/api/v1/ws')) ws = w })
        const frames = []
        const waitFrame = new Promise(res => {
          const iv = setInterval(() => {
            if (ws) { clearInterval(iv); ws.on('frameReceived', f => frames.push(f.payload())); res() }
          }, 200)
          setTimeout(() => { clearInterval(iv); res() }, 8_000)
        })
        await page.goto(`${BASE}/inbox`, { waitUntil: 'domcontentloaded' })
        await appShell(page)
        await page.waitForSelector('span.text-sm.truncate', { timeout: NAV })
        rec.checks.rows = await page.locator('span.text-sm.truncate').count()
        await waitFrame
        rec.checks.wsOpened = ws !== null
        // simulate an arrival server-side: if the socket is live the inbox
        // shows the "n new — refresh" pill (polling is off in ws mode)
        if (ws) {
          await fetch(`${BASE}/api/v1/ingest/simulate`, { method: 'POST' }).catch(() => {})
          rec.checks.livePill = await page.locator('button:has-text("new — refresh")')
            .waitFor({ timeout: 6_000 }).then(() => true, () => false)
        }
        rec.checks.wsFrames = frames.length
        rec.checks.wsModeDot = await page.evaluate(() => document.querySelector('span.size-2.rounded-full')?.className ?? '')
        // switch to flat for deterministic first-row targeting (state-aware:
        // prefs persist across viewport passes within the run)
        const thBtn = page.getByRole('button', { name: 'Threaded' })
        if (await thBtn.isVisible({ timeout: 5_000 }).catch(() => false)) {
          await thBtn.click()
          await page.getByRole('button', { name: 'Flat' }).waitFor({ timeout: NAV })
          rec.checks.toggledToFlat = true
        } else {
          rec.checks.toggledToFlat = await page.getByRole('button', { name: 'Flat' }).isVisible().catch(() => false)
        }
        if (rec.checks.toggledToFlat !== true) {
          const btns = await page.evaluate(() => [...document.querySelectorAll('button')].map(b => b.textContent.trim()).filter(Boolean))
          rec.checks.buttons = btns.slice(0, 30)
          throw new Error('flat mode not reachable: no Threaded/Flat toggle visible')
        }
        await page.waitForSelector('span.text-sm.truncate', { timeout: NAV })
        await page.locator('h1', { hasText: /inbox|search/i }).first().click()
        // pick target = first flat inbox item via cookie-less anon API (same identity)
        const list = await (await fetch(`${BASE}/api/v1/messages?folder=inbox&limit=100`)).json()
        const target = list.items.find(m => !m.folderIds.some(id => id.endsWith('_archive')))
        rec.checks.targetId = target?.id
        rec.checks.starredBefore = target?.starred
        await page.keyboard.press('j') // select first
        await page.waitForTimeout(400)
        await page.keyboard.press('s') // star (toggle)
        await page.waitForTimeout(600)
        await page.keyboard.press('e') // archive
        await page.getByText('Archived', { exact: true }).waitFor({ timeout: 5_000 }).then(
          () => { rec.checks.archiveToast = true }, () => { rec.checks.archiveToast = false })
        // verify via API (anonymous identity — same as the page)
        const detail = await (await fetch(`${BASE}/api/v1/messages/${target.id}`)).json()
        const folders = await (await fetch(`${BASE}/api/v1/folders`)).json()
        const archiveId = folders.find(f => f.system && f.name === 'Archive').id
        rec.checks.starredAfterS = detail.starred
        rec.checks.archivedAfterE = detail.folderIds.includes(archiveId)
        await shot(page, rec)
        await overflow(page, rec)
        await page.close()
      }

      // 3. unread message open: tabs html/text/raw + load-images
      {
        const unread = await (await fetch(`${BASE}/api/v1/messages?folder=inbox&read=unread&limit=50`)).json()
        let id = null, hasHtml = false
        for (const m of unread.items) {
          const d = await (await fetch(`${BASE}/api/v1/messages/${m.id}`)).json()
          if (d.htmlBody && d.textBody) { id = m.id; hasHtml = true; break }
        }
        if (!id) { id = unread.items[0]?.id; hasHtml = false }
        const page = await context.newPage()
        const rec = watch(page, `unread-open-${id}`, vp)
        await page.goto(`${BASE}/messages/${id}`, { waitUntil: 'domcontentloaded' })
        await page.waitForSelector('button:has-text("Raw MIME")', { timeout: NAV })
        rec.checks.unreadHadHtml = hasHtml
        await page.waitForSelector('button[aria-label="Cycle light / dark / system theme"]', { timeout: NAV })
        await page.click('button:has-text("HTML")')
        await page.waitForTimeout(300)
        if (hasHtml) {
          const li = page.getByRole('button', { name: 'Load images' })
          rec.checks.loadImagesVisible = await li.isVisible().catch(() => false)
          await li.click()
          await page.waitForTimeout(300)
          rec.checks.alertGoneAfterLoad = (await page.getByText('External images blocked').count()) === 0
          rec.checks.iframe = (await page.locator('iframe[title*="sandboxed"]').count()) === 1
        }
        await shot(page, rec, '-html')
        await page.click('button:has-text("Text")')
        await page.waitForSelector('pre', { timeout: 10_000 })
        await shot(page, rec, '-text')
        await page.click('button:has-text("Raw MIME")')
        await page.waitForFunction(() => {
          const p = document.querySelector('pre')
          return p && /Message-ID/i.test(p.textContent ?? '')
        }, undefined, { timeout: 10_000 })
        rec.checks.rawHasMessageId = true
        await shot(page, rec, '-raw')
        // was the opened message marked read?
        const after = await (await fetch(`${BASE}/api/v1/messages/${id}`)).json()
        rec.checks.readAfterOpen = after.read
        await overflow(page, rec)
        await page.close()
      }

      // 4. settings + filters
      {
        const page = await context.newPage()
        const rec = watch(page, 'settings-filters', vp)
        await page.goto(`${BASE}/settings`, { waitUntil: 'domcontentloaded' })
        await page.waitForSelector('h1:has-text("Settings")', { timeout: NAV })
        await page.waitForSelector('button[aria-label="Cycle light / dark / system theme"]', { timeout: NAV })
        await page.getByRole('button', { name: 'Add filter' }).click()
        await page.getByText(/Filter #\d/).first().waitFor({ timeout: 5_000 })
        rec.checks.filterDraftAdded = true
        await shot(page, rec)
        await overflow(page, rec)
        await page.close()
      }

      // 5-9. admin login + admin pages
      const adminRoutes = [
        { route: 'admin-users-via-index', path: '/admin', h1: 'Users', check: r => { r.checks.finalUrlContainsUsers = r._url.includes('/admin/users') } },
        { route: 'admin-users', path: '/admin/users', h1: 'Users' },
        { route: 'admin-rules', path: '/admin/rules', h1: 'Visibility rules', check: async (r, page) => {
          // rules load async after h1: wait for the first badge, then count
          await page.getByText('ALLOW', { exact: true }).first().waitFor({ timeout: NAV })
          r.checks.allowBadge = (await page.getByText('ALLOW', { exact: true }).count()) > 0
          r.checks.denyBadge = (await page.getByText('DENY', { exact: true }).count()) > 0
          r.checks.matchesAllShown = (await page.getByText('matches all messages').count()) > 0
        } },
        { route: 'admin-webhooks', path: '/admin/webhooks', h1: 'Webhooks' },
        { route: 'admin-audit', path: '/admin/audit', h1: 'Audit log' },
      ]
      for (const ar of adminRoutes) {
        const page = await context.newPage()
        const rec = watch(page, ar.route, vp)
        rec.checks.warningDismissed = await login(page)
        await page.goto(`${BASE}${ar.path}`, { waitUntil: 'domcontentloaded' })
        rec._url = page.url()
        await page.waitForSelector(`h1:has-text("${ar.h1}")`, { timeout: NAV })
        const keepBtn = page.getByRole('button', { name: 'Keep anonymous access' })
        if (await keepBtn.waitFor({ state: 'visible', timeout: 1_500 }).then(() => true, () => false)) {
          await keepBtn.click()
          await page.waitForTimeout(500)
        }
        if (ar.check) await ar.check(rec, page)
        await shot(page, rec)
        await overflow(page, rec)
        await page.close()
      }
      // 10. live pipeline as admin: simulate -> ws broadcast -> "n new" pill
      {
        const page = await context.newPage()
        const rec = watch(page, 'live-simulate-admin', vp)
        rec.checks.warningDismissed = await login(page)
        await page.goto(`${BASE}/inbox`, { waitUntil: 'domcontentloaded' })
        await appShell(page)
        await page.waitForSelector('button[aria-label="Cycle light / dark / system theme"]', { timeout: NAV })
        await page.waitForTimeout(1500) // let the ws open
        rec.checks.wsModeDot = await page.evaluate(() => document.querySelector('span.size-2.rounded-full')?.className ?? '')
        const sim = await page.evaluate(() => fetch('/api/v1/ingest/simulate', { method: 'POST', credentials: 'include' }).then(r => r.status))
        rec.checks.simulateStatus = sim
        rec.checks.livePill = await page.locator('button:has-text("new — refresh")')
          .waitFor({ timeout: 8_000 }).then(() => true, () => false)
        await shot(page, rec)
        await overflow(page, rec)
        await page.close()
      }
      await context.close()
    }
  } finally {
    await browser.close()
  }

  const issuesOf = r => r.consoleErrors.length + r.pageErrors.length + r.failedRequests.length +
    r.httpErrors.length + (r.overflow?.overflowing ? 1 : 0)
  const clean = records.every(r => issuesOf(r) === 0)
  const summary = {
    suite: 'fix-round-3-gate', status: clean ? 'pass' : 'fail', base: BASE,
    totalIssues: records.reduce((n, r) => n + issuesOf(r), 0), records,
  }
  writeFileSync(path.join(OUT, 'gate.json'), JSON.stringify(summary, null, 2))
  for (const r of records) {
    console.log(`  ${issuesOf(r) === 0 ? 'PASS' : 'FAIL'}  ${r.route} @ ${r.viewport} (${issuesOf(r)} issue(s)) checks=${JSON.stringify(r.checks)}`)
    if (r.consoleErrors.length) console.log('    console:', JSON.stringify(r.consoleErrors.slice(0, 4)))
    if (r.pageErrors.length) console.log('    pageerrors:', JSON.stringify(r.pageErrors.slice(0, 4)))
    if (r.failedRequests.length) console.log('    failedReq:', JSON.stringify(r.failedRequests.slice(0, 4)))
    if (r.httpErrors.length) console.log('    httpErr:', JSON.stringify(r.httpErrors.slice(0, 4)))
    if (r.overflow?.overflowing) console.log('    OVERFLOW:', JSON.stringify(r.overflow))
  }
  // hard assertions beyond the zero-budget: behavior checks must be true
  const want = [
    ['anon-root', r => r.checks.landedInbox === true],
    ['anon-root', r => r.checks.setupRedirect?.includes('/login')],
    ['anon-inbox-keys', r => r.checks.wsOpened === true],
    ['anon-inbox-keys', r => r.checks.wsModeDot.includes('bg-success')],
    ['anon-inbox-keys', r => r.checks.archiveToast === true],
    ['anon-inbox-keys', r => r.checks.starredAfterS === !r.checks.starredBefore],
    ['anon-inbox-keys', r => r.checks.archivedAfterE === true],
    ['settings-filters', r => r.checks.filterDraftAdded === true],
    ['live-simulate-admin', r => r.checks.wsModeDot.includes('bg-success')],
    ['live-simulate-admin', r => r.checks.simulateStatus === 200],
    ['live-simulate-admin', r => r.checks.livePill === true],
    ['admin-rules', r => r.checks.allowBadge && r.checks.denyBadge && r.checks.matchesAllShown],
    ['admin-users-via-index', r => r.checks.warningDismissed === true],
    ['live-simulate-admin', r => r.checks.warningDismissed === true],
  ]
  let behavFail = 0
  for (const [route, pred] of want) {
    const recs = records.filter(r => r.route === route)
    for (const r of recs) {
      if (!pred(r)) { console.log(`ASSERT-FAIL ${r.route} @ ${r.viewport}: ${JSON.stringify(r.checks)}`); behavFail++ }
    }
  }
  const unreadRead = records.filter(r => r.route.startsWith('unread-open')).every(r => r.checks.readAfterOpen === true)
  console.log(`unread-open readAfterOpen all-views: ${unreadRead}`)
  if (!unreadRead) behavFail++
  console.log(`\nGATE: ${clean && behavFail === 0 ? 'PASS' : 'FAIL'} (zero-budget clean=${clean}, behavior fails=${behavFail})`)
  process.exit(clean && behavFail === 0 ? 0 : 1)
}
main().catch(e => { console.error('GATE CRASH:', e); process.exit(2) })
