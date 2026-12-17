// Folder CRUD via real UI vs backend: create (sidebar), seed M9, move via UI menu,
// rename via sidebar?, delete. Verifies proxied folder endpoints + folderCounts.
import { writeFileSync } from 'node:fs'
import net from 'node:net'
import { createRequire } from 'node:module'
import { APP, ADMIN_EMAIL, ADMIN_PW, SMTP_PORT, SHOTS } from './secrets.mjs'
import { pwLogin } from './pw_login.mjs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const results = []
const pageErrors = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 220) : ''}`) }
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
function sendMail(port, lines) {
  return new Promise((resolve, reject) => {
    const steps = ['EHLO critic.seed', 'MAIL FROM:<seeder@critic.test>', 'RCPT TO:<box@mailcollect.test>', 'DATA', lines.join('\r\n') + '\r\n.', 'QUIT']
    const s = net.connect({ host: '127.0.0.1', port, timeout: 15000 })
    let buf = '', i = -1, done = false
    s.on('data', (d) => {
      buf += d.toString()
      const ls = buf.split('\r\n'); buf = ls.pop() ?? ''
      for (const l of ls) {
        if (!l || /^\d{3}-/.test(l)) continue
        if (/^[45]/.test(l)) { s.destroy(); reject(new Error('SMTP: ' + l)); return }
        const nx = steps[++i]
        if (nx === undefined) { if (!done) { done = true; s.end(); resolve() } return }
        s.write(nx + '\r\n')
      }
    })
    s.on('close', () => (done ? undefined : (done = true, resolve())))
    s.on('error', reject)
  })
}
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
page.setDefaultTimeout(15000)
page.on('pageerror', e => pageErrors.push(String(e).slice(0, 200)))
const wire = []
page.on('response', async r => { if (r.url().includes('/api/v1/folders') || r.url().includes('/api/v1/messages') && r.request().method() !== 'GET') wire.push([r.request().method(), r.url().replace(APP, ''), r.status, (await r.text().catch(() => '')).slice(0, 120)]) })
await pwLogin(page, ADMIN_EMAIL, ADMIN_PW)
await page.waitForTimeout(2500)
// create folder via sidebar
const newBtn = page.getByRole('button', { name: /new folder/i }).first()
check('sidebar New folder control exists', (await newBtn.count()) > 0, 'count=' + (await newBtn.count()))
await newBtn.click()
await page.waitForTimeout(600)
await page.fill('input[placeholder*="older" i], input[name*="folder" i]', 'Critic Folder').catch(async () => {
  const dlg = page.locator('[role="dialog"] input').first()
  await dlg.fill('Critic Folder')
})
await page.getByRole('button', { name: /^(Create|Add|Save)$/ }).first().click().catch(() => page.keyboard.press('Enter'))
await page.waitForTimeout(1500)
const folders = await (await ctx.request.get(`${APP}/api/v1/folders`)).json()
const cf = (folders.items ?? folders).find?.(f => f.name === 'Critic Folder')
check('folder created via UI exists on backend', !!cf, JSON.stringify(folders).slice(0, 200))
await page.screenshot({ path: `${SHOTS}/43-folder-created.png` })
// seed M9 and move it into the folder via UI context menu
await sendMail(SMTP_PORT, ['To: e1@mc.test', 'Subject: folder roundtrip probe', 'Message-ID: <critic-m9@seed.test>', 'Date: Mon, 14 Dec 2026 14:00:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'M9 folder probe body'])
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(2200)
const row = page.locator('text=folder roundtrip probe').first()
check('M9 visible in admin inbox', (await row.count()) > 0)
// move: right-click / hover menu
await row.click({ button: 'right' }).catch(async () => { await row.hover(); await page.locator('button[aria-label*="more" i], button[aria-haspopup]').last().click().catch(() => {}) })
await page.waitForTimeout(800)
const moveItem = page.locator('[role="menuitem"]:has-text("Move"), [role="menu"]:has-text("Move to")').first()
if (await moveItem.count()) {
  await moveItem.click()
  await page.waitForTimeout(700)
  await page.locator('[role="menuitem"]:has-text("Critic Folder"), button:has-text("Critic Folder")').first().click().catch(async () => { await page.getByText('Critic Folder').last().click() })
  await page.waitForTimeout(1200)
  const ml = await (await ctx.request.get(`${APP}/api/v1/messages?limit=50`)).json()
  const m9 = (ml.items ?? []).find(m => m.subject === 'folder roundtrip probe')
  check('M9 moved into Critic Folder via UI menu', !!m9 && (m9.folderIds ?? []).includes(cf.id), JSON.stringify(m9?.folderIds) + ' wire=' + JSON.stringify(wire.slice(-3)).slice(0, 240))
} else {
  check('move-to-folder UI affordance exists', false, 'no Move menu item found')
}
await page.screenshot({ path: `${SHOTS}/44-folder-moved.png` })
// counts endpoint after move
const counts = await (await ctx.request.get(`${APP}/api/v1/folders/counts`)).json()
check('folders/counts includes new folder', JSON.stringify(counts).includes(cf.id), JSON.stringify(counts).slice(0, 220))
// delete folder via sidebar context (hover)
const side = page.locator('aside').first()
const cfRow = side.locator('text=Critic Folder').first()
if (await cfRow.count()) {
  await cfRow.hover()
  await page.waitForTimeout(400)
  await cfRow.click({ button: 'right' }).catch(() => {})
  await page.waitForTimeout(700)
  await page.locator('[role="menuitem"]:has-text("Delete")').first().click().catch(() => {})
  await page.waitForTimeout(600)
  await page.locator('button:has-text("Delete")').last().click().catch(() => {})
  await page.waitForTimeout(1200)
  const f2 = await (await ctx.request.get(`${APP}/api/v1/folders`)).json()
  const gone = !(f2.items ?? f2).some?.(f => f.name === 'Critic Folder')
  check('folder deleted via UI (or remains documented)', gone, JSON.stringify(f2).slice(0, 180))
}
console.log('folder wires:', JSON.stringify(wire).slice(0, 400))
console.log('pageerrors:', pageErrors.length, JSON.stringify(pageErrors.slice(0, 5)))
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-folders.json', JSON.stringify({ results, pageErrors, wire }, null, 1))
await browser.close()
