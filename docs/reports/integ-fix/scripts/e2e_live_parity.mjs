// LIVE parity verify (integ-fix wave): built Nuxt app (MC_BACKEND_URL proxy) vs real backend.
// Servers are booted OUTSIDE this script (backend :18088 / SMTP :11031, app :3116).
// Pre-steps here: create-admin + 3 SMTP seeds (multipart text+html+attachment,
// multi-word subjects, one In-Reply-To chain for threading).
// Then the Playwright matrix from the task, expecting ALL PASS (0 pageerrors).
import { mkdirSync } from 'node:fs'
import net from 'node:net'
import { createRequire } from 'node:module'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')

const BASE = 'http://127.0.0.1:3116'
const BACKEND = 'http://127.0.0.1:18088'
const SHOTS = 'C:/Users/mauro/projects/mailcollect/docs/reports/integ-fix/shots'
mkdirSync(SHOTS, { recursive: true })
const PW = ['e2epw', '-', '12345678'].join('')
const EMAIL = 'e2e@mc.test'

// subjects crafted for the matrix: multi-word search + thread chain + multipart
const S1 = 'integfix quarterly report 2 (draft)'
const S2 = 'integfix deployment notes alpha'
const S3 = 'integfix quarterly report 2 followup'

const results = []
const pageErrors = []
function check(name, ok, evidence) {
  results.push({ name, ok, evidence: String(evidence ?? '') })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence ? '  — ' + evidence : ''}`)
}

// ---------- SMTP seeding (state-machine pattern from cli-fix/smtp_seed.mjs) ----------
function sendMail(port, bodyLines) {
  return new Promise((resolve, reject) => {
    const steps = [
      'EHLO integfix.check',
      'MAIL FROM:<seeder@integfix.check>',
      'RCPT TO:<box@mailcollect.test>',
      'DATA',
      bodyLines.join('\r\n') + '\r\n.',
      'QUIT',
    ]
    const s = net.connect({ host: '127.0.0.1', port, timeout: 15000 })
    let buf = ''
    let i = -1
    let done = false
    s.on('data', (d) => {
      buf += d.toString()
      const lines = buf.split('\r\n')
      buf = lines.pop() ?? ''
      for (const line of lines) {
        if (!line) continue
        if (/^\d{3}-/.test(line)) continue
        if (/^[45]/.test(line)) { s.destroy(); reject(new Error('SMTP replied: ' + line)); return }
        const next = steps[++i]
        if (next === undefined) { if (!done) { done = true; s.end(); resolve() } return }
        s.write(next + '\r\n')
      }
    })
    s.on('close', () => (done ? undefined : (done = true, resolve())))
    s.on('error', reject)
  })
}

const m1 = [
  'From: boss@integfix.check', 'To: box@mailcollect.test',
  `Subject: ${S1}`, 'Message-ID: <intg-1@seed.test>',
  'Date: Mon, 14 Dec 2026 09:01:00 +0000',
  'Content-Type: text/plain; charset=utf-8', '',
  'Quarterly report numbers are in the sheet.', '',
]
const B = 'intgbnd77'
const m2 = [
  'From: dev@integfix.check', 'To: box@mailcollect.test',
  `Subject: ${S2}`, 'Message-ID: <intg-2@seed.test>', 'MIME-Version: 1.0',
  `Content-Type: multipart/mixed; boundary="${B}"`, '',
  `--${B}`, 'Content-Type: multipart/alternative; boundary="alt77"', '',
  '--alt77', 'Content-Type: text/plain; charset=utf-8', '', 'PLAINBODY-ALPHA-77 deployment notes text',
  '--alt77', 'Content-Type: text/html; charset=utf-8', '', '<p>HTMLBODY-ALPHA-77 <b>deployment</b> notes</p>',
  '--alt77--', '',
  `--${B}`, 'Content-Type: text/plain; name="note.txt"', 'Content-Disposition: attachment; filename="note.txt"',
  'Content-Transfer-Encoding: base64', '',
  Buffer.from('attachment-bytes-77').toString('base64'), '',
  `--${B}--`, '',
]
const m3 = [
  'From: boss@integfix.check', 'To: box@mailcollect.test',
  `Subject: ${S3}`, 'Message-ID: <intg-3@seed.test>',
  'In-Reply-To: <intg-1@seed.test>', 'References: <intg-1@seed.test>',
  'Date: Mon, 14 Dec 2026 09:05:00 +0000',
  'Content-Type: text/plain; charset=utf-8', '', 'Follow-up on the report.', '',
]
for (const [n, m] of [[1, m1], [2, m2], [3, m3]]) {
  await sendMail(11031, m)
  console.log(`seeded #${n} via SMTP`)
}

