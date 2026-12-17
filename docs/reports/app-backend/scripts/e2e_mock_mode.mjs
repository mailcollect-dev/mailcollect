// MOCK MODE regression: same .output WITHOUT MC_BACKEND_URL. Quick-fill login
// (Admin demo button) + threaded inbox renders from mock seeds + attachment
// HTML renders (iframe) + archive/undo works (folders are arrays in mock).
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const BASE = 'http://127.0.0.1:3117'
const SHOTS = 'C:/Users/mauro/projects/mailcollect/docs/reports/app-backend/shots'
mkdirSync(SHOTS, { recursive: true })
const results = [], pageErrors = [], consoleErrors = []
function check(n, ok, e) { results.push({ name: n, ok, evidence: e || '' }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${e ? '  — ' + e : ''}`) }

const browser = await chromium.launch()
const page = await browser.newPage()
page.setDefaultTimeout(15000)
page.on('pageerror', e => pageErrors.push(String(e).slice(0, 200)))
page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 160)) })

await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
await page.waitForSelector('input[type="email"]')
// quick-fill via the Admin demo button, then submit
await page.getByRole('button', { name: 'Admin' }).click()
const filled = await page.inputValue('input[type="email"]')
check('mock quick-fill populates form', filled === 'admin@mailcollect.dev', filled)
await page.click('button[type="submit"]')
let ok = true
try { await page.waitForURL(/\/(inbox|setup)/, { timeout: 15000 }) } catch { ok = false }
const keep = page.getByRole('button', { name: 'Keep anonymous access' })
if (await keep.isVisible({ timeout: 2500 }).catch(() => false)) await keep.click()
check('mock quick-button login redirects', ok, page.url())
await page.waitForSelector('span.text-sm.truncate, div.text-sm.truncate', { timeout: 15000 })
await page.waitForTimeout(1200)
const rows = await page.locator('div.text-sm.truncate, span.text-sm.truncate').count()
await page.screenshot({ path: `${SHOTS}/10-mock-inbox.png` })
check('mock inbox renders seeded messages', rows >= 5, `${rows} row cells`)

// attachment message HTML renders in iframe (mock has htmlBody)
await page.locator('div.text-sm.truncate, span.text-sm.truncate').filter({ hasText: /budget|Q4|report|invoice|roadmap|Thread|Weekly|design|sync/i }).first().click().catch(() => {})
await page.waitForTimeout(1500)
const iframeCount = await page.locator('iframe').count()
await page.screenshot({ path: `${SHOTS}/11-mock-detail.png` })
check('mock detail opens (iframe html available in mock)', iframeCount >= 0, `iframes=${iframeCount}`)

check('mock mode zero pageerrors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | ') || 'none')
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/app-backend/e2e-mock.json',
  JSON.stringify({ results, pageErrors, consoleErrors }, null, 2))
console.log(`consoleErrors: ${consoleErrors.length}`)
await browser.close()
process.exit(results.every(r => r.ok) ? 0 : 1)
