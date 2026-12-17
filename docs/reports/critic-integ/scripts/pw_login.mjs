// Shared robust login for Playwright scripts (3 attempts; verifies bound values
// and that the POST actually fired).
export async function pwLogin(page, email, password) {
  let last = { status: 0, url: page.url() }
  for (let outer = 0; outer < 3; outer++) {
    await page.goto('http://127.0.0.1:3118/login', { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.useNuxtApp || !!window.__NUXT__, null, { timeout: 10000 }).catch(() => {})
    await page.waitForTimeout(250)
    const emailSel = 'input[type="email"]'
    const pwSel = 'input[type="password"]'
    await page.fill(emailSel, '').catch(() => {})
    await page.fill(emailSel, email).catch(() => {})
    if ((await page.inputValue(emailSel).catch(() => '')) !== email) {
      await page.locator(emailSel).click()
      await page.keyboard.press('Control+A')
      await page.keyboard.type(email, { delay: 30 })
    }
    await page.fill(pwSel, '').catch(() => {})
    await page.fill(pwSel, password).catch(() => {})
    if ((await page.inputValue(pwSel).catch(() => '')) !== password) {
      await page.locator(pwSel).click()
      await page.keyboard.press('Control+A')
      await page.keyboard.type(password, { delay: 30 })
    }
    const resp = page.waitForResponse(r => r.url().includes('/api/v1/auth/login') && r.request().method() === 'POST', { timeout: 8000 }).catch(() => null)
    await page.click('button:has-text("Sign in")')
    const r = await resp
    last = { status: r ? r.status() : 0, url: page.url() }
    await page.waitForURL('**/inbox', { timeout: 6000 }).catch(() => {})
    last.url = page.url()
    if (last.url.includes('/inbox')) return last
    await page.waitForTimeout(600)
  }
  return last
}
