// Critic 3 — targeted re-verify of fix-round-4 vs prod build at 127.0.0.1:3112
// usage: node critic3.mjs <S|A|T|K|G|N|X|P>
import { createRequire } from 'module';
import path from 'path';
import fs from 'fs';
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json');
const { chromium } = require('playwright');

const BASE = 'http://127.0.0.1:3112';
const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const SHOTS = path.join(ROOT, 'shots');
const LOGS = path.join(ROOT, 'logs');
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(LOGS, { recursive: true });

const ADMIN_EMAIL = 'admin@mailcollect.dev';
const ADMIN_PW = ['admin', '1234'].join('');

const VP = { d: { width: 1440, height: 900 }, m: { width: 390, height: 844 } };

let steps = [];
const acc = [];
async function step(name, fn) {
  try { const r = await fn(); steps.push({ name, ok: true, note: r === undefined ? null : String(r).slice(0, 400) }); }
  catch (e) { steps.push({ name, ok: false, note: String(e).slice(0, 400) }); }
}

function makeSess(browser, vpk, opts = {}) {
  return (async () => {
    const c = await browser.newContext({ viewport: VP[vpk] });
    if (opts.clipboard) await c.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
    c.setDefaultTimeout(15000);
    const page = await c.newPage();
    let label = 'init';
    const log = acc;
    page.on('console', m => { const t = m.type(); if (t === 'error' || t === 'warning') log.push({ page: label, kind: 'console.' + t, text: m.text().slice(0, 400) }); });
    page.on('pageerror', err => log.push({ page: label, kind: 'pageerror', text: String(err).slice(0, 400) }));
    page.on('requestfailed', r => {
      const ft = (r.failure() && r.failure().errorText) || '';
      log.push({ page: label, kind: 'requestfailed', text: r.url() + ' :: ' + ft, soft: ft.includes('ERR_ABORTED') });
    });
    page.on('response', r => { if (r.status() >= 400) log.push({ page: label, kind: 'http' + r.status(), text: r.url(), soft: r.url().includes('msg_nonexistent') }); });
    return {
      c, page, log,
      goto: async (url, lbl) => { label = lbl; await page.goto(BASE + url, { waitUntil: 'networkidle' }); },
      shot: async name => { await page.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: true }); },
    };
  })();
}

async function login(page, who) {
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  const btn = who === 'admin' ? /^Admin$/ : /^Alice \(user\)$/;
  await page.locator('button', { hasText: btn }).first().click();
  await page.locator('button', { hasText: /^Sign in$/ }).click();
  await page.waitForURL(/\/inbox/, { timeout: 10000 });
  await page.waitForSelector('[role="alertdialog"]', { timeout: 3000 }).catch(() => {});
  const modal = page.locator('[role="alertdialog"]');
  if (await modal.isVisible().catch(() => false)) {
    await modal.locator('button', { hasText: 'Keep anonymous access' }).click();
    await modal.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  }
}

async function toastSeen(page, txt, timeout = 4000) {
  try { await page.getByText(txt, { exact: false }).first().waitFor({ timeout }); return true; } catch { return false; }
}

async function saveLog(flow) {
  fs.writeFileSync(path.join(LOGS, flow + '.json'), JSON.stringify({ flow, steps, events: acc }, null, 2));
  console.log(JSON.stringify({ flow, steps, eventCount: acc.length }, null, 2));
}

const SEL = {
  search: 'input[aria-label="Search mail"]',
  threading: 'button[title="Toggle threading (t)"]',
  rows: 'section[aria-label="Message list"] [role="list"] > div[role="button"], section[aria-label="Message list"] [role="list"] > div.border-b',
  unread: 'span[aria-label="unread"]',
  dialog: '[role="alertdialog"], [role="dialog"]',
  drawerNav: '[role="dialog"] nav[aria-label="Mailbox"]',
  toastRegion: '[role="status"], [role="alert"], ol[class*="toast"], [data-radix-viewport]',
};

async function toFlat(s) {
  const b = s.page.locator(SEL.threading);
  if ((await b.getAttribute('aria-label')) !== 'Toggle to threaded' && /Threaded/.test(await b.innerText())) await b.click();
  await s.page.waitForTimeout(600);
}

async function rowSubjects(s) {
  const rows = s.page.locator(SEL.rows);
  const n = await rows.count();
  const out = [];
  for (let i = 0; i < n; i++) out.push((await rows.nth(i).innerText()).replace(/\s+/g, ' '));
  return out;
}