// ---------- create admin (setup wizard endpoint) ----------
{
  const r = await fetch(`${BACKEND}/api/v1/auth/create-admin`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PW, name: 'E2E Admin' }),
  })
  check('create-admin via backend API', r.status < 300 || r.status === 409, `status=${r.status}`)
  await r.text()
}

// ---------- Playwright matrix ----------
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
page.setDefaultTimeout(12000)
page.on('pageerror', e => pageErrors.push(String(e).slice(0, 300)))

// 1. login form
await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
await page.waitForSelector('input[type="email"]')
await page.screenshot({ path: `${SHOTS}/01-login-form.png` })
await page.fill('input[type="email"]', EMAIL)
await page.fill('input[type="password"]', PW)
await page.click('button[type="submit"]')
let loginOk = true
try { await page.waitForURL(/\/(inbox|setup)/, { timeout: 15000 }) } catch { loginOk = false }
check('cookie login (form) reaches inbox', loginOk, page.url())
const keep = page.getByRole('button', { name: 'Keep anonymous access' })
if (await keep.isVisible({ timeout: 2500 }).catch(() => false)) {
  await keep.click().catch(() => {})
}

// 2. THREADED view renders by default (was FAIL: client treated {items} as array)
await page.waitForTimeout(2500)
const errAlert = await page.getByText('Could not load messages').isVisible().catch(() => false)
const bodyTxt = await page.locator('body').innerText()
const threadBadge = await page.locator('span.text-sm.truncate').count()
await page.screenshot({ path: `${SHOTS}/02-threaded-view.png` })
check('THREADED view renders (threads grouped, no error)',
  !errAlert && bodyTxt.includes(S1) && bodyTxt.includes(S2) && threadBadge >= 2,
  `rows=${threadBadge} err=${errAlert}`)
// thread grouping: S1+S3 share a chain => one row shows count badge "2"
const twoCount = await page.locator('div.border-b button', { hasText: S1 }).locator('span, [class*=badge]').filter({ hasText: /^2$/ }).count()
  .catch(() => 0)
check('thread groups the In-Reply-To chain (2 in one thread)', twoCount >= 1, `count-badge=${twoCount}`)

// 3. flat view shows 3/3
await page.locator('button[title*="hreading"]').first().click()
await page.waitForTimeout(1800)
const flatTxt = await page.locator('body').innerText()
const seen = [S1, S2, S3].filter(s => flatTxt.includes(s)).length
await page.screenshot({ path: `${SHOTS}/03-inbox-flat-3of3.png` })
check('flat inbox shows 3 SMTP-seeded subjects', seen === 3, `seen=${seen}/3`)

// 4. sidebar unread counts non-zero (was 404)
const inboxBadge = await page.locator('button', { hasText: 'Inbox' }).first().innerText()
const badgeNum = (inboxBadge.match(/(\d+)/) ?? [])[1]
const wireCounts = await page.evaluate(async () => {
  const r = await fetch('/api/v1/folders/counts', { credentials: 'include' })
  return { status: r.status, j: await r.json().catch(() => null) }
})
await page.screenshot({ path: `${SHOTS}/04-sidebar-counts.png` })
check('sidebar unread counts non-zero (folders/counts live)',
  Number(badgeNum ?? 0) > 0 && wireCounts.status === 200 && Object.values(wireCounts.j?.counts ?? {}).some(v => v > 0),
  `badge=${badgeNum} wire=${wireCounts.status} counts=${JSON.stringify(wireCounts.j?.counts).slice(0, 90)}`)

