// Full flow against the default user (attridev). Usage: node test/e2e.mjs <outdir> [baseUrl]
import { createRequire } from 'module';
const require = createRequire('/Users/devattri/max-workspace/package.json');
const { chromium } = require('playwright');
const out = process.argv[2], base = process.argv[3] || 'http://localhost:4890/';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const browser = await chromium.launch();
const errors = [];
for (const [name, vp] of [['desktop', { width: 1440, height: 900 }], ['mobile', { width: 390, height: 844 }]]) {
  const page = await browser.newPage({ viewport: vp, userAgent: UA });
  page.on('console', (m) => m.type() === 'error' && errors.push(`${name}: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.addInitScript(() => localStorage.setItem('pm-depth', '"quick"'));
  await page.goto(base);
  await page.waitForSelector('.game:not(.skel)', { timeout: 60000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/${name}-home.png` });
  console.log(name, 'profile:', (await page.innerText('.profile h2')), '| games:', await page.$$eval('.game', (g) => g.length));
  await page.click('.game >> nth=0');
  await page.waitForSelector('.acc-row', { timeout: 300000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/${name}-summary.png`, fullPage: name === 'mobile' });
  console.log(name, 'acc:', await page.$eval('.acc-row', (e) => e.innerText.replace(/\n/g, ' ')));
  console.log(name, 'lines@0:', await page.$$eval('.eline', (e) => e.map((x) => x.innerText.replace(/\n/g, ' '))));
  const err = await page.$('.crow.click[data-jump=blunder], .crow.click[data-jump=mistake]');
  if (err) await err.click(); else await page.click('[data-nav=next]');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/${name}-move.png`, fullPage: name === 'mobile' });
  console.log(name, 'coach:', (await page.innerText('.coach')).replace(/\n/g, ' ').slice(0, 300));
  console.log(name, 'lines:', await page.$$eval('.eline', (e) => e.map((x) => x.innerText.replace(/\n/g, ' '))));
  // hover a line, step through 15 moves
  const l2 = await page.$('.eline >> nth=1'); if (l2 && name === 'desktop') await l2.hover();
  for (let i = 0; i < 15; i++) await page.keyboard.press('ArrowRight');
  // retry flow
  await page.click('#toSummary');
  if (await page.$('#practiceAll')) {
    await page.click('#practiceAll');
    const best = await page.evaluate(() => { const s = globalThis.__pm; return s.review.plies[s.practice.ply].best.uci; });
    await page.click(`[data-sq=${best.slice(0, 2)}]`); await page.click(`[data-sq=${best.slice(2, 4)}]`);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${name}-retry.png`, fullPage: name === 'mobile' });
    console.log(name, 'retry:', (await page.innerText('.coach')).replace(/\n/g, ' ').slice(0, 260));
  }
  await page.close();
}
console.log('errors', errors);
await browser.close();
