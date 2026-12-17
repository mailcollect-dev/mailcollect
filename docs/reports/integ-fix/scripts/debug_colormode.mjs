// color-mode debug on the live app (v2: log network + safer evaluate)
import { createRequire } from 'node:module'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const PW = ['e2epw', '-', '12345678'].join('')
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
page.on('response', r => { if (r.url().includes('/api/v1/auth/')) console.log('NET', r.status(), r.request().method(), r.url().slice(19)) })
await page.goto('http://127.0.0.1:3116/login', { waitUntil: 'networkidle' })
await page.fill('input[type="email"]', 'e2e@mc.test')
await page.fill('input[type="password"]', PW)
await page.click('button[type="submit"]')
try { await page.waitForURL(/inbox/, { timeout: 12000 }); console.log('logged in') } catch { console.log('NOT redirected:', page.url()) }
await page.waitForTimeout(3000)
console.log('url:', page.url())
console.log(await page.evaluate(() => ({
  cls: document.documentElement.className,
  attr: document.documentElement.getAttribute('data-color-mode'),
  ls: localStorage.getItem('nuxt-color-mode'),
  sysDark: matchMedia('(prefers-color-scheme: dark)').matches,
  stateKeys: Object.keys(window.__NUXT__?.state ?? {}),
  prefsRaw: JSON.stringify((window.__NUXT__?.state ?? {})).match(/"prefs[^}]*}/g)?.slice(0, 3),
})))
await browser.close()
