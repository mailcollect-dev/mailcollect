// Critic UI pass — Playwright over the live mock app at :3100, two viewports.
// Flow: anon inbox -> message view tabs -> shortcuts overlay -> setup wizard ->
// admin warning modal -> admin pages (rules/users) -> filters manager in settings -> live simulate.
import { chromium } from 'file:///C:/Users/mauro/projects/mailcollect/harness/node_modules/playwright/index.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'

const BASE = 'http://localhost:3100'
const OUT = 'C:/Users/mauro/projects/mailcollect/docs/reports/critic-app'
const log = { runs: [] }

function attach(page, run) {
  page.on('console', m => { if (m.type() === 'error') run.console.push(m.text().slice(0, 300)) })
  page.on('pageerror', e => run.pageerrors.push(String(e).slice(0, 300)))
  page.on('requestfailed', r => run.failed.push({ url: r.url(), err: r.failure()?.errorText }))
  page.on('response', r => { if (r.status() >= 400) run.http4xx.push({ url: r.url(), status: r.status() }) })
}

async function shot(page, run, name, url) {
  if (url) { await page.goto(BASE + url, { waitUntil: 'networkidle' }).catch(() => {}); await page.waitForTimeout(700) }
  await page.screenshot({ path: `${OUT}/${run.vp}/${name}.png`, fullPage: false })
  const metrics = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    text: (document.body?.innerText ?? '').slice(0, 400),
  }))
  run.screens.push({ name, path: url ?? page.url(), ...metrics })
  return metrics
}

