// Full analysis-board flow for a seeded player (pm-user = attridev). Usage: node test/e2e.mjs <outdir> [baseUrl]
import { createRequire } from 'module';
const require = createRequire('/Users/devattri/max-workspace/package.json');
const { chromium } = require('playwright');
const out = process.argv[2], base = process.argv[3] || 'http://localhost:4890/';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const browser = await chromium.launch();
const errors = [];
const fails = [];
const check = (name, ok, msg) => { if (!ok) fails.push(`${name}: ${msg}`); console.log(`${ok ? '✓' : '✗'} ${name}: ${msg}`); };
const flat = (s) => s.replace(/\s+/g, ' ').trim();

for (const [name, vp] of [['desktop', { width: 1440, height: 900 }], ['mobile', { width: 390, height: 844 }]]) {
  const page = await browser.newPage({ viewport: vp, userAgent: UA });
  page.on('console', (m) => m.type() === 'error' && errors.push(`${name}: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.addInitScript(() => { localStorage.setItem('pm-depth', '"quick"'); localStorage.setItem('pm-user', '"attridev"'); });
  await page.goto(base + '#/analysis');
  await page.waitForSelector('.game:not(.skel)', { timeout: 60000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/${name}-home.png` });
  await page.click('.game >> nth=0');
  await page.waitForSelector('.ana', { timeout: 300000 });
  await page.waitForTimeout(2500); // let the live engine deepen
  await page.screenshot({ path: `${out}/${name}-start.png`, fullPage: name === 'mobile' });
  check(name, (await page.$$('.tview .tm[data-id]')).length > 10, `move list has ${(await page.$$('.tview .tm[data-id]')).length} moves`);
  console.log('  ceval:', flat(await page.innerText('#ceval')), '| lines:', (await page.$$('.pv-line[data-line]')).length);

  // report panel: every class row present, phase grades shown, no "why" text anywhere
  check(name, (await page.$$('.rp-row')).length === 10, `report rows ${(await page.$$('.rp-row')).length}`);
  check(name, (await page.$$('.ph-row')).length === 3, 'phase grades shown');
  check(name, !(await page.$('.pv-why, .whybox')), 'no why-explanations');
  // jump to the first blunder/mistake via the report panel
  const adv = await page.$('.rp-row[data-jump=blunder]:not(.zero), .rp-row[data-jump=mistake]:not(.zero), .rp-row[data-jump=inaccuracy]:not(.zero)');
  if (adv) await adv.click(); else await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(1800);
  await page.screenshot({ path: `${out}/${name}-error.png`, fullPage: name === 'mobile' });
  console.log('  comment:', flat(await page.innerText('#comment')).slice(0, 240));
  console.log('  pv:', (await page.$$eval('.pv-line[data-line]', (e) => e.map((x) => x.innerText.replace(/\s+/g, ' ').slice(0, 110)))));

  // engine suggestion variation in the move list
  const eng = await page.$('.vm.eng');
  if (eng) {
    await eng.click(); await page.waitForTimeout(600);
    check(name, /Engine line/.test(await page.innerText('#comment')), 'clicking an engine suggestion enters the variation');
    await page.click('#backMain');
  }

  // drag the best move on the board -> new variation (or follows mainline if same)
  await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(100);
  const before = await page.evaluate(() => globalThis.__pm.analysis.byId.size);
  const mv = await page.evaluate(() => {
    const a = globalThis.__pm.analysis.A;
    const l = (a.live?.lines || []).find((x) => x.pv?.length);
    return l ? l.pv[0] : null;
  });
  if (mv) {
    const box = await page.$eval('#boardWrap .board', (b) => { const r = b.getBoundingClientRect(); return { x: r.left, y: r.top, s: r.width / 8 }; });
    const flipped = await page.evaluate(() => globalThis.__pm.analysis.A.flipped);
    const at = (sq) => { const f = 'abcdefgh'.indexOf(sq[0]), r = +sq[1] - 1; const cx = flipped ? 7 - f : f, cy = flipped ? r : 7 - r; return [box.x + (cx + 0.5) * box.s, box.y + (cy + 0.5) * box.s]; };
    const [x1, y1] = at(mv.slice(0, 2)), [x2, y2] = at(mv.slice(2, 4));
    await page.mouse.move(x1, y1); await page.mouse.down(); await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 4 }); await page.mouse.move(x2, y2, { steps: 4 }); await page.mouse.up();
    await page.waitForTimeout(1500);
    const st = await page.evaluate(() => { const a = globalThis.__pm.analysis.A; return { uci: a.node.uci, main: a.node.idx != null }; });
    check(name, st.uci === mv, `drag played ${mv} (on ${st.main ? 'mainline' : 'variation'})`);
    // space = play engine best, extends the line
    await page.keyboard.press(' '); await page.waitForTimeout(900);
    const after = await page.evaluate(() => globalThis.__pm.analysis.byId.size);
    console.log('  tree nodes', before, '->', after);
    await page.screenshot({ path: `${out}/${name}-variation.png`, fullPage: name === 'mobile' });
    console.log('  var comment:', flat(await page.innerText('#comment')).slice(0, 200));
    // right-click arrow
    if (name === 'desktop') {
      const n0 = await page.evaluate(() => globalThis.__pm.analysis.A.shapes.length);
      await page.mouse.move(...at('e2')); await page.mouse.down({ button: 'right' }); await page.mouse.move(...at('e4'), { steps: 3 }); await page.mouse.up({ button: 'right' });
      await page.mouse.move(...at('d4')); await page.mouse.down({ button: 'right' }); await page.mouse.up({ button: 'right' });
      const n1 = await page.evaluate(() => globalThis.__pm.analysis.A.shapes.length);
      check(name, (await page.$$('#boardWrap .arrows .ring-mark')).length === 1, 'circle is drawn on the board');
      check(name, n1 === n0 + 2, `right-click drew arrow + circle (${n0} -> ${n1})`);
    }
  }

  // tabs
  await page.click('[data-tab=times]'); await page.waitForTimeout(200);
  check(name, !!(await page.$('#chart rect[fill="#e6e1d8"], .empty-chart')), 'move-times chart renders');
  await page.screenshot({ path: `${out}/${name}-times.png`, fullPage: name === 'mobile' });
  await page.click('[data-tab=pgn]'); await page.waitForTimeout(200);
  if (!(await page.$('#pgnBox'))) console.log('  tabs now:', await page.$eval('.under', (e) => e.innerHTML.slice(0, 300)));
  const pgn = await page.$eval('#pgnBox', (t) => t.value);
  check(name, /\[White /.test(pgn) && /\(/.test(pgn) === !!eng, `PGN export (${pgn.length} chars, variations ${/\(/.test(pgn)})`);
  await page.click('[data-tab=eval]');

  // learn from your mistakes
  if (await page.$('#learn:not([disabled])')) {
    await page.click('#learn'); await page.waitForTimeout(300);
    const best = await page.evaluate(() => { const s = globalThis.__pm; return s.review.plies[s.analysis.A.practice.i].best.uci; });
    await page.click(`[data-sq=${best.slice(0, 2)}]`); await page.click(`[data-sq=${best.slice(2, 4)}]`);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/${name}-learn.png`, fullPage: name === 'mobile' });
    check(name, !!(await page.$('.learn.ok')), `learn mode: ${flat(await page.innerText('.learn')).slice(0, 120)}`);
    await page.click('#exitPrac');
  }
  // wheel + keys
  await page.hover('#boardWrap'); await page.mouse.wheel(0, 300); await page.waitForTimeout(150);
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('l'); await page.waitForTimeout(150);
  check(name, /Engine off/.test(await page.innerText('#ceval')), 'L toggles the engine');
  await page.keyboard.press('l');
  await page.close();
}
console.log('errors', errors);
console.log(fails.length ? `FAILED ${fails.length}` : 'ALL PASSED');
await browser.close();