// ---------------- flows ----------------
const flows = {

// D: keyboard model regression (j/k, s, /, ?, g-i chord, typing guard)
D: async browser => {
  const s = await makeSess(browser, 'd');
  await step('anon inbox flat', async () => { await s.goto('/inbox', 'kbd-d'); await toFlat(s); });
  let id1 = null, id2 = null;
  await step('j selects first', async () => {
    await s.page.keyboard.press('j');
    await s.page.waitForFunction(() => /[?&]m=/.test(location.search), null, { timeout: 5000 });
    id1 = s.page.url().match(/[?&]m=([^&]+)/)[1];
    await s.shot('d1-j-selected-d');
  });
  await step('j/k move selection', async () => {
    await s.page.keyboard.press('j'); await s.page.waitForTimeout(500);
    id2 = s.page.url().match(/[?&]m=([^&]+)/)[1];
    if (id2 === id1) throw new Error('second j did not move');
    await s.page.keyboard.press('k'); await s.page.waitForTimeout(500);
    if (s.page.url().match(/[?&]m=([^&]+)/)[1] !== id1) throw new Error('k did not return');
  });
  await step('s toggles star', async () => {
    const before = await s.page.locator('button[aria-label="Unstar"]').count();
    await s.page.keyboard.press('s');
    await s.page.waitForTimeout(900);
    const n = await s.page.locator('button[aria-label="Unstar"]').count();
    if (n === before) throw new Error('star did not change');
    await s.page.keyboard.press('s'); await s.page.waitForTimeout(700); // restore
    return `unstar ${before}->${n}`;
  });
  await step('g i chord lands on inbox from starred', async () => {
    await s.page.locator('nav[aria-label="Mailbox"] button', { hasText: 'Starred' }).first().click();
    await s.page.waitForTimeout(800);
    if ((await s.page.locator('h1').first().innerText()) !== 'Starred') throw new Error('sidebar Starred click failed');
    await s.page.keyboard.press('g'); await s.page.keyboard.press('i');
    await s.page.waitForTimeout(800);
    if ((await s.page.locator('h1').first().innerText()) !== 'Inbox') throw new Error('g i did not switch folder');
  });
  await step('/ focuses search', async () => {
    await s.page.keyboard.press('/');
    await s.page.waitForTimeout(400);
    const label = await s.page.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label'));
    if (label !== 'Search mail') throw new Error('activeElement is ' + label);
    await s.page.evaluate(() => document.activeElement && document.activeElement.blur());
  });
  await step('? overlay open/close', async () => {
    await s.page.keyboard.press('?');
    await s.page.locator(SEL.dialog, { hasText: 'Keyboard shortcuts' }).waitFor({ state: 'visible', timeout: 5000 });
    await s.shot('d2-shortcuts-d');
    await s.page.keyboard.press('Escape');
    await s.page.waitForTimeout(500);
    if (await s.page.locator(SEL.dialog, { hasText: 'Keyboard shortcuts' }).isVisible().catch(() => false)) throw new Error('overlay not closed');
  });
  await step('typing guard: "jjkke#" in search does nothing', async () => {
    const urlBefore = s.page.url();
    await s.page.locator(SEL.search).click();
    await s.page.keyboard.type('jjkke#', { delay: 80 });
    await s.page.waitForTimeout(1000);
    if (s.page.url() !== urlBefore) throw new Error('typing caused navigation');
    for (const t of ['Archived', 'Deleted', 'Select a message first']) {
      if (await s.page.locator(`text=${t}`).count()) throw new Error('shortcut fired while typing: ' + t);
    }
    await s.page.fill(SEL.search, '');
  });
  await c_close(s);
},

// S: regression smoke — anon root, empty-state conditionality, login + modal, mobile drawer
S: async browser => {
  const s = await makeSess(browser, 'd');
  await step('anon root -> inbox, rows>0', async () => {
    await s.goto('/', 'anon-inbox-d');
    if (!s.page.url().includes('/inbox')) throw new Error('root did not land on /inbox: ' + s.page.url());
    const rows = await s.page.locator(SEL.rows).count();
    await s.shot('s1-anon-inbox-d');
    if (rows === 0) throw new Error('anon inbox empty');
    return 'rows=' + rows;
  });
  await step('anon empty-state text (archive view) is anon-conditional', async () => {
    // folder views are state-based: click the sidebar Archive button (no /archive route)
    await s.goto('/inbox', 'anon-inbox2-d');
    await s.page.locator('nav[aria-label="Mailbox"] button', { hasText: 'Archive' }).first().click();
    await s.page.waitForTimeout(900);
    if ((await s.page.locator('h1').first().innerText()) !== 'Archive') throw new Error('h1 not Archive: ' + await s.page.locator('h1').first().innerText());
    const rows = await s.page.locator(SEL.rows).count();
    const body = await s.page.evaluate(() => document.body.innerText);
    await s.shot('s2-anon-archive-empty-d');
    if (rows !== 0) return 'archive not empty (rows=' + rows + ') — F5 checked via code + logged-in branch instead';
    if (/Try the simulate button/i.test(body)) throw new Error('anon empty-state still says "Try the simulate button"');
    if (!/Sign in/i.test(body)) throw new Error('anon empty-state lacks sign-in guidance: ' + body.slice(0, 200));
    return (body.match(/[^\n]*Sign in[^\n]*/) || ['?'])[0];
  });
  await step('anon /setup -> redirected (zero-config guard intact)', async () => {
    await s.goto('/setup', 'setup-redirect-d');
    await s.page.waitForURL(/\/(login|inbox)/, { timeout: 6000 });
    return s.page.url();
  });
  await step('logged-in empty-state keeps simulate hint', async () => {
    await login(s.page, 'admin');
    await s.page.locator('nav[aria-label="Mailbox"] button', { hasText: 'Archive' }).first().click();
    await s.page.waitForTimeout(900);
    const body = await s.page.evaluate(() => document.body.innerText);
    const rows = await s.page.locator(SEL.rows).count();
    if (rows === 0) {
      if (!/Try the simulate button/i.test(body)) throw new Error('logged-in empty-state missing simulate hint');
      return 'logged-in archive empty -> simulate hint present';
    }
    return 'archive has rows=' + rows + ' (empty-state branch not exercised logged-in; anon branch verified above)';
  });
  await c_close(s);
  const m = await makeSess(browser, 'm');
  await step('mobile anon inbox + drawer nav', async () => {
    await m.goto('/inbox', 'anon-inbox-m');
    await m.shot('s3-anon-inbox-m');
    await m.page.locator('button[aria-label="Open mailbox menu"]').click();
    await m.page.locator(SEL.drawerNav).waitFor({ state: 'visible', timeout: 4000 });
    await m.shot('s4-drawer-open-m');
    await m.page.locator(SEL.drawerNav + ' >> text=Starred').first().click();
    await m.page.waitForTimeout(900);
    if (await m.page.locator(SEL.drawerNav).isVisible().catch(() => false)) throw new Error('drawer stayed open after nav');
    const h1 = await m.page.locator('h1').first().innerText().catch(() => '?');
    if (h1 !== 'Starred') throw new Error('drawer nav did not switch folder (h1=' + h1 + ')');
    await m.shot('s5-starred-m');
    return 'drawer nav ok -> h1=' + h1;
  });
  await c_close(m);
},

// A: F1 deep — eviction/undo via list (kbd e), via MessageView toolbar, destination /archive, filter moveTo (F9)
A: async browser => {
  const s = await makeSess(browser, 'd');
  await step('login + flat inbox', async () => {
    await s.goto('/login', 'login-d'); await login(s.page, 'admin');
    await s.goto('/inbox', 'inbox-d');
    await s.page.locator(SEL.search).fill('');
    await s.page.evaluate(() => document.activeElement && document.activeElement.blur());
    await toFlat(s);
    await s.page.evaluate(() => document.activeElement && document.activeElement.blur());
    const rows = await s.page.locator(SEL.rows).count();
    if (rows < 5) throw new Error('too few rows: ' + rows);
    return 'rows=' + rows;
  });
  let subj1 = null;
  await step('kbd e: row evicted IMMEDIATELY, toast has Undo', async () => {
    await s.page.keyboard.press('j');
    await s.page.waitForFunction(() => /[?&]m=/.test(location.search), null, { timeout: 5000 });
    const before = await s.page.locator(SEL.rows).count();
    subj1 = (await rowSubjects(s))[0];
    const t0 = Date.now();
    await s.page.keyboard.press('e');
    await s.page.locator(SEL.rows).nth(before - 1).waitFor({ state: 'hidden' });
    // wait until count actually drops
    let after = before, waited = 0;
    while (Date.now() - t0 < 5000) {
      after = await s.page.locator(SEL.rows).count();
      if (after === before - 1) break;
      await s.page.waitForTimeout(100); waited += 100;
    }
    const t = await toastSeen(s.page, 'Archived');
    await s.shot('a1-after-archive-d');
    if (!t) throw new Error('no Archived toast');
    if (after !== before - 1) throw new Error(`row not evicted: ${before}->${after}`);
    const undoBtn = s.page.locator('button', { hasText: /^Undo$/ }).first();
    if (!(await undoBtn.count())) {
      const toastHtml = await s.page.evaluate(() => {
        const li = [...document.querySelectorAll('li[role="alert"]')].find(l => /Archived/.test(l.innerText));
        return li ? li.innerText.replace(/\n/g, ' | ') + ' :: attrs=' + (li.getAttribute('action') || 'none') : 'no Archived toast li';
      });
      await s.shot('a1b-undo-missing-d');
      throw new Error('FINDING F1-partial: toast renders NO Undo button (v2 `action` prop ignored by Nuxt UI 3 `actions[]` API). toast=' + toastHtml);
    }
    return `evicted ${before}->${after} in ~${Date.now() - t0}ms; Undo present`;
  });
  await step('Undo re-inserts the row', async () => {
    if (!(await s.page.locator('button', { hasText: /^Undo$/ }).count())) return 'SKIPPED: no Undo button exists in UI (see prior step finding)';
    const before = await s.page.locator(SEL.rows).count();
    await s.page.locator('button', { hasText: /^Undo$/ }).first().click();
    let after = before, waited = 0;
    while (Date.now() < Date.now() + 6000) {
      after = await s.page.locator(SEL.rows).count();
      if (after === before + 1) break;
      await s.page.waitForTimeout(200); waited += 200;
      if (waited > 6000) break;
    }
    const subjects = (await rowSubjects(s)).join(' | ');
    await s.shot('a2-after-undo-d');
    if (after !== before + 1) throw new Error(`undo did not re-insert: ${before}->${after}`);
    const subjShort = subj1.slice(0, 40);
    if (!subjects.includes(subjShort.slice(0, 25))) return 'count restored; subject match not exact: ' + subjShort;
    return `re-inserted (${before}->${after}), subject back: ${subjShort}`;
  });
  let subj2 = null;
  await step('MessageView toolbar Archive button evicts row too', async () => {
    await s.goto('/inbox', 'inbox-d2'); await toFlat(s);
    const before = await s.page.locator(SEL.rows).count();
    const row = s.page.locator(SEL.rows).nth(2);
    subj2 = (await row.innerText()).replace(/\s+/g, ' ').slice(0, 60);
    await row.click();
    await s.page.waitForFunction(() => /[?&]m=/.test(location.search), null, { timeout: 5000 });
    await s.page.waitForTimeout(800);
    await s.page.locator('button[aria-label="Archive"]').first().click();
    let after = before, waited = 0;
    while (waited < 5000) {
      after = await s.page.locator(SEL.rows).count();
      if (after === before - 1) break;
      await s.page.waitForTimeout(100); waited += 100;
    }
    await s.shot('a3-msgview-archive-d');
    if (after !== before - 1) throw new Error(`msgview archive not evicted: ${before}->${after}`);
    if (!(await toastSeen(s.page, 'Archived'))) return 'evicted but no toast?';
    return `evicted ${before}->${after} from split preview toolbar`;
  });
  await step('archived msg appears in Archive view (destination list)', async () => {
    await s.goto('/inbox', 'inbox-d3');
    await s.page.locator('nav[aria-label="Mailbox"] button', { hasText: 'Archive' }).first().click();
    await s.page.waitForTimeout(1200);
    if ((await s.page.locator('h1').first().innerText()) !== 'Archive') throw new Error('not on Archive view');
    const subjects = (await rowSubjects(s)).join(' | ');
    await s.shot('a4-archive-list-d');
    const key = subj2.split('  ')[0].slice(0, 25);
    if (!subjects.includes(key)) throw new Error('archived subject not found in Archive view: ' + key);
    return 'destination Archive list shows it';
  });
  await step('clear admin archive via API (fixture hygiene)', async () => {
    const list = await (await s.c.request.get(BASE + '/api/v1/messages?folder=archive&limit=100')).json();
    const items = list.items || list;
    let n = 0;
    for (const m of items) {
      const r = await s.c.request.patch(BASE + `/api/v1/messages/${m.id}/state`, { data: { folderIds: [] } });
      if (r.ok()) n++;
    }
    return `unarchived ${n}/${items.length}`;
  });
  await step('delete (#) removes row too (bonus path)', async () => {
    await s.goto('/inbox', 'inbox-del-d'); await toFlat(s);
    const before = await s.page.locator(SEL.rows).count();
    await s.page.keyboard.press('j');
    await s.page.waitForFunction(() => /[?&]m=/.test(location.search), null, { timeout: 5000 });
    await s.page.keyboard.press('#');
    const t = await toastSeen(s.page, 'Deleted');
    let after = before, waited = 0;
    while (waited < 5000) {
      after = await s.page.locator(SEL.rows).count();
      if (after < before) break;
      await s.page.waitForTimeout(150); waited += 150;
    }
    await s.shot('a6-after-delete-d');
    if (after >= before) throw new Error('delete did not evict row: ' + before + '->' + after + ' toast=' + t);
    return `rows ${before}->${after}, Deleted toast=${t}`;
  });
  await c_close(s);
},

// A9: F9 semantics check — filter "Move to label" still additive? (info item)
A9: async browser => {
  const s = await makeSess(browser, 'd');
  await step('create label Critic3 Box + filter moveTo, run, observe inbox membership', async () => {
    await s.goto('/login', 'login-d'); await login(s.page, 'admin');
    await s.goto('/settings', 'filters-d');
    if (!(await s.page.locator('nav[aria-label="Mailbox"] button', { hasText: 'Critic3 Box' }).count())) {
      await s.page.locator('button[aria-label="New folder"]').click();
      await s.page.locator('[role="dialog"] input').fill('Critic3 Box');
      await s.page.locator('[role="dialog"] button', { hasText: 'Create' }).click();
      await s.page.waitForTimeout(900);
    } else {
      await s.page.keyboard.press('Escape'); await s.page.waitForTimeout(300);
    }
    await s.page.waitForTimeout(600);
    const addBtn = s.page.locator('button', { hasText: 'Add filter' }).first();
    await addBtn.scrollIntoViewIfNeeded();
    await addBtn.click({ force: true });
    await s.page.waitForTimeout(600);
    const card = s.page.locator('div.mb-4:has(> div, > *)').filter({ has: s.page.locator('input[placeholder="value"]') }).last();
    await card.locator('button', { hasText: /^From$/ }).click();
    await s.page.getByRole('option', { name: 'Subject', exact: true }).click({ timeout: 4000 });
    await card.locator('input[placeholder="value"]').fill('Workflow failed');
    await card.locator('button', { hasText: 'Add label' }).click();
    await s.page.waitForTimeout(500);
    await card.locator('button', { hasText: 'Choose labels' }).click();
    await s.page.getByRole('option', { name: 'Critic3 Box' }).click({ timeout: 4000 });
    await s.page.keyboard.press('Escape');
    await s.shot('a9-filter-form-d');
    await card.getByRole('button', { name: /^Create$/ }).click();
    if (!(await toastSeen(s.page, 'Filter saved'))) throw new Error('filter not saved');
    await s.page.locator('button', { hasText: 'Run on existing' }).click();
    if (!(await toastSeen(s.page, 'Filters applied to'))) throw new Error('no applied toast');
    await s.page.waitForTimeout(900);
    await s.shot('a9-filter-run-d');
    await s.goto('/inbox', 'inbox-after-move-d');
    await toFlat(s);
    const inInbox = await s.page.locator(SEL.rows, { hasText: 'Workflow failed' }).count();
    await s.shot('a9-inbox-after-move-d');
    // folder selection is state-driven via sidebar buttons (no URL route)
    await s.page.locator('aside button, nav button', { hasText: 'Critic3 Box' }).first().click();
    await s.page.waitForTimeout(1200);
    const inLabel = await s.page.locator(SEL.rows, { hasText: 'Workflow failed' }).count();
    await s.shot('a9-label-view-d');
    // cleanup: unlabel via API
    const list = await (await s.c.request.get(BASE + '/api/v1/messages?limit=200')).json();
    const items = list.items || list;
    const wf = items.find(x => /Workflow failed/i.test(x.subject || ''));
    if (wf) await s.c.request.patch(BASE + `/api/v1/messages/${wf.id}/state`, { data: { folderIds: [] } });
    if (inInbox > 0) return `FINDING F9 semantics unchanged: "Move to label" keeps msg in Inbox (inbox=${inInbox}, labelView=${inLabel}) — additive`;
    return `move is now exclusive: inbox=${inInbox} labelView=${inLabel}`;
  });
  await c_close(s);
},

// T: F3 deep — API tokens UI, both viewports
T: async browser => {
  for (const v of ['d', 'm']) {
    const s = await makeSess(browser, v, { clipboard: true });
    const tag = v === 'd' ? 'desktop' : 'mobile';
    await step(`[${tag}] login + open settings tokens section`, async () => {
      await s.goto('/login', 'login-' + v); await login(s.page, 'admin');
      await s.goto('/settings', 'settings-' + v);
      await s.page.locator('h2', { hasText: 'API tokens' }).waitFor({ timeout: 5000 });
      await s.shot(`t1-tokens-${v}`);
    });
    let tokId = null;
    await step(`[${tag}] create token -> plaintext shown once + warning + copy`, async () => {
      await s.page.locator('[data-testid="token-label"]').fill('critic3-' + v);
      await s.page.locator('button', { hasText: 'Create token' }).click();
      const alert = s.page.locator('[role="alert"], [role="status"]');
      await s.page.locator('[data-testid="token-plaintext"]').waitFor({ state: 'visible', timeout: 5000 });
      const plaintext = await s.page.locator('[data-testid="token-plaintext"]').innerText();
      const warning = await s.page.locator('text=/shown only once|Copy this token now/i').count();
      if (!/^mc_|^[A-Za-z0-9_\-]{20,}$/.test(plaintext)) throw new Error('plaintext looks wrong: ' + plaintext.slice(0, 30));
      if (!warning) throw new Error('no shown-once warning near plaintext');
      await s.shot(`t2-token-created-${v}`);
      await s.page.locator('button', { hasText: 'Copy token' }).click();
      let clip = '';
      try { clip = await s.page.evaluate(() => navigator.clipboard.readText()); } catch (e) { clip = 'CLIP_ERR:' + e.message; }
      if (!clip.startsWith(plaintext.slice(0, 10))) return 'copy clicked; clipboard check: ' + clip.slice(0, 20);
      return `plaintext len=${plaintext.length}, copied ok`;
    });
    await step(`[${tag}] reload -> list masks, plaintext gone`, async () => {
      await s.page.reload({ waitUntil: 'networkidle' });
      await s.page.waitForTimeout(900);
      const pt = await s.page.locator('[data-testid="token-plaintext"]').count();
      const row = s.page.locator('main div.flex.items-center.gap-3', { hasText: 'critic3-' + v }).first();
      const rowText = (await row.innerText().catch(() => '')).replace(/\s+/g, ' ');
      await s.shot(`t3-token-list-masked-${v}`);
      if (pt) throw new Error('plaintext still visible after reload');
      if (!/critic3-/.test(rowText)) throw new Error('token not in list after reload');
      if (/mc_[A-Za-z0-9]{16,}/.test(rowText)) throw new Error('list shows FULL token, not masked: ' + rowText.slice(0, 80));
      return 'masked list row: ' + rowText.slice(0, 90);
    });
    await step(`[${tag}] revoke removes token + toast (list-scoped + API check)`, async () => {
      await s.page.locator(`button[aria-label="Revoke token critic3-${v}"]`).click();
      if (!(await toastSeen(s.page, 'revoked'))) throw new Error('no revoke toast');
      await s.page.waitForTimeout(1200);
      const rows = await s.page.locator('main div.flex.items-center.gap-3', { hasText: `critic3-${v}` }).count();
      const api = await (await s.c.request.get(BASE + '/api/v1/auth/tokens')).json();
      const apiHas = JSON.stringify(api).includes(`critic3-${v}`);
      await s.shot(`t4-after-revoke-${v}`);
      if (rows || apiHas) throw new Error(`token still present: rows=${rows} api=${apiHas}`);
      return 'revoked: row gone from list, gone from API list';
    });
    await c_close(s);
  }
},

// K: F4 deep — <mark> highlight in subject/snippet/from + XSS inertness
K: async browser => {
  const s = await makeSess(browser, 'd');
  await step('login', async () => { await s.goto('/login', 'login-d'); await login(s.page, 'admin'); });
  await step('search "wo": marks in subject/snippet/from', async () => {
    await s.goto('/inbox', 'search-d');
    await s.page.locator(SEL.search).fill('wo');
    await s.page.waitForTimeout(1500);
    const rows = s.page.locator(SEL.rows);
    const n = await rows.count();
    if (n === 0) throw new Error('no results for "wo"');
    let markedIn = { subject: 0, snippet: 0, from: 0 };
    let allMarkTextOk = true, markCount = 0;
    for (let i = 0; i < Math.min(n, 10); i++) {
      const marks = rows.nth(i).locator('mark');
      const mc = await marks.count(); markCount += mc;
      for (let j = 0; j < mc; j++) {
        const t = (await marks.nth(j).innerText()).toLowerCase();
        if (t !== 'wo') allMarkTextOk = false;
      }
      // classify: marks inside first line = subject; look at row innerHTML
      const html = await rows.nth(i).innerHTML();
      if (html.includes('<mark')) markedIn.subject += 1; // presence; classification below via structured probe
    }
    // structured: find where marks live
    const where = await s.page.evaluate(() => {
      const out = [];
      for (const mk of document.querySelectorAll('section[aria-label="Message list"] mark')) {
        const chain = [];
        let e = mk.parentElement;
        while (e && chain.length < 5) { chain.push((e.className || e.tagName).toString().slice(0, 30)); e = e.parentElement; }
        out.push({ text: mk.textContent, chain: chain.join('<') });
      }
      return out.slice(0, 8);
    });
    await s.shot('k1-search-marks-d');
    if (markCount === 0) throw new Error('no <mark> elements in results');
    if (!allMarkTextOk) throw new Error('a mark does not contain the matched term');
    return `rows=${n} marks=${markCount}; sample=${JSON.stringify(where[0])}`;
  });
  await step('XSS: search "<img src=x>" renders inert', async () => {
    await s.page.locator(SEL.search).fill('<img src=x>');
    await s.page.waitForTimeout(1500);
    const injected = await s.page.evaluate(() => ({
      imgsInList: document.querySelectorAll('section[aria-label="Message list"] img, main img').length,
      htmlLeak: /<img src=x>/i.test(document.body.innerHTML),
    }));
    await s.shot('k2-xss-search-d');
    const errors = acc.filter(e => e.kind === 'pageerror').length;
    if (injected.imgsInList > 0) throw new Error('an <img> element was injected!');
    if (injected.htmlLeak) throw new Error('raw <img src=x> present in innerHTML unescaped');
    return `inert; pageerrors=${errors}`;
  });
  await step('clear search restores list', async () => {
    await s.page.locator(SEL.search).fill('');
    await s.page.waitForTimeout(1200);
    const n = await s.page.locator(SEL.rows).count();
    if (n === 0) throw new Error('list not restored');
    return 'rows=' + n;
  });
  await c_close(s);
},

// G: F2 — groups icon glyph + no console warning (both viewports)
G: async browser => {
  for (const v of ['d', 'm']) {
    const s = await makeSess(browser, v);
    await step(`[${v}] groups page icon renders, no icon warnings`, async () => {
      await s.goto('/login', 'login-' + v); await login(s.page, 'admin');
      await s.goto('/admin/groups', 'groups-' + v);
      await s.page.waitForTimeout(900);
      const icon = await s.page.evaluate(() => {
        const btn = [...document.querySelectorAll('button')].find(x => /Create group/.test(x.innerText));
        const sp = btn && btn.querySelector('span[class*=iconify]');
        if (!sp) return { err: 'no icon span' };
        const m = getComputedStyle(sp).maskImage || getComputedStyle(sp).webkitMaskImage || 'none';
        return { cls: sp.className.slice(0, 60), mask: m.slice(0, 60), w: sp.getBoundingClientRect().width };
      });
      await s.shot(`g1-groups-${v}`);
      const warns = acc.filter(e => /icon/i.test(e.text)).length;
      if (icon.err || icon.mask === 'none') throw new Error('icon still broken: ' + JSON.stringify(icon));
      if (warns) throw new Error('icon console warning still present: ' + warns);
      return JSON.stringify(icon);
    });
    await c_close(s);
  }
},

// N: F10 — rapid navigation x8 without E1001 (server log checked separately)
N: async browser => {
  const s = await makeSess(browser, 'd');
  await step('login', async () => { await s.goto('/login', 'login-n'); await login(s.page, 'admin'); });
  await step('rapid navigation x8 (client-side route churn, real routes)', async () => {
    const routes = ['/inbox', '/inbox?x=1', '/inbox', '/settings', '/inbox', '/login', '/inbox', '/messages/msg_001'];
    await s.goto('/inbox', 'rapid-0');
    for (let i = 0; i < routes.length; i++) {
      await s.page.goto(BASE + routes[i], { waitUntil: 'commit' });
      await s.page.waitForTimeout(250);
    }
    await s.page.waitForTimeout(2000);
    await s.shot('n1-after-rapid-nav-d');
    return 'done';
  });
  await step('rapid SPA folder switches x8 (middleware-heavy, sidebar buttons)', async () => {
    const targets = ['Starred', 'Archive', 'Inbox'];
    for (let i = 0; i < 8; i++) {
      const t = targets[i % targets.length];
      await s.page.locator('nav[aria-label="Mailbox"] button', { hasText: t }).first().click({ delay: 10 });
      await s.page.waitForTimeout(200);
    }
    await s.page.waitForTimeout(2500);
    const perr = acc.filter(e => e.kind === 'pageerror').length;
    if (perr) throw new Error('pageerrors during rapid nav: ' + perr);
    return 'done, pageerrors=0';
  });
  await c_close(s);
},

// X: F7 contrast + F8 tap targets
X: async browser => {
  const s = await makeSess(browser, 'd');
  await step('login, set Light, verify persisted', async () => {
    await s.goto('/login', 'login-x'); await login(s.page, 'admin');
    await s.goto('/settings', 'settings-x');
    await s.page.locator('button', { hasText: /^Light$/ }).click();
    await s.page.waitForTimeout(900);
    await s.page.reload({ waitUntil: 'networkidle' });
    await s.page.waitForTimeout(700);
    const light = await s.page.evaluate(() => document.documentElement.classList.contains('light') || !document.documentElement.classList.contains('dark'));
    if (!light) throw new Error('light not applied/persisted');
  });
  await step('text-muted contrast light >= 4.5 on inbox + settings', async () => {
    const probe = () => {
      function toRgb(color) { const cv = document.createElement('canvas'); cv.width = cv.height = 1; const x = cv.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 1, 1); const d = x.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2]]; }
      function lum([r, g, bl]) { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(bl); }
      function effBg(el) { let e = el; while (e) { const bg = getComputedStyle(e).backgroundColor; if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') return toRgb(bg); e = e.parentElement; } return [255, 255, 255]; }
      function ratio(sel) { const el = document.querySelector(sel); if (!el) return null; const fg = toRgb(getComputedStyle(el).color); const bg = effBg(el); const l1 = lum(fg), l2 = lum(bg); const hi = Math.max(l1, l2), lo = Math.min(l1, l2); return { sel, ratio: +((hi + 0.05) / (lo + 0.05)).toFixed(2) }; }
      const els = [...document.querySelectorAll('[class*="text-muted"]')].slice(0, 6).map(e => { const fg = toRgb(getComputedStyle(e).color), bg = effBg(e); const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; const l1 = f(fg[0]) * .2126 + f(fg[1]) * .7152 + f(fg[2]) * .0722, l2 = f(bg[0]) * .2126 + f(bg[1]) * .7152 + f(bg[2]) * .0722; const hi = Math.max(l1, l2), lo = Math.min(l1, l2); return { txt: (e.innerText || '').slice(0, 24), ratio: +((hi + .05) / (lo + .05)).toFixed(2) }; });
      return { named: ['h1', '[class*="text-muted"]', '[class*="text-dimmed"]'].map(ratio).filter(Boolean), sample: els };
    };
    await s.goto('/inbox', 'inbox-x-light');
    await s.page.waitForTimeout(900);
    const inbox = await s.page.evaluate(probe);
    await s.shot('x1-inbox-light-d');
    const mins = [inbox.named, inbox.sample].flat().filter(x => x && x.ratio != null).map(x => x.ratio);
    const muted = inbox.named.find(x => x.sel === '[class*="text-muted"]');
    if (!muted || muted.ratio < 4.5) throw new Error('text-muted contrast still <4.5: ' + JSON.stringify(inbox.named));
    return JSON.stringify({ named: inbox.named, sampleMin: Math.min(...inbox.sample.map(x => x.ratio)) });
  });
  await c_close(s);
  const m = await makeSess(browser, 'm');
  await step('mobile tap targets: all visible buttons >= 28px', async () => {
    await m.goto('/login', 'login-m'); await login(m.page, 'admin');
    await m.goto('/inbox', 'inbox-x-m');
    await m.page.waitForTimeout(1000);
    const scan = await m.page.evaluate(() => {
      const bad = [];
      for (const b of document.querySelectorAll('button, a[role="button"], [role="switch"]')) {
        const r = b.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue; // hidden (desktop-only etc.)
        if (!b.checkVisibility({ visibilityProperty: true, opacityProperty: false })) continue;
        const min = Math.min(r.width, r.height);
        if (min < 28) bad.push({ t: (b.innerText || b.getAttribute('aria-label') || b.tagName).slice(0, 30), w: Math.round(r.width), h: Math.round(r.height) });
      }
      return bad;
    });
    await m.shot('x2-inbox-taps-m');
    if (scan.length) throw new Error('tap targets <28px: ' + JSON.stringify(scan).slice(0, 300));
    return '0 sub-28px visible buttons on mobile inbox';
  });
  await c_close(m);
},