// 5. open multipart detail: textBody from the text/plain part; attachments tab
await page.locator('div.text-sm.truncate', { hasText: S2 }).first().click()
let detailOk = false
try { await page.getByText('Raw MIME', { exact: true }).waitFor({ timeout: 12000 }); detailOk = true } catch {}
let attOk = false
try { await page.getByText('Attachments (1)').waitFor({ timeout: 8000 }); attOk = true } catch {}
let txtOk = false
try {
  await page.getByText('Text', { exact: true }).first().click()
  await page.waitForTimeout(900)
  txtOk = (await page.locator('body').innerText()).includes('PLAINBODY-ALPHA-77')
} catch {}
let htmlOk = false, htmlEvidence = ''
try {
  await page.getByText('HTML', { exact: true }).click()
  await page.waitForTimeout(1500)
  const iframe = page.locator('iframe').first()
  const srcdoc = (await iframe.count()) ? await iframe.getAttribute('srcdoc') : null
  htmlOk = !!srcdoc && srcdoc.includes('HTMLBODY-ALPHA-77')
  if (!htmlOk) htmlEvidence = `iframe=${await iframe.count()} srcdoc=${String(srcdoc).slice(0, 60)}`
} catch (e) { htmlEvidence = String(e).slice(0, 80) }
await page.screenshot({ path: `${SHOTS}/05-detail-text-html-attachment.png` })
const attBytes = await page.evaluate(async (subj) => {
  // split-view: detail has no dedicated URL; resolve the id over the wire
  const s = await (await fetch('/api/v1/search?q=' + encodeURIComponent('deployment notes alpha'), { credentials: 'include' })).json().catch(() => ({}))
  const hit = (s.items ?? []).find(i => i.subject === subj)
  if (!hit) return { status: -2, body: 'wire search miss: ' + JSON.stringify(s).slice(0, 60) }
  const d = await (await fetch(`/api/v1/messages/${hit.id}`, { credentials: 'include' })).json().catch(() => null)
  const att = (d?.attachments || [])[0]
  if (!att?.id) return { status: -1, body: JSON.stringify(d)?.slice(0, 80) }
  const r = await fetch(`/api/v1/messages/${hit.id}/attachments/${att.id}`, { credentials: 'include' })
  return { status: r.status, body: (await r.text()).slice(0, 60) }
}, S2)
check('multipart detail: textBody=plain part, htmlBody=html, attachment',
  detailOk && attOk && txtOk && htmlOk,
  `raw-tab=${detailOk} att-chip=${attOk} text=${txtOk} html-iframe=${htmlOk}${htmlEvidence ? ' | ' + htmlEvidence : ''}`)
check('attachment bytes fetched via proxy', attBytes.status === 200 && attBytes.body.includes('attachment-bytes-77'), JSON.stringify(attBytes).slice(0, 120))

// 6. archive + undo
let archUi = false, undoUi = false, archEvidence = ''
try {
  await page.locator('button[aria-label="Archive"]').waitFor({ timeout: 6000 })
  await page.click('button[aria-label="Archive"]')
  const undo = page.getByRole('button', { name: 'Undo' })
  await undo.waitFor({ state: 'visible', timeout: 6000 })
  archUi = true
  await page.screenshot({ path: `${SHOTS}/06-archived-undo-toast.png` })
  await undo.click()
  await page.getByText('Restored to Inbox').first().waitFor({ state: 'visible', timeout: 6000 })
  undoUi = true
  archEvidence = 'Undo clicked; restore toast shown'
} catch (e) {
  archEvidence = ((await page.locator('body').innerText()).includes('Archive failed') ? 'Archive failed toast: ' : '') + String(e).slice(0, 90)
  await page.screenshot({ path: `${SHOTS}/06-archive-attempt.png` })
}
check('archive + undo round-trip', archUi && undoUi, archEvidence)

