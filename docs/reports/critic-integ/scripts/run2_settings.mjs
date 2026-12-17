// RUN-2 H1 battery: settings UI persistence (contract shape) + strict 422.
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { APP, ADMIN_EMAIL, ADMIN_PW, SHOTS } from './secrets.mjs'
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
await pwLogin(page, ADMIN_EMAIL, ADMIN_PW)
await page.goto(`${APP}/admin/settings`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1800)
await page.screenshot({ path: `${SHOTS}/50-settings-before.png` })
// retention: type 30 days, save
const daysInput = page.locator('input[type="number"], input[inputmode="numeric"]').first()
check('retention days input present', (await daysInput.count()) > 0)
await daysInput.fill('30')
await page.getByRole('button', { name: /save/i }).first().click()
await page.waitForTimeout(1800)
const st1 = await (await ctx.request.get(`${APP}/api/v1/admin/settings`)).json()
check('H1a: UI retention save PERSISTS (ttlSeconds=2592000)', st1.retention?.ttlSeconds === 2592000, JSON.stringify(st1))
await page.screenshot({ path: `${SHOTS}/51-settings-retention-saved.png` })
// anonymous toggle: UI switch flips anonymousVisibility both ways
const sw = page.locator('[role="switch"]').first()
await sw.click()
await page.waitForTimeout(1500)
const st2 = await (await ctx.request.get(`${APP}/api/v1/admin/settings`)).json()
check('H1b: anonymous toggle PERSISTS (allow_all after toggle)', st2.anonymousVisibility === 'allow_all', JSON.stringify(st2))
await sw.click()
await page.waitForTimeout(1500)
const st3 = await (await ctx.request.get(`${APP}/api/v1/admin/settings`)).json()
check('H1c: toggle back persists (restricted)', st3.anonymousVisibility === 'restricted', st3.anonymousVisibility)
// strict schema: legacy flat field -> 422 VALIDATION
const flat = await ctx.request.patch(`${APP}/api/v1/admin/settings`, { data: { retentionDays: 30 } })
const flatBody = await flat.text()
check('legacy flat {retentionDays} PATCH -> 422 VALIDATION (strictObject)', flat.status() === 422 && flatBody.includes('VALIDATION'), `${flat.status()} ${flatBody.slice(0, 180)}`)
const bogus = await ctx.request.patch(`${APP}/api/v1/admin/settings`, { data: { anonymousVisibility: 'restricted', evilField: 1 } })
check('unknown extra key also 422 (silent no-op class killed)', bogus.status() === 422, bogus.status())
// no mock-only buttons in proxy mode on this page
const bodyTxt = await page.locator('body').innerText()
check('L2: no Dev/Simulate affordance on /admin/settings in proxy mode', !/simulate|dev-only|reset demo/i.test(bodyTxt), bodyTxt.split('\n').filter(l => /simulate|dev/i.test(l)).slice(0, 3).join('|'))
console.log('pageerrors:', pageErrors.length, JSON.stringify(pageErrors.slice(0, 5)))
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-settings-run2.json', JSON.stringify({ results, pageErrors }, null, 1))
await browser.close()