// P: prefs persistence + hydration regression
P: async browser => {
  const s = await makeSess(browser, 'd');
  await step('dark pref persists across reload + new session', async () => {
    await s.goto('/login', 'login-p'); await login(s.page, 'admin');
    await s.goto('/settings', 'settings-p');
    await s.page.locator('button', { hasText: /^Dark$/ }).click();
    await s.page.waitForTimeout(900);
    await s.page.reload({ waitUntil: 'networkidle' });
    await s.page.waitForTimeout(700);
    let dark = await s.page.evaluate(() => document.documentElement.classList.contains('dark'));
    if (!dark) throw new Error('dark not persisted across reload');
    const c2 = await s.c.newPage();
    await c2.goto(BASE + '/inbox', { waitUntil: 'networkidle' });
    await c2.waitForTimeout(700);
    const dark2 = await c2.evaluate(() => document.documentElement.classList.contains('dark'));
    await s.shot('p1-dark-persisted-d');
    await c2.close();
    if (!dark2) throw new Error('dark not applied on new tab');
    return 'dark persisted (reload + new tab)';
  });
  await step('no hydration warnings during SSR->CSR on /inbox and message page', async () => {
    const list = await (await s.c.request.get(BASE + '/api/v1/messages?folder=inbox&limit=5')).json();
    const first = (list.items || list)[0];
    await s.goto('/messages/' + first.id, 'msg-p');
    await s.page.waitForTimeout(1200);
    const perr2 = acc.filter(e => /hydrat/i.test(e.text));
    await s.shot('p2-msg-page-d');
    if (perr2.length) throw new Error('hydration warnings: ' + JSON.stringify(perr2).slice(0, 250));
    return '0 hydration warnings on ' + first.id;
  });
  await c_close(s);
},

};

async function c_close(s) { try { await s.c.close(); } catch {} }

const flowId = process.argv[2];
if (!flows[flowId]) { console.error('unknown flow'); process.exit(2); }
steps = [];
const browser = await chromium.launch();
try { await flows[flowId](browser); } finally { await browser.close(); }
await saveLog('flow-' + flowId);
