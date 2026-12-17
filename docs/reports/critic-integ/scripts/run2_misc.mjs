// RUN-2 misc battery (main stack): M4 catch-all retention, L1 canonical
// filters/run wire + toast, L2 quick-fill hidden in proxy, L4 badge on
// non-inbox page, M3-shared: rotating-XFF still shares bucket WITHOUT
// MC_TRUST_PROXY (429 within 21) + envelope + retry-after.
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { APP, ADMIN_EMAIL, ADMIN_PW, USER_PW, SHOTS } from './secrets.mjs'
import { pwLogin } from './pw_login.mjs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const results = []
const pageErrors = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 220) : ''}`) }
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
page.setDefaultTimeout(15000)
page.on('pageerror', e => pageErrors.push(String(e).slice(0, 200)))
// L2: /login in proxy mode — demo quick-fill buttons hidden
await page.goto(`${APP}/login`, { waitUntil: 'domcontentloaded' })
await page.waitForFunction(() => !!window.useNuxtApp || !!window.__NUXT__).catch(() => {})
await page.waitForTimeout(600)
const loginTxt = await page.locator('body').innerText()
check('L2a: proxy mode /login hides demo quick-fill (no admin@ mailcollect.dev)', !/mailcollect\.dev|alice@|bob@/i.test(loginTxt), loginTxt.slice(0, 200).replace(/\n/g, ' | '))
await page.screenshot({ path: `${SHOTS}/61-login-proxy-no-quickfill.png` })
await pwLogin(page, ADMIN_EMAIL, ADMIN_PW)
// M4: retention run via nitro catch-all
const rr = await ctx.request.post(`${APP}/api/v1/admin/retention/run`)
const rrBody = await rr.text()
check('M4a: POST /admin/retention/run via catch-all -> 200 summary (was nitro 404)', rr.status() === 200 && (rrBody.includes('removed') || rrBody.includes('deleted')), `${rr.status()} ${rrBody.slice(0, 160)}`)
// catch-all also maps unknown backend routes to backend 404 envelope, not nitro HTML
const bogus = await ctx.request.get(`${APP}/api/v1/admin/no-such-endpoint`)
const bogusBody = await bogus.text()
check('M4b: unknown /api/v1/* -> shared NOT_FOUND envelope (not nitro HTML)', bogus.status() === 404 && bogusBody.includes('NOT_FOUND') && !bogusBody.includes('<html'), `${bogus.status()} ${bogusBody.slice(0, 140)}`)
// L1: filters/run canonical payload through proxy
const fr = await ctx.request.post(`${APP}/api/v1/filters/run`)
const frBody = await fr.text()
check('L1a: POST /filters/run canonical {messagesProcessed,messagesChanged,filtersApplied}', frBody.includes('messagesProcessed') && frBody.includes('filtersApplied'), frBody.slice(0, 200))
// toast via u2 settings UI: real number, not 'undefined'
const u2page = await (await browser.newContext()).newPage()
u2page.setDefaultTimeout(15000)
u2page.on('pageerror', e => pageErrors.push(String(e).slice(0, 200)))
await pwLogin(u2page, 'u2@mc.test', USER_PW)
await u2page.goto(`${APP}/settings`, { waitUntil: 'domcontentloaded' })
await u2page.waitForTimeout(1500)
await u2page.getByRole('button', { name: /run on existing/i }).first().click()
await u2page.waitForTimeout(1800)
const bodyTxt = await u2page.locator('body').innerText()
const toastLine = bodyTxt.split('\n').filter(l => /applied|filters/i.test(l)).slice(0, 4).join(' | ')
check("L1b: toast shows real counts (no 'undefined')", /filters applied to \d+|applied/i.test(toastLine) && !toastLine.toLowerCase().includes('undefined'), toastLine.slice(0, 200))
await u2page.screenshot({ path: `${SHOTS}/62-filters-toast-run2.png` })
// L4: live badge on non-inbox page stays truthful (polling), not 'offline'
const badgeAdmin = (await u2page.locator('header').innerText()).toLowerCase()
await u2page.goto(`${APP}/inbox`, { waitUntil: 'domcontentloaded' })
await u2page.waitForTimeout(3500)
const badgeInbox = (await u2page.locator('header').innerText()).toLowerCase()
check("L4: badge truthful on non-inbox page (polling/live, not 'offline')", /(polling|live|ws)/.test(badgeAdmin) && !badgeAdmin.includes('offline'), `settings-badge=${badgeAdmin.split('\n').filter(l => /offline|poll|live|ws/.test(l)).join('|')} inbox=${badgeInbox.split('\n').filter(l => /offline|poll|live|ws/.test(l)).join('|')}`)
// M3-shared (main backend, no MC_TRUST_PROXY): rotating XFF cannot split bucket
let got429 = -1
const statuses = []
for (let i = 0; i < 24; i++) {
  const r = await ctx.request.post(`${APP}/api/v1/auth/login`, { data: { email: 'nosuch@mc.test', password: 'wrong-password-x' }, headers: { 'x-forwarded-for': `10.99.${i}.${i}` } })
  statuses.push(r.status)
  if (r.status === 429) { got429 = i + 1; const rb = await r.text(); check('M3s: rotating XFF shares bucket without MC_TRUST_PROXY (429 at ~21)', got429 >= 19 && got429 <= 22, `first 429 at ${got429} | ${rb.slice(0, 90)}`); const ra = r.headers()['retry-after']; check('M3s2: 429 envelope + retry-after', rb.includes('RATE_LIMITED') && !!ra, `retry-after=${ra}`); break }
}
if (got429 < 0) check('M3s: rotating XFF shares bucket (429 seen)', false, 'statuses=' + statuses.join(','))
console.log('pageerrors:', pageErrors.length, JSON.stringify(pageErrors.slice(0, 5)))
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-misc-run2.json', JSON.stringify({ results, pageErrors }, null, 1))
await browser.close()
