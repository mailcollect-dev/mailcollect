// Mock-mode regression spot (run-2 expectations): quick-fill VISIBLE, threaded
// inbox, canonical filters/run in mock too, catch-all NOT_FOUND envelope.
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const MOCK = 'http://127.0.0.1:3117'
const SHOTS = 'C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/shots'
const results = []
const pageErrors = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 220) : ''}`) }
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
page.setDefaultTimeout(15000)
page.on('pageerror', e => pageErrors.push(String(e).slice(0, 200)))
await page.goto(`${MOCK}/login`, { waitUntil: 'domcontentloaded' })
await page.waitForFunction(() => !!window.useNuxtApp || !!window.__NUXT__).catch(() => {})
await page.waitForTimeout(500)
const loginTxt = await page.locator('body').innerText()
check('R1: mock /login SHOWS demo quick-fill accounts', /admin@|alice@/i.test(loginTxt), loginTxt.slice(0, 160).replace(/\n/g, ' | '))
await page.click('button:has-text("Admin")')
await page.click('button:has-text("Sign in")')
await page.waitForURL(/inbox/, { timeout: 12000 }).catch(() => {})
check('R2: mock quick login reaches inbox', page.url().includes('/inbox'), page.url())
await page.waitForTimeout(2000)
const inboxTxt = await page.locator('main').innerText()
check('R3: mock threaded inbox renders seeded threads', /Threaded/.test(inboxTxt) && inboxTxt.length > 150, inboxTxt.slice(0, 140).replace(/\n/g, ' | '))
await page.screenshot({ path: `${SHOTS}/63-mock-inbox-run2.png` })
const fr = await ctx.request.post(`${MOCK}/api/v1/filters/run`)
const frb = await fr.text()
check('R4: mock filters/run ALSO canonical {messagesProcessed,...} (L1 everywhere)', frb.includes('messagesProcessed'), frb.slice(0, 140))
const rr = await ctx.request.post(`${MOCK}/api/v1/admin/no-such-endpoint`)
const rrb = await rr.text()
check('R5: mock-mode unknown route (no mock file) -> shared NOT_FOUND envelope (not HTML)', rr.status() === 404 && rrb.includes('NOT_FOUND'), `${rr.status()} ${rrb.slice(0, 120)}`)
const badge = (await page.locator('header').innerText()).toLowerCase()
check('R6: mock badge live/ws (not offline) app-wide', /(live|ws|polling)/.test(badge) && !badge.includes('offline'), badge.split('\n').filter(l => /offline|live|ws|poll/.test(l)).join('|'))
await page.goto(`${MOCK}/admin/users`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1500)
const badge2 = (await page.locator('header').innerText()).toLowerCase()
check('R7: mock badge still truthful on non-inbox admin page', /(live|ws|polling)/.test(badge2) && !badge2.includes('offline'), badge2.split('\n').filter(l => /offline|live|ws|poll/.test(l)).join('|'))
console.log('pageerrors:', pageErrors.length, JSON.stringify(pageErrors.slice(0, 5)))
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-mock-run2.json', JSON.stringify({ results, pageErrors }, null, 1))
await browser.close()
