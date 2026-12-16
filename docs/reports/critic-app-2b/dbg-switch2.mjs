import { createRequire } from 'module';
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json');
const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:3108';
const b = await chromium.launch();
const c = await b.newContext();
const p = await c.newPage();
await p.goto(BASE + '/login', { waitUntil: 'networkidle' });
await p.locator('button', { hasText: /^Admin$/ }).first().click();
await p.locator('button', { hasText: /^Sign in$/ }).click();
await p.waitForURL(/\/inbox/);
const modal = p.locator('[role="alertdialog"]');
if (await modal.isVisible().catch(() => false)) { console.log('modal visible'); await modal.locator('button', { hasText: 'Keep' }).click(); }
console.log('settings:', JSON.stringify(await (await c.request.get(BASE + '/api/v1/admin/settings')).json()));
await p.goto(BASE + '/admin/settings', { waitUntil: 'networkidle' });
await p.waitForTimeout(800);
const rows = await p.evaluate(() => {
  const divs = [...document.querySelectorAll('div.flex')].filter(d => /Seeded/.test(d.innerText || ''));
  return divs.map(d => ({ cls: d.className.slice(0, 50), switches: d.querySelectorAll('button[role="switch"]').length, label: (d.innerText || '').split('\n')[0].slice(0, 60) }));
});
console.log('matching div.flex:', JSON.stringify(rows));
const sw = p.locator('div.flex').filter({ hasText: /Seeded/ }).locator('button[role="switch"]').last();
console.log('resolved count:', await sw.count(), 'checked:', await sw.getAttribute('aria-checked'));
const [resp] = await Promise.all([
  p.waitForResponse(r => r.url().includes('/admin/settings') && r.request().method() === 'PATCH', { timeout: 5000 }).catch(() => null),
  sw.click(),
]);
console.log('patch resp:', resp ? resp.status() : 'NO PATCH FIRED', resp ? JSON.stringify(await resp.json().catch(() => null)) : '');
await p.waitForTimeout(800);
console.log('settings after:', JSON.stringify(await (await c.request.get(BASE + '/api/v1/admin/settings')).json()));
await b.close();
