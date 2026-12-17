// fix-round-4 verification probe — runs against the PROD build on PORT 3110.
// Proves: F1 archive evicts row + undo restores; F3 token create/show-once/revoke;
// F4 <mark> highlight; F2 groups icon intact; F6 label association; F7 muted
// contrast >= 4.5; F8 mobile tap targets >= 28px; F5 anon hint; F9 verb rename.
import { createRequire } from 'module';
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json');
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:3110';
const OUT = new URL('./logs/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
import { mkdirSync, writeFileSync } from 'node:fs';
mkdirSync(OUT, { recursive: true });

const results = [];
function rec(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name} — ${detail}`);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

function relLum(c) {
  const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null;
  const p = m[1].split(/[, ]+/).map(Number); const a = p.length > 3 ? p[3] : 1;
  const [r, g, b] = p.slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(fg, bg) {
  const l1 = relLum(fg), l2 = relLum(bg);
  if (l1 == null || l2 == null) return null;
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
ctx.setDefaultTimeout(15000);
const p = await ctx.newPage();
const consoleWarns = [];
p.on('console', m => { if (m.type() === 'warning' || m.type() === 'error') consoleWarns.push(m.text().slice(0, 200)); });
p.on('pageerror', e => consoleWarns.push('PAGEERROR ' + String(e).slice(0, 200)));

// ---- login as admin ----
await p.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
await p.locator('button', { hasText: /^Admin$/ }).first().click();
await p.locator('button', { hasText: /^Sign in$/ }).click();
await p.waitForURL(/\/inbox/);
const modal = p.locator('[role="alertdialog"]');
if (await modal.isVisible().catch(() => false)) await modal.locator('button', { hasText: 'Keep anonymous access' }).click();
await sleep(1500);

// ================= F1: archive eviction + undo =================
const totalText = () => p.locator('text=/^\\d+ messages?$/').last().innerText();
const rowCountBefore = await p.locator('[role="list"] > div, [role="list"] > *').count();
const totalBefore = await totalText();
await p.keyboard.press('j'); // select first row
await sleep(400);
await p.keyboard.press('e'); // archive
await sleep(600);
const totalAfter = await totalText().catch(() => '(gone)');
const rowCountAfter = await p.locator('[role="list"] > div, [role="list"] > *').count();
rec('F1 archive evicts without reload',
  totalBefore !== totalAfter && rowCountAfter <= rowCountBefore,
  `total "${totalBefore}" -> "${totalAfter}", rows ${rowCountBefore} -> ${rowCountAfter}`);
// no row should now carry an Archive badge in inbox
const badgeArchiveInInbox = await p.locator('[role="list"] >> text=Archive').count();
rec('F1 no stale Archive-badged row in inbox', badgeArchiveInInbox === 0, `badge rows=${badgeArchiveInInbox}`);
// undo via toast action
const undoBtn = p.locator('button', { hasText: /^Undo$/ });
const undoSeen = await undoBtn.count();
if (undoSeen) {
  await undoBtn.first().click();
  await sleep(900);
  const totalRestored = await totalText();
  rec('F1 undo restores row', totalRestored === totalBefore, `total back to "${totalRestored}"`);
} else {
  rec('F1 undo restores row', false, 'undo button not found in toast');
}

// also archive via MessageView button in split mode? keep keyboard path — same composable.

// ================= F4: search <mark> highlight =================
await p.fill('input[aria-label="Search mail"]', 'Workflow');
await sleep(1200);
const marks = await p.locator('[role="list"] mark').count();
const markText = marks ? await p.locator('[role="list"] mark').first().innerText() : '';
rec('F4 search shows <mark> highlights', marks > 0 && /workflow/i.test(markText), `marks=${marks} first="${markText}"`);
// XSS-safety: query with markup must not inject html
await p.fill('input[aria-label="Search mail"]', '<img src=x>');
await sleep(1200);
const injected = await p.locator('[role="list"] img[src="x"]').count();
rec('F4 highlight is XSS-safe', injected === 0, `injected imgs=${injected}`);
await p.fill('input[aria-label="Search mail"]', '');
await sleep(900);

// ================= F2: groups icon renders =================
await p.goto(`${BASE}/admin/groups`, { waitUntil: 'networkidle' });
await sleep(600);
const iconInfo = await p.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find(b => b.textContent?.includes('Create group'));
  const sp = btn?.querySelector('span');
  const cs = sp ? getComputedStyle(sp) : null;
  return { found: !!btn, mask: cs ? cs.maskImage || cs.webkitMaskImage : null, maskName: sp?.getAttribute('data-icon') ?? null };
});
rec('F2 groups create icon renders', iconInfo.found && iconInfo.mask && iconInfo.mask !== 'none', JSON.stringify(iconInfo));
const iconWarns = consoleWarns.filter(w => /failed to load icon|Cannot find imported icon/i.test(w));
rec('F2 no icon load warnings', iconWarns.length === 0, JSON.stringify(iconWarns));
await p.screenshot({ path: OUT + 'groups-icon.png', fullPage: false });

// ================= F9: filter action verb =================
await p.goto(`${BASE}/settings`, { waitUntil: 'networkidle' });
await sleep(800);
const addLabelBtn = await p.locator('button', { hasText: /^Add label$/ }).count();
const oldVerb = await p.locator('text=/Move to label/i').count();
rec('F9 verb renamed to additive "Add label"', addLabelBtn >= 1 && oldVerb === 0, `add-label buttons=${addLabelBtn}, old-verb=${oldVerb}`);

// ================= F3: API tokens =================
const tokensSection = await p.locator('h2', { hasText: 'API tokens' }).count();
rec('F3 API tokens section present', tokensSection === 1, `h2 count=${tokensSection}`);
const seededRow = await p.locator('text=demo-admin').count();
rec('F3 seeded token listed (masked)', seededRow === 1, `demo-admin row=${seededRow}`);
const bodyHasPlaintext = await p.evaluate(() => /mc_demo_admin/.test(document.body.innerText));
rec('F3 list never shows plaintext', !bodyHasPlaintext, 'body contains mc_demo_admin: ' + bodyHasPlaintext);
// create
await p.fill('[data-testid="token-label"]', 'probe-token');
await p.locator('button', { hasText: 'Create token' }).click();
await sleep(900);
const plaintext = await p.locator('[data-testid="token-plaintext"]').innerText().catch(() => '');
rec('F3 create shows full token once', /^mc_[A-Za-z0-9_-]{20,}$/.test(plaintext), `token="${plaintext.slice(0, 14)}…"`);
const onceWarn = await p.locator('text=/shown only once/i').count();
const copyBtn = await p.locator('button', { hasText: 'Copy token' }).count();
rec('F3 show-once warning + copy button', onceWarn >= 1 && copyBtn >= 1, `warn=${onceWarn} copy=${copyBtn}`);
// reload -> plaintext gone, token listed by label+prefix
await p.reload({ waitUntil: 'networkidle' });
await sleep(800);
const plaintextAfterReload = await p.locator('[data-testid="token-plaintext"]').count();
const listed = await p.locator('text=probe-token').count();
rec('F3 after reload: token listed masked, plaintext gone', plaintextAfterReload === 0 && listed >= 1, `plaintext=${plaintextAfterReload}, listed=${listed}`);
// revoke
await p.locator('[aria-label^="Revoke token probe-token"]').click();
await sleep(900);
const stillListed = await p.locator('text=probe-token').count();
rec('F3 revoke removes token from list', stillListed === 0, `remaining rows=${stillListed}`);
// sidebar/drawer nav entry
const sideSettings = await p.locator('aside >> button', { hasText: /Settings/ }).count();
rec('F3 sidebar Settings nav entry', sideSettings >= 1, `count=${sideSettings}`);

// ================= F6: Bound target label association =================
await p.goto(`${BASE}/admin/webhooks`, { waitUntil: 'networkidle' });
await sleep(600);
await p.locator('button', { hasText: 'Add webhook' }).click();
await sleep(700);
let accName = null;
try {
  const t = p.getByLabel('Bound target');
  await t.waitFor({ state: 'attached', timeout: 3000 });
  accName = await t.evaluate(el => el.getAttribute('id') + '|' + (el.getAttribute('aria-label') ?? '') + '|' + el.tagName);
} catch { /* association missing */ }
rec('F6 Bound target reachable via getByLabel', !!accName, `target=${accName}`);
await p.keyboard.press('Escape');

// ================= F7: muted contrast (light) =================
await p.goto(`${BASE}/inbox`, { waitUntil: 'networkidle' });
await sleep(800);
const muted = await p.evaluate(() => {
  const el = document.querySelector('.text-muted');
  if (!el) return null;
  const cs = getComputedStyle(el);
  let bg = cs.backgroundColor; let n = el;
  while (n && (bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent')) { n = n.parentElement; if (n) bg = getComputedStyle(n).backgroundColor; }
  return { fg: cs.color, bg, cls: document.documentElement.className };
});
const r = muted ? ratio(muted.fg, muted.bg) : null;
rec('F7 light text-muted >= 4.5:1', r !== null && r >= 4.5, `fg=${muted?.fg} bg=${muted?.bg} ratio=${r?.toFixed(2)} html="${muted?.cls}"`);
if (muted?.cls?.includes('dark')) {
  const rd = ratio(muted.fg, muted.bg);
  rec('F7 dark text-muted stays >= 4.5:1', rd >= 4.5, `ratio=${rd?.toFixed(2)}`);
}

// ================= F5: anon empty-state hint =================
const anon = await b.newContext({ viewport: { width: 1440, height: 900 } });
const ap = await anon.newPage();
await ap.goto(`${BASE}/inbox`, { waitUntil: 'networkidle' });
await sleep(1200);
// restrict anon visibility via admin settings to force the empty state
await p.goto(`${BASE}/admin/settings`, { waitUntil: 'networkidle' });
await sleep(700);
const pmodal = p.locator('[role="alertdialog"]');
if (await pmodal.isVisible().catch(() => false)) { await pmodal.locator('button', { hasText: 'Keep anonymous access' }).click(); await sleep(500); }
// find the seeded anon-visibility switch by aria
const seedSw = p.locator('[aria-checked]').first();
await seedSw.click().catch(() => {});
await sleep(1000);
await ap.reload({ waitUntil: 'networkidle' });
await sleep(1200);
const anonEmpty = await ap.locator('text=Inbox zero').count();
const anonHintSim = await ap.locator('text=/Try the simulate button/').count();
const anonHintSignIn = await ap.locator('text=/Sign in to simulate/').count();
rec('F5 anon empty state hides simulate hint', anonEmpty >= 1 && anonHintSim === 0 && anonHintSignIn >= 1,
  `empty=${anonEmpty} sim-hint=${anonHintSim} sign-in-hint=${anonHintSignIn}`);
await seedSw.click().catch(() => {}); // restore
await sleep(800);
await anon.close();

// ================= F8: mobile tap targets >= 28px =================
const mob = await b.newContext({ viewport: { width: 390, height: 844 } });
const mp = await mob.newPage();
await mp.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
await mp.locator('button', { hasText: /^Alice/ }).first().click();
await mp.locator('button', { hasText: /^Sign in$/ }).click();
await mp.waitForURL(/\/inbox/, { timeout: 10000 }).catch(() => {});
const mmodal = mp.locator('[role="alertdialog"]');
if (await mmodal.isVisible().catch(() => false)) await mmodal.locator('button', { hasText: 'Keep anonymous access' }).click();
await sleep(1500);
const smalls = await mp.evaluate(() => {
  return [...document.querySelectorAll('button')]
    .filter(bt => { const r = bt.getBoundingClientRect(); return r.width && (r.height < 28 || r.width < 28) && bt.closest('aside') === null; })
    .map(bt => ({ label: bt.getAttribute('aria-label') || bt.textContent?.trim().slice(0, 20) || '?', w: Math.round(bt.getBoundingClientRect().width), h: Math.round(bt.getBoundingClientRect().height) }));
});
rec('F8 mobile /inbox buttons >= 28px', smalls.length === 0, JSON.stringify(smalls));
await mp.screenshot({ path: OUT + 'mobile-inbox.png' });
await mob.close();

// ================= console hygiene =================
const appErrors = consoleWarns.filter(w => !/Failed to load resource/i.test(w));
rec('console: no app warnings/errors during probe', appErrors.length === 0, JSON.stringify(appErrors.slice(0, 5)));

writeFileSync(OUT + 'probe-round4.json', JSON.stringify({ results, pass: results.every(r => r.pass) }, null, 2));
console.log(results.every(r => r.pass) ? 'ALL PROBES PASS' : 'SOME PROBES FAILED');
await b.close();
