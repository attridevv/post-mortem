import { createRequire } from 'module';
const require = createRequire('/Users/devattri/max-workspace/package.json');
const { chromium } = require('playwright');
const out = process.argv[2];
const browser = await chromium.launch();
const errors = [];
for (const [name, vp] of [['desktop', { width: 1440, height: 900 }], ['mobile', { width: 390, height: 844 }]]) {
  const page = await browser.newPage({ viewport: vp, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' });
  await page.addInitScript(() => localStorage.setItem('pm-user', JSON.stringify('hikaru')));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${name}: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto('http://localhost:4890/');
  if (name === 'desktop') {
    await page.fill('#user', 'hikaru');
    await page.click('#lookup button');
    await page.waitForSelector('.game', { timeout: 20000 });
    await page.screenshot({ path: `${out}/${name}-home.png`, fullPage: false });
    await page.click('.seg [data-depth=quick]');
    const t = Date.now();
    await page.click('.game >> nth=0');
    await page.waitForSelector('.progress i', { timeout: 5000 });
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${out}/${name}-progress.png` });
    await page.waitForSelector('.acc-row', { timeout: 300000 });
    console.log('review secs', (Date.now() - t) / 1000);
  } else {
    await page.waitForSelector('.game', { timeout: 20000 });
    await page.click('.game >> nth=0'); // cached from desktop run (same depth key in LS? new context -> not cached)
    await page.waitForSelector('.acc-row', { timeout: 300000 });
  }
  await page.screenshot({ path: `${out}/${name}-summary.png`, fullPage: true });
  console.log(name, await page.$eval('.acc-row', (e) => e.innerText.replace(/\n/g, ' ')));
  // jump to first error and retry
  const blunder = await page.$('tr.click[data-jump=blunder], tr.click[data-jump=mistake]');
  if (blunder) await blunder.click(); else await page.click('[data-nav=next]');
  await page.screenshot({ path: `${out}/${name}-move.png`, fullPage: true });
  if (await page.$('#retry')) {
    await page.click('#retry');
    await page.click('#showAns');
    await page.screenshot({ path: `${out}/${name}-retry.png`, fullPage: true });
  }
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  await page.click('#graph', { position: { x: 200, y: 40 } });
  await page.close();
}
console.log('errors', errors);
await browser.close();
