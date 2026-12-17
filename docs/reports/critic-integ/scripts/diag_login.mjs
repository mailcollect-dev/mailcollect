// Diagnose why login didn't navigate on the last run.
import { createRequire } from 'node:module'
import { APP, ADMIN_EMAIL, ADMIN_PW } from './secrets.mjs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const browser = await chromium.launch()
const page = await (await browser.newContext()).newPage()
page.setDefaultTimeout(8000)
page.on('console', m => { if (m.type() === 'error') console.log('CONSOLE-ERR:', m.text().slice(0, 200)) })
await page.goto(`${APP}/login`, { waitUntil: 'domcontentloaded' })
await page.fill('input[type="email"]', ADMIN_EMAIL)
await page.fill('input[type="password"]', ADMIN_PW)
await page.click('button:has-text("Sign in")')
await page.waitForTimeout(4000)
console.log('url now:', page.url())
const alert = await page.locator('[role="alert"], .u-alert').allInnerTexts().catch(() => [])
console.log('alerts:', JSON.stringify(alert).slice(0, 400))
const st = await page.evaluate(async () => {
  const r = await fetch('/api/v1/auth/me', { credentials: 'include' })
  return { status: r.status, body: (await r.text()).slice(0, 200) }
})
console.log('me:', JSON.stringify(st))
await browser.close()
