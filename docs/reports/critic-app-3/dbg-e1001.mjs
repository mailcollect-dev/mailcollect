// bisect which navigation pattern emits [NUXT_E1001] on prod server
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
  console.log('baseline E1001:', cnt());
  const seq = [
    ['goto /inbox x4', ['/inbox', '/inbox', '/inbox', '/inbox']],
    ['goto /settings x2', ['/settings', '/settings']],
    ['goto /login x2 (authed redirect)', ['/login', '/login']],
    ['goto /messages x2', ['/messages/msg_001', '/messages/msg_002']],
  ];
  for (const [name, routes] of seq) {
    for (const r of routes) { await p.goto('http://127.0.0.1:3112' + r, { waitUntil: 'commit' }); await p.waitForTimeout(250); }
    await p.waitForTimeout(1500);
    console.log(name, '-> E1001:', cnt());
  }
  for (let i = 0; i < 8; i++) {
    const t = ['Starred', 'Archive', 'Inbox'][i % 3];
    await p.locator('nav[aria-label="Mailbox"] button', { hasText: t }).first().click({ delay: 10 });
    await p.waitForTimeout(200);
  }
  await p.waitForTimeout(2500);
  console.log('sidebar x8 -> E1001:', cnt());
  // rapid full reloads of /inbox (interrupt SSR mid-flight by navigating away immediately)
  for (let i = 0; i < 8; i++) { await p.goto('http://127.0.0.1:3112/inbox', { waitUntil: 'commit' }); await p.waitForTimeout(120); }
  await p.waitForTimeout(2000);
  console.log('fast full-reload x8 -> E1001:', cnt());
  await b.close();
})();
