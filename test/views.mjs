// Smoke-test every view. Usage: node test/views.mjs <outdir> [baseUrl]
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
  await page.addInitScript(() => localStorage.setItem('pm-user', '"attridev"'));
  await page.goto(base);
  await page.waitForSelector('.game:not(.skel)', { timeout: 60000 });
  await page.waitForTimeout(500);
  console.log(name, 'games listed:', await page.$$eval('.game', (g) => g.length), '| pull:', await page.innerText('#pullAgo').catch(() => ''));
  await page.screenshot({ path: `${out}/${name}-v-home.png` });
  await page.click('#pullBtn'); await page.waitForTimeout(2500);
  console.log(name, 'after pull:', await page.innerText('#toast').catch(() => 'no toast'));
  await page.click('[data-nav-tab=insights]'); await page.waitForSelector('.tips');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/${name}-v-insights.png`, fullPage: true });
  console.log(name, 'tips:', await page.$$eval('.tipc h3', (e) => e.map((x) => x.textContent)));
  await page.hover('#ratingChart svg', { position: { x: 300, y: 60 } }).catch(() => {});
  await page.click('[data-period=month]'); await page.waitForTimeout(300);
  console.log(name, 'month stats:', await page.$eval('.stats-row', (e) => e.innerText.replace(/\n/g, ' ')));
  await page.click('[data-nav-tab=wrapped]'); await page.waitForSelector('.w-slide');
  for (let i = 0; i < 3; i++) await page.click('#wnext');
  await page.screenshot({ path: `${out}/${name}-v-wrapped.png` });
  console.log(name, 'wrapped slide:', (await page.innerText('.w-slide')).replace(/\n/g, ' '));
  await page.click('[data-nav-tab=course]'); await page.waitForSelector('.course-card');
  await page.screenshot({ path: `${out}/${name}-v-course.png`, fullPage: true });
  console.log(name, 'courses:', await page.$$eval('.course-card', (e) => e.map((x) => x.innerText.replace(/\n/g, ' | '))));
  await page.click('.course-card >> nth=1'); await page.waitForSelector('.chapter');
  await page.screenshot({ path: `${out}/${name}-v-coursepage.png`, fullPage: true });
  console.log(name, 'rep check:', await page.$eval('.ins-sec', (e) => e.innerText.replace(/\n/g, ' ').slice(0, 400)));
  // drill the first line perfectly using the data
  const href = await page.$eval('.line-row a.btn:last-child', (a) => a.getAttribute('href'));
  await page.goto(base + href); await page.waitForSelector('.trainer');
  for (let i = 0; i < 60; i++) {
    const st = await page.evaluate(async () => {
      const { COURSES } = await import(new URL('src/course-data.js', document.baseURI).href);
      const id = new URLSearchParams(location.hash.split('?')[1]).get('l');
      const line = COURSES.flatMap((c) => c.chapters.flatMap((ch) => ch.lines.map((l) => ({ ...l, side: c.side })))).find((l) => l.id === id);
      const done = !!document.querySelector('#again');
      const yourTurn = document.querySelector('.prac.ask')?.textContent.startsWith('Your move');
      return { done, yourTurn, line };
    });
    if (st.done) break;
    if (!st.yourTurn) { await page.waitForTimeout(250); continue; }
    const idx = await page.evaluate(() => [...document.querySelectorAll('.trainer .mv')].filter((b) => !b.classList.contains('hidden')).length);
    const mv = await page.evaluate(async ({ san, moves, idx }) => {
      const { Chess } = await import(new URL('vendor/chess.js', document.baseURI).href);
      const c = new Chess(); for (let i = 0; i < idx; i++) c.move(moves[i][0]);
      const m = c.move(san); return [m.from, m.to];
    }, { san: st.line.moves[idx][0], moves: st.line.moves, idx });
    await page.click(`.board [data-sq=${mv[0]}]`); await page.click(`.board [data-sq=${mv[1]}]`);
    await page.waitForTimeout(150);
  }
  console.log(name, 'drill result:', (await page.innerText('.coach')).replace(/\n/g, ' ').slice(0, 200));
  await page.screenshot({ path: `${out}/${name}-v-drill.png` });
  await page.close();
}
console.log('errors', errors);
await browser.close();
