import { createRequire } from 'module';
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json');
const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:3108';
const IMG_HOSTS = new Set(['tracker.acme.dev', 'stripe.com', 'cdn.uiweekly.dev', 'pixel.example']);
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 1440, height: 900 } });
c.setDefaultTimeout(15000);
const p = await c.newPage();
const imgReqs = [];
p.route(u => IMG_HOSTS.has(new URL(u).hostname), r => { imgReqs.push(r.request().url()); r.fulfill({ status: 200, contentType: 'image/gif', body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64') }); });
await p.goto(BASE + '/login', { waitUntil: 'networkidle' });
await p.locator('button', { hasText: /^Admin$/ }).first().click();
await p.locator('button', { hasText: /^Sign in$/ }).click();
await p.waitForURL(/\/inbox/);
const modal = p.locator('[role="alertdialog"]');
if (await modal.isVisible().catch(() => false)) await modal.locator('button', { hasText: 'Keep' }).click();
// find message with remote img via raw list + detail
const list = await (await c.request.get(BASE + '/api/v1/messages?folder=inbox&limit=100')).json();
const items = list.items || list;
let target = null;
for (const m of items) {
  if (/payment succeeded/i.test(m.subject)) { target = m; break; }
}
console.log('target:', target && target.id, target && target.subject, 'read:', target && target.read);
const r = await c.request.patch(BASE + `/api/v1/messages/${target.id}/state`, { data: { read: false } });
console.log('force-unread patch:', r.status());
await p.goto(BASE + '/inbox', { waitUntil: 'networkidle' });
await p.waitForTimeout(800);
const thr = p.locator('button[title="Toggle threading (t)"]');
if (/Threaded/.test(await thr.innerText())) { await thr.click(); await p.waitForTimeout(700); }
const rowSel = 'section[aria-label="Message list"] [role="list"] > div[role="button"]';
const row = p.locator(rowSel, { hasText: 'Payment succeeded' }).first();
console.log('row has unread dot:', await row.locator('span[aria-label="unread"]').count());
const before = await p.locator('span[aria-label="unread"]').count();
await row.click();
await p.waitForFunction(() => /[?&]m=/.test(location.search), null, { timeout: 6000 });
await p.waitForTimeout(1600);
const after = await p.locator('span[aria-label="unread"]').count();
console.log(`unread dots before=${before} after=${after}`);
await p.goto(BASE + '/messages/' + target.id, { waitUntil: 'networkidle' });
await p.waitForTimeout(1000);
const srcdoc = await p.locator('iframe[title="Rendered HTML email (sandboxed)"]').getAttribute('srcdoc');
console.log('blocked placeholder present:', srcdoc.includes('remote image blocked'));
console.log('imgReqs before consent:', imgReqs.length);
await p.locator('button', { hasText: 'Load images' }).click();
await p.waitForTimeout(1500);
console.log('imgReqs after consent:', imgReqs.length, imgReqs[0]);
await b.close();
