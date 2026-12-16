// isolate: full-page goto to /messages/:id -> E1001?
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json');
const { chromium } = require('playwright');
const LOG = 'logs/server-r2.log';
const cnt = () => (fs.readFileSync(LOG, 'utf8').match(/E1001/g) || []).length;
(async () => {
  const b = await chromium.launch();
  const c = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await c.newPage();
  p.setDefaultTimeout(12000);
  await p.goto('http://127.0.0.1:3112/login', { waitUntil: 'networkidle' });
  await p.locator('button', { hasText: /^Admin$/ }).first().click();
  await p.locator('button', { hasText: /^Sign in$/ }).click();
  await p.waitForURL(/\/inbox/);
  await p.waitForSelector('[role="alertdialog"]', { timeout: 3000 }).catch(() => {});
  const modal = p.locator('[role="alertdialog"]');
  if (await modal.isVisible().catch(() => false)) { await modal.locator('button', { hasText: 'Keep anonymous access' }).click(); await p.waitForTimeout(400); }
  console.log('baseline:', cnt());
  // A: polite full loads (networkidle) of message pages
  for (const id of ['msg_003', 'msg_004', 'msg_005']) {
    await p.goto('http://127.0.0.1:3112/messages/' + id, { waitUntil: 'networkidle' });
    await p.waitForTimeout(600);
  }
  console.log('after polite /messages x3:', cnt());
  // B: commit + immediate away-nav on message page
  await p.goto('http://127.0.0.1:3112/messages/msg_006', { waitUntil: 'commit' });
  await p.waitForTimeout(120);
  await p.goto('http://127.0.0.1:3112/inbox', { waitUntil: 'commit' });
  await p.waitForTimeout(1500);
  console.log('after msg_006 commit+away:', cnt());
  // C: repeat A-style commit loads without away-nav
  for (const id of ['msg_007', 'msg_008']) {
    await p.goto('http://127.0.0.1:3112/messages/' + id, { waitUntil: 'commit' });
    await p.waitForTimeout(1500);
  }
  console.log('after commit-loads msg_007/008:', cnt());
  // D: anon (not logged in) message page? use fresh context
  const c2 = await b.newContext();
  const p2 = await c2.newPage();
  await p2.goto('http://127.0.0.1:3112/messages/msg_009', { waitUntil: 'commit' });
  await p2.waitForTimeout(1500);
  console.log('after anon msg_009:', cnt());
  await b.close();
})();
