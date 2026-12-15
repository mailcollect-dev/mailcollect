// Mobile click-nav probe with threading disabled via anon prefs.
import { chromium } from 'file:///C:/Users/mauro/projects/mailcollect/harness/node_modules/playwright/index.mjs'
const BASE = 'http://localhost:3100'
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
const page = await ctx.newPage()
await page.goto(BASE + '/inbox', { waitUntil: 'networkidle' })
await page.evaluate(async () => { await fetch('/api/v1/me/prefs', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ threadingEnabled: false }) }) })
await page.goto(BASE + '/inbox', { waitUntil: 'networkidle' }); await page.waitForTimeout(800)
const subj = 'Delivery attempt failure'
await page.locator(`text=${subj}`).first().click()
await page.waitForTimeout(1000)
console.log('after flat-row click url=', page.url())
const body = await page.evaluate(() => document.body.innerText.slice(0, 250))
console.log('body:', body.replace(/\n/g, ' § '))
await page.screenshot({ path: 'C:/Users/mauro/projects/mailcollect/docs/reports/critic-app/390/31-mobile-flat-click.png' })
// restore threading
await page.evaluate(async () => { await fetch('/api/v1/me/prefs', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ threadingEnabled: true }) }) })
await ctx.close(); await browser.close()
