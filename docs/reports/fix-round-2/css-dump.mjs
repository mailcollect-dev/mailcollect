import { chromium } from 'file:///C:/Users/mauro/projects/mailcollect/harness/node_modules/playwright/index.mjs'
const browser = await chromium.launch()
const page = await browser.newPage()
const cssUrls = []
page.on('response', r => { const u = r.url(); if (u.includes('.css') || u.includes('index.css')) cssUrls.push([u.slice(0, 140), r.status()]) })
await page.goto(process.argv[2] ?? 'http://localhost:3102/inbox', { waitUntil: 'networkidle' })
await page.waitForTimeout(1200)
const dump = await page.evaluate(() => Array.from(document.styleSheets).map(s => ({ href: (s.href ?? 'inline').slice(-80), rules: (() => { try { return s.cssRules.length } catch { return 'x' } })(), first: (() => { try { return (s.cssRules[0]?.cssText ?? '').slice(0, 120) } catch { return 'x' } })() })))
console.log(JSON.stringify(dump, null, 1))
console.log('CSS responses:', JSON.stringify(cssUrls, null, 1))
await browser.close()
