// Decisive probes: (1) open an UNREAD message -> crash reproducer; (2) desktop split-view click; (3) mobile click nav.
import { chromium } from 'file:///C:/Users/mauro/projects/mailcollect/harness/node_modules/playwright/index.mjs'
import { writeFileSync } from 'node:fs'
const BASE = 'http://localhost:3100'
const OUT = 'C:/Users/mauro/projects/mailcollect/docs/reports/critic-app'
const r = { notes: [], pageerrors: [], console: [] }

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
page.on('pageerror', e => r.pageerrors.push(String(e).slice(0, 200)))
page.on('console', m => { if (m.type() === 'error') r.console.push(m.text().slice(0, 160)) })

await page.goto(BASE + '/inbox', { waitUntil: 'networkidle' })
const unread = await page.evaluate(async () => {
  const l = await (await fetch('/api/v1/messages?read=unread&limit=20')).json()
  return l.items.slice(0, 3).map(m => ({ id: m.id, subject: m.subject }))
})
r.notes.push('unread targets: ' + JSON.stringify(unread))
for (const m of unread.slice(0, 2)) {
  await page.goto(`${BASE}/messages/${m.id}`, { waitUntil: 'networkidle' }); await page.waitForTimeout(900)
  const txt = await page.evaluate(() => document.body.innerText)
  const crashed = /Message unavailable/.test(txt)
  r.notes.push(`open unread ${m.id} (${m.subject}) -> crashed=${crashed} ${crashed ? '' : '(renders OK)'}`)
  await page.screenshot({ path: `${OUT}/1440/30-unread-open-${m.id}.png` })
}
// second open (now read) same id
if (unread[0]) {
  await page.goto(`${BASE}/messages/${unread[0].id}`, { waitUntil: 'networkidle' }); await page.waitForTimeout(800)
  const ok2 = await page.evaluate(() => /Raw MIME/.test(document.body.innerText))
  r.notes.push(`second open of same id renders tabs=${ok2} (confirms unread-only crash)`)
}
// desktop split-view click
await page.goto(BASE + '/inbox', { waitUntil: 'networkidle' }); await page.waitForTimeout(800)
const subj = unread[1]?.subject ?? unread[0]?.subject
await page.locator(`text=${subj}`).first().click().catch(() => {})
await page.waitForTimeout(600)
const matches = await page.locator(`text=${subj}`).count()
if (matches > 1) await page.locator(`text=${subj}`).nth(1).click().catch(() => {})
await page.waitForTimeout(900)
const iframeCount = await page.locator('iframe').count()
const bodyAfter = await page.evaluate(() => document.body.innerText.slice(0, 300))
r.notes.push(`desktop click: url=${page.url()} iframes=${iframeCount} body=${bodyAfter.replace(/\n/g, ' § ')}`)
await page.screenshot({ path: `${OUT}/1440/31-desktop-click-splitview.png` })
await ctx.close(); await browser.close()

const b2 = await chromium.launch()
const c2 = await b2.newContext({ viewport: { width: 390, height: 844 } })
const p2 = await c2.newPage()
await p2.goto(BASE + '/inbox', { waitUntil: 'networkidle' }); await p2.waitForTimeout(800)
await p2.locator(`text=${subj}`).first().click().catch(() => {})
await p2.waitForTimeout(600)
const m2 = await p2.locator(`text=${subj}`).count()
if (m2 > 1) await p2.locator(`text=${subj}`).nth(1).click().catch(() => {})
await p2.waitForTimeout(800)
r.notes.push(`mobile click: url=${p2.url()}`)
await p2.screenshot({ path: `${OUT}/390/30-mobile-click.png` })
await c2.close(); await b2.close()
writeFileSync(`${OUT}/ui-run-log3.json`, JSON.stringify(r, null, 1))
console.log(r.notes.join('\n'))
console.log('pageerrors:', r.pageerrors.length, r.pageerrors.slice(0, 3).join(' | '))
