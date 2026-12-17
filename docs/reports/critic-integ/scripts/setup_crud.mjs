// critic-integ setup: admin login + admin CRUD via UI through the proxy.
// Creates u2/u3 users, a group, visibility rules (UI attempt + API fallback),
// settings toggles, API token, folders, webhook. Records wire evidence.
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { APP, ADMIN_EMAIL, ADMIN_PW, USER_PW, SHOTS } from './secrets.mjs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')

const STATE = 'C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/state.json'
const U2 = 'u2@mc.test'
const U3 = 'u3@mc.test'
const results = []
const wire = []
const pageErrors = []
function check(name, ok, evidence) {
  results.push({ name, ok, evidence: String(evidence ?? '') })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence ? '  — ' + evidence.slice(0, 200) : ''}`)
}

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
page.setDefaultTimeout(15000)
page.on('pageerror', e => pageErrors.push(String(e).slice(0, 300)))
page.on('response', async (res) => {
  const url = res.url()
  if (!url.includes('/api/v1/')) return
  let body = ''
  try { body = (await res.text()).slice(0, 400) } catch {}
  wire.push({ method: res.request().method(), url: url.replace(APP, ''), status: res.status(), body })
})

// ---- login ----
await page.goto(`${APP}/login`, { waitUntil: 'domcontentloaded' })
await page.waitForSelector('input[type="email"]')
await page.fill('input[type="email"]', ADMIN_EMAIL)
await page.fill('input[type="password"]', ADMIN_PW)
await page.click('button:has-text("Sign in")')
await page.waitForURL('**/inbox', { timeout: 10000 }).catch(() => {})
check('admin login via form', page.url().includes('/inbox'), page.url())
const cookies = await ctx.cookies()
check('two session cookies set (mc_at + mc_rt)', cookies.some(c => c.name === 'mc_at') && cookies.some(c => c.name === 'mc_rt'),
  JSON.stringify(cookies.filter(c => c.name.startsWith('mc_')).map(c => ({ n: c.name, path: c.path }))))

// ---- admin/users: create u2, u3 ----
await page.goto(`${APP}/admin/users`, { waitUntil: 'domcontentloaded' })
await page.waitForSelector('h1:has-text("Users")')
async function createUserUI(email, name) {
  await page.getByRole('button', { name: 'Create user' }).click()
  await page.waitForSelector('[role="dialog"]:has-text("Create user")')
  const dlg = page.locator('[role="dialog"]', { hasText: 'Create user' })
  await dlg.locator('input[type="email"]').fill(email)
  const nameInputs = dlg.locator('input:not([type="email"]):not([type="password"])')
  await nameInputs.first().fill(name)
  await dlg.locator('input[type="password"]').fill(USER_PW)
  await dlg.getByRole('button', { name: 'Create', exact: true }).click()
  await page.waitForSelector(`text=User ${email} created`, { timeout: 8000 }).catch(() => {})
}
await createUserUI(U2, 'User Two')
await createUserUI(U3, 'User Three')
const usersRes = await ctx.request.get(`${APP}/api/v1/admin/users`)
const usersBody = await usersRes.json()
const u2Id = usersBody.items?.find(u => u.email === U2)?.id
const u3Id = usersBody.items?.find(u => u.email === U3)?.id
const e1Id = usersBody.items?.find(u => u.email === ADMIN_EMAIL)?.id
check('users u2/u3 created via admin UI', !!u2Id && !!u3Id, JSON.stringify(usersBody.items?.map(u => u.email)))

// ---- admin/groups: create critic-team (u2+u3) ----
await page.goto(`${APP}/admin/groups`, { waitUntil: 'domcontentloaded' })
await page.getByRole('button', { name: 'Create group' }).click()
await page.waitForSelector('[role="dialog"]:has-text("Create group")')
const gdlg = page.locator('[role="dialog"]', { hasText: 'Create group' })
await gdlg.locator('input').first().fill('critic-team')
await gdlg.locator('#grp-create-members').click()
await page.waitForTimeout(300)
await page.locator(`[role="option"]:has-text("${U2}"), [role="menuitemcheckbox"]:has-text("${U2}"), button:has-text("${U2}")`).first().click().catch(() => {})
await page.locator(`[role="option"]:has-text("${U3}"), [role="menuitemcheckbox"]:has-text("${U3}"), button:has-text("${U3}")`).first().click().catch(() => {})
await page.keyboard.press('Escape')
await gdlg.getByRole('button', { name: 'Create', exact: true }).click()
await page.waitForTimeout(800)
const groupsRes = await ctx.request.get(`${APP}/api/v1/admin/groups`)
const groupsBody = await groupsRes.json()
const teamId = groupsBody.items?.find(g => g.name === 'critic-team')?.id
check('group critic-team created via UI with 2 members', !!teamId && (groupsBody.items?.find(g => g.id === teamId)?.memberIds?.length === 2),
  JSON.stringify(groupsBody).slice(0, 300))
await page.screenshot({ path: `${SHOTS}/01-groups.png` })

// ---- admin/rules: does the page load against the real backend? ----
await page.goto(`${APP}/admin/rules`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1500)
const rulesErrAlert = await page.locator('text=Could not load').count().catch(() => 0)
const rulesAlertDesc = rulesErrAlert ? (await page.locator('text=Could not load').first().locator('xpath=..').innerText().catch(() => '')) : ''
const ruleRows = await page.locator('[data-rule-row], .space-y-2 > div:has-text("allow")').count().catch(() => 0)
await page.screenshot({ path: `${SHOTS}/02-rules-page.png` })
check('admin/rules page loads vs real backend', rulesErrAlert === 0, rulesAlertDesc || `rows=${ruleRows}`)
const unmatchedReq = wire.find(w => w.url.includes('rules/unmatched'))
check('GET /admin/rules/unmatched proxied', !!unmatchedReq && unmatchedReq.status === 200, unmatchedReq ? `status=${unmatchedReq.status} ${unmatchedReq.body.slice(0, 80)}` : 'no such request observed')

// ---- create one rule via UI (allow u2 -> to contains u2@mc.test) ----
let ruleViaUI = false
try {
  await page.getByRole('button', { name: 'New rule' }).click()
  await page.waitForSelector('[role="dialog"]')
  const rdlg = page.locator('[role="dialog"]')
  await rdlg.getByRole('button', { name: 'Anonymous' }).click()
  await page.waitForTimeout(300)
  await page.locator('[role="option"]:has-text("User"), [role="menuitemradio"]:has-text("User"), button[role="menuitemradio"]:has-text("User")').first().click().catch(async () => {
    await page.locator('text=User').first().click()
  })
  await page.waitForTimeout(300)
  // target value menu
  await rdlg.locator('#rule-target-value, [id*=target]').first().click().catch(() => {})
  await page.waitForTimeout(300)
  await page.locator(`[role="option"]:has-text("${U2}"), button:has-text("${U2}")`).first().click().catch(() => {})
  await page.waitForTimeout(200)
  // condition: default first row is subject/contains; set field kind=to if selector exists, then value
  await rdlg.locator('input[placeholder="value"]').first().fill('u2@mc.test')
  await rdlg.getByRole('button', { name: 'Save' }).click()
  await page.waitForSelector('text=Rule saved', { timeout: 6000 }).catch(() => {})
  ruleViaUI = (await page.locator('text=Rule saved').count()) > 0
} catch (e) {
  check('rule create via UI threw', false, String(e).slice(0, 150))
}
check('rule created via rules UI', ruleViaUI)
await page.screenshot({ path: `${SHOTS}/03-rule-created.png` })

// ---- remaining rules via API (through the proxy, admin cookie) ----
async function apiPost(path, body) {
  const r = await ctx.request.post(`${APP}${path}`, { data: body })
  return { status: r.status(), body: await r.text() }
}
const rU3 = await apiPost('/api/v1/admin/rules', { kind: 'allow', targets: [{ kind: 'user', userId: u3Id }], match: { logic: 'ALL', conditions: [{ field: { kind: 'to' }, op: 'contains', value: 'u3@mc.test' }] }, enabled: true })
const rTeam = await apiPost('/api/v1/admin/rules', { kind: 'allow', targets: [{ kind: 'group', groupId: teamId }], match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'team bulletin' }] }, enabled: true })
check('rules (u3, team-group) created via proxied API', rU3.status === 201 && rTeam.status === 201, `${rU3.status}/${rTeam.status}`)
const rulesList = await (await ctx.request.get(`${APP}/api/v1/admin/rules`)).json()
check('rules list via UI wire has allow rules', Array.isArray(rulesList.items) && rulesList.items.length >= 3, `count=${rulesList.items?.length}`)

// ---- admin/settings: anonymous visibility -> restricted (UI) ----
await page.goto(`${APP}/admin/settings`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)
await page.screenshot({ path: `${SHOTS}/04-admin-settings-before.png` })
// find the anonymous visibility control: try switch/segmented
const settingText = await page.locator('main').innerText()
const restrictedBtn = page.locator('button:has-text("Restricted"), button:has-text("restricted")').first()
if (await restrictedBtn.count()) { await restrictedBtn.click().catch(() => {}) } else {
  // fallback: USwitch near 'anonymous'
  const sw = page.locator('[role="switch"]').first()
  await sw.click().catch(() => {})
}
const saveBtn = page.getByRole('button', { name: /Save|Apply/ }).first()
await saveBtn.click().catch(() => {})
await page.waitForTimeout(1000)
const settingsAfter = await (await ctx.request.get(`${APP}/api/v1/admin/settings`)).json()
check('anonymous visibility restricted via UI', settingsAfter.anonymousVisibility === 'restricted', JSON.stringify(settingsAfter).slice(0, 200))
// retention via UI
const retInput = page.locator('input[type="number"]').first()
await retInput.fill('30')
const saveRet = page.getByRole('button', { name: 'Save retention' })
await saveRet.click().catch(() => {})
await page.waitForTimeout(1000)
const settingsAfter2 = await (await ctx.request.get(`${APP}/api/v1/admin/settings`)).json()
check('retention 30d survives UI save round-trip', JSON.stringify(settingsAfter2).includes('30') || JSON.stringify(settingsAfter2.retention ?? '').includes('2592000'),
  'GET /admin/settings -> ' + JSON.stringify(settingsAfter2).slice(0, 250))
await page.screenshot({ path: `${SHOTS}/05-admin-settings-after.png` })

// ---- /settings: API token via UI ----
await page.goto(`${APP}/settings`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)
const tokenCreateBtn = page.locator('button:has-text("Create token"), button:has-text("New token"), button:has-text("Add token")').first()
let tokenPlaintext = null
page.once('response', async () => {})
const tokRespPromise = page.waitForResponse(r => r.url().includes('/api/v1/auth/tokens') && r.request().method() === 'POST', { timeout: 8000 }).catch(() => null)
if (await tokenCreateBtn.count()) {
  await tokenCreateBtn.click()
  await page.waitForTimeout(400)
  const tdlg = page.locator('[role="dialog"]')
  if (await tdlg.count()) {
    await tdlg.locator('input').first().fill('critic-token')
    const createBtn = tdlg.getByRole('button', { name: /Create|Mint|Generate/ }).first()
    await createBtn.click().catch(() => {})
  }
  const tokResp = await tokRespPromise
  if (tokResp) {
    const tb = await tokResp.json().catch(() => ({}))
    tokenPlaintext = tb.token ?? null
  }
}
check('API token created via /settings UI', !!tokenPlaintext, tokenPlaintext ? tokenPlaintext.slice(0, 10) + '…' : 'no POST /auth/tokens response')
await page.screenshot({ path: `${SHOTS}/06-token-created.png` })

// ---- folders: create/rename/delete via sidebar ----
await page.goto(`${APP}/inbox`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1000)
await page.locator('[aria-label="New folder"]').first().click()
await page.waitForSelector('[role="dialog"]:has-text("New label")')
const fdlg = page.locator('[role="dialog"]', { hasText: 'New label' })
await fdlg.locator('input').first().fill('critic-label')
await fdlg.getByRole('button', { name: 'Create' }).click()
await page.waitForTimeout(800)
let foldersNow = await (await ctx.request.get(`${APP}/api/v1/folders`)).json()
const critFolder = foldersNow.items?.find(f => f.name === 'critic-label')
check('folder created via sidebar UI', !!critFolder, critFolder?.id ?? JSON.stringify(foldersNow).slice(0, 120))
await page.locator('[aria-label="Rename critic-label"]').first().click()
await page.waitForSelector('[role="dialog"] input')
await page.locator('[role="dialog"] input').first().fill('critic-label-2')
await page.locator('[role="dialog"]').getByRole('button', { name: 'Save' }).click()
await page.waitForTimeout(800)
foldersNow = await (await ctx.request.get(`${APP}/api/v1/folders`)).json()
const renamed = foldersNow.items?.find(f => f.name === 'critic-label-2')
check('folder renamed via UI', !!renamed, renamed?.id ?? 'rename not reflected')
await page.locator('[aria-label="Delete critic-label-2"]').first().click()
await page.waitForSelector('[role="dialog"]')
await page.locator('[role="dialog"]').getByRole('button', { name: 'Delete' }).click()
await page.waitForTimeout(800)
foldersNow = await (await ctx.request.get(`${APP}/api/v1/folders`)).json()
check('folder deleted via UI', !foldersNow.items?.some(f => f.name === 'critic-label-2'), `folders=${foldersNow.items?.length}`)
await page.screenshot({ path: `${SHOTS}/07-inbox-sidebar.png` })

// ---- webhook via UI: sink at :18090, bound to admin user, HMAC secret ----
await page.goto(`${APP}/admin/webhooks`, { waitUntil: 'domcontentloaded' })
await page.getByRole('button', { name: 'Add webhook' }).click()
await page.waitForSelector('[role="dialog"]:has-text("Add webhook")')
const wdlg = page.locator('[role="dialog"]', { hasText: 'Add webhook' })
await wdlg.locator('input').first().fill('http://127.0.0.1:18090/hook')
await wdlg.locator('input[type="password"]').fill('critic-wh-secret')
await wdlg.locator('#wh-bound-kind').click()
await page.waitForTimeout(300)
await page.locator('[role="option"]:has-text("User"), button:has-text("User")').first().click().catch(() => {})
await page.waitForTimeout(300)
await wdlg.locator('#wh-bound-target').click()
await page.waitForTimeout(300)
await page.locator(`[role="option"]:has-text("${ADMIN_EMAIL}"), button:has-text("${ADMIN_EMAIL}")`).first().click().catch(() => {})
await page.keyboard.press('Escape')
await wdlg.getByRole('button', { name: 'Create', exact: true }).click()
await page.waitForTimeout(1000)
const whList = await (await ctx.request.get(`${APP}/api/v1/admin/webhooks`)).json()
const wh = whList.items?.find(w => w.url.includes('18090'))
check('webhook created via UI (bound=user, secret)', !!wh && wh.hasSecret === true, JSON.stringify(wh ?? whList).slice(0, 200))
await page.screenshot({ path: `${SHOTS}/08-webhook-created.png` })

writeFileSync(STATE, JSON.stringify({
  u2Id, u3Id, e1Id, teamId, tokenPlaintext, webhookId: wh?.id,
  users: usersBody.items, groups: groupsBody.items,
}, null, 2))
writeFileSync(STATE.replace('state.json', 'wire-setup.json'), JSON.stringify(wire, null, 1))
console.log('\npageerrors:', pageErrors.length, pageErrors.slice(0, 5))
writeFileSync(STATE.replace('state.json', 'setup-pageerrors.json'), JSON.stringify({ pageErrors }, null, 1))
await browser.close()
