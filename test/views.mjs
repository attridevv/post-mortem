// Hub, Analysis tabs, Insights windows, Mistakes scan + example, sample game, desktop + mobile.
// Usage: node test/views.mjs <outdir> [baseUrl]
import { createRequire } from 'module';
const require = createRequire('/Users/devattri/max-workspace/package.json');
const { chromium } = require('playwright');
const out = process.argv[2], base = process.argv[3] || 'http://localhost:4890/';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const browser = await chromium.launch();
const errors = [], fails = [];
const check = (name, ok, msg) => { if (!ok) fails.push(`${name}: ${msg}`); console.log(`${ok ? '✓' : '✗'} ${name}: ${msg}`); };

for (const [name, vp] of [['desktop', { width: 1440, height: 900 }], ['mobile', { width: 390, height: 844 }]]) {
  const page = await browser.newPage({ viewport: vp, userAgent: UA });
  page.on('console', (m) => m.type() === 'error' && errors.push(`${name}: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  const wide = async () => (await page.evaluate(() => document.documentElement.scrollWidth)) <= vp.width;

  // sample game from the picker (no account)
  await page.goto(base);
  await page.click('#sampleGo');
  await page.waitForSelector('.ana', { timeout: 30000 });
  check(name, (await page.$$('.rp-row')).length === 10, 'sample review opens instantly with report');
  await page.screenshot({ path: `${out}/${name}-sample.png` });

  // seeded player
  await page.evaluate(() => localStorage.setItem('pm-user', '"attridev"'));
  await page.goto(base + '?r=1#/');
  await page.waitForFunction(() => window.__pm.ready && !window.__pm.loading, null, { timeout: 90000 });
  check(name, (await page.$$('.hub-tile')).length === 3, 'hub has 3 tiles');
  check(name, await wide(), 'hub fits width');
  await page.screenshot({ path: `${out}/${name}-hub.png`, fullPage: true });

  await page.goto(base + '?r=1#/analysis'); await page.waitForSelector('.tc-tab');
  const tabs = await page.$$eval('.tc-tab b', (e) => e.map((x) => x.textContent));
  check(name, tabs.length >= 1 && !tabs.includes('All'), `analysis tabs: ${tabs.join(', ')}`);
  for (const t of tabs) {
    await page.click(`[data-tctab="${t.toLowerCase()}"]`);
    const tcs = await page.$$eval('.game .tag', (e) => [...new Set(e.map((x) => x.textContent.split(' ')[0]))]);
    check(name, tcs.length <= 1, `${t} tab shows only ${tcs.join(',') || 'nothing'}`);
  }

  await page.goto(base + '?r=1#/insights'); await page.waitForSelector('.kpis');
  for (const p of ['7d', '30d', '30g']) { await page.click(`[data-period="${p}"]`); await page.waitForSelector('.kpis, .empty'); }
  await page.click('[data-period="custom"]'); await page.waitForSelector('#dFrom');
  check(name, await wide(), 'insights fits width');
  await page.screenshot({ path: `${out}/${name}-insights.png`, fullPage: true });

  await page.goto(base + '?r=1#/mistakes'); await page.waitForSelector('.coverage, .empty');
  await page.click('[data-period="7d"]');
  const scan = await page.$('[data-mscan]');
  if (scan) {
    await scan.click();
    await page.waitForFunction(() => window.__pm.scan && window.__pm.scan.done >= 2, null, { timeout: 300000 });
    await page.click('#scanStop');
  }
  await page.waitForSelector('.pattern', { timeout: 10000 });
  check(name, (await page.$$('.pattern')).length > 0, `${(await page.$$('.pattern')).length} patterns`);
  check(name, await wide(), 'mistakes fits width');
  await page.screenshot({ path: `${out}/${name}-mistakes.png`, fullPage: true });
  await page.click('.ex >> nth=0');
  await page.waitForSelector('.ana', { timeout: 120000 });
  const cur = await page.$eval('.tview .tm.cur', (e) => e.textContent).catch(() => '');
  check(name, !!cur, `example opens review at the mistake (${cur.trim()})`);
  await page.close();
}
await browser.close();
console.log('errors', errors);
if (fails.length || errors.length) { console.log('FAILED'); process.exit(1); }
console.log('ALL PASSED');
