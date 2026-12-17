// Probe: undo toast renders and restores after keyboard archive (F11 fix).
import { createRequire } from 'node:module'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const BASE = 'http://127.0.0.1:3115'

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errs = []
page.on('pageerror', e => errs.push(String(e)))

await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
await page.locator('button', { hasText: /^Admin$/ }).first().click()
await page.locator('button', { hasText: /^Sign in$/ }).click()
await page.waitForURL(/\/inbox/, { timeout: 10000 })
await page.waitForSelector('[role="alertdialog"]').catch(() => {})
const modal = page.locator('[role="alertdialog"]')
if (await modal.isVisible().catch(() => false)) {
  await modal.locator('button', { hasText: 'Keep anonymous access' }).click()
  await modal.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {})
}
await page.goto(BASE + '/', { waitUntil: 'networkidle' })
const ROWS = 'section[aria-label="Message list"] [role="list"] > div[role="button"], section[aria-label="Message list"] [role="list"] > div.border-b'
const rowCount = async () => page.locator(ROWS).count()
const before = await rowCount()
await page.keyboard.press('j')
await page.waitForTimeout(300)
await page.locator(ROWS).first().click()
await page.waitForTimeout(700)
console.log('rows before:', before)
await page.keyboard.press('e') // archive first focused row
await page.waitForTimeout(600)
const toastRegion = await page.locator('[data-radix-viewport], ol[role="status"], div[role="status"]').allInnerTexts().catch(()=>[])
console.log('toast texts:', JSON.stringify(toastRegion))
let undoBtn = page.locator('button', { hasText: /^Undo$/ }).first()
let undoVisible = await undoBtn.isVisible({ timeout: 3000 }).catch(() => false)
console.log('undo button visible after archive:', undoVisible)
if (undoVisible) {
  await undoBtn.click()
  await page.waitForTimeout(1200)
  const stillToast = await page.locator('div[role="status"], li[role="status"]').count()
  console.log('clicked undo; rows after:', await rowCount(), '(was', before, ')')
}
await page.screenshot({ path: 'C:/Users/mauro/projects/mailcollect/docs/reports/fix-round-4/undo-probe.png' })
console.log('pageerrors:', errs.length)
await browser.close()
