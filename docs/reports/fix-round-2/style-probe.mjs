// Style probe (adapted from critic-app/style-probe.mjs): is Tailwind/Nuxt UI CSS applied?
const target = process.argv[2] ?? 'http://localhost:3102/inbox'
const out = process.argv[3] ?? 'C:/Users/mauro/projects/mailcollect/docs/reports/fix-round-2/style-probe.png'
import { chromium } from 'file:///C:/Users/mauro/projects/mailcollect/harness/node_modules/playwright/index.mjs'
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
await page.goto(target, { waitUntil: 'networkidle' })
await page.waitForTimeout(1500)
const probe = await page.evaluate(() => ({
  sheets: document.styleSheets.length,
  rules: (() => { try { return Array.from(document.styleSheets).reduce((a, s) => a + (s.cssRules?.length ?? 0), 0) } catch { return 'x-origin' } })(),
  tailwind: !!Array.from(document.styleSheets).some(s => { try { return Array.from(s.cssRules ?? []).some(r => r.selectorText === '.flex' || (r.cssText ?? '').includes('--color-primary')) } catch { return false } }),
  bodyFont: getComputedStyle(document.body).fontFamily.slice(0, 60),
  h1Size: (() => { const h = document.querySelector('h1'); return h ? getComputedStyle(h).fontSize + ' ' + getComputedStyle(h).fontFamily.slice(0, 40) : 'no-h1' })(),
  btnBg: (() => { const b = document.querySelector('button'); return b ? getComputedStyle(b).backgroundColor : 'no-btn' })(),
  hasFlexClass: !!document.querySelector('[class*=flex]'),
  htmlClass: document.documentElement.className.slice(0, 120),
}))
console.log(JSON.stringify(probe, null, 1))
await page.screenshot({ path: out })
await ctx.close(); await browser.close()
