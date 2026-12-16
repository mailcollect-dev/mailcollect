import { createRequire } from 'module';
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json');
const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:3108';
const b = await chromium.launch();
for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  const c = await b.newContext({ viewport: vp });
  c.setDefaultTimeout(12000);
  const p = await c.newPage();
  const pageerrors = [];
  p.on('pageerror', e => pageerrors.push(String(e).slice(0, 200)));
  await p.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await p.locator('button', { hasText: /^Admin$/ }).first().click();
  await p.locator('button', { hasText: /^Sign in$/ }).click();
  await p.waitForURL(/\/inbox/);
  await p.waitForSelector('[role="alertdialog"]', { timeout: 3000 }).catch(() => {});
  const modal = p.locator('[role="alertdialog"]');
  if (await modal.isVisible().catch(() => false)) await modal.locator('button', { hasText: 'Keep' }).click();
  await p.waitForTimeout(2500); // let ws live connection settle
  for (const path of ['/inbox', '/messages/msg_013', '/admin/users', '/admin/rules', '/admin/webhooks', '/admin/audit', '/admin/groups', '/admin/settings', '/settings']) {
    await p.goto(BASE + path, { waitUntil: 'networkidle' });
    await p.waitForTimeout(900);
  }
  console.log(vp.width, 'pageerrors:', JSON.stringify(pageerrors));
  await c.close();
}
await b.close();
