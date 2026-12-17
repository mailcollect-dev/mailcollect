import { createRequire } from 'node:module'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const b = await chromium.launch()
const page = await b.newPage({ viewport: { width: 390, height: 844 } })
await page.goto('http://127.0.0.1:3115/', { waitUntil: 'networkidle' })
const btns = await page.locator('button').evaluateAll(els => els.filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 }).map(e => { const r = e.getBoundingClientRect(); return { t: (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 14), h: Math.round(r.height), w: Math.round(r.width) } }).filter(x => x.h < 28 && x.w < 28))
console.log('sub-28 tap targets:', JSON.stringify(btns))
await b.close()
