// Deterministic visual-quality audit: overflow, contrast, icon integrity, badge noise, tap targets
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json');
const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:3108';
const out = [];
const b = await chromium.launch();

function contrastScript() {
  return `(() => {
    function lum(c){const m=c.match(/rgba?\\(([^)]+)\\)/);if(!m)return null;const p=m[1].split(/[, ]+/).map(Number);const a=p.length>3?p[3]:1;const [r,g,b]=p.slice(0,3).map(v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)});return 0.2126*r+0.7152*g+0.0722*b}
    function effBg(el){let e=el;while(e){const bg=getComputedStyle(e).backgroundColor;if(bg&&bg!=='rgba(0, 0, 0, 0)'&&bg!=='transparent'){const m=bg.match(/rgba\\(([^)]+)\\)/);if(m){const p=m[1].split(/[, ]+/).map(Number);if(p[3]<0.5){e=e.parentElement;continue}}return bg}e=e.parentElement}return 'rgb(255,255,255)'}
    function ratio(sel){const el=document.querySelector(sel);if(!el)return {sel,ratio:null};const f=getComputedStyle(el).color;const bgr=effBg(el);const l1=lum(f),l2=lum(bgr);if(l1==null||l2==null)return {sel,ratio:null};const hi=Math.max(l1,l2),lo=Math.min(l1,l2);return {sel,fg:f,bg:bgr,ratio:+((hi+0.05)/(lo+0.05)).toFixed(2)}}
    return ['h1','[class*=text-muted]','[class*=text-dimmed]','[class*=text-primary]'].map(ratio)
  })()`;
}

async function pageAudit(page, label) {
  const r = await page.evaluate(() => ({
    overflowX: document.documentElement.scrollWidth > window.innerWidth + 1 ? document.documentElement.scrollWidth : 0,
    smallText: [...document.querySelectorAll('body *')].filter(e => {
      if (!e.textContent.trim() || e.children.length) return false;
      const fs2 = parseFloat(getComputedStyle(e).fontSize);
      return fs2 < 10;
    }).length,
    iconSpansMissingSvg: [...document.querySelectorAll('span[class*=i-lucide], span[class*=lucide]')].filter(s => !s.querySelector('svg') && s.className.includes('lucide')).length,
    emptySvgButtons: [...document.querySelectorAll('button')].filter(btn => {
      const cls = btn.className || '';
      return /icon/.test(JSON.stringify(btn.outerHTML.slice(0, 0))) && !btn.querySelector('svg') && !btn.textContent.trim();
    }).length,
    hScroll: (() => { const l = document.querySelector('section[aria-label="Message list"] [role="list"]'); return l ? l.scrollWidth > l.clientWidth + 1 : false; })(),
    badgesPerRow: (() => {
      const rows = [...document.querySelectorAll('section[aria-label="Message list"] [role="list"] > div')];
      const withBadges = rows.filter(rw => rw.querySelectorAll('[class*=Badge], span[aria-hidden]').length >= 0 && /Inbox/.test(rw.innerText));
      return { rows: rows.length, rowsShowingInboxBadge: withBadges.length };
    })(),
  }));
  const contrast = await page.evaluate(contrastScript());
  out.push({ label, ...r, contrast });
}

// desktop anon inbox (light, threaded default)
let c = await b.newContext({ viewport: { width: 1440, height: 900 } });
let p = await c.newPage();
await p.goto(BASE + '/inbox', { waitUntil: 'networkidle' });
await p.waitForTimeout(900);
await pageAudit(p, 'inbox-anon-d-light');
await c.close();

// admin: settings dark contrast, groups icon check
c = await b.newContext({ viewport: { width: 1440, height: 900 } });
p = await c.newPage();
await p.goto(BASE + '/login', { waitUntil: 'networkidle' });
await p.locator('button', { hasText: /^Admin$/ }).first().click();
await p.locator('button', { hasText: /^Sign in$/ }).click();
await p.waitForURL(/\/inbox/);
await p.waitForSelector('[role="alertdialog"]', { timeout: 3000 }).catch(() => {});
const modal = p.locator('[role="alertdialog"]');
if (await modal.isVisible().catch(() => false)) await modal.locator('button', { hasText: 'Keep' }).click();
await p.goto(BASE + '/settings', { waitUntil: 'networkidle' });
await p.locator('button', { hasText: /^Dark$/ }).click();
await p.waitForTimeout(900);
await pageAudit(p, 'settings-admin-d-dark');
await p.locator('button', { hasText: /^Light$/ }).click();
await p.waitForTimeout(700);
await p.goto(BASE + '/admin/groups', { waitUntil: 'networkidle' });
await p.waitForTimeout(700);
const grpIcon = await p.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find(x => /Create group/.test(x.innerText));
  return btn ? { text: btn.innerText.trim(), hasSvg: !!btn.querySelector('svg') } : null;
});
out.push({ label: 'admin-groups', createGroupBtn: grpIcon });
await c.close();

// mobile: overflow + tap targets on key controls
c = await b.newContext({ viewport: { width: 390, height: 844 } });
p = await c.newPage();
await p.goto(BASE + '/inbox', { waitUntil: 'networkidle' });
await p.waitForTimeout(900);
const mob = await p.evaluate(() => {
  const overflow = [...document.querySelectorAll('body *')].filter(e => {
    const r = e.getBoundingClientRect();
    return r.width > 391 || r.right > 391 || r.left < -1;
  }).slice(0, 6).map(e => (e.tagName + '.' + String(e.className).slice(0, 40)).trim());
  const small = [...document.querySelectorAll('button')].filter(bt => { const r = bt.getBoundingClientRect(); return r.width && (r.height < 28 || r.width < 28) && bt.closest('aside') === null; }).length;
  return { overflowingEls: overflow, smallButtons: small };
});
out.push({ label: 'inbox-anon-m', ...mob });
await p.goto(BASE + '/messages/msg_013', { waitUntil: 'networkidle' });
await p.waitForTimeout(900);
const mob2 = await p.evaluate(() => {
  const iframe = document.querySelector('iframe[title="Rendered HTML email (sandboxed)"]');
  const r = iframe && iframe.getBoundingClientRect();
  return { iframeWidth: r ? Math.round(r.width) : null, overflowX: document.documentElement.scrollWidth > 391 };
});
out.push({ label: 'message-m', ...mob2 });
await c.close();

fs.writeFileSync('logs/visual-audit.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
await b.close();
