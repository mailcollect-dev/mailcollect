// Re-check L2 robustly: quick-fill buttons VISIBLE in mock, HIDDEN in proxy.
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const results = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 200) : ''}`) }
const browser = await chromium.launch()
for (const [base, mode, expect] of [['http://127.0.0.1:3117', 'mock', true], ['http://127.0.0.1:3118', 'proxy', false]]) {
  const page = await (await browser.newContext()).newPage()
  await page.goto(`${base}/login`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => !!window.useNuxtApp || !!window.__NUXT__).catch(() => {})
  await page.waitForTimeout(600)
  const n = await page.getByRole('button', { name: /Admin|Alice|Bob/ }).count()
  const hint = await page.locator('text=/quick-fill/i').count()
  check(`L2-r2 ${mode}: quick-fill buttons ${expect ? 'VISIBLE' : 'HIDDEN'} (${n} demo buttons)`, (n > 0) === expect, `buttons=${n} quick-fill-hint=${hint}`)
  await page.screenshot({ path: `C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/shots/64-login-${mode}.png` })
  await page.close()
}
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-quickfill-run2.json', JSON.stringify(results, null, 1))
await browser.close()
