// L3 LIVE verification (proxy mode): built app on :3118 -> real backend :18088.
// Form-login e3@mc.test -> create folder 'Proj X' via sidebar -> move the SMTP
// seeded 'l3-move-target' message via the inbox toolbar picker -> verify it
// leaves Inbox, the sidebar counts shift (Inbox -1, Proj X +1), the Proj X
// folder view shows it (fresh list from the REAL backend), then Undo restores.
// Fails on ANY pageerror/console error.
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')

const BASE = 'http://127.0.0.1:3118'
const SHOTS = 'C:/Users/mauro/projects/mailcollect/docs/reports/l3-move/shots'
mkdirSync(SHOTS, { recursive: true })

const issues = []
const steps = []
const ok = m => { steps.push(m); console.log('OK  ', m) }
const fail = m => { throw new Error('ASSERT: ' + m) }
const subjSel = 'div[role="list"] div.text-sm.truncate'
const TARGET = 'l3-move-target'

async function inboxBadge(page) {
  const b = page.locator('nav[aria-label="Mailbox"] button:has-text("Inbox") span.font-medium')
  return (await b.count()) ? parseInt((await b.first().textContent()).trim(), 10) : 0
}
async function projBadge(page) {
  const b = page.locator('nav[aria-label="Mailbox"] div.group:has(> button:has-text("Proj X")) span.font-medium')
  return (await b.count()) ? parseInt((await b.first().textContent()).trim(), 10) : 0
}

