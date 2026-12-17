// Finish setup: capture admin/settings UI no-op evidence, create webhook + token
// via UI (popup-safe), and API fallbacks for the broken rules page.
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { APP, ADMIN_EMAIL, ADMIN_PW, SHOTS } from './secrets.mjs'
import { pwLogin } from './pw_login.mjs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const STATE = 'C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/state.json'
import { existsSync, readFileSync } from 'node:fs'
let state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {}
const wire = []
const pageErrors = []
const results = []
function check(n, ok, ev) { results.push({ n, ok, ev: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 220) : ''}`) }

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
page.setDefaultTimeout(12000)
page.on('pageerror', e => pageErrors.push(String(e).slice(0, 300)))
page.on('request', r => { if (r.method() !== 'GET' && r.url().includes('/api/v1/')) wire.push({ m: r.method(), url: r.url().replace(APP, ''), postData: r.postData()?.slice(0, 300) } ) })
page.on('response', async r => {
  if (!r.url().includes('/api/v1/') || r.status() < 400) return
  wire.push({ m: r.request().method(), url: r.url().replace(APP, ''), status: r.status(), body: (await r.text().catch(() => '')).slice(0, 250) })
})

const login = await pwLogin(page, ADMIN_EMAIL, ADMIN_PW)
check('login ok', login.url.includes('/inbox'), JSON.stringify(login))

// ---- admin/settings: UI retention save (expect silent no-op on backend) ----
await page.goto(`${APP}/admin/settings`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)
await page.locator('input[type="number"]').first().fill('30')
const retToast = page.waitForSelector('text=Retention settings saved', { timeout: 5000 }).catch(() => null)
await page.getByRole('button', { name: 'Save retention' }).click()
const gotToast = !!(await retToast)
await page.waitForTimeout(800)
const settingsAfter = await (await ctx.request.get(`${APP}/api/v1/admin/settings`)).json()
check('retention UI shows success toast', gotToast)
check('retention UI save actually persists on backend', settingsAfter.retention !== null,
  'backend GET /admin/settings -> ' + JSON.stringify(settingsAfter))
await page.screenshot({ path: `${SHOTS}/09-settings-noop.png` })
// anonymous access switch: click it, expect toast but backend unchanged
const accessSwitch = page.locator('[role="switch"]').first()
await accessSwitch.click()
await page.waitForTimeout(900)
const settingsAfter2 = await (await ctx.request.get(`${APP}/api/v1/admin/settings`)).json()
check('anonymous-access switch toast vs backend truth', settingsAfter2.anonymousVisibility === 'restricted' ? 'persisted' : 'NO-OP',
  'after UI toggle: ' + JSON.stringify(settingsAfter2))

// ---- rules via API (fallback; UI page broken) ----
if (!state.users) {
  const usersBody = await (await ctx.request.get(`${APP}/api/v1/admin/users`)).json()
  const groupsBody = await (await ctx.request.get(`${APP}/api/v1/admin/groups`)).json()
  state.users = usersBody.items
  state.groups = groupsBody.items
  state.e1Id = usersBody.items.find(u => u.email === ADMIN_EMAIL)?.id
  state.teamId = groupsBody.items.find(g => g.name === 'critic-team')?.id
}
async function apiPost(p, body) { const r = await ctx.request.post(`${APP}${p}`, { data: body }); return { status: r.status(), body: await r.text() } }
const u2 = state.users.find(u => u.email === 'u2@mc.test')
const rU2 = await apiPost('/api/v1/admin/rules', { kind: 'allow', targets: [{ kind: 'user', userId: u2.id }], match: { logic: 'ALL', conditions: [{ field: { kind: 'to' }, op: 'contains', value: 'u2@mc.test' }] }, enabled: true })
check('u2 allow rule created (API fallback for broken UI)', rU2.status === 201, rU2.status)
const rRestrict = await ctx.request.patch(`${APP}/api/v1/admin/settings`, { data: { anonymousVisibility: 'restricted' } })
check('anonymous restricted via API (contract shape)', rRestrict.status === 200, (await rRestrict.text()).slice(0, 160))

// ---- token via UI, capture plaintext ----
await page.goto(`${APP}/settings`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)
const tokRespPromise = page.waitForResponse(r => r.url().includes('/api/v1/auth/tokens') && r.request().method() === 'POST', { timeout: 10000 }).catch(() => null)
const createTok = page.locator('button:has-text("Create token"), button:has-text("New token"), button:has-text("Add token"), button:has-text("Issue")').first()
check('token create button present in /settings', (await createTok.count()) > 0)
await createTok.click()
await page.waitForTimeout(500)
await page.screenshot({ path: `${SHOTS}/10-token-modal.png` })
const tdlg = page.locator('[role="dialog"]')
if (await tdlg.count()) {
  const inputs = tdlg.locator('input')
  const n = await inputs.count()
  if (n) await inputs.first().fill('critic-token')
  await tdlg.getByRole('button', { name: /Create|Mint|Generate|Save/ }).first().click().catch(() => {})
}
const tokResp = await tokRespPromise
let tokenPlaintext = null, tokenId = null
if (tokResp) {
  const tb = await tokResp.json().catch(() => ({}))
  tokenPlaintext = tb.token ?? null
  tokenId = tb.id ?? null
}
check('token plaintext captured', !!tokenPlaintext, tokenPlaintext ? tokenPlaintext.slice(0, 12) + '…' : 'none')
await page.screenshot({ path: `${SHOTS}/11-token-created.png` })

// ---- webhook via UI, popup-safe ----
await page.goto(`${APP}/admin/webhooks`, { waitUntil: 'domcontentloaded' })
await page.getByRole('button', { name: 'Add webhook' }).click()
await page.waitForSelector('[role="dialog"]:has-text("Add webhook")')
const wdlg = page.locator('[role="dialog"]', { hasText: 'Add webhook' })
await wdlg.locator('input').first().fill('http://127.0.0.1:18090/hook')
await wdlg.locator('input[type="password"]').fill('critic-wh-secret')
await wdlg.locator('#wh-bound-kind').click()
await page.waitForTimeout(400)
await page.locator('[role="option"]:has-text("User")').last().click({ force: true })
await page.waitForTimeout(300)
await page.keyboard.press('Escape')
await page.waitForTimeout(300)
await wdlg.locator('#wh-bound-target').click({ force: true })
await page.waitForTimeout(400)
await page.locator(`[role="option"]:has-text("${ADMIN_EMAIL}")`).first().click({ force: true })
await page.waitForTimeout(300)
await page.keyboard.press('Escape')
await wdlg.getByRole('button', { name: 'Create', exact: true }).click({ force: true })
await page.waitForTimeout(1200)
const whList = await (await ctx.request.get(`${APP}/api/v1/admin/webhooks`)).json()
const wh = whList.items?.find(w => w.url.includes('18090'))
check('webhook created via UI (bound=admin user, secret set)', !!wh && wh.hasSecret === true && wh.boundTarget?.userId === state.e1Id,
  JSON.stringify(wh ?? whList).slice(0, 240))
await page.screenshot({ path: `${SHOTS}/12-webhook-created.png` })

// ---- folders via sidebar (evidence of full round-trip) ----
await page.goto(`${APP}/inbox`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(800)
await page.locator('[aria-label="New folder"]').first().click()
await page.waitForSelector('[role="dialog"]:has-text("New label")')
await page.locator('[role="dialog"]', { hasText: 'New label' }).locator('input').first().fill('critic-label')
await page.locator('[role="dialog"]').getByRole('button', { name: 'Create' }).click()
await page.waitForTimeout(900)
let folders = await (await ctx.request.get(`${APP}/api/v1/folders`)).json()
const crit = folders.items?.find(f => f.name === 'critic-label')
check('folder created via sidebar UI', !!crit, crit?.id)
if (crit) {
  await page.locator('[aria-label="Rename critic-label"]').first().click()
  await page.waitForSelector('[role="dialog"] input')
  const rin = page.locator('[role="dialog"] input')
  await rin.fill('critic-label-2')
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Save' }).click()
  await page.waitForTimeout(900)
  folders = await (await ctx.request.get(`${APP}/api/v1/folders`)).json()
  check('folder renamed via UI', folders.items?.some(f => f.id === crit.id && f.name === 'critic-label-2'), 'folders=' + folders.items?.map(f => f.name).join(','))
  await page.locator('[aria-label="Delete critic-label-2"]').first().click()
  await page.waitForSelector('[role="dialog"]')
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Delete' }).click()
  await page.waitForTimeout(900)
  folders = await (await ctx.request.get(`${APP}/api/v1/folders`)).json()
  check('folder deleted via UI', !folders.items?.some(f => f.id === crit.id), 'folders=' + folders.items?.map(f => f.name).join(','))
}

writeFileSync(STATE, JSON.stringify({ ...state, tokenPlaintext, tokenId, webhookId: wh?.id }, null, 2))
writeFileSync(STATE.replace('state.json', 'wire-setup2.json'), JSON.stringify(wire, null, 1))
console.log('pageerrors:', pageErrors.length, pageErrors.slice(0, 4))
await browser.close()