async function runViewport(vp, w, h) {
  const run = { vp, console: [], pageerrors: [], failed: [], http4xx: [], screens: [], notes: [] }
  log.runs.push(run)
  const browser = await chromium.launch()
  const ctx = await browser.newContext({ viewport: { width: w, height: h } })
  const page = await ctx.newPage()
  attach(page, run)

  // 1) anonymous inbox (root redirect)
  let m = await shot(page, run, '01-inbox-anon', '/')
  run.notes.push(`root redirect landed at ${page.url()}`)
  const rows = await page.locator('[data-testid="message-row"], article, li').count()
  run.notes.push(`inbox interactive rows/articles=${rows}`)

  // 2) message view: pick a message with an external-image HTML body via API, open directly
  const target = await page.evaluate(async () => {
    const list = await (await fetch('/api/v1/messages?limit=60')).json()
    for (const it of list.items) {
      const d = await (await fetch(`/api/v1/messages/${it.id}`)).json()
      if (d.htmlBody && /<img/i.test(d.htmlBody)) return { id: it.id, subject: d.subject }
    }
    return null
  })
  run.notes.push(`html+img message: ${JSON.stringify(target)}`)
  if (target) {
    await shot(page, run, '02-message-html', `/messages/${target.id}`)
    const loadImages = await page.locator('button:has-text("Load images")').count()
    run.notes.push(`load-images prompt present=${loadImages > 0}`)
    if (loadImages) {
      await page.locator('button:has-text("Load images")').first().click()
      await page.waitForTimeout(600)
      await shot(page, run, '02b-message-images-allowed')
    }
    for (const tab of ['Text', 'Raw']) {
      const t = page.locator(`button:has-text("${tab}")`).first()
      if (await t.count()) { await t.click(); await page.waitForTimeout(500); await shot(page, run, `03-message-${tab.toLowerCase()}`) }
      else run.notes.push(`tab ${tab} NOT FOUND`)
    }
  }
  // click-through navigation from threaded inbox
  await page.goto(BASE + '/inbox', { waitUntil: 'networkidle' }); await page.waitForTimeout(600)
  const subj = target?.subject ?? 'Payment'
  const row = page.locator(`text=${subj}`).first()
  await row.click().catch(() => {})
  await page.waitForTimeout(500)
  await page.locator(`text=${subj}`).first().click().catch(() => {})
  await page.waitForTimeout(700)
  run.notes.push(`inbox click-through lands at ${page.url()}`)
  const splitPreview = await page.locator(`[data-message-id="${target?.id}"], iframe[title*="Rendered HTML"]`).count()
  run.notes.push(`split preview visible=${splitPreview > 0}`)

  // 3) keyboard shortcuts: ? overlay, j/k nav, s star
  await page.goto(BASE + '/inbox', { waitUntil: 'networkidle' }); await page.waitForTimeout(600)
  await page.keyboard.press('?')
  await page.waitForTimeout(500)
  const overlay = await page.locator('text=/Keyboard shortcuts/i').count()
  run.notes.push(`cheatsheet overlay via ? = ${overlay > 0}`)
  await shot(page, run, '04-shortcuts-overlay')
  await page.keyboard.press('Escape')
  await page.keyboard.press('j'); await page.keyboard.press('j')
  const before = page.url()
  run.notes.push(`j/k pressed; url now ${before}`)
  await page.keyboard.press('s')
  await page.waitForTimeout(500)
  run.notes.push(`s pressed (star toggle)`)

  // 4) settings (anonymous) + filters manager
  m = await shot(page, run, '05-settings-anon', '/settings')
  const filtersUi = await page.locator('text=/filters/i').count()
  run.notes.push(`settings mentions filters count=${filtersUi}`)

  // 5) setup wizard -> admin -> first-login warning modal
  await shot(page, run, '06-setup-wizard', '/setup')
  const setupVisible = await page.locator('input[type=email], input[type=password]').count()
  run.notes.push(`setup wizard inputs=${setupVisible}`)
  if (setupVisible) {
    await page.locator('input[type=email]').fill('admin@critic.dev')
    const pw = page.locator('input[type=password]')
    await pw.first().fill('CriticPass123')
    if (await pw.count() > 1) await pw.nth(1).fill('CriticPass123')
    await page.locator('button[type=submit]').click().catch(() => {})
    await page.waitForTimeout(1200)
  }
  run.notes.push(`after setup at ${page.url()}`)
  // If setup was already completed (second viewport), log in instead.
  if (!setupVisible) {
    await page.goto(BASE + '/login', { waitUntil: 'networkidle' }).catch(() => {})
    await shot(page, run, '06b-login-page')
    if (await page.locator('input[type=email]').count()) {
      await page.locator('input[type=email]').first().fill('admin@critic.dev')
      await page.locator('input[type=password]').first().fill('CriticPass123')
      await page.locator('button[type=submit]').click().catch(() => {})
      await page.waitForTimeout(1200)
      run.notes.push(`logged in as admin -> ${page.url()}`)
    }
  }
  // admin warning modal — blocking choice
  const modalText = await page.locator('text=/anonymous/i').count()
  const restrict = await page.locator('button:has-text("Restrict")').count()
  const keep = await page.locator('button:has-text("Keep")').count()
  run.notes.push(`admin warning modal: anon-text=${modalText} keep=${keep} restrict=${restrict}`)
  await shot(page, run, '07-admin-warning-modal')
  if (restrict && keep) {
    const beforeBtns = await page.locator('[role=dialog] button, .modal button').count()
    run.notes.push(`modal buttons=${beforeBtns}`)
    await page.locator('button:has-text("Keep")').first().click()
    await page.waitForTimeout(800)
  }

  // 6) admin pages
  await shot(page, run, '08-admin-index', '/admin')
  await shot(page, run, '09-admin-rules', '/admin/rules')
  const newRule = await page.locator('button:has-text("New rule"), button:has-text("Add rule")').count()
  if (newRule) {
    await page.locator('button:has-text("New rule"), button:has-text("Add rule")').first().click()
    await page.waitForTimeout(700)
    await shot(page, run, '10-admin-rule-editor')
    run.notes.push('rule editor opened; condition UI present=' + (await page.locator('text=/condition|ANY|ALL/i').count() > 0))
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)
  } else run.notes.push('NO New-rule button on /admin/rules')
  await shot(page, run, '11-admin-users', '/admin/users')
  await shot(page, run, '12-admin-webhooks', '/admin/webhooks')
  await shot(page, run, '13-admin-settings', '/admin/settings')
  await shot(page, run, '14-admin-audit', '/admin/audit')

  // 7) settings as admin + filters manager deep look
  await shot(page, run, '15-settings-admin', '/settings')
  const newFilter = await page.locator('button:has-text("New filter"), button:has-text("Add filter")').count()
  run.notes.push(`settings filters manager add button=${newFilter}`)
  if (newFilter) {
    await page.locator('button:has-text("New filter"), button:has-text("Add filter")').first().click()
    await page.waitForTimeout(700)
    await shot(page, run, '16-filter-editor')
    // look for operator select w/ matches_regex and header field option
    run.notes.push('regex in page text=' + (await page.locator('text=/regex/i').count()))
    await page.keyboard.press('Escape'); await page.waitForTimeout(400)
  }

  // 8) live updates: simulate ingest, expect row/toast without reload
  const countBefore = await page.evaluate(async () => (await (await fetch('/api/v1/messages?limit=1')).json()).total)
  await page.goto(BASE + '/inbox', { waitUntil: 'networkidle' }); await page.waitForTimeout(800)
  const sim = page.locator('[aria-label="Simulate incoming mail"]')
  if (await sim.count()) {
    await sim.first().click()
    await page.waitForTimeout(1200)
    const toast = await page.locator('text=/Simulated arrival/i').count()
    const countAfter = await page.evaluate(async () => (await (await fetch('/api/v1/messages?limit=1')).json()).total)
    run.notes.push(`simulate: toast=${toast} total ${countBefore}->${countAfter} (live push: ${countAfter > countBefore})`)
    await shot(page, run, '17-inbox-after-simulate')
  } else run.notes.push('simulate button not found (anonymous?)')

  // 9) dark mode quick toggle check via settings
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' }); await page.waitForTimeout(500)
  const themeCtl = await page.locator('text=/theme|dark/i').count()
  run.notes.push(`theme control mentions=${themeCtl}`)

  await ctx.close(); await browser.close()
  return run
}

mkdirSync(`${OUT}/1440`, { recursive: true })
mkdirSync(`${OUT}/390`, { recursive: true })
await runViewport('1440', 1440, 900)
await runViewport('390', 390, 844)
writeFileSync(`${OUT}/ui-run-log.json`, JSON.stringify(log, null, 1))
for (const r of log.runs) {
  console.log(`\n== ${r.vp} == console:${r.console.length} pageerrors:${r.pageerrors.length} reqfailed:${r.failed.length} http>=400:${r.http4xx.length}`)
  console.log(r.console.slice(0, 5).join('\n')); console.log(r.pageerrors.slice(0, 5).join('\n'))
  console.log(JSON.stringify(r.failed.slice(0, 5))); console.log(JSON.stringify(r.http4xx.slice(0, 8)))
  console.log('screens:', r.screens.map(s => `${s.name}${s.overflow ? ' [OVERFLOW scrollW=' + s.scrollW + ']' : ''}`).join(', '))
  console.log('notes:', r.notes.join(' | '))
}
