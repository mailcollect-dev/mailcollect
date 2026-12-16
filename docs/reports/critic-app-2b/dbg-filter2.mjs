import { createRequire } from 'module';
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json');
const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:3108';
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 1440, height: 900 } });
c.setDefaultTimeout(15000);
const p = await c.newPage();
await p.goto(BASE + '/login', { waitUntil: 'networkidle' });
await p.locator('button', { hasText: /^Admin$/ }).first().click();
await p.locator('button', { hasText: /^Sign in$/ }).click();
await p.waitForURL(/\/inbox/);
const modal = p.locator('[role="alertdialog"]');
if (await modal.isVisible().catch(() => false)) await modal.locator('button', { hasText: 'Keep' }).click();
await p.goto(BASE + '/settings', { waitUntil: 'networkidle' });
await p.waitForTimeout(700);
await p.locator('button', { hasText: 'Add filter' }).click();
await p.waitForTimeout(700);
const card = p.locator('div.mb-4').last();
await card.locator('button', { hasText: /^From$/ }).click();
await p.waitForTimeout(600);
const pop = await p.evaluate(() => {
  const lists = [...document.querySelectorAll('[role="listbox"], [role="menu"], [data-radix-popper-content-wrapper]')];
  return lists.map(l => ({ role: l.getAttribute('role'), children: [...l.querySelectorAll('[role="option"],[role="menuitem"],[role="menuitemradio"]')].slice(0, 8).map(o => o.getAttribute('role') + ':' + (o.textContent || '').trim().slice(0, 12)) }));
});
console.log('popup:', JSON.stringify(pop));
try { await p.getByRole('option', { name: 'Subject', exact: true }).click({ timeout: 3000 }); console.log('picked Subject via option'); }
catch { await p.locator('[role="listbox"] >> text=Subject, [role="menu"] >> text=Subject').first().click({ timeout: 3000 }); console.log('picked Subject via text'); }
await p.waitForTimeout(400);
console.log('field button now:', await card.locator('button', { hasText: /^Subject$/ }).count());
await card.locator('input[placeholder="value"]').fill('Workflow');
await card.locator('button', { hasText: 'Move to label' }).click();
await p.waitForTimeout(500);
await card.locator('button', { hasText: 'Choose labels' }).click();
await p.waitForTimeout(600);
const pop2 = await p.evaluate(() => {
  const lists = [...document.querySelectorAll('[role="listbox"], [role="menu"]')];
  return lists.map(l => (l.textContent || '').trim().slice(0, 120));
});
console.log('label popup:', JSON.stringify(pop2));
try { await p.getByRole('option', { name: 'Ops Reports' }).click({ timeout: 3000 }); console.log('picked label via option'); }
catch { await p.locator('[role="listbox"] >> text=Ops Reports, [role="menu"] >> text=Ops Reports').first().click({ timeout: 3000 }); console.log('picked label via text'); }
await p.keyboard.press('Escape');
await p.waitForTimeout(300);
await card.locator('button', { hasText: /^Create$/ }).click();
await p.waitForTimeout(1200);
const toast = await p.locator('text=Filter saved').count();
console.log('toast Filter saved:', toast);
const r = await c.request.post(BASE + '/api/v1/filters/run');
console.log('run:', r.status(), JSON.stringify(await r.json()));
await p.goto(BASE + '/inbox', { waitUntil: 'networkidle' });
await p.waitForTimeout(900);
const row = p.locator('section[aria-label="Message list"] [role="list"] > div[role="button"], section[aria-label="Message list"] [role="list"] > div.border-b', { hasText: 'Workflow failed' }).first();
console.log('workflow row labels:', JSON.stringify((await row.innerText().catch(() => 'gone')).replace(/\s+/g, ' ').slice(0, 140)));
await p.screenshot({ path: 'dbg-filter-after.png', fullPage: true });
await b.close();
