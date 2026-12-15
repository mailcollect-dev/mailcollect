// Critic UI pass 2 — message view deep check with real tab discovery + inbox click, both viewports.
import { chromium } from 'file:///C:/Users/mauro/projects/mailcollect/harness/node_modules/playwright/index.mjs'
import { writeFileSync } from 'node:fs'
const BASE = 'http://localhost:3100'
const OUT = 'C:/Users/mauro/projects/mailcollect/docs/reports/critic-app'
const log = []

async function run(vp, w, h) {
  const r = { vp, console: [], pageerrors: [], failed: [], notes: [], screens: [] }
  log.push(r)
  const browser = await chromium.launch()
  const ctx = await browser.newContext({ viewport: { width: w, height: h } })
  const page = await ctx.newPage()
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('__nuxt_dev__')) r.console.push(m.text().slice(0, 200)) })
  page.on('pageerror', e => r.pageerrors.push(String(e).slice(0, 200)))
  page.on('requestfailed', q => { if (!q.url().includes('__nuxt_dev__')) r.failed.push({ url: q.url(), err: q.failure()?.errorText }) })

  // login as admin first (for admin routes)
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' }); await page.waitForTimeout(500)
  if (await page.locator('input[type=email]').count()) {
    await page.locator('input[type=email]').first().fill('admin@critic.dev')
    await page.locator('input[type=password]').first().fill('CriticPass123')
    await page.locator('button[type=submit]').first().click().catch(() => {})
    await page.waitForTimeout(1200)
    const keep = page.locator('button', { hasText: /^Keep/ }).first()
    if (await keep.count()) { await keep.click(); await page.waitForTimeout(600) }
    r.notes.push('logged in at ' + page.url())
  } else r.notes.push('login form not shown at ' + page.url())

  // message view directly as anonymous
  await page.goto(BASE + '/messages/msg_013', { waitUntil: 'networkidle' }); await page.waitForTimeout(800)
  const btns = await page.evaluate(() => Array.from(document.querySelectorAll('button,a,[role=tab]')).map(b => (b.textContent || '').trim()).filter(t => t && t.length < 30))
  r.notes.push('buttons/links on message view: ' + JSON.stringify(btns))
  const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 500))
  r.notes.push('body text: ' + bodyText.replace(/\n/g, ' § '))
  await page.screenshot({ path: `${OUT}/${vp}/20-message-html.png` })
  r.screens.push('20-message-html')
  // load images
  const li = page.locator('button', { hasText: /load images/i }).first()
  if (await li.count()) { await li.click(); await page.waitForTimeout(600); await page.screenshot({ path: `${OUT}/${vp}/21-message-images.png` }); r.screens.push('21-message-images'); r.notes.push('clicked Load images OK') } else r.notes.push('NO Load images button')
  // tabs: click by discovered label
  for (const label of ['Text', 'Raw', 'HTML']) {
    const t = page.locator('button, [role=tab], a', { hasText: new RegExp('^' + label + '$', 'i') }).first()
    if (await t.count()) { await t.click(); await page.waitForTimeout(600); await page.screenshot({ path: `${OUT}/${vp}/22-message-${label.toLowerCase()}.png` }); r.screens.push(`22-message-${label.toLowerCase()}`); r.notes.push(`clicked tab ${label}`) }
    else r.notes.push(`tab ${label} absent`)
  }
  // raw panel monospace + copyable text present?
  const rawText = await page.evaluate(() => document.body.innerText.includes('Message-ID') || document.body.innerText.includes('Return-Path'))
  r.notes.push('raw headers visible=' + rawText)

  // inbox click-through (threaded default)
  await page.goto(BASE + '/inbox', { waitUntil: 'networkidle' }); await page.waitForTimeout(700)
  const firstSubject = await page.evaluate(async () => (await (await fetch('/api/v1/messages?limit=1')).json()).items[0].subject)
  r.notes.push('newest subject=' + firstSubject)
  await page.locator(`text=${firstSubject}`).first().click().catch(() => {})
  await page.waitForTimeout(600)
  const afterFirst = page.url()
  await page.locator(`text=${firstSubject}`).nth(1).click().catch(async () => { await page.locator(`text=${firstSubject}`).first().click().catch(() => {}) })
  await page.waitForTimeout(800)
  r.notes.push(`clicks: after1=${afterFirst} after2=${page.url()}`)
  const preview = await page.locator('iframe[title*="Rendered"], iframe[title*="raw"], article, [class*=preview]').count()
  r.notes.push('preview-ish elements after click=' + preview)
  await page.screenshot({ path: `${OUT}/${vp}/23-inbox-click.png` }); r.screens.push('23-inbox-click')

  // shortcuts: ? then j/k visual cursor, s star via state api check
  await page.keyboard.press('?'); await page.waitForTimeout(400)
  const sheet = await page.locator('text=/Keyboard shortcuts/i').count()
  r.notes.push('cheatsheet=' + (sheet > 0))
  if (sheet) await page.screenshot({ path: `${OUT}/${vp}/24-shortcuts.png` })
  await page.keyboard.press('Escape'); await page.waitForTimeout(300)
  await page.keyboard.press('j'); await page.waitForTimeout(250); await page.keyboard.press('s'); await page.waitForTimeout(600)
  const starredNow = await page.evaluate(async () => { const l = await (await fetch('/api/v1/messages?starred=true&limit=200')).json(); return l.total })
  r.notes.push('starred total after s=' + starredNow)
  // e archive then u unread? avoid mutating too much; just e on selected then u
  await page.keyboard.press('e'); await page.waitForTimeout(500)
  const archived = await page.evaluate(async () => (await (await fetch('/api/v1/messages?folder=archive&limit=200')).json()).total)
  r.notes.push('archive folder count after e=' + archived)
  await page.keyboard.press('u'); await page.waitForTimeout(400)

  // threading toggle off via settings then flat list rows
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' }); await page.waitForTimeout(500)
  const threadCtl = page.locator('button, [role=switch], label', { hasText: /thread/i }).first()
  if (await threadCtl.count()) { await threadCtl.click().catch(() => {}); await page.waitForTimeout(400) }
  await page.goto(BASE + '/inbox', { waitUntil: 'networkidle' }); await page.waitForTimeout(700)
  await page.screenshot({ path: `${OUT}/${vp}/25-inbox-flat.png` }); r.screens.push('25-inbox-flat')
  const rowButtons = await page.evaluate(() => document.querySelectorAll('main [class*=row], main button, main a').length)
  r.notes.push('flat inbox interactive-ish=' + rowButtons)

  // overflow metrics for key routes
  for (const path of ['/inbox', `/messages/msg_013`, '/settings', '/admin', '/admin/rules', '/admin/users', '/admin/webhooks', '/admin/settings', '/admin/audit', '/admin/groups']) {
    await page.goto(BASE + path, { waitUntil: 'networkidle' }).catch(() => {})
    await page.waitForTimeout(500)
    const met = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }))
    r.notes.push(`overflow ${path}: scrollW=${met.sw} innerW=${met.iw} ${met.sw > met.iw + 1 ? 'OVERFLOW!' : 'ok'}`)
  }
  await ctx.close(); await browser.close()
}
await run('1440', 1440, 900)
await run('390', 390, 844)
writeFileSync(`${OUT}/ui-run-log2.json`, JSON.stringify(log, null, 1))
for (const r of log) {
  console.log(`\n== ${r.vp} == console:${r.console.length} pageerrors:${r.pageerrors.length} reqfailed:${r.failed.length}`)
  console.log(r.console.join('\n---\n'))
  console.log(r.notes.join('\n'))
}
