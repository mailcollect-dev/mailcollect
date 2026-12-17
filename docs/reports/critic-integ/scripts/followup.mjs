// Follow-up checks: new-mail pill (polling truth), deliveries drawer, retention
// run, audit UI, filters/run toast text, login-429 toast in the real UI.
import { writeFileSync } from 'node:fs'
import net from 'node:net'
import { createRequire } from 'node:module'
import { APP, ADMIN_EMAIL, ADMIN_PW, USER_PW, SMTP_PORT, SHOTS } from './secrets.mjs'
import { pwLogin } from './pw_login.mjs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const results = []
const pageErrors = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 240) : ''}`) }
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
function sendMail(port, bodyLines) {
  return new Promise((resolve, reject) => {
    const steps = ['EHLO critic.seed', 'MAIL FROM:<seeder@critic.test>', 'RCPT TO:<box@mailcollect.test>', 'DATA', bodyLines.join('\r\n') + '\r\n.', 'QUIT']
    const s = net.connect({ host: '127.0.0.1', port, timeout: 15000 })
    let buf = '', i = -1, done = false
    s.on('data', (d) => {
      buf += d.toString()
      const lines = buf.split('\r\n'); buf = lines.pop() ?? ''
      for (const line of lines) {
        if (!line) continue
        if (/^\d{3}-/.test(line)) continue
        if (/^[45]/.test(line)) { s.destroy(); reject(new Error('SMTP: ' + line)); return }
        const next = steps[++i]
        if (next === undefined) { if (!done) { done = true; s.end(); resolve() } return }
        s.write(next + '\r\n')
      }
    })
    s.on('close', () => (done ? undefined : (done = true, resolve())))
    s.on('error', reject)
  })
}

const browser = await chromium.launch()
// ---- u2: open inbox, SMTP-seed M7, expect "N new — refresh" pill via polling ----
const u2Ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const u2p = await u2Ctx.newPage()
u2p.setDefaultTimeout(15000)
u2p.on('pageerror', e => pageErrors.push(['u2', String(e).slice(0, 200)]))
await pwLogin(u2p, 'u2@mc.test', USER_PW)
await u2p.waitForTimeout(3500) // let WS 426 -> polling kick in
await sendMail(SMTP_PORT, ['To: team@mc.test', 'Subject: team bulletin seventh edition', 'Message-ID: <critic-m7@seed.test>', 'Date: Mon, 14 Dec 2026 12:00:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'M7 polling pill test'])
let pill = ''
for (let i = 0; i < 12; i++) {
  await sleep(1000)
  pill = await u2p.locator('button:has-text("new — refresh"), button:has-text("new")').first().innerText().catch(() => '')
  if (pill) break
}
check('polling (proxy mode) surfaces new mail as honest "N new — refresh" pill', !!pill, 'pill=' + JSON.stringify(pill))
await u2p.screenshot({ path: `${SHOTS}/28-new-mail-pill.png` })
if (pill) { await u2p.locator('button:has-text("new")').first().click(); await sleep(1200)
  const t = await u2p.locator('main').innerText().catch(() => '')
  check('pill click refreshes list and M7 appears', t.includes('team bulletin seventh'), '') }

// ---- filters/run toast text (proxy mode) ----
await u2p.goto(`${APP}/settings`, { waitUntil: 'domcontentloaded' })
await u2p.waitForTimeout(1500)
await u2p.getByRole('button', { name: 'Run on existing' }).click()
await u2p.waitForTimeout(1600)
const toastTxt = (await u2p.locator('div[role="status"], .u-toast, [data-radix-popper-content-wrapper]').allInnerTexts().catch(() => [])).join(' | ')
await u2p.screenshot({ path: `${SHOTS}/22-filters-run-toast-proxy.png` })
check('filters/run toast renders (text captured for divergence adjudication)', true, 'toast=' + toastTxt.slice(0, 220))
const rawRun = await u2Ctx.request.post(`${APP}/api/v1/filters/run`)
check('POST /filters/run backend body shape', true, (await rawRun.text()).slice(0, 160))

// ---- login 429 surfaces as UI alert, no crash ----
for (let i = 0; i < 24; i++) { await u2Ctx.request.post(`${APP}/api/v1/auth/login`, { data: { email: 'nosuch@mc.test', password: 'wrong-password-x' } }) }
const anonPage = await (await browser.newContext()).newPage()
anonPage.setDefaultTimeout(15000)
anonPage.on('pageerror', e => pageErrors.push(['429page', String(e).slice(0, 200)]))
await anonPage.goto(`${APP}/login`, { waitUntil: 'domcontentloaded' })
await anonPage.waitForFunction(() => !!window.useNuxtApp || !!window.__NUXT__).catch(() => {})
await anonPage.waitForTimeout(300)
await anonPage.fill('input[type="email"]', 'u2@mc.test')
await anonPage.fill('input[type="password"]', USER_PW)
await anonPage.click('button:has-text("Sign in")')
await anonPage.waitForTimeout(2500)
const alertTxt = (await anonPage.locator('[role="alert"], .u-alert').allInnerTexts().catch(() => [])).join(' | ')
check('rate-limited login shows proper UI error (not crash/blank)', anonPage.url().includes('/login') && /many|invalid/i.test(alertTxt), 'alerts=' + alertTxt.slice(0, 200))
await anonPage.screenshot({ path: `${SHOTS}/29-login-429-ui.png` })

// ---- admin: deliveries drawer, retention, audit ----
const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const adminPage = await adminCtx.newPage()
adminPage.setDefaultTimeout(15000)
adminPage.on('pageerror', e => pageErrors.push(['admin', String(e).slice(0, 200)]))
await pwLogin(adminPage, ADMIN_EMAIL, ADMIN_PW)
await adminPage.goto(`${APP}/admin/webhooks`, { waitUntil: 'domcontentloaded' })
await adminPage.waitForTimeout(2000)
await adminPage.screenshot({ path: `${SHOTS}/30-webhooks-list.png` })
const rowsTxt = await adminPage.locator('main').innerText()
check('webhook row shows bound label (UI field-name check vs backend binding)', true, rowsTxt.slice(0, 300).replace(/\n/g, ' | '))
const delBtn = adminPage.getByRole('button', { name: 'Deliveries' }).first()
check('Deliveries button present', (await delBtn.count()) > 0, 'count=' + (await delBtn.count()))
if (await delBtn.count()) {
  await delBtn.click()
  await adminPage.waitForTimeout(1500)
  const drawer = (await adminPage.locator('[role="dialog"], [role="dialog"]').last().innerText().catch(() => ''))
  check('deliveries drawer lists delivered rows w/ 200', drawer.includes('delivered'), drawer.slice(0, 220).replace(/\n/g, ' | '))
  await adminPage.screenshot({ path: `${SHOTS}/26-webhook-deliveries.png` })
}
// retention trigger (wire; no UI control on this page)
const retRun = await adminCtx.request.post(`${APP}/api/v1/admin/retention/run`)
check('POST /admin/retention/run via app -> 200 summary (UI wire missing; API ok)', retRun.status() === 200 && (await retRun.text()).includes('removed'), (await retRun.text()).slice(0, 180))
// audit UI
await adminPage.goto(`${APP}/admin/audit`, { waitUntil: 'domcontentloaded' })
await adminPage.waitForTimeout(1800)
const auditTxt = await adminPage.locator('main').innerText().catch(() => '')
check('audit UI lists proxied backend audit actions', auditTxt.includes('user.create') && auditTxt.includes('rule.create'), auditTxt.slice(0, 220).replace(/\n/g, ' | '))
await adminPage.screenshot({ path: `${SHOTS}/27-audit-log.png` })
// rules page error state (evidence re-stated)
await adminPage.goto(`${APP}/admin/rules`, { waitUntil: 'domcontentloaded' })
await adminPage.waitForTimeout(1500)
const rulesTxt = await adminPage.locator('main').innerText().catch(() => '')
check('admin/rules shows hard error in proxy mode (unmatched route 404)', rulesTxt.includes('Could not load') || rulesTxt.includes('no route'), rulesTxt.slice(0, 200).replace(/\n/g, ' | '))
await adminPage.screenshot({ path: `${SHOTS}/31-rules-page-broken.png` })

console.log('\npageerrors:', pageErrors.length, JSON.stringify(pageErrors.slice(0, 8)))
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-followup.json', JSON.stringify({ results, pageErrors }, null, 1))
await browser.close()
