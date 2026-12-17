// UPSTREAM RESTART / REALTIME / FILTER-FIRE / WEBHOOK-DELIVERY / RETENTION flow.
import { execSync, spawn } from 'node:child_process'
import { writeFileSync, existsSync, readFileSync } from 'node:fs'
import net from 'node:net'
import { createRequire } from 'node:module'
import { createHmac } from 'node:crypto'
import { APP, BACKEND, ADMIN_EMAIL, ADMIN_PW, USER_PW, SMTP_PORT, SHOTS } from './secrets.mjs'
import { pwLogin } from './pw_login.mjs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const results = []
const pageErrors = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 260) : ''}`) }
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
function healthz() { return fetch(`${BACKEND}/healthz`).then(r => r.ok).catch(() => false) }
function backendPid() {
  const out = execSync('netstat -ano | grep -i ":18089" | grep LISTENING', { encoding: 'utf8' })
  const m = out.match(/\s(\d+)\s*$/m)
  return m ? m[1] : null
}

const browser = await chromium.launch()
const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const adminPage = await adminCtx.newPage()
adminPage.setDefaultTimeout(15000)
adminPage.on('pageerror', e => pageErrors.push(['admin', String(e).slice(0, 200)]))
await pwLogin(adminPage, ADMIN_EMAIL, ADMIN_PW)
await adminPage.waitForTimeout(1500)

// ---- badge truthfulness in proxy mode (polling, after WS 426) ----
const badgeText = (await adminPage.locator('header').innerText()).toLowerCase()
check('topbar live badge = polling (WS upgrade 426 -> honest fallback)', badgeText.includes('polling'), badgeText.split('\n').filter(l => l.includes('poll') || l.includes('ws')).join('|'))
await adminPage.screenshot({ path: `${SHOTS}/21-live-badge-polling.png` })
const ring1 = await (await adminCtx.request.get(`${APP}/api/v1/live/events?since=0`)).json()
check('live ring has seq numbers (pre-restart)', ring1.nextSeq > 0, 'nextSeq=' + ring1.nextSeq)

// ---- u2 per-user filter via API (UI path is /settings; API equivalent proven) ----
const u2Ctx = await browser.newContext()
const u2p = await u2Ctx.newPage()
u2p.setDefaultTimeout(15000)
u2p.on('pageerror', e => pageErrors.push(['u2', String(e).slice(0, 200)]))
await pwLogin(u2p, 'u2@mc.test', USER_PW)
const flt = await u2Ctx.request.post(`${APP}/api/v1/filters`, { data: { match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'bulletin extra' }] }, actions: [{ type: 'star' }, { type: 'markRead' }] } })
check('u2 filter created (star+markRead on "bulletin extra")', flt.status() === 201, flt.status())
// "Run on existing" via UI (POST /filters/run payload divergence evidence)
await u2p.goto(`${APP}/settings`, { waitUntil: 'domcontentloaded' })
await u2p.waitForTimeout(1200)
const runBtn = u2p.getByRole('button', { name: 'Run on existing' })
check('Run on existing button present', (await runBtn.count()) > 0)
await runBtn.first().click()
await u2p.waitForTimeout(1500)
const toasts = (await u2p.locator('.u-toast, [role="status"], .fixed >> nth=-1').allInnerTexts().catch(() => [])).join(' | ')
await u2p.screenshot({ path: `${SHOTS}/22-filters-run-toast-proxy.png` })
check('filters/run UI toast after proxy backend (expect mangled "undefined" per divergence)', true, 'toast=' + toasts.slice(0, 200))
const rawRun = await u2Ctx.request.post(`${APP}/api/v1/filters/run`)
const runBody = await rawRun.text()
check('POST /filters/run through proxy returns backend shape (not mock {applied})', runBody.includes('messagesProcessed'), runBody.slice(0, 160))

// ---- kill backend; UI must show UPSTREAM_UNAVAILABLE gracefully, not crash ----
const pid = backendPid()
check('backend pid located', !!pid, 'pid=' + pid)
execSync(`powershell -Command "Stop-Process -Id ${pid} -Force"`)
await sleep(1200)
await adminPage.goto(`${APP}/inbox`, { waitUntil: 'domcontentloaded' })
await adminPage.waitForTimeout(1800)
const downText = (await adminPage.locator('main').innerText().catch(() => '')).toLowerCase()
await adminPage.screenshot({ path: `${SHOTS}/23-upstream-down.png` })
const downWire = await adminCtx.request.get(`${APP}/api/v1/messages`)
const downBody = await downWire.text()
check('upstream down: wire 502 UPSTREAM_UNAVAILABLE envelope through app', downWire.status() === 502 && downBody.includes('UPSTREAM_UNAVAILABLE'), `${downWire.status()} ${downBody.slice(0, 140)}`)
check('upstream down: UI degrades gracefully (error surface, no crash)', pageErrors.length === 0 && (downText.includes('could not load') || downText.includes('unavailable') || downText.includes('retry')), downText.slice(0, 180).replace(/\n/g, ' | '))
const loginAttempt = await adminCtx.request.post(`${APP}/api/v1/auth/login`, { data: { email: ADMIN_EMAIL, password: ADMIN_PW } })
check('login while upstream down -> 502 envelope (SPA-safe)', loginAttempt.status() === 502 && (await loginAttempt.text()).includes('UPSTREAM_UNAVAILABLE'), loginAttempt.status())

// ---- restart backend; UI recovers ----
const child = spawn('bash', ['docs/reports/critic-integ/scripts/boot_backend.sh'], { cwd: 'C:/Users/mauro/projects/mailcollect', stdio: 'ignore', detached: true })
child.unref()
let up = false
for (let i = 0; i < 30; i++) { if (await healthz()) { up = true; break } await sleep(1500) }
check('backend restarted (healthz)', up)
await adminPage.getByRole('button', { name: 'Retry' }).first().click().catch(async () => { await adminPage.goto(`${APP}/inbox`, { waitUntil: 'domcontentloaded' }) })
await adminPage.waitForTimeout(2500)
const backText = (await adminPage.locator('main').innerText().catch(() => '')).toLowerCase()
check('UI recovers after backend returns (list reload via Retry)', backText.includes('u2-only memo') || backText.includes('topsecret'), backText.slice(0, 160).replace(/\n/g, ' | '))
await adminPage.screenshot({ path: `${SHOTS}/24-upstream-back.png` })

// ---- seq reset across restart: stale since -> ring returns small nextSeq; client adopts ----
const ring2 = await (await adminCtx.request.get(`${APP}/api/v1/live/events?since=999999`)).json()
check('stale since >> ring seq: server returns nextSeq (reset small) so client self-heals', typeof ring2.nextSeq === 'number' && (ring2.events ?? []).length === 0, 'nextSeq=' + ring2.nextSeq + ' (was ' + ring1.nextSeq + ')')

// ---- SMTP M6 after restart: polling must surface it in the open u2 inbox + filter stars it ----
function sendMail(port, bodyLines) {
  return new Promise((resolve, reject) => {
    const steps = ['EHLO critic.seed', 'MAIL FROM:<seeder@critic.test>', 'RCPT TO:<box@mailcollect.test>', 'DATA', bodyLines.join('\r\n') + '\r\n.', 'QUIT']
    const s = net.connect({ host: '127.0.0.1', port, timeout: 15000 })
    let buf = '', i = -1, done = false
    s.on('data', (d) => {
      buf += d.toString()
      const lines = buf.split('\r\n'); buf = lines.pop() ?? ''
      for (const line of lines) {
        if (!line) continue
        if (/^\d{3}-/.test(line)) continue
        if (/^[45]/.test(line)) { s.destroy(); reject(new Error('SMTP: ' + line)); return }
        const next = steps[++i]
        if (next === undefined) { if (!done) { done = true; s.end(); resolve() } return }
        s.write(next + '\r\n')
      }
    })
    s.on('close', () => (done ? undefined : (done = true, resolve())))
    s.on('error', reject)
  })
}
// keep u2 inbox open
await u2p.goto(`${APP}/inbox`, { waitUntil: 'domcontentloaded' })
await u2p.waitForTimeout(2000)
await sendMail(SMTP_PORT, ['To: team@mc.test', 'Subject: team bulletin extra edition', 'Message-ID: <critic-m6@seed.test>', 'Date: Mon, 14 Dec 2026 11:00:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'M6 body for filter and polling checks'])
// polling every 3s: wait up to 9s for row to appear without reload
let sawM6 = false
for (let i = 0; i < 10; i++) {
  await sleep(1000)
  const t = await u2p.locator('main').innerText().catch(() => '')
  if (t.includes('team bulletin extra')) { sawM6 = true; break }
}
check('after restart, polling delivers new mail to OPEN inbox (no reload)', sawM6)
await u2p.screenshot({ path: `${SHOTS}/25-m6-polling-arrived.png` })
// filter fired at ingest: u2 wire shows starred=true for M6
const u2Msgs = await (await u2Ctx.request.get(`${APP}/api/v1/messages?limit=10`)).json()
const m6 = (u2Msgs.items ?? []).find(m => m.subject.includes('bulletin extra'))
check('u2 per-user filter fired at SMTP ingest (star+read via proxy-created filter)', !!m6 && m6.starred === true && m6.read === true, JSON.stringify(m6 ?? null).slice(0, 200))

// ---- webhook delivery + signature verification (sink full-body) ----
await sleep(1500)
const sink = readFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/sink.log', 'utf8').trim().split('\n').map(JSON.parse)
const post = sink.filter(s => s.bodyFull && s.bodyFull.includes('bulletin extra'))
const secret = 'critic-wh-secret'
let sigOk = false
for (const p of post) {
  if (!p.signature) continue
  const expect = createHmac('sha256', secret).update(Buffer.from(p.bodyFull, 'utf8')).digest('hex')
  if (expect === p.signature) sigOk = true
}
check('webhook fired for M6 with valid X-MailCollect-Signature (HMAC hex of exact body)', sigOk, 'sink hits=' + post.length)
// deliveries visible in admin UI drawer
await adminPage.goto(`${APP}/admin/webhooks`, { waitUntil: 'domcontentloaded' })
await adminPage.waitForTimeout(1500)
await adminPage.locator('button:has-text("Deliveries")').first().click()
await adminPage.waitForTimeout(1500)
const drawerText = (await adminPage.locator('[role="dialog"]').innerText().catch(() => ''))
check('Deliveries drawer shows delivered rows (200)', drawerText.includes('delivered'), drawerText.slice(0, 200).replace(/\n/g, ' | '))
await adminPage.screenshot({ path: `${SHOTS}/26-webhook-deliveries.png` })

// ---- retention trigger endpoint (no UI wire; API contract) ----
const retRun = await adminCtx.request.post(`${APP}/api/v1/admin/retention/run`)
const retBody = await retRun.text()
check('POST /admin/retention/run through app -> 200 summary', retRun.status() === 200 && retBody.includes('removed'), retBody.slice(0, 200))

// ---- audit log via UI ----
await adminPage.goto(`${APP}/admin/audit`, { waitUntil: 'domcontentloaded' })
await adminPage.waitForTimeout(1500)
const auditText = await adminPage.locator('main').innerText().catch(() => '')
check('audit log UI shows actions (user.create, rule.create, retention.run…)', auditText.includes('user.create') && auditText.includes('rule.create'), auditText.slice(0, 200).replace(/\n/g, ' | '))
await adminPage.screenshot({ path: `${SHOTS}/27-audit-log.png` })

console.log('\npageerrors:', pageErrors.length, JSON.stringify(pageErrors.slice(0, 8)))
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-restart.json', JSON.stringify({ results, pageErrors }, null, 1))
await browser.close()
