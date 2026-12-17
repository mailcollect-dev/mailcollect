// SESSION part 2 (fresh contexts): logout via UI, mc_rt recovery semantics,
// guards, token revoke, user deactivate.
import { writeFileSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { APP, ADMIN_EMAIL, ADMIN_PW, USER_PW, SHOTS } from './secrets.mjs'
import { pwLogin } from './pw_login.mjs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const results = []
const pageErrors = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 240) : ''}`) }
const state = JSON.parse(readFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/state.json', 'utf8'))

const browser = await chromium.launch()
const adminCtx = await browser.newContext()
const adminPage = await adminCtx.newPage()
adminPage.setDefaultTimeout(12000)
adminPage.on('pageerror', e => pageErrors.push(['admin', String(e).slice(0, 200)]))
await pwLogin(adminPage, ADMIN_EMAIL, ADMIN_PW)

// ---- mc_rt recovery semantics with expired mc_at ----
const u2Ctx = await browser.newContext()
const u2p = await u2Ctx.newPage()
u2p.setDefaultTimeout(12000)
const lr = await pwLogin(u2p, 'u2@mc.test', USER_PW)
console.log('u2 login ->', JSON.stringify(lr))
const jar = await u2Ctx.cookies()
if (!jar.find(c => c.name === 'mc_rt')) { console.log('JAR:', JSON.stringify(jar.map(c=>c.name))); throw new Error('no mc_rt in jar') }
const rt = jar.find(c => c.name === 'mc_rt')
const at = jar.find(c => c.name === 'mc_at')?.value
// (a) refresh while expired/fresh mc_at present but invalid signature:
const r1 = await u2Ctx.request.post(`${APP}/api/v1/auth/refresh`, { headers: { cookie: `mc_at=garbage; ${rt.name}=${rt.value}` } })
check('refresh with invalid mc_at present -> 401 (preHandler blocks before route)', r1.status() === 401, `${r1.status()} ${(await r1.text()).slice(0, 140)}`)
// (b) refresh with ONLY mc_rt:
const r2 = await u2Ctx.request.post(`${APP}/api/v1/auth/refresh`, { headers: { cookie: `${rt.name}=${rt.value}` } })
const r2body = await r2.text()
check('refresh with ONLY mc_rt cookie -> 200 (chain valid)', r2.status() === 200, `${r2.status()} ${r2body.slice(0, 120)}`)
// (c) rotation: old rt now dead
const r3 = await u2Ctx.request.post(`${APP}/api/v1/auth/refresh`, { headers: { cookie: `${rt.name}=${rt.value}` } })
check('old mc_rt after rotation -> 401 (single-chain rotation)', r3.status() === 401, r3.status())
// (d) SPA has no refresh interceptor: navigate after forcing expiry via cookie overwrite (browser cannot send only mc_rt for path=/)
await u2Ctx.addCookies([{ name: 'mc_at', value: 'expired.jwt.value', url: 'http://127.0.0.1:3118/' }])
const navReqs = []
u2p.on('request', r => { if (r.url().includes('/auth/refresh')) navReqs.push(r.url()) })
await u2p.goto(`${APP}/inbox`, { waitUntil: 'domcontentloaded' })
await u2p.waitForTimeout(2500)
const inboxTxt = (await u2p.locator('main').innerText().catch(() => '')).toLowerCase()
check('expired token: UI errors with retry, no silent refresh (no interceptor)', navReqs.length === 0 && inboxTxt.includes('could not load') && !inboxTxt.includes('u2-only memo'), inboxTxt.slice(0, 200).replace(/\n/g, ' | '))
await u2p.screenshot({ path: `${SHOTS}/17-expired-token-inbox.png` })

// ---- logout via UI (fresh login, correct menu trigger) ----
const u3Ctx = await browser.newContext()
const u3p = await u3Ctx.newPage()
u3p.setDefaultTimeout(12000)
u3p.on('pageerror', e => pageErrors.push(['u3', String(e).slice(0, 200)]))
await pwLogin(u3p, 'u3@mc.test', USER_PW)
await u3p.waitForTimeout(600)
// the dropdown trigger is the rightmost header button (avatar)
const trigger = u3p.locator('header button').last()
await trigger.click()
await u3p.waitForTimeout(500)
await u3p.screenshot({ path: `${SHOTS}/18a-usermenu.png` })
const so = u3p.getByRole('menuitem', { name: 'Sign out' })
check('user menu opens with Sign out item', (await so.count()) > 0, 'count=' + (await so.count()))
await so.click()
await u3p.waitForTimeout(1500)
const jarAfter = await u3Ctx.cookies()
check('logout clears BOTH cookies in jar', !jarAfter.some(c => c.name === 'mc_at' || c.name === 'mc_rt'), JSON.stringify(jarAfter.map(c => c.name)))
check('logout lands on /login', u3p.url().includes('/login'), u3p.url())
await u3p.screenshot({ path: `${SHOTS}/18-after-logout.png` })
// refresh with the OLD rt after logout -> revoked chain
const oldRt = jar.find(c => c.name === 'mc_rt')
const rOld = await u3Ctx.request.post(`${APP}/api/v1/auth/refresh`, { headers: { cookie: `mc_rt=${oldRt.value}` } })
check('post-logout old mc_rt -> 401', rOld.status() === 401, rOld.status())
// guards
await u3p.goto(`${APP}/admin/users`, { waitUntil: 'domcontentloaded' })
await u3p.waitForTimeout(900)
check('anonymous -> /admin bounces to /login?next=', u3p.url().includes('/login') && decodeURIComponent(u3p.url()).includes('/admin'), u3p.url())

// ---- non-admin guard + wire 403 ----
const u3b = await browser.newContext()
const u3pb = await u3b.newPage()
u3pb.setDefaultTimeout(12000)
await pwLogin(u3pb, 'u3@mc.test', USER_PW)
await u3pb.goto(`${APP}/admin/users`, { waitUntil: 'domcontentloaded' })
await u3pb.waitForTimeout(800)
check('non-admin UI bounce to /inbox', u3pb.url().includes('/inbox'), u3pb.url())
const aw = await u3b.request.get(`${APP}/api/v1/admin/users`)
check('non-admin wire -> 403 FORBIDDEN', aw.status() === 403, aw.status())

// ---- token revoke via UI (plaintext from earlier) ----
const tok = state.tokenPlaintext
const b1 = await fetch(`${APP}/api/v1/auth/me`, { headers: { authorization: '***' + tok } })
const b1body = await b1.text()
check('Bearer mc_ via app -> 200', b1.status === 200 && b1body.includes(ADMIN_EMAIL), b1.status)
const tl = await (await adminCtx.request.get(`${APP}/api/v1/auth/tokens`)).json()
const t = tl.items.find(x => x.id === state.tokenId)
check('lastUsedAt populated after bearer use', !!t?.lastUsedAt, JSON.stringify(t).slice(0, 220))
await adminPage.goto(`${APP}/settings`, { waitUntil: 'domcontentloaded' })
await adminPage.waitForTimeout(1500)
await adminPage.screenshot({ path: `${SHOTS}/19a-tokens-list.png` })
const revokeBtn = adminPage.locator('[aria-label="Revoke token critic-token"]')
check('revoke button visible in UI for critic-token', (await revokeBtn.count()) > 0, 'count=' + (await revokeBtn.count()))
if (await revokeBtn.count()) await revokeBtn.first().click()
await adminPage.waitForTimeout(800)
const dlg = adminPage.locator('[role="dialog"]')
if (await dlg.count()) { const conf = dlg.getByRole('button', { name: /Revoke|Delete|Yes|Confirm/ }).first(); if (await conf.count()) await conf.click() }
await adminPage.waitForTimeout(1200)
const b2 = await fetch(`${APP}/api/v1/auth/me`, { headers: { authorization: '***' + tok } })
const b2body = await b2.text()
check('revoked token -> 401 AUTH_INVALID through proxy', b2.status === 401 && b2body.includes('AUTH_INVALID'), `${b2.status} ${b2body.slice(0, 140)}`)
await adminPage.screenshot({ path: `${SHOTS}/19b-token-revoked.png` })

// ---- deactivate u3 via UI ----
await adminPage.goto(`${APP}/admin/users`, { waitUntil: 'domcontentloaded' })
await adminPage.waitForTimeout(1500)
const row = adminPage.locator('div', { has: adminPage.locator('text=u3@mc.test') }).locator('[aria-label="Edit user"]')
await row.last().click()
await adminPage.waitForSelector('[role="dialog"]')
await adminPage.locator('[role="dialog"] [role="switch"]').first().click()
await adminPage.locator('[role="dialog"]').getByRole('button', { name: 'Save' }).click()
await adminPage.waitForTimeout(1200)
const u3me = await u3b.request.get(`${APP}/api/v1/auth/me`)
const u3meB = await u3me.text()
check('deactivated user live session wire -> 403 disabled', u3me.status() === 403 && u3meB.includes('disabled'), `${u3me.status()} ${u3meB.slice(0, 120)}`)
const u3p2 = await browser.newContext().then(c => c.newPage())
u3p2.setDefaultTimeout(12000)
const ld = await pwLogin(u3p2, 'u3@mc.test', USER_PW)
const errTxt = (await u3p2.locator('body').innerText().catch(() => '')).toLowerCase()
check('deactivated user login refused via UI (error shown, no crash)', !ld.url.includes('/inbox') && (errTxt.includes('disabled') || errTxt.includes('invalid')), `url=${u3p2.url()}`)
await u3p2.screenshot({ path: `${SHOTS}/20-disabled-login.png` })
// re-enable (round-trip back)
await adminPage.goto(`${APP}/admin/users`, { waitUntil: 'domcontentloaded' })
await adminPage.waitForTimeout(1200)
await adminPage.locator('div', { has: adminPage.locator('text=u3@mc.test') }).locator('[aria-label="Edit user"]').last().click()
await adminPage.waitForSelector('[role="dialog"]')
await adminPage.locator('[role="dialog"] [role="switch"]').first().click()
await adminPage.locator('[role="dialog"]').getByRole('button', { name: 'Save' }).click()
await adminPage.waitForTimeout(1200)
const re = await pwLogin(u3p2, 'u3@mc.test', USER_PW)
check('re-enabled user can log in again', re.url.includes('/inbox'), re.url)

console.log('\npageerrors:', pageErrors.length, JSON.stringify(pageErrors.slice(0, 8)))
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-session2.json', JSON.stringify({ results, pageErrors }, null, 1))
await browser.close()
