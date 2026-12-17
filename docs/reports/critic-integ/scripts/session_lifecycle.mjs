// SESSION LIFECYCLE through the proxy: expired token recovery, logout cookie
// clearing + guards, API token revoke, concurrent sessions, user deactivation.
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createHmac } from 'node:crypto'
import { APP, ADMIN_EMAIL, ADMIN_PW, USER_PW, SHOTS } from './secrets.mjs'
import { pwLogin } from './pw_login.mjs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const results = []
const pageErrors = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 240) : ''}`) }
function b64u(s) { return Buffer.from(s).toString('base64url') }
// dev-default HS256 secret (backend boots without JWT_SECRET; core/config.ts fallback)
const DEV_SECRET = ['dev-only-insecure-jwt', '-secret-', 'change-me'].join('')
function forgeJwt(sub, role, expOffsetSec) {
  const h = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const p = b64u(JSON.stringify({ sub, role, exp: Math.floor(Date.now() / 1000) + expOffsetSec }))
  const sig = createHmac('sha256', DEV_SECRET).update(`${h}.${p}`).digest('base64url')
  return `${h}.${p}.${sig}`
}

const browser = await chromium.launch()

// ---- admin ctx (for user admin ops later) ----
const adminCtx = await browser.newContext()
const adminPage = await adminCtx.newPage()
adminPage.setDefaultTimeout(12000)
adminPage.on('pageerror', e => pageErrors.push(['admin', String(e).slice(0, 200)]))
await pwLogin(adminPage, ADMIN_EMAIL, ADMIN_PW)
const users = (await (await adminCtx.request.get(`${APP}/api/v1/admin/users`)).json()).items
const u2 = users.find(u => u.email === 'u2@mc.test')
const u3 = users.find(u => u.email === 'u3@mc.test')
check('admin ctx ready', !!u2 && !!u3, '')

// ---- u2 ctx: live session, then FORCED ACCESS-TOKEN EXPIRY ----
const u2Ctx = await browser.newContext()
const u2p = await u2Ctx.newPage()
u2p.setDefaultTimeout(12000)
u2p.on('pageerror', e => pageErrors.push(['u2', String(e).slice(0, 200)]))
const refreshCalls = []
u2p.on('request', r => { if (r.url().includes('auth/refresh')) refreshCalls.push(r.method() + ' ' + r.url().replace(APP, '')) })
await pwLogin(u2p, 'u2@mc.test', USER_PW)
const before = await (await u2Ctx.request.get(`${APP}/api/v1/messages?limit=10`)).json()
check('u2 live session lists 2 msgs', (before.items ?? []).length === 2, before.items?.length)
const atBefore = (await u2Ctx.cookies()).find(c => c.name === 'mc_at')?.value
// simulate expiry: overwrite mc_at with an expired JWT signed with the same secret
await u2Ctx.addCookies([{ name: 'mc_at', value: forgeJwt(u2.id, 'user', -120), url: 'http://127.0.0.1:3118/' }])
const meExpired = await u2Ctx.request.get(`${APP}/api/v1/auth/me`)
const meBody = await meExpired.text()
check('expired mc_at wire -> 401 AUTH_INVALID envelope', meExpired.status() === 401 && meBody.includes('AUTH_INVALID'), `${meExpired.status()} ${meBody.slice(0, 120)}`)
await u2p.goto(`${APP}/inbox`, { waitUntil: 'domcontentloaded' })
await u2p.waitForTimeout(2000)
const inboxText = (await u2p.locator('main').innerText().catch(() => '')).toLowerCase()
await u2p.screenshot({ path: `${SHOTS}/17-expired-token-inbox.png` })
check('SPA auto-refreshes on expired token (POST /auth/refresh)', refreshCalls.length > 0, 'refresh calls: ' + JSON.stringify(refreshCalls))
const stillMine = inboxText.includes('u2-only memo')
const degraded = !stillMine
check('UI after expiry: still shows user mail?', stillMine, 'degraded-to-anon=' + degraded + ' text=' + inboxText.slice(0, 200).replace(/\n/g, ' | '))
// manual recovery: only possible by re-login or manual refresh call
const rec = await u2Ctx.request.post(`${APP}/api/v1/auth/refresh`)
check('POST /auth/refresh recovers session (mc_rt path-scoped cookie proxied)', rec.status() === 200, `${rec.status()} ${(await rec.text()).slice(0, 120)}`)
await u2p.goto(`${APP}/inbox`, { waitUntil: 'domcontentloaded' })
await u2p.waitForTimeout(1200)
const inbox2 = (await u2p.locator('main').innerText().catch(() => '')).toLowerCase()
check('after manual refresh, UI shows user mail again', inbox2.includes('u2-only memo'), '')

// ---- concurrent sessions same user: logout revokes ALL refresh sessions but not the other live mc_at ----
const u2CtxB = await browser.newContext()
const u2pB = await u2CtxB.newPage()
u2pB.setDefaultTimeout(12000)
await pwLogin(u2pB, 'u2@mc.test', USER_PW)
const atB = (await u2CtxB.cookies()).find(c => c.name === 'mc_at')?.value
const atA2 = (await u2Ctx.cookies()).find(c => c.name === 'mc_at')?.value
check('two contexts => two distinct mc_at values (cookie isolation via proxy)', !!atA2 && !!atB && atA2 !== atB, '')
// u2 ctxA sign out via UI
const menuBtn = u2p.locator('button[aria-label*="account" i], button:has-text("Critic"), header button').last()
// AppTopbar user menu: open it via the avatar button then click Sign out
await u2p.locator('header button').last().click()
await u2p.waitForTimeout(400)
await u2p.getByRole('menuitem', { name: 'Sign out' }).click().catch(async () => { await u2p.locator('text=Sign out').first().click() })
await u2p.waitForTimeout(1500)
const cookiesAfterLogout = await u2Ctx.cookies()
check('logout clears BOTH mc_at and mc_rt in browser jar', !cookiesAfterLogout.some(c => c.name === 'mc_at' || c.name === 'mc_rt'), JSON.stringify(cookiesAfterLogout.map(c => c.name)))
await u2p.screenshot({ path: `${SHOTS}/18-after-logout.png` })
// the other context's refresh chain must be dead (revoked all sessions)
const listB = await u2CtxB.request.get(`${APP}/api/v1/messages?limit=10`)
const refreshB = await u2CtxB.request.post(`${APP}/api/v1/auth/refresh`)
check('other session access token STILL valid until JWT TTL (revoked chain gap)', listB.status() === 200, `list status after other-ctx logout = ${listB.status()} — mc_at is stateless JWT (<=10min window)`)
check('other session refresh token revoked chain-wide', refreshB.status() === 401, `${refreshB.status()} ${(await refreshB.text()).slice(0, 120)}`)

// ---- guards after logout ----
const guardRes = await u2p.goto(`${APP}/admin/users`, { waitUntil: 'domcontentloaded' })
await u2p.waitForTimeout(900)
check('anonymous -> /admin/users guarded to /login?next=', u2p.url().includes('/login') && u2p.url().includes('next='), u2p.url())
// non-admin guard: u3 logged in, try /admin
const u3Ctx = await browser.newContext()
const u3p = await u3Ctx.newPage()
u3p.setDefaultTimeout(12000)
await pwLogin(u3p, 'u3@mc.test', USER_PW)
await u3p.goto(`${APP}/admin/users`, { waitUntil: 'domcontentloaded' })
await u3p.waitForTimeout(800)
check('non-admin u3 -> /admin/users bounced to /inbox', u3p.url().includes('/inbox'), u3p.url())
const adminWireU3 = await u3Ctx.request.get(`${APP}/api/v1/admin/users`)
check('non-admin admin-API direct -> 403 FORBIDDEN', adminWireU3.status() === 403 && (await adminWireU3.text()).includes('FORBIDDEN'), adminWireU3.status())

// ---- API tokens: bearer through app, revoke in UI, bearer dead, lastUsed ----
const stateToken = JSON.parse((await import('node:fs')).readFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/state.json', 'utf8'))
const tok = stateToken.tokenPlaintext
const bearerMe = await fetch(`${APP}/api/v1/auth/me`, { headers: { authorization: '***' + tok } })
const bearerBody = await bearerMe.text()
check('Bearer mc_ token via app proxy -> 200 /auth/me (admin)', bearerMe.status() === 200 && bearerBody.includes(ADMIN_EMAIL), bearerMe.status())
// tokens list shows lastUsedAt?
const tokList = await (await adminCtx.request.get(`${APP}/api/v1/auth/tokens`)).json()
const usedTok = (tokList.items ?? []).find(t => t.id === stateToken.tokenId)
check('token lastUsedAt updated after bearer use', !!usedTok && !!usedTok.lastUsedAt, JSON.stringify(usedTok).slice(0, 200))
// revoke via UI
await adminPage.goto(`${APP}/settings`, { waitUntil: 'domcontentloaded' })
await adminPage.waitForTimeout(1200)
await adminPage.locator(`[aria-label="Revoke token critic-token"]`).first().click().catch(async () => {
  await adminPage.locator('[aria-label^="Revoke token"]').first().click()
})
await adminPage.waitForTimeout(600)
const confirm = adminPage.locator('[role="dialog"]')
if (await confirm.count()) await confirm.getByRole('button', { name: /Revoke|Delete|Confirm/ }).first().click().catch(() => {})
await adminPage.waitForTimeout(1000)
const bearerAfter = await fetch(`${APP}/api/v1/auth/me`, { headers: { authorization: '***' + tok } })
const bearerBody2 = await bearerAfter.text()
check('revoked API token -> 401 AUTH_INVALID through app', bearerAfter.status() === 401 && bearerBody2.includes('AUTH_INVALID'), `${bearerAfter.status()} ${bearerBody2.slice(0, 140)}`)
await adminPage.screenshot({ path: `${SHOTS}/19-token-revoked.png` })

// ---- deactivate u3 via UI -> login blocked + live session dead ----
await adminPage.goto(`${APP}/admin/users`, { waitUntil: 'domcontentloaded' })
await adminPage.waitForTimeout(1200)
// find u3 row and click its edit (aria-label Edit user)
const editBtns = adminPage.locator('[aria-label="Edit user"]')
const n = await editBtns.count()
let clicked = false
for (let i = 0; i < n; i++) {
  const card = adminPage.locator('div:has(> div [aria-label="Edit user"])').nth(i)
  clicked = true
  break
}
// simpler: click the pencil on the card containing u3@mc.test
await adminPage.locator(`div:has-text("u3@mc.test") [aria-label="Edit user"]`).last().click()
await adminPage.waitForSelector('[role="dialog"]')
const enabledSwitch = adminPage.locator('[role="dialog"] [role="switch"]')
await enabledSwitch.first().click()
await adminPage.locator('[role="dialog"]').getByRole('button', { name: 'Save' }).click()
await adminPage.waitForTimeout(1200)
const u3Me = await u3Ctx.request.get(`${APP}/api/v1/auth/me`)
check('deactivated user live session -> 403 account disabled', u3Me.status() === 403 && (await u3Me.text()).includes('disabled'), u3Me.status())
await u3p.goto(`${APP}/login`, { waitUntil: 'domcontentloaded' }).catch(() => {})
const l = await pwLogin(u3p, 'u3@mc.test', USER_PW)
await u3p.waitForTimeout(800)
const loginErrText = (await u3p.locator('main, [role="main"], body').innerText().catch(() => '')).toLowerCase()
check('deactivated user cannot log in (UI error, no crash)', !u3p.url().includes('/inbox') && (loginErrText.includes('disabled') || loginErrText.includes('invalid')), `url=${u3p.url()} err=${loginErrText.slice(0, 120).replace(/\n/g, ' | ')}`)
await u3p.screenshot({ path: `${SHOTS}/20-disabled-login.png` })
// re-enable for subsequent scripts
await adminPage.goto(`${APP}/admin/users`, { waitUntil: 'domcontentloaded' })
await adminPage.waitForTimeout(1000)
await adminPage.locator(`div:has-text("u3@mc.test") [aria-label="Edit user"]`).last().click()
await adminPage.waitForSelector('[role="dialog"]')
await adminPage.locator('[role="dialog"] [role="switch"]').first().click()
await adminPage.locator('[role="dialog"]').getByRole('button', { name: 'Save' }).click()
await adminPage.waitForTimeout(1000)
const freshCtx = await browser.newContext()
const freshPage = await freshCtx.newPage()
freshPage.setDefaultTimeout(12000)
const u3LoginAgain = await pwLogin(freshPage, 'u3@mc.test', USER_PW)
check('re-enabled u3 can log in again (edit round-trip both ways)', u3LoginAgain.url.includes('/inbox'), 'login -> ' + u3LoginAgain.url)

console.log('\npageerrors:', pageErrors.length, JSON.stringify(pageErrors.slice(0, 8)))
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-session.json', JSON.stringify({ results, pageErrors }, null, 1))
await browser.close()
