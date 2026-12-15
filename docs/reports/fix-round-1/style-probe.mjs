// Style probe (fix-round-1): Tailwind/Nuxt UI CSS applied at runtime? Port 3101.
import { chromium } from 'file:///C:/Users/mauro/projects/mailcollect/harness/node_modules/playwright/index.mjs'
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
const cssReplies = []
page.on('response', r => { if (r.url().includes('.css') || r.url().includes('inline')) cssReplies.push({ url: r.url().slice(0, 120), status: r.status(), len: (r.headers()['content-length'] ?? '?') }) })
await page.goto('http://localhost:3101/inbox', { waitUntil: 'networkidle' })
await page.waitForTimeout(1500)
const probe = await page.evaluate(() => ({
  sheets: document.styleSheets.length,
  rules: (() => { try { return Array.from(document.styleSheets).reduce((a, s) => a + (s.cssRules?.length ?? 0), 0) } catch { return 'x-origin' } })(),
  bodyFont: getComputedStyle(document.body).fontFamily.slice(0, 60),
  h1Size: (() => { const h = document.querySelector('h1'); return h ? getComputedStyle(h).fontSize + ' ' + getComputedStyle(h).fontFamily.slice(0, 40) : 'no-h1' })(),
  btnBg: (() => { const b = document.querySelector('button'); return b ? getComputedStyle(b).backgroundColor : 'no-btn' })(),
  hasFlexClass: !!document.querySelector('[class*=flex]'),
  linkUnderline: (() => { const a = document.querySelector('a'); return a ? getComputedStyle(a).textDecorationLine : 'no-a' })(),
  htmlClass: document.documentElement.className.slice(0, 120),
}))
console.log(JSON.stringify(probe, null, 1))
console.log('css responses:', JSON.stringify(cssReplies.slice(0, 10), null, 1))
await page.screenshot({ path: 'C:/Users/mauro/projects/mailcollect/docs/reports/fix-round-1/style-probe.png' })
await ctx.close(); await browser.close()
