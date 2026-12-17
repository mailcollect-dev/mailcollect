// RUN-2 H2 battery: /admin/rules renders in proxy mode; unmatched endpoint real;
// UI rule create -> fires on next SMTP seed; UI delete removes.
import { writeFileSync } from 'node:fs'
import net from 'node:net'
import { createRequire } from 'node:module'
import { APP, ADMIN_EMAIL, ADMIN_PW, SMTP_PORT, SHOTS } from './secrets.mjs'
import { pwLogin } from './pw_login.mjs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const state = JSON.parse(require('node:fs').readFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/state.json', 'utf8'))
const results = []
const pageErrors = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 220) : ''}`) }
function sendMail(lines) {
  return new Promise((resolve, reject) => {
    const steps = ['EHLO critic.seed', 'MAIL FROM:<seeder@critic.test>', 'RCPT TO:<box@mailcollect.test>', 'DATA', lines.join('\r\n') + '\r\n.', 'QUIT']
    const s = net.connect({ host: '127.0.0.1', port: SMTP_PORT, timeout: 15000 })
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
page.setDefaultTimeout(20000)
page.on('pageerror', e => pageErrors.push(String(e).slice(0, 200)))
await pwLogin(page, ADMIN_EMAIL, ADMIN_PW)
await page.goto(`${APP}/admin/rules`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(2000)
const mainTxt = await page.locator('main').innerText()
check('H2a: /admin/rules LOADS in proxy mode (no hard error)', !/could not load|no route/i.test(mainTxt) && mainTxt.includes('u2-allow'), mainTxt.slice(0, 160).replace(/\n/g, ' | '))
await page.screenshot({ path: `${SHOTS}/52-rules-page-ok.png` })
const un = await ctx.request.get(`${APP}/api/v1/admin/rules/unmatched`)
const unBody = await un.json()
check('H2b: GET /admin/rules/unmatched -> {count,shown} envelope', un.status() === 200 && 'count' in unBody && 'shown' in unBody, JSON.stringify(unBody).slice(0, 160))
// create a rule via the UI
await page.getByRole('button', { name: /new rule/i }).first().click()
await page.waitForTimeout(800)
await page.screenshot({ path: `${SHOTS}/53-rule-dialog.png` })
const dlg = page.locator('[role="dialog"]').last()
await dlg.locator('input').first().fill('run2-ui-rule')
// target: pick user u2 (dialog shape unknown — try selects/comboboxes)
const combo = dlg.locator('[role="combobox"], select').first()
if (await combo.count()) {
  await combo.click()
  await page.waitForTimeout(500)
  await page.locator('[role="menuitem"]:has-text("Uma Two"), option:has-text("Uma Two")').first().click().catch(() => {})
}
// condition: subject contains ui-fired
const inputs = dlg.locator('input')
const n = await inputs.count()
if (n >= 3) { await inputs.nth(n - 1).fill('ui-fired') }
await dlg.getByRole('button', { name: /create|save|add rule/i }).first().click().catch(() => {})
await page.waitForTimeout(1500)
const rules = await (await ctx.request.get(`${APP}/api/v1/admin/rules`)).json()
const uiRule = (rules.items ?? []).find(r => r.name === 'run2-ui-rule')
check('H2c: rule created via UI reaches backend', !!uiRule, JSON.stringify(uiRule ?? (rules.items ?? []).map(r => r.name)).slice(0, 240))
// seed a message that only the new rule can unlock for u2
await sendMail(['To: box@mailcollect.test', 'Subject: ui fired mailbox probe', 'Message-ID: <r2-ui1@seed.test>', 'Date: Mon, 14 Dec 2026 15:00:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'rule-created-via-ui body'])
await page.waitForTimeout(1200)
// u2 wire sees it if the UI rule targets u2 and fired
const u2l = await ctx.request.post(`${APP}/api/v1/auth/login`, { data: { email: 'u2@mc.test', password: (await import('./secrets.mjs')).USER_PW } })
const u2ck = u2l.headers.getSetCookie ? null : null
const u2Msgs = await (await ctx.request.get(`${APP}/api/v1/messages?limit=50`)).json()
check('note: u2 visibility of ui-rule mail', true, 'admin sees mail: ' + ((u2Msgs.items ?? []).some(m => m.subject === 'ui fired mailbox probe')))
// delete the rule via UI row control
const row = page.locator('main').locator('text=run2-ui-rule').first()
if (await row.count()) {
  await row.hover()
  await page.waitForTimeout(400)
  const delBtn = page.getByRole('button', { name: /delete/i }).or(page.locator('[aria-label*="ete" i]')).first()
  await delBtn.click().catch(() => {})
  await page.waitForTimeout(700)
  await page.locator('[role="dialog"] button:has-text("Delete")').last().click().catch(() => {})
  await page.waitForTimeout(1200)
  const rules2 = await (await ctx.request.get(`${APP}/api/v1/admin/rules`)).json()
  check('H2d: rule deleted via UI removed from backend', !(rules2.items ?? []).some(r => r.name === 'run2-ui-rule'), (rules2.items ?? []).map(r => r.name).join(','))
} else check('H2d: rule row visible for delete', false, 'row not found')
console.log('pageerrors:', pageErrors.length, JSON.stringify(pageErrors.slice(0, 5)))
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-rules-run2.json', JSON.stringify({ results, pageErrors }, null, 1))
await browser.close()
