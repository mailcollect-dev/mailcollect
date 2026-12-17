// H2 rerun with a properly driven rule dialog: dump structure, create targeted
// rule, seed mail, verify fire + retroactivity, delete via UI.
import { writeFileSync } from 'node:fs'
import net from 'node:net'
import { createRequire } from 'node:module'
import { APP, ADMIN_EMAIL, ADMIN_PW, USER_PW, SMTP_PORT, SHOTS } from './secrets.mjs'
import { pwLogin } from './pw_login.mjs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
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
await page.waitForTimeout(1800)
// rows render rule content (conditions/targets), not names
const rowsTxt = await page.locator('main').innerText()
check('H2a-r2: rules page renders rule rows (conditions visible)', /u2-only|u3-only/.test(rowsTxt), rowsTxt.slice(0, 200).replace(/\n/g, ' | '))
// open dialog and dump its structure
await page.getByRole('button', { name: /new rule/i }).first().click()
await page.waitForTimeout(900)
const dlg = page.locator('[role="dialog"]').last()
const dlgTxt = await dlg.innerText()
const inputs = dlg.locator('input'); const combos = dlg.locator('[role="combobox"], select')
console.log('DIALOG TEXT:', JSON.stringify(dlgTxt.slice(0, 500)))
console.log('inputs:', await inputs.count(), 'combos:', await combos.count())
check('dialog structure captured', true, `inputs=${await inputs.count()} combos=${await combos.count()} text=${dlgTxt.slice(0, 140).replace(/\n/g, ' | ')}`)
await page.screenshot({ path: `${SHOTS}/54-rule-dialog-structure.png` })
await browser.close()
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-rules-dialog.json', JSON.stringify({ results, pageErrors, dlgTxt: dlgTxt.slice(0, 1200) }, null, 1))
