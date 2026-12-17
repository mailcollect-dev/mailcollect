// Diagnose u3 login: capture POST body, response, cookies after.
import { createRequire } from 'node:module'
import { APP, USER_PW } from './secrets.mjs'
import { pwLogin } from './pw_login.mjs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const browser = await chromium.launch()
const ctx = await browser.newContext()
const page = await ctx.newPage()
page.setDefaultTimeout(8000)
page.on('request', r => { if (r.method() !== 'GET') console.log('REQ', r.method(), r.url().replace(APP, ''), JSON.stringify(r.postData() ?? '').slice(0, 150)) })
page.on('response', async r => {
  if (r.request().method() === 'POST' && r.url().includes('login')) {
    console.log('RESP', r.status(), (await r.text()).slice(0, 150))
    console.log('set-cookie:', JSON.stringify(r.headers()['set-cookie'] ?? null).slice(0, 200))
  }
})
page.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 300)))
page.on('console', m => { if (m.type() === 'error') console.log('CONSOLE:', m.text().slice(0, 200)) })
const res = await pwLogin(page, 'u3@mc.test', USER_PW)
console.log('pwLogin:', JSON.stringify(res))
console.log('cookies:', JSON.stringify((await ctx.cookies()).map(c => ({ n: c.name, p: c.path }))))
await page.waitForTimeout(2000)
console.log('url now:', page.url())
await page.screenshot({ path: 'diag-u3.png' })
await browser.close()
