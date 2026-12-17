// Debug: admin/webhooks page rendering vs wire.
import { createRequire } from 'node:module'
import { APP, ADMIN_EMAIL, ADMIN_PW } from './secrets.mjs'
import { pwLogin } from './pw_login.mjs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const browser = await chromium.launch()
const ctx = await browser.newContext()
const page = await ctx.newPage()
page.setDefaultTimeout(15000)
page.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 300)))
page.on('response', async r => {
  if (r.url().includes('/api/v1/admin/') ) console.log('WIRE', r.request().method(), r.url().replace(APP,''), r.status(), (await r.text().catch(()=>'')).slice(0,150).replace(/\n/g,''))
})
await pwLogin(page, ADMIN_EMAIL, ADMIN_PW)
await page.goto(`${APP}/admin/webhooks`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(2500)
const mainHtml = await page.locator('main').innerHTML()
console.log('MAIN HTML (tail):', mainHtml.slice(-900))
await page.screenshot({ path: 'dbg-webhooks.png' })
await browser.close()
