// Webhook via UI (kind label is 'Named user') + re-run retention UI save with wire capture.
import { writeFileSync, existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { APP, ADMIN_EMAIL, ADMIN_PW, SHOTS } from './secrets.mjs'
import { pwLogin } from './pw_login.mjs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const STATE = 'C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/state.json'
let state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {}
const wire = []
const results = []
const pageErrors = []
function check(n, ok, ev) { results.push({ n, ok, ev: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 240) : ''}`) }

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
page.setDefaultTimeout(12000)
page.on('pageerror', e => pageErrors.push(String(e).slice(0, 300)))
const respLog = []
page.on('response', async r => {
  if (!r.url().includes('/api/v1/')) return
  const rec = { m: r.request().method(), url: r.url().replace(APP, ''), status: r.status(), reqBody: r.request().postData()?.slice(0, 400), body: (await r.text().catch(() => '')).slice(0, 300) }
  respLog.push(rec)
})

const login = await pwLogin(page, ADMIN_EMAIL, ADMIN_PW)
check('login ok', login.url.includes('/inbox'), JSON.stringify(login))

// retention UI save with wire capture
await page.goto(`${APP}/admin/settings`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)
await page.locator('input[type="number"]').first().fill('30')
await page.getByRole('button', { name: 'Save retention' }).click()
await page.waitForTimeout(1200)
const retReqs = respLog.filter(r => r.url.includes('admin/settings'))
check('retention UI PATCH wire vs backend state', retReqs.some(r => r.status === 200), JSON.stringify(retReqs).slice(0, 500))
const sAfter = await (await ctx.request.get(`${APP}/api/v1/admin/settings`)).json()
check('backend retention still null after UI save (mismatch evidence)', sAfter.retention === null, JSON.stringify(sAfter))
// UI-side PATCH contract (contract shape) works:
const patchContract = await ctx.request.patch(`${APP}/api/v1/admin/settings`, { data: { retention: { ttlSeconds: 2592000 } } })
const sAfter2 = await (await ctx.request.get(`${APP}/api/v1/admin/settings`)).json()
check('contract-shaped retention PATCH persists', JSON.stringify(sAfter2).includes('2592000'), `${patchContract.status()} ${JSON.stringify(sAfter2).slice(0, 200)}`)
await page.screenshot({ path: `${SHOTS}/09-settings-retention-mismatch.png` })

// webhook via UI
await page.goto(`${APP}/admin/webhooks`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)
await page.getByRole('button', { name: 'Add webhook' }).click()
await page.waitForSelector('[role="dialog"]:has-text("Add webhook")')
const wdlg = page.locator('[role="dialog"]', { hasText: 'Add webhook' })
await wdlg.locator('input').first().fill('http://127.0.0.1:18090/hook')
await wdlg.locator('input[type="password"]').fill('critic-wh-secret')
await wdlg.locator('#wh-bound-kind').click()
await page.waitForTimeout(400)
await page.locator('[role="option"]:has-text("Named user")').first().click()
await page.waitForTimeout(500)
await wdlg.locator('#wh-bound-target').click()
await page.waitForTimeout(500)
await page.locator(`[role="option"]:has-text("${ADMIN_EMAIL}")`).first().click()
await page.waitForTimeout(400)
await wdlg.getByRole('button', { name: 'Create', exact: true }).click()
await page.waitForTimeout(1500)
const whList = await (await ctx.request.get(`${APP}/api/v1/admin/webhooks`)).json()
const wh = whList.items?.find(w => w.url.includes('18090'))
check('webhook created via UI (Named user + secret)', !!wh && wh.hasSecret === true && wh.boundTarget?.kind === 'user',
  JSON.stringify(wh ?? whList).slice(0, 300))
await page.screenshot({ path: `${SHOTS}/12-webhook-created.png` })

writeFileSync(STATE, JSON.stringify({ ...state, webhookId: wh?.id }, null, 2))
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-setup3.json', JSON.stringify(respLog, null, 1))
console.log('pageerrors:', pageErrors.length, pageErrors.slice(0, 4))
await browser.close()
