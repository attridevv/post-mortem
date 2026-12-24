// Insights + Mistakes pages, rendered from computeStats() / aggregate() output.
import { scorePct } from './stats.js';
import { Chess } from '../vendor/chess.js';
import { boardHTML } from './board.js';

export const TC_COLORS = { rapid: '#25a898', blitz: '#c98f2c', bullet: '#8b74e8', daily: '#8a8f98' }; // validated vs #1c1e23
const WIN = '#73a542', DRAW = '#8a8f98', LOSS = '#d9503c';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r0 = (x) => (x == null || Number.isNaN(x) ? '—' : Math.round(x));
const HOW = { checkmated: 'checkmate', resigned: 'resignation', timeout: 'time', abandoned: 'abandonment', agreed: 'agreement', repetition: 'repetition', stalemate: 'stalemate', insufficient: 'insufficient material', timevsinsufficient: 'timeout vs insufficient', '50move': '50-move rule', aborted: 'aborted' };
const tip = (html) => esc(html); // stored in data-tip, rendered by the shared tooltip

// ---------- small components ----------
function wdl(r, { wide = false } = {}) {
  if (!r.n) return '<span class="muted">—</span>';
  const seg = (v, c, k) => (v ? `<i style="flex:${v};background:${c}" title="${v} ${k}"></i>` : '');
  return `<span class="wdl ${wide ? 'wide' : ''}" data-tip="${tip(`${r.w} wins · ${r.d} draws · ${r.l} losses`)}">${seg(r.w, WIN, 'wins')}${seg(r.d, DRAW, 'draws')}${seg(r.l, LOSS, 'losses')}</span>`;
}
const scoreTxt = (r) => `<b class="score ${scorePct(r) >= 55 ? 'good' : scorePct(r) < 45 ? 'bad' : ''}">${r0(scorePct(r))}%</b>`;

