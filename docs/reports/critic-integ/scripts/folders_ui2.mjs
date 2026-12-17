// Folder rename+delete retry with correct affordances (hover action buttons).
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { APP, ADMIN_EMAIL, ADMIN_PW, SHOTS } from './secrets.mjs'
import { pwLogin } from './pw_login.mjs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const results = []
const pageErrors = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 200) : ''}`) }
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
page.setDefaultTimeout(15000)
page.on('pageerror', e => pageErrors.push(String(e).slice(0, 200)))
await pwLogin(page, ADMIN_EMAIL, ADMIN_PW)
await page.waitForTimeout(2200)
const side = page.locator('aside').first()
const row = side.locator('div:has-text("Critic Folder")').last()
await row.hover()
await page.waitForTimeout(500)
const btns = await side.locator('button[aria-label]').evaluateAll(bs => bs.map(b => b.getAttribute('aria-label')))
check('sidebar folder action buttons visible on hover', btns.some(b => /Delete/i.test(b || '')), JSON.stringify(btns).slice(0, 200))
// rename via pencil (aria-label likely 'Rename ...')
const ren = side.locator('button[aria-label*="Rename" i], button[aria-label*="Edit" i]').first()
if (await ren.count()) {
  await ren.click()
  await page.waitForTimeout(500)
  await page.locator('[role="dialog"] input, input[type="text"]').last().fill('Critic Folder Renamed')
  await page.locator('[role="dialog"] button:has-text("Save"), [role="dialog"] button:has-text("Rename")').first().click().catch(() => page.keyboard.press('Enter'))
  await page.waitForTimeout(1200)
  const f1 = await (await ctx.request.get(`${APP}/api/v1/folders`)).json()
  check('folder rename persists on backend', (f1.items ?? f1).some(f => f.name === 'Critic Folder Renamed'), JSON.stringify((f1.items ?? f1).map(f => f.name)))
} else check('folder rename control exists', false, 'no rename button')
await page.screenshot({ path: `${SHOTS}/45-folder-renamed.png` })
// delete
await row.hover()
await page.waitForTimeout(400)
const del = side.locator('button[aria-label*="Delete" i]').first()
await del.click()
await page.waitForTimeout(600)
await page.locator('[role="dialog"] button:has-text("Delete")').last().click()
await page.waitForTimeout(1300)
const f2 = await (await ctx.request.get(`${APP}/api/v1/folders`)).json()
check('folder delete persists on backend', !(f2.items ?? f2).some(f => /Critic Folder/.test(f.name)), JSON.stringify((f2.items ?? f2).map(f => f.name)))
// M9 move via wire (no UI affordance anywhere; PATCH move works)
const ml = await (await ctx.request.get(`${APP}/api/v1/messages?limit=50`)).json()
const m9 = (ml.items ?? []).find(m => m.subject === 'folder roundtrip probe')
const f3 = (f2.items ?? []).find(f => f.name === 'Archive')
const mv = await ctx.request.patch(`${APP}/api/v1/messages/${m9.id}`, { data: { folderIds: [f3.id] } }).catch(() => null)
let mvOk = mv && mv.status() === 200
if (!mvOk) {
  const mv2 = await ctx.request.post(`${APP}/api/v1/messages/${m9.id}/move`, { data: { folder: 'Archive' } })
  mvOk = mv2.status() === 200
  check('message move via wire (backend route) works; NOTE: no move UI exists in app (mock parity)', mvOk, mv2.status() + ' ' + (await mv2.text()).slice(0, 120))
} else check('message move via wire works; NOTE: no move UI in app (mock parity)', true, mv.status())
console.log('pageerrors:', pageErrors.length, JSON.stringify(pageErrors.slice(0, 4)))
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-folders2.json', JSON.stringify({ results, pageErrors }, null, 1))
await browser.close()
