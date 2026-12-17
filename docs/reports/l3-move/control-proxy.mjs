// Control: login-only proxy session, no move actions. Any console errors here
// are pre-existing proxy-env noise, not caused by the Move-to-folder feature.
import { createRequire } from 'node:module'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const issues = []
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', e => issues.push('pageerror: ' + String(e).slice(0, 300)))
page.on('console', m => { if (m.type() === 'error') issues.push('console: ' + m.text().slice(0, 300)) })
page.on('response', r => { if (r.status() === 401) issues.push('http401: ' + r.url()) })
await page.goto('http://127.0.0.1:3118/login', { waitUntil: 'domcontentloaded' })
await page.waitForSelector('input[type="email"]', { timeout: 30000 })
await page.fill('input[type="email"]', 'e3@mc.test')
await page.fill('input[type="password"]', 'proxy-pass-123')
await page.click('button[type="submit"]')
await page.waitForURL(/\/inbox/, { timeout: 15000 })
await page.waitForTimeout(4000) // let WS/polling attempts happen
await browser.close()
console.log('CONTROL issues:', issues.length)
for (const i of issues) console.log('  ' + i)