function lineChart(series, { w = 640, h = 180, yFmt = (v) => v, xFmt = (t) => new Date(t).toLocaleDateString('en', { month: 'short', year: '2-digit' }), id } = {}) {
  const pts = series.flatMap((s) => s.points);
  if (pts.length < 2) return '<div class="muted">Not enough data yet.</div>';
  const W = w, H = h, P = { l: 40, r: 12, t: 10, b: 22 };
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  const pad = (y1 - y0) * 0.08 || 10; y0 -= pad; y1 += pad;
  const X = (x) => P.l + ((x - x0) / Math.max(1, x1 - x0)) * (W - P.l - P.r);
  const Y = (y) => P.t + (1 - (y - y0) / Math.max(1, y1 - y0)) * (H - P.t - P.b);
  const ticks = 4;
  const grid = Array.from({ length: ticks + 1 }, (_, i) => {
    const v = y0 + ((y1 - y0) * i) / ticks;
    return `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}" class="gl"/><text x="${P.l - 6}" y="${Y(v) + 3}" class="ax" text-anchor="end">${yFmt(Math.round(v))}</text>`;
  }).join('');
  const xt = [x0, (x0 + x1) / 2, x1].map((v, i) => `<text x="${X(v)}" y="${H - 6}" class="ax" text-anchor="${['start', 'middle', 'end'][i]}">${xFmt(v)}</text>`).join('');
  const paths = series.map((s) => {
    // break the line across long gaps in time (e.g. months without games)
    const d = s.points.map((p, i) => `${i && !(p.x > 1e11 && p.x - s.points[i - 1].x > 45 * 864e5) ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join('');
    const last = s.points[s.points.length - 1];
    return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${X(last.x)}" cy="${Y(last.y)}" r="4" fill="${s.color}" stroke="#1c1e23" stroke-width="2"/>`;
  }).join('');
  const data = esc(JSON.stringify(series.map((s) => ({ n: s.name, c: s.color, p: s.points.map((p) => [X(p.x), Y(p.y), p.label ?? yFmt(p.y), p.x]) }))));
  return `<div class="chart line-chart" data-series="${data}" data-w="${W}" data-h="${H}" ${id ? `id="${id}"` : ''}>
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${grid}${xt}${paths}<line class="xh" y1="${P.t}" y2="${H - P.b}" x1="-10" x2="-10"/></svg>
    ${series.length > 1 ? `<div class="legend-row">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>` : ''}
  </div>`;
}

function bars(items, { h = 120, label = (it) => it.label, value = (it) => it.score, max = 100, fmt = (v) => `${r0(v)}%`, color = '#25a898', minN = 3 } = {}) {
  const W = 640, H = h, P = { t: 8, b: 20 }, n = items.length, gap = 2;
  const bw = (W - gap * (n - 1)) / n;
  const out = items.map((it, i) => {
    const v = it.n >= minN ? value(it) : 0;
    const bh = (v / max) * (H - P.t - P.b);
    const x = i * (bw + gap), y = H - P.b - bh;
    const faded = it.n < minN;
    return `<g class="bar" data-tip="${tip(`${label(it)} · ${it.n} games${it.n ? ` · ${fmt(value(it))} score · ${it.w}W ${it.d}D ${it.l}L` : ''}`)}">
      <rect x="${x}" y="${H - P.b - (H - P.t - P.b)}" width="${bw}" height="${H - P.t - P.b}" fill="transparent"/>
      ${bh > 0 ? `<path d="M${x},${H - P.b} V${y + 3} q0,-3 3,-3 h${bw - 6} q3,0 3,3 V${H - P.b} Z" fill="${faded ? '#3a3d44' : color}" opacity="${faded ? 1 : 0.35 + 0.65 * Math.min(1, it.n / 30)}"/>` : ''}
      ${n <= 12 || i % 3 === 0 ? `<text x="${x + bw / 2}" y="${H - 6}" class="ax" text-anchor="middle">${esc(label(it))}</text>` : ''}
    </g>`;
  }).join('');
  const mid = H - P.b - (50 / max) * (H - P.t - P.b);
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${out}<line x1="0" x2="${W}" y1="${mid}" y2="${mid}" class="gl dash"/></svg></div>`;
}

const stat = (big, small, extra = '') => `<div class="stat"><b>${big}</b><span>${small}</span>${extra}</div>`;
const sec = (id, title, sub, body) => `<section class="ins-sec" id="${id}"><div class="sec-head"><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div>${body}</section>`;


const row = (label, r, extra = '') => `<div class="irow ${r.n ? '' : 'zero'}"><span class="il">${label}</span><span class="in">${r.n || '—'}</span>${wdl(r)}${r.n ? scoreTxt(r) : '<span class="score"></span>'}${extra}</div>`;
const card = (title, body, sub = '') => `<section class="icard"><div class="ihead"><h3>${title}</h3>${sub ? `<span>${sub}</span>` : ''}</div>${body}</section>`;
const kpi = (big, small, cls = '') => `<div class="kpi ${cls}"><b>${big}</b><span>${small}</span></div>`;
const GRADE = [[90, 'Excellent', '#81b64c'], [80, 'Good', '#95b776'], [70, 'Okay', '#f0c13a'], [55, 'Shaky', '#f59a3c'], [0, 'Poor', '#e02f22']];
const gradeOf = (a) => GRADE.find(([t]) => a >= t);
const secs = (s) => (s == null ? '—' : s < 60 ? `${s.toFixed(1)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`);
const signed = (v) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(Math.round(v))}`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function phaseBars(phases) {
  return `<div class="phase-bars">${['opening', 'middlegame', 'endgame'].map((ph) => {
    const a = phases?.[ph];
    if (a == null) return `<div class="pb"><span class="pl">${ph[0].toUpperCase() + ph.slice(1)}</span><span class="track"></span><span class="pv muted">—</span></div>`;
    const [, label, color] = gradeOf(a);
    return `<div class="pb"><span class="pl">${ph[0].toUpperCase() + ph.slice(1)}</span><span class="track"><i style="width:${a}%;background:${color}"></i></span><span class="pv"><b style="color:${color}">${label}</b> ${r0(a)}%</span></div>`;
  }).join('')}</div>`;
}

// ---------- shared window controls ----------
export function controlsHTML({ period, tc, from, to }, { periods, tcs }) {
  const P = { '7d': '7 days', '30d': '30 days', '30g': 'Last 30 games', since: 'Since last month', custom: 'Custom' };
  return `<div class="win-ctl">
    <div class="seg">${periods.map((k) => `<button data-period="${k}" class="${period === k ? 'on' : ''}">${P[k]}</button>`).join('')}</div>
    ${period === 'custom' ? `<span class="dates"><input type="date" id="dFrom" value="${esc(from || '')}" aria-label="From"/><span>to</span><input type="date" id="dTo" value="${esc(to || '')}" aria-label="To"/></span>` : ''}
    <div class="seg tcs">${['all', ...tcs].map((k) => `<button data-tc="${k}" class="${tc === k ? 'on' : ''}">${k === 'all' ? 'All' : k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>
  </div>`;
}

// ---------- Insights ----------
export function insightsHTML(S, { unscanned = 0, scan = null }) {
  if (!S.n) return '<div class="empty">No games in this window. Try a longer one.</div>';
  const o = S.overall;
  const ratings = Object.entries(S.ratingSummary || {}).sort((a, b) => b[1].games - a[1].games);
  const ratingKpis = ratings.slice(0, 2).map(([k, r]) => kpi(`${r.now}<small class="${r.now - r.start >= 0 ? 'up' : 'down'}">${signed(r.now - r.start)}</small>`, `${k} rating`)).join('');
  const kpis = `<div class="kpis">
    ${kpi(S.n, plural(S.n, 'game').replace(/^\d+ /, ''))}
    ${kpi(`${r0(scorePct(o))}%`, `score · ${o.w}W ${o.d}D ${o.l}L`)}
    ${ratingKpis}
    ${kpi(S.accuracy?.avg != null ? `${S.accuracy.avg.toFixed(1)}%` : '—', `avg accuracy${S.accuracy?.n ? ` · ${S.accuracy.n} games` : ''}`)}
  </div>`;

  // one time control per chart: mixing 1000 rapid with 550 bullet flattens both lines
  const main = ratings[0];
  const series = main ? [{ name: main[0], color: TC_COLORS[main[0]] || '#8a8f98', points: S.rating[main[0]].map((p) => ({ x: p.t, y: p.r })) }] : [];
  const ratingCard = card(main ? `${main[0][0].toUpperCase() + main[0].slice(1)} rating` : 'Rating', lineChart(series, { w: 1100, h: 200, xFmt: (t) => new Date(t).toLocaleDateString('en', { day: 'numeric', month: 'short' }) }),
    main ? `start ${main[1].start} · now ${main[1].now} · peak ${main[1].peak}${ratings.length > 1 ? ' · pick a time control above for the others' : ''}` : '');

  const scanCta = scan ? `<div class="scanning"><span>Analysing ${scan.done + 1} of ${scan.total}…</span><span class="mini-prog"><i style="width:${(scan.done / scan.total) * 100}%"></i></span><button class="btn small ghost" id="scanStop">Stop</button></div>`
    : unscanned ? `<button class="btn small" data-scan="${unscanned}">Analyse ${plural(unscanned, 'game')} with Stockfish</button><small class="muted">Runs in your browser · about ${Math.max(1, Math.round(unscanned * 12 / 60))} min</small>` : '';
  const E = S.engine;
  const quality = E ? `<div class="mq">
      <div><b style="color:#1baca6">${E.perGame.brilliant}</b><span>brilliant</span></div>
      <div><b style="color:#5c8bb0">${E.perGame.great}</b><span>great</span></div>
      <div><b>${E.perGame.best.toFixed(1)}</b><span>best / game</span></div>
      <div><b style="color:#f0c13a">${E.perGame.inaccuracy.toFixed(1)}</b><span>inaccuracies / game</span></div>
      <div><b style="color:#f59a3c">${E.perGame.mistake.toFixed(1)}</b><span>mistakes / game</span></div>
      <div><b style="color:#e02f22">${(E.perGame.blunder + E.perGame.miss).toFixed(1)}</b><span>blunders + misses / game</span></div>
    </div>` : '';
  const accCard = card('Accuracy by phase', `${phaseBars(E?.phases)}
    <div class="irow-mini"><span>In wins <b>${S.accuracy?.inWins != null ? r0(S.accuracy.inWins) + '%' : '—'}</b></span><span>In losses <b>${S.accuracy?.inLosses != null ? r0(S.accuracy.inLosses) + '%' : '—'}</b></span>${E?.leftBook ? `<span>Leave book at move <b>${r0(E.leftBook)}</b></span>` : ''}</div>
    ${quality}
    ${scanCta ? `<div class="cta-row">${scanCta}</div>` : ''}`, E ? `${E.games} analysed games` : 'Analyse games to unlock');

  const opTable = (color) => {
    const list = (S.openings || []).filter((x) => x.color === color).slice(0, 6);
    if (!list.length) return '<div class="muted">No games.</div>';
    return `<div class="otable"><div class="orow oh"><span>Opening</span><span>Games</span><span></span><span>Score</span><span>Acc</span></div>${list.map((x) => `<div class="orow"><span class="on" title="${esc(x.top.map((t) => t.name).join(' · '))}">${esc(x.family)}<small>${esc(x.top[0]?.name !== x.family ? x.top[0]?.name || '' : '')}</small></span><span>${x.n}</span>${wdl(x)}${scoreTxt(x)}<span class="muted">${x.acc != null ? r0(x.acc) + '%' : '—'}</span></div>`).join('')}</div>`;
  };
  const openings = `<div class="grid2">${card('Openings as White', opTable('w'))}${card('Openings as Black', opTable('b'))}</div>`;

  const results = card('Results', `
    <div class="isub">By colour</div>${row('White', S.byColor.w)}${row('Black', S.byColor.b)}
    <div class="isub">By opponent</div>${S.byOpp.map((b) => row(b.label, b)).join('')}
    <div class="isub">After a game</div>${row('After a win', S.tilt.afterWin)}${row('After a loss', S.tilt.afterLoss)}${row('After 2 losses', S.tilt.after2Loss)}`);
  const when = card('When and how long', `
    <div class="isub">Time of day</div>${S.byBlock.map((b) => row(b.label, b)).join('')}
    <div class="isub">Game length</div>${S.byLength.map((b) => row(b.label, b)).join('')}
    <div class="isub">In a session</div>${S.byGameInSession.map((b) => row(b.label, b)).join('')}`);

  const T = S.time;
  const timeCard = card('Clock', T.games ? `<div class="mq three">
      <div><b>${secs(T.perMove.opening)}</b><span>per move · opening</span></div>
      <div><b>${secs(T.perMove.middlegame)}</b><span>per move · middlegame</span></div>
      <div><b>${secs(T.perMove.endgame)}</b><span>per move · endgame</span></div>
    </div>
    <div class="irow-mini"><span>Low on time in <b>${r0(T.lowClock)}%</b> of games</span><span>Score when low <b>${r0(T.lowClockScore)}%</b> vs <b>${r0(T.okClockScore)}%</b></span><span>Lost on time <b>${T.timeouts}</b></span></div>` : '<div class="muted">No timed games.</div>');

  const HOWW = { checkmated: 'Checkmate', resigned: 'Resignation', timeout: 'Time', abandoned: 'Abandoned', agreed: 'Agreed', repetition: 'Repetition', stalemate: 'Stalemate', insufficient: 'Insufficient', timevsinsufficient: 'Time vs insufficient', '50move': '50-move' };
  const endList = (obj) => Object.entries(obj).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<span class="endc">${HOWW[k] || k} <b>${n}</b></span>`).join('') || '<span class="muted">—</span>';
  const ends = card('How games end', `<div class="isub">Wins</div><div class="ends">${endList(S.ends.win)}</div><div class="isub">Losses</div><div class="ends">${endList(S.ends.loss)}</div>`);

  return `${kpis}${ratingCard}${accCard}${openings}<div class="grid2">${results}${when}</div><div class="grid2">${timeCard}${ends}</div>`;
}

// ---------- Mistakes ----------
function example(e) {
  const c = new Chess(e.fen);
  let played = null, best = null;
  try { played = new Chess(e.fen).move(e.san); } catch { /* ignore */ }
  try { if (e.best) best = new Chess(e.fen).move(e.best); } catch { /* ignore */ }
  const arrows = [];
  if (played) arrows.push({ from: played.from, to: played.to, color: '#e0402f', w: 0.15 });
  if (best) arrows.push({ from: best.from, to: best.to, color: '#3fa34d', w: 0.15 });
  const f = e.f;
  const day = f.end.toLocaleDateString('en', { day: 'numeric', month: 'short' });
  return `<button class="ex" data-ex="${esc(f.url)}" data-ply="${e.i}" title="Open this moment in the review">
    <div class="exb">${boardHTML(c, { flipped: f.color === 'b', mini: true, arrows })}</div>
    <div class="ext"><span class="exm"><b class="bad">${e.n}${f.color === 'w' ? '.' : '…'} ${esc(e.san)}</b>${e.best ? ` <span class="good">${esc(e.best)}</span>` : ''}</span><small>vs ${esc(f.opp.username)} · ${day}${e.tt ? ' · low clock' : ''}</small></div>
  </button>`;
}

export function mistakesHTML(M, { scan = null, label = '' }) {
  const cov = M.total ? `<div class="coverage"><div><b>${M.analysed}</b> of ${M.total} games analysed <span class="muted">· ${esc(label)}</span></div>
    ${scan ? `<div class="scanning"><span>Analysing ${scan.done + 1} of ${scan.total}${scan.current ? ` · vs ${esc(scan.current)}` : ''}</span><span class="mini-prog"><i style="width:${(scan.done / scan.total) * 100}%"></i></span><button class="btn small ghost" id="scanStop">Stop</button></div>`
      : M.todo.length ? `<div class="cta-row"><button class="btn small primary" data-mscan>Analyse ${plural(M.todo.length, 'game')}</button><small class="muted">Stockfish in your browser · ~${Math.max(1, Math.round(M.todo.length * 12 / 60))} min · results fill in as it goes</small></div>` : ''}
  </div>` : '';
  if (!M.total) return '<div class="empty">No games in this window yet.</div>';
  if (!M.analysed) return `${cov}<div class="empty">Analyse your recent games to find the mistakes you keep repeating.</div>`;

  const t = M.trend;
  const trend = t ? (t.newer < t.older - 0.05 ? `<small class="up">▼ ${(t.older - t.newer).toFixed(1)} vs your older games</small>` : t.newer > t.older + 0.05 ? `<small class="down">▲ ${(t.newer - t.older).toFixed(1)} vs your older games</small>` : '<small class="muted">steady</small>') : '';
  const kpis = `<div class="kpis">
    ${kpi((M.perGame.blunder + M.perGame.miss).toFixed(1) + trend, 'blunders + misses / game')}
    ${kpi(M.perGame.mistake.toFixed(1), 'mistakes / game')}
    ${kpi(M.perGame.inaccuracy.toFixed(1), 'inaccuracies / game')}
    ${kpi(M.accuracy != null ? M.accuracy.toFixed(1) + '%' : '—', 'avg accuracy')}
  </div>`;

  const max = M.patterns[0]?.n || 1;
  const patterns = M.patterns.map((p, k) => `<article class="pattern">
    <div class="pt-head"><span class="pt-rank">${k + 1}</span><div class="pt-t"><h3>${esc(p.title)}</h3><span class="pt-bar"><i style="width:${(p.n / max) * 100}%"></i></span></div><div class="pt-n"><b>${p.n}</b><small>${plural(p.games, 'game')}</small></div></div>
    <p class="pt-fix">${esc(p.fix)}</p>
    <div class="exs">${p.examples.map(example).join('')}</div>
  </article>`).join('');

  const tot = Math.max(1, M.errors);
  const where = card('Where they happen', `${['opening', 'middlegame', 'endgame'].map((ph) => `<div class="pb"><span class="pl">${ph[0].toUpperCase() + ph.slice(1)}</span><span class="track"><i style="width:${(M.phase[ph] / tot) * 100}%;background:#d9503c"></i></span><span class="pv">${r0((M.phase[ph] / tot) * 100)}% <span class="muted">· ${M.phaseAcc[ph] != null ? r0(M.phaseAcc[ph]) + '% acc' : '—'}</span></span></div>`).join('')}
    <div class="irow-mini"><span>Made with low clock <b>${r0((M.timeTrouble / tot) * 100)}%</b></span><span>Total errors <b>${M.errors}</b></span></div>`);
  const pieces = card('Pieces involved', `<div class="ends">${M.pieces.map((x) => `<span class="endc">${x.piece} <b>${x.n}</b></span>`).join('')}</div>`, 'which piece you moved when it went wrong');
  const ops = M.openings.length ? card('Openings that cost you', `<div class="otable o3"><div class="orow oh"><span>Opening</span><span>Games</span><span>Errors / game</span><span>Before move 12</span></div>${M.openings.map((o) => `<div class="orow"><span class="on">${esc(o.family)}<small>as ${o.color === 'w' ? 'White' : 'Black'}</small></span><span>${o.games}</span><span><b>${o.perGame.toFixed(1)}</b></span><span>${o.early}</span></div>`).join('')}</div>`) : '';

  return `${cov}${kpis}<div class="isub big">Patterns you repeat</div><div class="patterns">${patterns}</div><div class="grid2">${where}${pieces}</div>${ops}`;
}

// shared hover tooltip for [data-tip] and line charts
export function wireCharts(root) {
  let tipEl = document.getElementById('chartTip');
  if (!tipEl) { tipEl = document.createElement('div'); tipEl.id = 'chartTip'; tipEl.className = 'chart-tip'; document.body.appendChild(tipEl); }
  const show = (html, x, y) => { tipEl.innerHTML = html; tipEl.style.opacity = 1; tipEl.style.left = `${Math.min(window.innerWidth - tipEl.offsetWidth - 8, x + 12)}px`; tipEl.style.top = `${y - 36}px`; };
  const hide = () => { tipEl.style.opacity = 0; };
  root.querySelectorAll('[data-tip]').forEach((el) => {
    el.addEventListener('pointermove', (e) => show(esc(el.dataset.tip).replace(/&amp;/g, '&'), e.clientX, e.clientY));
    el.addEventListener('pointerleave', hide);
  });
  root.querySelectorAll('.line-chart').forEach((el) => {
    const series = JSON.parse(el.dataset.series), W = +el.dataset.w;
    const svg = el.querySelector('svg'), xh = el.querySelector('.xh');
    svg.addEventListener('pointermove', (e) => {
      const r = svg.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * W;
      let best = null;
      series.forEach((s) => s.p.forEach((p) => { if (!best || Math.abs(p[0] - x) < Math.abs(best.p[0] - x)) best = { s, p }; }));
      if (!best) return;
      xh.setAttribute('x1', best.p[0]); xh.setAttribute('x2', best.p[0]);
      const date = best.p[3] > 1e11 ? new Date(best.p[3]).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
      const rows = series.map((s) => { const q = s.p.reduce((m, p) => (Math.abs(p[0] - best.p[0]) < Math.abs(m[0] - best.p[0]) ? p : m), s.p[0]); return `<div><i style="background:${s.c}"></i>${esc(s.n)} <b>${esc(q[2])}</b></div>`; }).join('');
      show(`${date ? `<small>${date}</small>` : ''}${rows}`, e.clientX, e.clientY);
    });
    svg.addEventListener('pointerleave', () => { hide(); xh.setAttribute('x1', -10); xh.setAttribute('x2', -10); });
  });
}
