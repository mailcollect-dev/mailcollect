// geometry + truncation audit on key pages
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json');
const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:3108';
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 1440, height: 900 } });
c.setDefaultTimeout(15000);
const p = await c.newPage();
await p.goto(BASE + '/inbox', { waitUntil: 'networkidle' });
await p.waitForTimeout(900);
const geo = await p.evaluate(() => {
  const rows = [...document.querySelectorAll('section[aria-label="Message list"] [role="list"] > div')].slice(0, 12);
  const heights = rows.map(r => Math.round(r.getBoundingClientRect().height));
  const starButtons = rows.map(r => { const s = r.querySelector('button[aria-label="Star"], button[aria-label="Unstar"]'); return s ? Math.round(s.getBoundingClientRect().x) : null; }).filter(x => x !== null);
  const trunc = [...document.querySelectorAll('body *')].filter(e => e.scrollWidth > e.clientWidth + 2 && e.clientWidth > 0 && !e.matches('html,body,[role=list]')).slice(0, 8).map(e => (e.tagName + ' ' + (e.innerText || e.getAttribute('aria-label') || '').slice(0, 40)).trim());
  const sidebarW = document.querySelector('aside')?.getBoundingClientRect().width;
  return { rowHeights: heights, starX: [...new Set(starButtons)], truncated: trunc, sidebarW };
});
// scan all main pages for horizontal overflow + missing-icon spans (mask:none)
const pages = ['/inbox', '/login', '/settings', '/messages/msg_013', '/admin/users', '/admin/rules', '/admin/webhooks', '/admin/audit', '/admin/groups', '/admin/settings'];
const scan = [];
for (const path of pages) {
  await p.goto(BASE + path, { waitUntil: 'networkidle' });
  await p.waitForTimeout(700);
  const r = await p.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    brokenIcons: [...document.querySelectorAll('span[class*=iconify]')].filter(s => { const m = getComputedStyle(s).maskImage || getComputedStyle(s).webkitMaskImage || 'none'; return m === 'none'; }).length,
    totalIcons: document.querySelectorAll('span[class*=iconify]').length,
  }));
  scan.push({ path, ...r });
}
console.log(JSON.stringify({ geo, scan }, null, 1));
fs.writeFileSync('logs/geometry-audit.json', JSON.stringify({ geo, scan }, null, 1));
await b.close();
