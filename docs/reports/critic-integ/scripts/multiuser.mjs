// MULTI-USER VISIBILITY MATRIX through the app proxy.
// admin sees all; u2 sees u2+team only; u3 sees u3+team only; anonymous sees only its allow-rule match.
// Probes: inbox rows, direct message URL guess, search, threads, sidebar counts, /live/events content, cursor abuse.
import { writeFileSync, existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { APP, ADMIN_EMAIL, ADMIN_PW, USER_PW, SHOTS } from './secrets.mjs'
import { pwLogin } from './pw_login.mjs'
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json')
const { chromium } = require('playwright')
const STATE = 'C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/state.json'
let state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {}
const results = []
const pageErrors = []
const failedReqs = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 240) : ''}`) }

const browser = await chromium.launch()

async function loginRetry(page, email, pw) {
  let r
  for (let i = 0; i < 3; i++) {
    r = await pwLogin(page, email, pw)
    if (r.url.includes('/inbox')) return r
    await page.waitForTimeout(700)
  }
  return r
}

// ---- admin context: get message ids + create anonymous allow rule ----
const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const adminPage = await adminCtx.newPage()
adminPage.setDefaultTimeout(12000)
adminPage.on('pageerror', e => pageErrors.push(['admin', String(e).slice(0, 250)]))
const login = await loginRetry(adminPage, ADMIN_EMAIL, ADMIN_PW)
check('admin login', login.url.includes('/inbox'), login.url)
// anonymous allow rule for 'public notice'
const existingRules = await (await adminCtx.request.get(`${APP}/api/v1/admin/rules`)).json()
const hasAnonRule = (existingRules.items ?? []).some(r => r.targets?.some(t => t.kind === 'anonymous') && r.kind === 'allow' && JSON.stringify(r.match).includes('public notice'))
const anonRule = hasAnonRule ? { status: () => 201 } : await adminCtx.request.post(`${APP}/api/v1/admin/rules`, { data: { kind: 'allow', targets: [{ kind: 'anonymous' }], match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'public notice' }] }, enabled: true } })
check('anonymous allow-rule present', anonRule.status() === 201, anonRule.status())
const msgList = await (await adminCtx.request.get(`${APP}/api/v1/messages?limit=50`)).json()
const bySubject = {}
for (const m of msgList.items ?? []) bySubject[m.subject] = m.id
state.msgIds = bySubject
writeFileSync(STATE, JSON.stringify(state, null, 2))
check('admin wire lists all 5 seeds', Object.keys(bySubject).length >= 5, Object.keys(bySubject).join(' | '))

// admin UI inbox rows
await adminPage.goto(`${APP}/inbox`, { waitUntil: 'domcontentloaded' })
await adminPage.waitForTimeout(1500)
const adminRows = await adminPage.locator('main').allInnerTexts().catch(() => [])
const adminRowText = adminRows.join('\n')
const adminHasAll = ['u2-only memo for alpha', 'u3-only memo for beta', 'team bulletin weekly digest', 'topsecret operation notes', 'public notice for anonymous'].every(s => adminRowText.includes(s))
await adminPage.screenshot({ path: `${SHOTS}/13-admin-inbox.png` })
// fallback: count via wire if UI selectors miss
check('admin UI inbox shows 5 seeds', adminHasAll, adminHasAll ? '' : 'rowtexts=' + adminRowText.slice(0, 200))

// ---- u2 context ----
const u2Ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const u2 = await u2Ctx.newPage()
u2.setDefaultTimeout(12000)
u2.on('pageerror', e => pageErrors.push(['u2', String(e).slice(0, 250)]))
u2.on('response', r => { if (r.status() >= 400 && r.url().includes('/api/v1/')) failedReqs.push(['u2', r.request().method(), r.url().replace(APP, ''), r.status()]) })
const l2 = await loginRetry(u2, 'u2@mc.test', USER_PW)
check('u2 login via app form', l2.url.includes('/inbox'), l2.url)
await u2.waitForTimeout(1200)
const u2Wire = await (await u2Ctx.request.get(`${APP}/api/v1/messages?limit=50`)).json()
const u2Subjects = (u2Wire.items ?? []).map(m => m.subject)
check('u2 sees ONLY u2+team (wire)', u2Subjects.length === 2 && u2Subjects.includes('u2-only memo for alpha') && u2Subjects.includes('team bulletin weekly digest'), JSON.stringify(u2Subjects))
const u2Text = await u2.locator('main').innerText()
check('u2 UI inbox shows its 2, not others', u2Text.includes('u2-only memo') && u2Text.includes('team bulletin') && !u2Text.includes('u3-only') && !u2Text.includes('topsecret') && !u2Text.includes('public notice'), u2Text.slice(0, 300).replace(/\n/g, ' | '))
await u2.screenshot({ path: `${SHOTS}/14-u2-inbox.png` })
// direct URL guess to u3's message
const m2id = bySubject['u3-only memo for beta']
const wireProbe = await u2Ctx.request.get(`${APP}/api/v1/messages/${m2id}`)
check('u2 fetch of u3 message id -> 404 (no existence leak)', wireProbe.status() === 404, `${wireProbe.status()} ${(await wireProbe.text()).slice(0, 120)}`)
await u2.goto(`${APP}/messages/${m2id}`, { waitUntil: 'domcontentloaded' })
await u2.waitForTimeout(1500)
const detailText = (await u2.locator('main').innerText()).toLowerCase()
check('u2 direct /messages/<u3id> UI shows not-found, not content', !detailText.includes('u3body-77') && (detailText.includes('not found') || detailText.includes('404') || detailText.includes('could not') || detailText.includes('error') || detailText.includes('no visible')), detailText.slice(0, 250).replace(/\n/g, ' | '))
await u2.screenshot({ path: `${SHOTS}/15-u2-guess-u3-url.png` })
// attachment/raw URL probes on u3's message as u2
const rawProbe = await u2Ctx.request.get(`${APP}/api/v1/messages/${m2id}/raw`)
check('u2 GET /messages/<u3id>/raw -> 404', rawProbe.status() === 404, rawProbe.status())
// search
const s1 = await (await u2Ctx.request.get(`${APP}/api/v1/search?q=${encodeURIComponent('topsecret')}`)).json()
check('u2 search topsecret -> 0 hits', (s1.items ?? []).length === 0, JSON.stringify(s1).slice(0, 160))
const s2 = await (await u2Ctx.request.get(`${APP}/api/v1/search?q=${encodeURIComponent('memo')}`)).json()
check('u2 search memo -> 1 hit (own only)', (s2.items ?? []).length === 1 && s2.items[0].subject.includes('u2-only'), JSON.stringify((s2.items ?? []).map(m => m.subject)))
// search UI
await u2.goto(`${APP}/inbox?`, { waitUntil: 'domcontentloaded' })
const searchBox = u2.locator('input[placeholder*="earch"], input[type="search"]').first()
if (await searchBox.count()) { await searchBox.fill('topsecret'); await u2.waitForTimeout(1200); const st = (await u2.locator('main').innerText()).toLowerCase(); check('u2 search UI for topsecret shows empty state', !st.includes('topsecret operation notes'), st.slice(0, 200).replace(/\n/g, ' | ')) }
// threads
const th = await (await u2Ctx.request.get(`${APP}/api/v1/threads`)).json()
check('u2 threads scoped to own 2', (th.items ?? []).length === 2, JSON.stringify(th.items ?? []).slice(0, 220))
// folders/counts
const fc = await (await u2Ctx.request.get(`${APP}/api/v1/folders/counts`)).json()
check('u2 folders/counts = 2 total', JSON.stringify(fc).includes('"2"') || Object.values(fc.totals ?? {}).some(v => v === 2), JSON.stringify(fc).slice(0, 300))
// live/events visibility filter
const live = await (await u2Ctx.request.get(`${APP}/api/v1/live/events?since=0`)).json()
const liveSubjects = (live.events ?? []).filter(e => e.event.type === 'message_ingested').map(e => e.event.message.subject)
check('u2 /live/events contains only visible ingests', liveSubjects.length >= 2 && liveSubjects.every(s => ['u2-only memo for alpha', 'team bulletin weekly digest'].includes(s)), JSON.stringify(liveSubjects))
// cursor abuse
const pg1 = await (await u2Ctx.request.get(`${APP}/api/v1/messages?limit=1`)).json()
const cur = pg1.nextCursor
const pg2 = cur ? await (await u2Ctx.request.get(`${APP}/api/v1/messages?limit=1&cursor=${cur}`)).json() : {}
check('cursor paging stays within u2 visibility', pg1.items?.length === 1 && pg2.items?.length === 1 && pg2.items[0].id !== pg1.items[0].id, JSON.stringify([pg1.items?.[0]?.subject, pg2.items?.[0]?.subject]))
const bogus = await u2Ctx.request.get(`${APP}/api/v1/messages?cursor=${encodeURIComponent('bm90LWEtbnVtYmVy')}`)
check('bogus cursor -> 400 VALIDATION envelope', bogus.status() === 400 && (await bogus.text()).includes('VALIDATION'), bogus.status())
const bigCur = await (await u2Ctx.request.get(`${APP}/api/v1/messages?cursor=${encodeURIComponent(Buffer.from('999999').toString('base64url'))}`)).json()
check('far cursor -> empty items (no leak)', (bigCur.items ?? []).length === 0, JSON.stringify(bigCur).slice(0, 140))

// ---- u3 context ----
const u3Ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const u3 = await u3Ctx.newPage()
u3.setDefaultTimeout(12000)
u3.on('pageerror', e => pageErrors.push(['u3', String(e).slice(0, 250)]))
const l3 = await loginRetry(u3, 'u3@mc.test', USER_PW)
check('u3 login via app form', l3.url.includes('/inbox'), l3.url)
await u3.waitForTimeout(1000)
const u3Wire = await (await u3Ctx.request.get(`${APP}/api/v1/messages?limit=50`)).json()
const u3Subjects = (u3Wire.items ?? []).map(m => m.subject)
check('u3 sees ONLY u3+team', u3Subjects.length === 2 && u3Subjects.includes('u3-only memo for beta') && u3Subjects.includes('team bulletin weekly digest'), JSON.stringify(u3Subjects))
const u3Text = await u3.locator('main').innerText()
check('u3 UI never shows u2 memo', !u3Text.includes('u2-only memo'), '')
await u3.screenshot({ path: `${SHOTS}/16-u3-inbox.png` })
// u3 tries u2's id
const m1id = bySubject['u2-only memo for alpha']
const p = await u3Ctx.request.get(`${APP}/api/v1/messages/${m1id}`)
check('u3 fetch of u2 message -> 404', p.status() === 404, p.status())

// ---- anonymous context ----
const anonCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const anon = await anonCtx.newPage()
anon.setDefaultTimeout(12000)
anon.on('pageerror', e => pageErrors.push(['anon', String(e).slice(0, 250)]))
const anonWire = await (await anonCtx.request.get(`${APP}/api/v1/messages?limit=50`)).json()
const anonSubjects = (anonWire.items ?? []).map(m => m.subject)
check('anonymous (restricted seed + one allow rule) sees ONLY public notice', anonSubjects.length === 1 && anonSubjects[0] === 'public notice for anonymous', JSON.stringify(anonSubjects))
const anonLive = await (await anonCtx.request.get(`${APP}/api/v1/live/events?since=0`)).json()
const anonLiveSubjects = (anonLive.events ?? []).filter(e => e.event.type === 'message_ingested').map(e => e.event.message.subject)
check('anonymous /live/events filtered to its rule', anonLiveSubjects.every(s => s === 'public notice for anonymous') && anonLiveSubjects.length === 1, JSON.stringify(anonLiveSubjects))

console.log('\npageerrors:', pageErrors.length, JSON.stringify(pageErrors.slice(0, 6)))
console.log('failed api reqs:', JSON.stringify(failedReqs.slice(0, 20)))
writeFileSync(STATE.replace('state.json', 'wire-multiuser.json'), JSON.stringify({ results, pageErrors, failedReqs }, null, 1))
await browser.close()
