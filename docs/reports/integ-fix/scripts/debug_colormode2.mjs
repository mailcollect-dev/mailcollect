// trace html class over time on a fresh /inbox load (prefs dark stored, empty LS)
import { createRequire } from 'node:module'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const PW = ['e2epw', '-', '12345678'].join('')
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
page.on('response', r => { if (r.url().includes('/auth/me')) console.log('NET', r.status(), r.request().method(), r.url().slice(19)) })
// login first (needed for cookie), then hard-load /inbox with empty LS like the matrix
await page.goto('http://127.0.0.1:3116/login', { waitUntil: 'domcontentloaded' })
await page.fill('input[type="email"]', 'e2e@mc.test')
await page.fill('input[type="password"]', PW)
await page.click('button[type="submit"]')
try { await page.waitForURL(/inbox/, { timeout: 10000 }) } catch {}
await page.evaluate(() => localStorage.clear()) // simulate the matrix's fresh-LS reload state
await page.goto('http://127.0.0.1:3116/inbox', { waitUntil: 'domcontentloaded' })
const trace = await page.evaluate(async () => {
  const t = []
  for (let i = 0; i < 25; i++) {
    t.push(`${i * 200}ms: ${document.documentElement.className}${localStorage.getItem('nuxt-color-mode') ? ' ls=' + localStorage.getItem('nuxt-color-mode') : ''}`)
    await new Promise(r => setTimeout(r, 200))
  }
  return t
})
console.log(trace.join('\n'))
await browser.close()
