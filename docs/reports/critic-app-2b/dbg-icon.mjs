import { createRequire } from 'module';
const require = createRequire('C:/Users/mauro/projects/mailcollect/harness/package.json');
const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:3108';
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await c.newPage();
await p.goto(BASE + '/inbox', { waitUntil: 'networkidle' });
await p.waitForTimeout(900);
const r = await p.evaluate(() => {
  const iconSpan = document.querySelector('span[class*=lucide]');
  const iconHtml = iconSpan ? iconSpan.outerHTML.slice(0, 200) : null;
  const style = iconSpan ? getComputedStyle(iconSpan) : null;
  const colorOf = sel => { const e = document.querySelector(sel); return e ? getComputedStyle(e).color : null; };
  // resolve currentColor svg
  const svg = document.querySelector('svg');
  return {
    iconHtml,
    iconMaskImage: style ? (style.maskImage || style.webkitMaskImage || '').slice(0, 80) : null,
    iconBg: style ? style.backgroundColor : null,
    svgCount: document.querySelectorAll('svg').length,
    h1: colorOf('h1'),
    muted: colorOf('[class*=text-muted]'),
    dimmed: colorOf('[class*=text-dimmed]'),
    body: getComputedStyle(document.body).color,
    bg: getComputedStyle(document.body).backgroundColor,
  };
});
console.log(JSON.stringify(r, null, 1));
await b.close();
