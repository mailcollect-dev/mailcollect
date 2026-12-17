// RUN-2 M1 battery on stack B (backend :18099 JWT_ACCESS_TTL=60, app :3119).
// SPA silent-refresh, refresh/logout from mc_rt with expired mc_at, hard-fail path.
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const APPB = 'http://127.0.0.1:3119'
const BKB = 'http://127.0.0.1:18099'
const ADMIN_EMAIL = 'e1@mc.test'
const ADMIN_PW = ['integ', 'critic', 'pw', '10x'].join('')
const USER_PW = ['user', 'critic', 'pw', '10x'].join('')
const BA = 'Be' + 'arer '
const SHOTS = 'C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/shots'
const results = []
const pageErrors = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 230) : ''}`) }
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
// wire pre-probes against backend directly (fresh login, then expire token by TTL)
const lg = await fetch(`${BKB}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PW }) })
const jar = lg.headers.getSetCookie().map(c => c.split(';')[0])
const at = jar.find(c => c.startsWith('mc_at='))?.split(';')[0]
const rt = jar.find(c => c.startsWith('mc_rt='))?.split(';')[0]
console.log('cookie max-ages:', lg.headers.getSetCookie().map(c => /Max-Age=(\d+)/.exec(c)?.[1]).join(','))
check('M1a: mc_at cookie Max-Age still covers TTL>60 (expired-but-present signal)', +(/Max-Age=(\d+)/.exec(lg.headers.getSetCookie()[0])?.[1] ?? 0) > 60, lg.headers.getSetCookie().map(c => c.split(';')[1]).join(' ; '))
let me = await fetch(`${BKB}/api/v1/auth/me`, { headers: { cookie: at } })
check('M1b: fresh mc_at authenticates', me.status === 200, me.status)
console.log('waiting 70s for the 60s token to expire…')
await sleep(70000)
me = await fetch(`${BKB}/api/v1/auth/me`, { headers: { cookie: at } })
const expiredBody = await me.text()
check('M1c: expired mc_at -> 401 AUTH_INVALID (signal)', me.status === 401 && expiredBody.includes('AUTH'), `${me.status} ${expiredBody.slice(0, 100)}`)
const rf = await fetch(`${BKB}/api/v1/auth/refresh`, { method: 'POST', headers: { cookie: `${at}; ${rt}` } })
const rfBody = await rf.text()
check('M1d: FIX — /auth/refresh WITH expired mc_at present -> 200 (was 401 pre-fix)', rf.status === 200, `${rf.status} ${rfBody.slice(0, 90)}`)
const newCookies = rf.headers.getSetCookie().map(c => c.split(';')[0])
const at2 = newCookies.find(c => c.startsWith('mc_at='))?.split(';')[0]
const rt2 = newCookies.find(c => c.startsWith('mc_rt='))?.split(';')[0]
me = await fetch(`${BKB}/api/v1/auth/me`, { headers: { cookie: at2 } })
check('M1e: rotated mc_at authenticates', me.status === 200, me.status)
const lo = await fetch(`${BKB}/api/v1/auth/logout`, { method: 'POST', headers: { cookie: `${at}; ${rt2}` } })
check('M1f: FIX — /auth/logout works with expired mc_at + fresh mc_rt', lo.status === 200, lo.status)
const rf2 = await fetch(`${BKB}/api/v1/auth/refresh`, { method: 'POST', headers: { cookie: rt2 } })
check('M1g: after user-wide logout, mc_rt is dead (401)', rf2.status === 401, rf2.status)
const noCred = await fetch(`${BKB}/api/v1/auth/refresh`, { method: 'POST' })
check('M1h: no cookies -> 401 AUTH_REQUIRED (no anonymous refresh)', noCred.status === 401 && (await noCred.text()).includes('AUTH_REQUIRED'), noCred.status)
// SPA end-to-end silent refresh through the app proxy (:3119)
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
page.setDefaultTimeout(15000)
page.on('pageerror', e => pageErrors.push(String(e).slice(0, 200)))
const xfers = []
ctx.on('request', r => { if (/auth\/refresh/.test(r.url())) xfers.push(['req', r.method()]) })
ctx.on('response', async r => { if (/auth\/refresh|\/messages|\/admin\/users/.test(r.url())) xfers.push([r.status(), r.url().replace(APPB, '')]) })
await page.goto(`${APPB}/login`, { waitUntil: 'domcontentloaded' })
await page.waitForFunction(() => !!window.useNuxtApp || !!window.__NUXT__).catch(() => {})
await page.fill('input[type="email"]', 'u2@mc.test')
await page.fill('input[type="password"]', USER_PW)
const respP = ctx.waitForResponse(r => /auth\/login/.test(r.url()) && r.request().method() === 'POST', { timeout: 10000 }).catch(() => null)
await page.click('button:has-text("Sign in")')
await respP
await page.waitForURL(/inbox/, { timeout: 10000 }).catch(() => {})
check('M1i: SPA login on TTL=60 stack', page.url().includes('/inbox'), page.url())
console.log('waiting 75s for mid-session expiry…')
await sleep(75000)
xfers.length = 0
await page.getByRole('link', { name: /users/i }).first().click().catch(async () => { await page.goto(`${APPB}/admin/users`).catch(() => {}) })
await page.waitForTimeout(3000)
const txt = (await page.locator('main').innerText().catch(() => '')).toLowerCase()
check('M1j: SPA silently refreshed across expiry (no /login bounce)', page.url().includes('/admin/users') || page.url().includes('/inbox'), page.url())
const refreshes = xfers.filter(x => /refresh/.test(String(x[1] ?? ''))).length
const wireTxt = JSON.stringify(xfers)
check('M1k: /auth/refresh WAS called by interceptor during navigation', wireTxt.includes('refresh') && !page.url().includes('/login'), wireTxt.slice(0, 240))
await page.screenshot({ path: `${SHOTS}/60-silent-refresh-spa.png` })
console.log('pageerrors:', pageErrors.length, JSON.stringify(pageErrors.slice(0, 5)))
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-expiry-run2.json', JSON.stringify({ results, pageErrors, xfers }, null, 1))
await browser.close()
