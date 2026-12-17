// L3 LIVE verification (mock mode): 'Move to folder' end-to-end on the built
// app at :3117. Quick-button login -> create folder 'Proj X' via sidebar ->
// single move via MessageView picker (disappears from Inbox, Proj X view
// shows it, Undo restores) -> multi-select 2 -> single summary toast -> both
// moved -> Proj X view shows both. Fails on ANY pageerror/console error.
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')

const BASE = 'http://127.0.0.1:3117'
const SHOTS = 'C:/Users/mauro/projects/mailcollect/docs/reports/l3-move/shots'
mkdirSync(SHOTS, { recursive: true })

const issues = []
const steps = []
const ok = m => { steps.push(m); console.log('OK  ', m) }
const fail = m => { throw new Error('ASSERT: ' + m) }
const subjSel = 'div[role="list"] div.text-sm.truncate'

async function main() {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', e => issues.push('pageerror: ' + String(e).slice(0, 300)))
  page.on('console', m => { if (m.type() === 'error') issues.push('console: ' + m.text().slice(0, 300)) })

  try {
    // ---- login via quick-fill button ----
    await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('input[type="email"]', { timeout: 30_000 })
    await page.click('button:has-text("Admin")')
    await page.click('button[type="submit"]')
    await page.waitForURL(/\/inbox/, { timeout: 15_000 })
    const keep = page.getByRole('button', { name: 'Keep anonymous access' })
    try {
      await keep.waitFor({ state: 'visible', timeout: 8_000 })
      await keep.click()
    } catch { /* modal only appears on first login */ }
    await page.waitForSelector('input[aria-label="Search mail"]', { timeout: 15_000 })
    ok('logged in via quick-fill (Admin)')

    // ---- create folder 'Proj X' via sidebar ----
    await page.click('[aria-label="New folder"]')
    await page.waitForSelector('input[placeholder="e.g. Newsletters"]', { timeout: 5_000 })
    await page.fill('input[placeholder="e.g. Newsletters"]', 'Proj X')
    await page.click('button:has-text("Create")')
    await page.waitForSelector('nav[aria-label="Mailbox"] button:has-text("Proj X")', { timeout: 5_000 })
    await page.screenshot({ path: `${SHOTS}/01-folder-created.png` })
    ok("created folder 'Proj X' via sidebar")

    // ---- flat mode (threading may be on or off; the toggle button tells us) ----
    const threadBtn = page.locator('button:has-text("Threaded")')
    if (await threadBtn.isVisible().catch(() => false)) await threadBtn.click()
    else await page.locator('button:has-text("Flat")').waitFor({ timeout: 5_000 })
    await page.waitForSelector('[data-testid="msg-check"]', { timeout: 5_000 })
    ok('switched to flat list')

    const inboxCount0 = await page.locator(subjSel).count()
    if (inboxCount0 < 3) fail(`need >=3 inbox rows, got ${inboxCount0}`)

    // ---- single move via MessageView picker ----
    await page.locator('div[role="button"].group').first().click()
    await page.waitForSelector('[data-testid="move-picker"]', { timeout: 5_000 })
    const subj1 = await page.locator('div[role="button"].group.bg-primary\\/10 div.text-sm.truncate').first().textContent()
    await page.click('[data-testid="move-picker"]')
    await page.waitForSelector('[role="option"]:has-text("Proj X")', { timeout: 5_000 })
    // honesty check: Starred must NOT be offered as a destination
    const optionNames = await page.locator('[role="option"]').allTextContents()
    if (optionNames.some(t => /starred/i.test(t))) fail(`Starred offered as move destination: ${optionNames.join('|')}`)
    await page.click('[role="option"]:has-text("Proj X")')
    await page.keyboard.press('Escape')
    await page.click('[data-testid="move-apply"]')
    await page.getByText('Moved to Proj X').first().waitFor({ timeout: 5_000 })
    await page.waitForTimeout(300)
    const stillThere1 = await page.locator(`${subjSel}:has-text("${subj1}")`).count()
    if (stillThere1 !== 0) fail(`message "${subj1}" still in Inbox after single move`)
    await page.screenshot({ path: `${SHOTS}/02-single-moved.png` })
    ok(`single move: "${subj1}" evicted from Inbox optimistically`)

    // ---- Undo from the toast ----
    await page.locator('button:has-text("Undo")').first().click()
    await page.getByText('Move undone').first().waitFor({ timeout: 5_000 })
    await page.waitForTimeout(300)
    const backCount = await page.locator(`${subjSel}:has-text("${subj1}")`).count()
    if (backCount !== 1) fail(`"${subj1}" not restored to Inbox (count ${backCount})`)
    await page.screenshot({ path: `${SHOTS}/03-undo-restored.png` })
    ok('undo restored the message to Inbox')

    // ---- multi-select 2 -> single summary toast ----
    const boxes = page.locator('[data-testid="msg-check"] [role="checkbox"]')
    const rows = page.locator('div[role="button"].group')
    const subjA = await rows.nth(0).locator('div.text-sm.truncate').textContent()
    const subjB = await rows.nth(1).locator('div.text-sm.truncate').textContent()
    await boxes.nth(0).click()
    await boxes.nth(1).click()
    await page.waitForSelector('[data-testid="selection-count"]', { timeout: 5_000 })
    const countTxt = await page.locator('[data-testid="selection-count"]').textContent()
    if (countTxt.trim() !== '2 selected') fail(`selection-count says "${countTxt.trim()}"`)
    await page.click('[data-testid="inbox-move-picker"]')
    await page.waitForSelector('[role="option"]:has-text("Proj X")', { timeout: 5_000 })
    await page.click('[role="option"]:has-text("Proj X")')
    await page.keyboard.press('Escape')
    await page.click('[data-testid="inbox-move-apply"]')
    const toastTitle = page.getByText('Moved 2 messages to Proj X', { exact: true })
    await toastTitle.first().waitFor({ timeout: 5_000 })
    // getByText matches the smallest element containing the text: one match
    // per rendered toast title. Exactly one summary toast is required.
    const toastRoots = await toastTitle.count()
    if (toastRoots !== 1) fail(`expected exactly 1 summary toast, saw ${toastRoots}`)
    await page.waitForTimeout(300)
    if (await page.locator(`${subjSel}:has-text("${subjA}")`).count()) fail(`"${subjA}" still in Inbox after batch move`)
    if (await page.locator(`${subjSel}:has-text("${subjB}")`).count()) fail(`"${subjB}" still in Inbox after batch move`)
    await page.screenshot({ path: `${SHOTS}/04-batch-moved.png` })
    ok('multi-select: one summary toast "Moved 2 messages to Proj X", both rows evicted')

    // ---- Proj X folder view shows both ----
    await page.click('nav[aria-label="Mailbox"] button:has-text("Proj X")')
    await page.waitForSelector(subjSel, { timeout: 5_000 })
    if (await page.locator(`${subjSel}:has-text("${subjA}")`).count() !== 1) fail(`"${subjA}" missing from Proj X view`)
    if (await page.locator(`${subjSel}:has-text("${subjB}")`).count() !== 1) fail(`"${subjB}" missing from Proj X view`)
    await page.screenshot({ path: `${SHOTS}/05-projx-view.png` })
    ok('Proj X view shows both moved messages (server-side, after reload)')

    // ---- API truth check (server state really replaced) ----
    const api = await page.evaluate(async () => {
      const f = await (await fetch('/api/v1/folders')).json()
      const projx = (f.items ?? f).find(x => x.name === 'Proj X')
      const l = await (await fetch(`/api/v1/messages?folder=${projx.id}&limit=50`)).json()
      return { projxId: projx.id, count: l.total, subjects: l.items.map(m => m.subject) }
    })
    if (api.count !== 2) fail(`Proj X API total = ${api.count}, expected 2`)
    ok(`API confirms Proj X (${api.projxId}) holds exactly 2: ${api.subjects.join(' | ')}`)

    if (issues.length) {
      console.log('\nPAGE ISSUES:'); for (const i of issues) console.log('  ' + i)
      throw new Error(`${issues.length} page issue(s)`)
    }
    ok('0 pageerrors / console errors')
    writeFileSync(`${SHOTS}/../live-mock-result.json`, JSON.stringify({ verdict: 'pass', steps, issues }, null, 2))
    console.log('\nLIVE MOCK: PASS (' + steps.length + ' steps)')
  } finally {
    await browser.close()
  }
}
main().catch(e => {
  writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/l3-move/shots/../live-mock-result.json',
    JSON.stringify({ verdict: 'fail', error: String(e), steps, issues }, null, 2))
  console.error('LIVE MOCK: FAIL —', e.message)
  process.exit(1)
})