// 7. multi-word search returns rows (was 0 on backend)
await page.goto(`${BASE}/inbox`, { waitUntil: 'domcontentloaded' })
await page.fill('input[aria-label="Search mail"]', 'quarterly report 2')
await page.waitForTimeout(2500)
const searchTxt = await page.locator('body').innerText()
const hits = [S1, S3].filter(s => searchTxt.includes(s)).length
const wireSearch = await page.evaluate(async () => {
  const r = await fetch('/api/v1/search?q=' + encodeURIComponent('report 2') , { credentials: 'include' })
  const j = await r.json().catch(() => ({}))
  return { status: r.status, n: (j.items ?? []).length }
})
await page.screenshot({ path: `${SHOTS}/07-search-multiword.png` })
check('multi-word search returns rows', hits >= 2 && wireSearch.status === 200 && wireSearch.n >= 2,
  `ui-hits=${hits}/2 wire(q=report 2)=${wireSearch.n}`)

// 8. /admin/users shows rows (envelope fix)
await page.goto(`${BASE}/admin/users`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(2000)
const usersTxt = await page.locator('body').innerText()
check('/admin/users shows rows', usersTxt.includes(EMAIL), usersTxt.includes(EMAIL) ? EMAIL + ' card present' : 'email not found')
await page.screenshot({ path: `${SHOTS}/08-admin-users.png` })

// 9. dark-mode preference persists across reload.
// (a) PATCH theme=dark through the app API; (b) hard reload SAME context;
// (c) FRESH context (clean localStorage — the real persistence scenario) ->
// login -> html class must be 'dark' (server prefs win over empty local storage).
await page.evaluate(async () => {
  await fetch('/api/v1/auth/me/preferences', {
    method: 'PATCH', credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ theme: 'dark' }),
  })
})
await page.goto(`${BASE}/inbox`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(2500)
const darkState = await page.evaluate(() => ({
  cls: document.documentElement.className,
  ls: localStorage.getItem('nuxt-color-mode'),
}))
const prefsWire = await page.evaluate(async () => {
  const r = await fetch('/api/v1/auth/me/preferences', { credentials: 'include' })
  return await r.json().catch(() => null)
})
await page.screenshot({ path: `${SHOTS}/09-dark-mode-reload.png` })
const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const p2 = await ctx2.newPage()
p2.setDefaultTimeout(12000)
p2.on('pageerror', e => pageErrors.push('[ctx2] ' + String(e).slice(0, 200)))
await p2.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
await p2.fill('input[type="email"]', EMAIL)
await p2.fill('input[type="password"]', PW)
await p2.click('button[type="submit"]')
try { await p2.waitForURL(/inbox/, { timeout: 12000 }) } catch {}
await p2.waitForTimeout(3000)
const freshDark = await p2.evaluate(() => ({
  url: location.pathname,
  cls: document.documentElement.className,
  ls: localStorage.getItem('nuxt-color-mode'),
}))
await p2.screenshot({ path: `${SHOTS}/09b-dark-fresh-context.png` })
await ctx2.close()
check('dark-mode preference persists across reload',
  prefsWire?.preferences?.theme === 'dark' && freshDark.cls.includes('dark'),
  `same-ctx=${JSON.stringify(darkState)} fresh-ctx=${JSON.stringify(freshDark)} wire=${JSON.stringify(prefsWire?.preferences)}`)

// 10. live/events ring serves ingested events (poll fallback wire)
const liveWire = await page.evaluate(async () => {
  const r = await fetch('/api/v1/live/events?since=0', { credentials: 'include' })
  const j = await r.json().catch(() => ({}))
  return { status: r.status, n: (j.events ?? []).length, nextSeq: j.nextSeq }
})
check('GET /live/events ring serves events', liveWire.status === 200 && liveWire.n > 0, JSON.stringify(liveWire))

check('0 pageerrors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '))
await browser.close()

const failed = results.filter(r => !r.ok)
console.log(`\nLIVE MATRIX: ${results.length - failed.length}/${results.length} PASS`)
if (failed.length) { console.log('FAILED:'); for (const f of failed) console.log(' -', f.name, '—', f.evidence) }
process.exit(failed.length ? 1 : 0)
