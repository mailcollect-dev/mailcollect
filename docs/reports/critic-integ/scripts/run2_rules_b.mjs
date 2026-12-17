// H2 final battery: rules page renders, unmatched alert, UI create (target u2 +
// condition), fires on seed, toggle, UI delete.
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
await page.waitForTimeout(2000)
const mainTxt = await page.locator('main').innerText()
check('H2a: rules page renders rule rows (conditions + targets + unmatched alert)', /u2-only/.test(mainTxt) && /match no rule/.test(mainTxt), mainTxt.slice(0, 260).replace(/\n/g, ' | '))
await page.screenshot({ path: `${SHOTS}/52-rules-page-ok.png` })
const un = await ctx.request.get(`${APP}/api/v1/admin/rules/unmatched`)
check('H2b: unmatched wire {count,shown}', un.status() === 200 && 'count' in (await un.json()), JSON.stringify(await un.json()))
// cleanup leftover junk rule from earlier blind attempt (cond value 'run2-ui-rule')
const rl0 = await (await ctx.request.get(`${APP}/api/v1/admin/rules`)).json()
const junk = (rl0.items ?? []).find(r => r.match?.conditions?.[0]?.value === 'run2-ui-rule')
if (junk) await ctx.request.delete(`${APP}/api/v1/admin/rules/${junk.id}`)
// create via UI: allow / target user u2 / subject contains 'ui fired v2'
await page.getByRole('button', { name: /new rule/i }).first().click()
await page.waitForTimeout(900)
const dlg = page.locator('[role="dialog"]').last()
await dlg.locator('button[aria-label="Show popup"]').first().click(); await page.waitForTimeout(500)
await page.locator('[role="option"]:has-text("User")').last().click(); await page.waitForTimeout(500)
await dlg.locator('button[aria-label="Show popup"]').nth(1).click(); await page.waitForTimeout(500)
await page.locator('[role="option"]:has-text("u2@mc.test")').last().click(); await page.waitForTimeout(500)
// condition builder: value text input inside the dialog
const valInput = dlg.locator('input[type="text"], input:not([type])').last()
await valInput.fill('ui fired v2')
await dlg.locator('button[aria-label="Show popup"]').nth(2).click(); await page.waitForTimeout(450)
await page.locator('[role="option"]:has-text("Subject")').last().click(); await page.waitForTimeout(450)
// enabled switch default on; Save
await dlg.getByRole('button', { name: /save rule/i }).first().click()
await page.waitForTimeout(1800)
const rl1 = await (await ctx.request.get(`${APP}/api/v1/admin/rules`)).json()
const made = (rl1.items ?? []).find(r => r.match?.conditions?.some(c => c.value === 'ui fired v2'))
check('H2c: UI-created rule on backend (allow user u2, subject contains)', !!made && made.kind === 'allow' && made.targets?.[0]?.kind === 'user', JSON.stringify(made).slice(0, 240))
// seed mail that only this rule unlocks for u2
await sendMail(['To: box@mailcollect.test', 'Subject: ui fired v2 mail', 'Message-ID: <r2-ui2@seed.test>', 'Date: Mon, 14 Dec 2026 15:10:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'ui rule mail body'])
await page.waitForTimeout(2000)
const u2l = await fetch(`${APP}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'u2@mc.test', password: USER_PW }) })
const u2ck = u2l.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
const u2m = await (await fetch(`${APP}/api/v1/messages?limit=50`, { headers: { cookie: u2ck } })).json()
check('H2e: UI-created rule made the new mail visible to u2', (u2m.items ?? []).some(m => m.subject === 'ui fired v2 mail'), (u2m.items ?? []).map(m => m.subject).join(' | '))
// toggle disabled via UI switch -> mail loses visibility (query-time semantics)
const rowCard = page.locator('.space-y-3 >> div:has-text("ui fired v2")').first()
await rowCard.locator('[aria-label="Toggle rule"]').first().click()
await page.waitForTimeout(1500)
const u2m2j = await (await fetch(`${APP}/api/v1/messages?limit=50`, { headers: { cookie: u2ck } })).json()
check('H2f: UI toggle off removes u2 visibility (recompute at query time)', !(u2m2j.items ?? []).some(m => m.subject === 'ui fired v2 mail'), (u2m2j.items ?? []).map(m => m.subject).join(' | '))
// delete via UI
await rowCard.locator('[aria-label="Delete rule"]').first().click()
await page.waitForTimeout(700)
await page.locator('[role="dialog"] button:has-text("Delete")').last().click()
await page.waitForTimeout(1500)
const rl2 = await (await ctx.request.get(`${APP}/api/v1/admin/rules`)).json()
check('H2g: UI delete removed rule', !(rl2.items ?? []).some(r => r.match?.conditions?.some(c => c.value === 'ui fired v2')), (rl2.items ?? []).map(r => r.id).join(','))
await page.screenshot({ path: `${SHOTS}/55-rules-after-crud.png` })
console.log('pageerrors:', pageErrors.length, JSON.stringify(pageErrors.slice(0, 5)))
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-rules-run2.json', JSON.stringify({ results, pageErrors }, null, 1))
await browser.close()
