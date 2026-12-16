import { createRequire } from 'module';
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json');
const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:3108';
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await c.newPage();
await p.goto(BASE + '/login', { waitUntil: 'networkidle' });
await p.locator('button', { hasText: /^Admin$/ }).first().click();
await p.locator('button', { hasText: /^Sign in$/ }).click();
await p.waitForURL(/\/inbox/);
await p.waitForSelector('[role="alertdialog"]', { timeout: 3000 }).catch(() => {});
const modal = p.locator('[role="alertdialog"]');
if (await modal.isVisible().catch(() => false)) await modal.locator('button', { hasText: 'Keep' }).click();
await p.goto(BASE + '/inbox', { waitUntil: 'networkidle' });
await p.waitForTimeout(900);

const probe = () => {
  function toRgb(color) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 1;
    const x = cv.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 1, 1);
    const d = x.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2]];
  }
  function lum([r, g, bl]) { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(bl); }
  function effBg(el) { let e = el; while (e) { const bg = getComputedStyle(e).backgroundColor; if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') return toRgb(bg); e = e.parentElement; } return [255, 255, 255]; }
  function ratio(sel) {
    const el = document.querySelector(sel); if (!el) return null;
    const fg = toRgb(getComputedStyle(el).color); const bg = effBg(el);
    const l1 = lum(fg), l2 = lum(bg); const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
    return { sel, fg, bg, ratio: +((hi + 0.05) / (lo + 0.05)).toFixed(2) };
  }
  return ['h1', '[class*="text-muted"]', '[class*="text-dimmed"]', '[class*="text-primary"]'].map(ratio).filter(Boolean);
};
const light = await p.evaluate(probe);

// groups icon integrity
await p.goto(BASE + '/admin/groups', { waitUntil: 'networkidle' });
await p.waitForTimeout(700);
const grp = await p.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find(x => /Create group/.test(x.innerText));
  const sp = btn && btn.querySelector('span[class*=iconify]');
  return sp ? { cls: sp.className, mask: (getComputedStyle(sp).maskImage || getComputedStyle(sp).webkitMaskImage || 'none').slice(0, 40) } : { err: 'no icon span', html: btn ? btn.outerHTML.slice(0, 200) : null };
});
// dark mode contrast
await p.goto(BASE + '/settings', { waitUntil: 'networkidle' });
await p.locator('button', { hasText: /^Dark$/ }).click();
await p.waitForTimeout(900);
await p.goto(BASE + '/inbox', { waitUntil: 'networkidle' });
await p.waitForTimeout(900);
const dark = await p.evaluate(probe);
await p.locator('button', { hasText: 'Split' }).click().catch(() => {}); // no-op guard
console.log(JSON.stringify({ light, dark, groupsIcon: grp }, null, 1));
await b.close();