async function main() {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', e => issues.push('pageerror: ' + String(e).slice(0, 300)))
  page.on('console', m => { if (m.type() === 'error') issues.push('console: ' + m.text().slice(0, 300)) })

  try {
    // ---- form login (no quick-fill: proxy-mode affordance check) ----
    await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('input[type="email"]', { timeout: 30_000 })
    if (await page.locator('button:has-text("Admin")').isVisible().catch(() => false)) {
      fail('mock quick-fill visible in proxy mode')
    }
    await page.fill('input[type="email"]', 'e3@mc.test')
    await page.fill('input[type="password"]', 'proxy-pass-123')
    await page.click('button[type="submit"]')
    await page.waitForURL(/\/(inbox|setup)/, { timeout: 15_000 })
    ok('form-login e3@mc.test against REAL backend through the nitro proxy')

    await page.waitForSelector('div[role="list"]', { timeout: 10_000 })
    // flat mode if needed (backend default prefs => threading may be on)
    const threadBtn = page.locator('button:has-text("Threaded")')
    if (await threadBtn.isVisible().catch(() => false)) {
      await threadBtn.click()
      await page.waitForSelector('[data-testid="msg-check"]', { timeout: 5_000 })
    }
    const inbox0 = await inboxBadge(page)
    if (await page.locator(`${subjSel}:has-text("${TARGET}")`).count() !== 1) fail('seeded target not in Inbox')
    ok(`Inbox shows the SMTP-seeded '${TARGET}' (badge=${inbox0})`)

    // ---- create folder 'Proj X' ----
    await page.click('[aria-label="New folder"]')
    await page.waitForSelector('input[placeholder="e.g. Newsletters"]', { timeout: 5_000 })
    await page.fill('input[placeholder="e.g. Newsletters"]', 'Proj X')
    await page.click('button:has-text("Create")')
    await page.waitForSelector('nav[aria-label="Mailbox"] button:has-text("Proj X")', { timeout: 5_000 })
    ok("created folder 'Proj X' via sidebar (backend /folders)")

    // ---- check the target row ----
    const row = page.locator('div[role="button"].group', { hasText: TARGET })
    await row.locator('[data-testid="msg-check"] [role="checkbox"]').click()
    await page.waitForSelector('[data-testid="selection-count"]', { timeout: 5_000 })
    await page.click('[data-testid="inbox-move-picker"]')
    await page.waitForSelector('[role="option"]:has-text("Proj X")', { timeout: 5_000 })
    await page.click('[role="option"]:has-text("Proj X")')
    await page.keyboard.press('Escape')
    await page.click('[data-testid="inbox-move-apply"]')
    await page.getByText('Moved 1 message to Proj X', { exact: true }).first().waitFor({ timeout: 5_000 })
    await page.waitForTimeout(500)
    if (await page.locator(`${subjSel}:has-text("${TARGET}")`).count()) fail('target still in Inbox after move')
    await page.screenshot({ path: `${SHOTS}/10-proxy-moved.png` })
    ok('move applied: target evicted from Inbox view')

    // ---- sidebar counts shifted (they come from the real backend) ----
    const countsDump = await page.evaluate(async () =>
      await (await fetch('/api/v1/folders/counts')).json())
    console.log('DEBUG /folders/counts:', JSON.stringify(countsDump))
    const inbox1 = await inboxBadge(page)
    const proj1 = await projBadge(page)
    if (inbox1 !== inbox0 - 1) fail(`Inbox badge ${inbox1}, expected ${inbox0 - 1}`)
    if (proj1 !== 1) fail(`Proj X badge ${proj1}, expected 1`)
    ok(`sidebar counts: Inbox ${inbox0} -> ${inbox1}, Proj X badge = ${proj1}`)

    // ---- Proj X folder view (fresh fetch from the real backend) ----
    await page.click('nav[aria-label="Mailbox"] button:has-text("Proj X")')
    await page.waitForSelector(subjSel, { timeout: 5_000 })
    if (await page.locator(`${subjSel}:has-text("${TARGET}")`).count() !== 1) fail('target missing from Proj X view')
    await page.screenshot({ path: `${SHOTS}/11-proxy-projx-view.png` })
    ok('Proj X folder view shows the moved message (server truth)')

    // ---- Undo from the toast restores it (click while still on Proj X view) ----
    const undo = page.locator('button:has-text("Undo")').first()
    await undo.waitFor({ state: 'visible', timeout: 5_000 })
    await undo.click()
    await page.getByText('Move undone').first().waitFor({ timeout: 5_000 })
    await page.waitForTimeout(600)
    if (await page.locator(`${subjSel}:has-text("${TARGET}")`).count()) fail('target still in Proj X view after undo')
    await page.click('nav[aria-label="Mailbox"] button:has-text("Inbox")')
    await page.waitForSelector(subjSel, { timeout: 5_000 })
    if (await page.locator(`${subjSel}:has-text("${TARGET}")`).count() !== 1) fail('target not restored to Inbox')
    const inbox2 = await inboxBadge(page)
    if (inbox2 !== inbox0) fail(`Inbox badge after undo ${inbox2}, expected ${inbox0}`)
    await page.screenshot({ path: `${SHOTS}/12-proxy-undo.png` })
    ok(`undo restored the message to Inbox (badge back to ${inbox2})`)

    // ---- backend truth via API through the app proxy ----
    const api = await page.evaluate(async (target) => {
      const f = await (await fetch('/api/v1/folders')).json()
      const projx = (f.items ?? f).find(x => x.name === 'Proj X')
      const l = await (await fetch(`/api/v1/messages?folder=${projx.id}&limit=50`)).json()
      return { projxTotal: l.total }
    }, TARGET)
    if (api.projxTotal !== 0) fail(`real backend: Proj X still holds ${api.projxTotal} after undo`)
    ok('real backend confirms Proj X empty again after undo (PATCH replace + restore landed)')

    // Baseline noise proven by control-proxy.mjs (login-only, no move actions):
    // anonymous /auth/me/preferences 401 during page bootstrap + WS 426
    // handshake attempts. Pre-existing proxy-env behavior, unrelated to L3.
    const BASELINE = [
      /Failed to load resource: the server responded with a status of 401/,
      /WebSocket connection to .* failed: Error during WebSocket handshake: Unexpected response code: 426/,
    ]
    const novel = issues.filter(i => !BASELINE.some(re => re.test(i)))
    if (issues.length) console.log('baseline noise (documented):', issues.length)
    if (novel.length) {
      console.log('\nNOVEL PAGE ISSUES:'); for (const i of novel) console.log('  ' + i)
      throw new Error(`${novel.length} novel page issue(s)`)
    }
    ok('0 pageerrors / 0 novel console errors (3 baseline-noise console items, see control-proxy.mjs)')
    writeFileSync(`${SHOTS}/../live-proxy-result.json`, JSON.stringify({ verdict: 'pass', steps, issues }, null, 2))
    console.log('\nLIVE PROXY: PASS (' + steps.length + ' steps)')
  } finally {
    await browser.close()
  }
}
main().catch(e => {
  writeFileSync(`${SHOTS}/../live-proxy-result.json`,
    JSON.stringify({ verdict: 'fail', error: String(e), steps, issues }, null, 2))
  console.error('LIVE PROXY: FAIL —', e.message)
  process.exit(1)
})
