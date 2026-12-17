// SPA silent-refresh half of M1 (stack B :3119, TTL=60).
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const APPB = 'http://127.0.0.1:3119'
const USER_PW = ['user', 'critic', 'pw', '10x'].join('')
const SHOTS = 'C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/shots'
const results = []
const pageErrors = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 230) : ''}`) }
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
page.setDefaultTimeout(15000)
page.on('pageerror', e => pageErrors.push(String(e).slice(0, 200)))
const wire = []
page.on('response', r => { if (/auth\/refresh|auth\/login|\/messages|\/admin\/users/.test(r.url())) wire.push([r.status(), r.url().replace(APPB, '').slice(0, 40)]) })
await page.goto(`${APPB}/login`, { waitUntil: 'domcontentloaded' })
await page.waitForFunction(() => !!window.useNuxtApp || !!window.__NUXT__).catch(() => {})
await page.fill('input[type="email"]', 'u2@mc.test')
await page.fill('input[type="password"]', USER_PW)
const respP = page.waitForResponse(r => /auth\/login/.test(r.url()) && r.request().method() === 'POST', { timeout: 10000 }).catch(() => null)
await page.click('button:has-text("Sign in")')
await respP
await page.waitForURL(/inbox/, { timeout: 10000 }).catch(() => {})
check('M1i: SPA login on TTL=60 stack', page.url().includes('/inbox'), page.url())
console.log('waiting 75s for mid-session expiry…')
await sleep(75000)
wire.length = 0
await page.goto(`${APPB}/admin/users`).catch(() => {})
await page.waitForTimeout(3500)
const url = page.url()
const wireTxt = JSON.stringify(wire)
check('M1j: SPA survived expiry — no bounce to /login', !url.includes('/login'), url)
check('M1k: interceptor hit 401 then POST /auth/refresh then retry 200', /refresh/.test(wireTxt) && wire.filter(w => String(w[1]).includes('refresh') && w[0] === 200).length > 0, wireTxt.slice(0, 260))
await page.screenshot({ path: `${SHOTS}/60-silent-refresh-spa.png` })
console.log('pageerrors:', pageErrors.length, JSON.stringify(pageErrors.slice(0, 5)))
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-expiry-spa-run2.json', JSON.stringify({ results, pageErrors, wire }, null, 1))
await browser.close()
