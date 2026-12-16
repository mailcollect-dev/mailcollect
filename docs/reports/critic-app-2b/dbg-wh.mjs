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
await p.waitForSelector('[role="alertdialog"]', { timeout: 3000 }).catch(() => {});
const modal = p.locator('[role="alertdialog"]');
if (await modal.isVisible().catch(() => false)) await modal.locator('button', { hasText: 'Keep' }).click();
await p.goto(BASE + '/admin/webhooks', { waitUntil: 'networkidle' });
await p.locator('button', { hasText: 'Add webhook' }).click();
await p.waitForTimeout(800);
const info = await p.evaluate(() => {
  const dlg = document.querySelector('[role="dialog"]');
  if (!dlg) return { err: 'no dialog' };
  return {
    labels: [...dlg.querySelectorAll('label')].map(l => ({ text: l.textContent.trim(), for: l.getAttribute('for') })),
    ctrls: [...dlg.querySelectorAll('button,input,[role="combobox"],[role="listbox"]')].map(x => ({ tag: x.tagName, role: x.getAttribute('role'), id: x.id, aria: x.getAttribute('aria-labelledby') || x.getAttribute('aria-label'), text: (x.innerText || x.getAttribute('placeholder') || '').slice(0, 24) })),
  };
});
console.log(JSON.stringify(info, null, 1).slice(0, 2600));
// try clicking the choose… control directly
const btn = p.locator('[role="dialog"] button', { hasText: 'choose' }).first();
console.log('choose btn count:', await p.locator('[role="dialog"] button', { hasText: 'choose' }).count());
if (await btn.count()) {
  await btn.click();
  await p.waitForTimeout(600);
  const opts = await p.evaluate(() => [...document.querySelectorAll('[role="option"], [role="listbox"] button, [role="menu"] button')].map(o => (o.textContent || '').trim().slice(0, 30)).slice(0, 12));
  console.log('options:', JSON.stringify(opts));
}
await b.close();
