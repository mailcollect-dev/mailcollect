// Focused re-runs: L1b toast text; M3s shared-bucket (status() fix).
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { APP, USER_PW, SHOTS } from './secrets.mjs'
import { pwLogin } from './pw_login.mjs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const results = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 220) : ''}`) }
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
page.setDefaultTimeout(15000)
await pwLogin(page, 'u2@mc.test', USER_PW)
await page.goto(`${APP}/settings`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1500)
const btn = page.getByRole('button', { name: /run on existing/i }).first()
check('button present', (await btn.count()) > 0, btn.count())
await btn.click()
await page.waitForTimeout(900)
const t1 = await page.locator('body').innerText()
const line1 = t1.split('\n').filter(l => /filter|ran|applied/i.test(l)).join(' | ')
check("L1b-r2: toast 'Filters ran on N' with real number", /Filters ran on \d+/.test(t1) && !t1.toLowerCase().includes('undefined'), line1.slice(0, 220))
await page.screenshot({ path: `${SHOTS}/62-filters-toast-run2.png` })
await browser.close()
// M3s via node fetch (no Playwright status() trap): wait out prior window first
await new Promise(r => setTimeout(r, 62000))
let got429 = -1
const codes = []
for (let i = 0; i < 24; i++) {
  const r = await fetch(`${APP}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.77.${i}.${i + 40}` }, body: JSON.stringify({ email: 'nosuch@mc.test', password: 'wrongpw-123456' }) })
  codes.push(r.status)
  if (r.status === 429) { got429 = i + 1; const b = await r.text(); check('M3s-r2: rotating XFF still SHARES bucket without MC_TRUST_PROXY (429 ~21)', got429 >= 19 && got429 <= 22, `first 429 at ${got429}: ${b.slice(0, 90)} retry-after=${r.headers.get('retry-after')}`); break }
}
if (got429 < 0) check('M3s-r2: 429 within 24 on shared bucket', false, 'codes=' + codes.join(','))
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-misc2-run2.json', JSON.stringify(results, null, 1))
