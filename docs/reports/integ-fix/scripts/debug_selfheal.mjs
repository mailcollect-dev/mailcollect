// self-heal probe: after LS='dark' is stored, the next hard reload must render dark
import { createRequire } from 'node:module'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const PW = ['e2epw', '-', '12345678'].join('')
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
await page.goto('http://127.0.0.1:3116/login', { waitUntil: 'networkidle' })
await page.fill('input[type="email"]', 'e2e@mc.test')
await page.fill('input[type="password"]', PW)
await page.click('button[type="submit"]')
try { await page.waitForURL(/inbox/, { timeout: 12000 }) } catch {}
await page.waitForTimeout(2000)
const a = await page.evaluate(() => ({ url: location.pathname, cls: document.documentElement.className, ls: localStorage.getItem('nuxt-color-mode') }))
await page.goto('http://127.0.0.1:3116/inbox', { waitUntil: 'domcontentloaded' }) // hard reload #1
await page.waitForTimeout(2500)
const b = await page.evaluate(() => ({ cls: document.documentElement.className, ls: localStorage.getItem('nuxt-color-mode') }))
await page.goto('http://127.0.0.1:3116/inbox', { waitUntil: 'domcontentloaded' }) // hard reload #2 (LS now dark)
await page.waitForTimeout(1200)
const c = await page.evaluate(() => ({ cls: document.documentElement.className, ls: localStorage.getItem('nuxt-color-mode') }))
console.log(JSON.stringify({ after_login: a, hard_reload_1: b, hard_reload_2: c }))
await browser.close()
