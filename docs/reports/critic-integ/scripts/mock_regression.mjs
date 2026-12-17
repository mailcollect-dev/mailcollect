// Mock-mode regression (no MC_BACKEND_URL, :3117): quick-button login, threaded
// inbox, filters/run {applied} payload (divergence other side), rules page OK,
// webhooks rows render in mock, live badge = ws.
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const MOCK = 'http://127.0.0.1:3117'
const SHOTS = 'C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/shots'
const results = []
const pageErrors = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 200) : ''}`) }
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
page.setDefaultTimeout(15000)
page.on('pageerror', e => pageErrors.push(String(e).slice(0, 200)))
await page.goto(`${MOCK}/login`, { waitUntil: 'domcontentloaded' })
await page.waitForFunction(() => !!window.useNuxtApp || !!window.__NUXT__).catch(() => {})
await page.waitForTimeout(400)
await page.click('button:has-text("Admin")') // demo quick-fill
await page.click('button:has-text("Sign in")')
await page.waitForURL(/\/(inbox|threads)/, { timeout: 12000 }).catch(() => {})
check('mock quick-button login reaches inbox', page.url().includes('/inbox'), page.url())
await page.waitForTimeout(2000)
const badge = (await page.locator('header').innerText()).toLowerCase()
check('mock live badge = ws (or live)', /ws|live/.test(badge), badge.split('\n').filter(l => /ws|live|poll/.test(l)).join('|'))
const inboxTxt = await page.locator('main').innerText()
check('mock threaded inbox shows seeded threads', /weekly report|onboarding|standup|newsletter|maintenance/i.test(inboxTxt), inboxTxt.slice(0, 160).replace(/\n/g, ' | '))
await page.screenshot({ path: `${SHOTS}/40-mock-inbox.png` })
// filters/run mock payload (the client-contract side of the divergence)
const run = await ctx.request.post(`${MOCK}/api/v1/filters/run`)
const runBody = await run.text()
check('mock POST /filters/run -> {applied:N} (client expects this; backend sends messagesProcessed)', runBody.includes('applied'), runBody.slice(0, 120))
// rules page renders in mock (unmatched exists there)
await page.goto(`${MOCK}/admin/rules`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1500)
const rulesTxt = await page.locator('main').innerText().catch(() => '')
check('mock /admin/rules renders (contrast with proxy-mode break)', !rulesTxt.includes('Could not load') && rulesTxt.length > 50, rulesTxt.slice(0, 120).replace(/\n/g, ' | '))
await page.screenshot({ path: `${SHOTS}/41-mock-rules-ok.png` })
// webhooks page renders rows in mock
await page.goto(`${MOCK}/admin/webhooks`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1500)
const delBtns = await page.getByRole('button', { name: 'Deliveries' }).count()
check('mock webhooks rows render with Deliveries buttons (shape matches mock contract)', delBtns > 0, 'buttons=' + delBtns)
await page.screenshot({ path: `${SHOTS}/42-mock-webhooks.png` })
// threaded view toggle + unread counts sanity
await page.goto(`${MOCK}/inbox`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1500)
await page.getByRole('button', { name: 'Flat' }).first().click().catch(() => {})
await page.waitForTimeout(800)
const flatTxt = await page.locator('main').innerText()
check('mock flat view toggles and lists rows', flatTxt.length > 100, flatTxt.slice(0, 100).replace(/\n/g, ' | '))
console.log('pageerrors:', pageErrors.length, JSON.stringify(pageErrors.slice(0, 5)))
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-mock.json', JSON.stringify({ results, pageErrors }, null, 1))
await browser.close()
