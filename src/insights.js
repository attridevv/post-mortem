// Insights dashboard + "Wrapped" story, rendered from computeStats() output.
import { scorePct } from './stats.js';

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

function lineChart(series, { h = 180, yFmt = (v) => v, xFmt = (t) => new Date(t).toLocaleDateString('en', { month: 'short', year: '2-digit' }), id } = {}) {
  const pts = series.flatMap((s) => s.points);
  if (pts.length < 2) return '<div class="muted">Not enough data yet.</div>';
  const W = 640, H = h, P = { l: 40, r: 12, t: 10, b: 22 };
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

// ---------- Insights page ----------
export function insightsHTML(S, { period, tc, tipsList, scan, coursesById = {} }) {
  const filters = `<div class="ins-filters">
    <div class="seg">${[['month', '30 days'], ['3m', '3 months'], ['year', '12 months'], ['all', 'All time']].map(([k, l]) => `<button data-period="${k}" class="${period === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="seg">${['all', 'rapid', 'blitz', 'bullet'].map((k) => `<button data-tc="${k}" class="${tc === k ? 'on' : ''}">${k === 'all' ? 'All' : k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>
    <a class="btn small" href="#/wrapped">▶ Play my Wrapped</a>
  </div>`;
  if (!S.n) return `${filters}<div class="empty">No games in this range.</div>`;
  const O = S.overall;

  const overview = `<div class="stats-row">
    ${stat(S.n, 'games')}
    ${stat(`${r0(scorePct(O))}%`, 'score', `<div class="mini-wdl">${wdl(O, { wide: true })}<small>${O.w}W ${O.d}D ${O.l}L</small></div>`)}
    ${stat(`${S.hours.toFixed(0)}h`, 'at the board')}
    ${stat(S.streaks.longestWin, 'longest win streak')}
    ${stat(S.accuracy.n ? `${r0(S.accuracy.avg)}%` : '—', `avg accuracy <small>(${S.accuracy.n} reviewed)</small>`)}
  </div>`;

  const ratingSeries = Object.entries(S.rating).filter(([, a]) => a.length > 1).map(([k, a]) => ({ name: k[0].toUpperCase() + k.slice(1), color: TC_COLORS[k] || '#8a8f98', points: a.map((p) => ({ x: p.t, y: p.r })) }));
  const rs = Object.entries(S.ratingSummary).filter(([, v]) => v.games > 1).map(([k, v]) => `<div class="rs"><i style="background:${TC_COLORS[k]}"></i><b>${k}</b> ${v.now} <span class="${v.now >= v.start ? 'up' : 'down'}">${v.now >= v.start ? '▲' : '▼'}${Math.abs(v.now - v.start)}</span> <small>peak ${v.peak} · low ${v.low}</small></div>`).join('');
  const rating = sec('rating', 'Rating journey', 'Every rated game, by time control.', `<div class="card">${lineChart(ratingSeries, { id: 'ratingChart' })}<div class="rs-row">${rs}</div></div>`);

  const plan = sec('plan', 'Your improvement plan', 'Ranked by how many points each one is costing you.', `<div class="tips">${tipsList.map((t, i) => `<div class="tipc card"><span class="tn">${i + 1}</span><div><h3>${esc(t.title)}</h3><p>${esc(t.body)}</p>${t.action === 'openings' ? '<a class="tlink" href="#/course">Open the opening course →</a>' : ''}</div></div>`).join('') || '<div class="muted">Play a few more games for advice.</div>'}</div>`);

  // openings
  const openRows = (color) => S.openings.filter((o) => o.color === color).slice(0, 10).map((o) => `
    <tr><td><b>${esc(o.family)}</b><small>${o.top.map((t) => `${esc(t.name.replace(o.family, '').trim() || 'main')} (${t.n})`).join(' · ')}</small></td>
    <td class="num">${o.n}</td><td>${wdl(o)}</td><td class="num">${scoreTxt(o)}</td><td class="num">${o.acc != null ? `${r0(o.acc)}%` : '—'}</td></tr>`).join('');
  const table = (color) => `<table class="tbl"><thead><tr><th>${color === 'w' ? 'As White — openings you faced' : 'As Black'}</th><th>Games</th><th>W/D/L</th><th>Score</th><th>Acc.</th></tr></thead><tbody>${openRows(color)}</tbody></table>`;
  const firstMoves = S.firstMoves.slice(0, 5).map((m) => `<div class="mv-chip"><b>1.${esc(m.move)}</b> ${m.n} games ${wdl(m)} ${scoreTxt(m)}</div>`).join('');
  const blackVs = S.asBlack.filter((x) => x.n >= 2).map((x) => `<div class="card vs">
      <div class="kicker">vs 1.${x.against === 'other' ? '…other' : esc(x.against)}</div>
      <div class="vs-top"><b>${x.n}</b> games ${wdl(x, { wide: true })} ${scoreTxt(x)}</div>
      ${x.replies.slice(0, 4).map((r) => `<div class="reply"><span>1…${esc(r.move)}</span><span class="muted">${r.n}</span>${wdl(r)}${scoreTxt(r)}</div>`).join('')}
    </div>`).join('');
  const openings = sec('openings', 'Openings', 'What you play, what you face, and how it goes.', `
    <div class="card"><div class="kicker">Your first moves as White</div><div class="chips">${firstMoves}</div></div>
    <div class="vs-grid">${blackVs}</div>
    <div class="grid2"><div class="card scroll-x">${table('w')}</div><div class="card scroll-x">${table('b')}</div></div>
    ${S.engine?.leftBook ? `<p class="muted">On average you leave known theory at move ${S.engine.leftBook.toFixed(1)} (from ${S.engine.games} engine-reviewed games).</p>` : ''}`);

  // results
  const endList = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="end"><span>${HOW[k] || k}</span><b>${v}</b></div>`).join('');
  const results = sec('results', 'How games end', '', `<div class="grid3">
    <div class="card"><div class="kicker">Your wins (${O.w})</div>${endList(S.ends.win)}</div>
    <div class="card"><div class="kicker">Your losses (${O.l})</div>${endList(S.ends.loss)}</div>
    <div class="card"><div class="kicker">Colour & time control</div>
      <div class="reply"><span>White</span><span class="muted">${S.byColor.w.n}</span>${wdl(S.byColor.w)}${scoreTxt(S.byColor.w)}</div>
      <div class="reply"><span>Black</span><span class="muted">${S.byColor.b.n}</span>${wdl(S.byColor.b)}${scoreTxt(S.byColor.b)}</div>
      ${Object.entries(S.byTc).map(([k, r]) => `<div class="reply"><span>${k}</span><span class="muted">${r.n}</span>${wdl(r)}${scoreTxt(r)}</div>`).join('')}
    </div></div>
    <div class="grid2">
      <div class="card"><div class="kicker">By opponent strength</div>${S.byOpp.map((b) => `<div class="reply"><span>${b.label}</span><span class="muted">${b.n}</span>${wdl(b)}${scoreTxt(b)}</div>`).join('')}
        ${S.bestWin ? `<p class="note">Best win: <a href="${esc(S.bestWin.url)}" target="_blank" rel="noopener">${esc(S.bestWin.name)} (${S.bestWin.rating})</a> by ${HOW[S.bestWin.how] || S.bestWin.how}.</p>` : ''}
        ${S.nemesis ? `<p class="note">Nemesis: <b>${esc(S.nemesis.name)}</b> — ${S.nemesis.w}W ${S.nemesis.d}D ${S.nemesis.l}L in ${S.nemesis.n} games.</p>` : ''}</div>
      <div class="card"><div class="kicker">By game length</div>${S.byLength.map((b) => `<div class="reply"><span>${b.label}</span><span class="muted">${b.n}</span>${wdl(b)}${scoreTxt(b)}</div>`).join('')}
        <p class="note">You resign on average at move ${r0(S.habits.resignMove)} · ${S.habits.mates} checkmates delivered, ${S.habits.mated} received.</p></div>
    </div>`);

  // when
  const when = sec('when', 'When you play best', 'Score by hour of day (bar height = score, darker = more games). Dashed line = 50%.', `
    <div class="card">${bars(S.byHour.map((r, i) => ({ ...r, label: `${i}h`, score: scorePct(r) })), {})}</div>
    <div class="grid3">
      <div class="card"><div class="kicker">Time of day</div>${S.byBlock.map((b) => `<div class="reply"><span>${b.label}</span><span class="muted">${b.n}</span>${wdl(b)}${scoreTxt(b)}</div>`).join('')}</div>
      <div class="card"><div class="kicker">Game # in a session</div>${S.byGameInSession.map((b) => `<div class="reply"><span>${b.label}</span><span class="muted">${b.n}</span>${wdl(b)}${scoreTxt(b)}</div>`).join('')}<p class="note">${S.sessions} sessions (a new one starts after a 45-min break).</p></div>
      <div class="card"><div class="kicker">Tilt check</div>
        <div class="reply"><span>After a win</span><span class="muted">${S.tilt.afterWin.n}</span>${wdl(S.tilt.afterWin)}${scoreTxt(S.tilt.afterWin)}</div>
        <div class="reply"><span>After a loss</span><span class="muted">${S.tilt.afterLoss.n}</span>${wdl(S.tilt.afterLoss)}${scoreTxt(S.tilt.afterLoss)}</div>
        <div class="reply"><span>After 2 losses</span><span class="muted">${S.tilt.after2Loss.n}</span>${wdl(S.tilt.after2Loss)}${scoreTxt(S.tilt.after2Loss)}</div></div>
    </div>`);

  // time
  const T = S.time;
  const curve = (arr) => arr.map((v, i) => (v == null ? null : { x: i + 1, y: Math.round(v * 10) / 10, label: `move ${i + 1}: ${v.toFixed(1)}s` })).filter(Boolean);
  const time = sec('time', 'Time management', `${T.games} timed games.`, `
    <div class="stats-row">
      ${stat(`${T.perMove.opening?.toFixed(1) ?? '—'}s`, 'per move, moves 1–10')}
      ${stat(`${T.perMove.middlegame?.toFixed(1) ?? '—'}s`, 'per move, 11–25')}
      ${stat(`${T.perMove.endgame?.toFixed(1) ?? '—'}s`, 'per move, 26+')}
      ${stat(`${r0(T.lowClock)}%`, 'games under 10% clock', `<small>score ${r0(T.lowClockScore)}% vs ${r0(T.okClockScore)}%</small>`)}
      ${stat(T.timeouts, 'losses on time', `<small>${T.timeoutWinsForOpp} wins on time</small>`)}
    </div>
    <div class="card"><div class="kicker">Seconds per move, you vs your opponents</div>
      ${lineChart([{ name: 'You', color: '#25a898', points: curve(T.curve) }, { name: 'Opponents', color: '#8b74e8', points: curve(T.oppCurve) }], { h: 170, xFmt: (v) => `move ${Math.round(v)}`, yFmt: (v) => `${v}s` })}
      ${T.longestThink ? `<p class="note">Longest think: ${Math.round(T.longestThink.s)}s on move ${T.longestThink.move} (${esc(T.longestThink.san)}) — <a href="${esc(T.longestThink.url)}" target="_blank" rel="noopener">game ↗</a></p>` : ''}
    </div>`);

  // habits
  const H = S.habits;
  const habits = sec('habits', 'Habits', '', `<div class="grid3">
    <div class="card"><div class="kicker">Castling</div>
      <div class="big-num">${r0(H.castleRate)}%<small> of games · avg move ${H.castleMove?.toFixed(1) ?? '—'} · ${r0(H.kingside)}% kingside</small></div>
      <div class="reply"><span>Castled</span><span class="muted">${H.castled.n}</span>${wdl(H.castled)}${scoreTxt(H.castled)}</div>
      <div class="reply"><span>Never castled</span><span class="muted">${H.notCastled.n}</span>${wdl(H.notCastled)}${scoreTxt(H.notCastled)}</div>
      <div class="reply"><span>By move 10</span><span class="muted">${H.earlyCastle.n}</span>${wdl(H.earlyCastle)}${scoreTxt(H.earlyCastle)}</div></div>
    <div class="card"><div class="kicker">Early queen (moves 1–5)</div>
      <div class="reply"><span>Queen out early</span><span class="muted">${H.queenEarly.n}</span>${wdl(H.queenEarly)}${scoreTxt(H.queenEarly)}</div>
      <div class="reply"><span>Pieces first</span><span class="muted">${H.queenLate.n}</span>${wdl(H.queenLate)}${scoreTxt(H.queenLate)}</div>
      <p class="note">Average game: ${r0(H.avgMoves)} moves · ${H.quickLosses} losses in ≤ 20 moves.</p></div>
    <div class="card"><div class="kicker">Accuracy</div>
      <div class="big-num">${S.accuracy.n ? `${r0(S.accuracy.avg)}%` : '—'}<small> average · median ${r0(S.accuracy.median)}%</small></div>
      <div class="reply"><span>In wins</span><b>${r0(S.accuracy.inWins)}%</b></div>
      <div class="reply"><span>In losses</span><b>${r0(S.accuracy.inLosses)}%</b></div>
      <div class="reply"><span>vs opponent</span><b>${S.accuracy.vsOpp == null ? '—' : `${S.accuracy.vsOpp > 0 ? '+' : ''}${S.accuracy.vsOpp.toFixed(1)}`}</b></div>
      <p class="note">From chess.com reviews + games reviewed here.</p></div>
  </div>
  ${S.accuracy.trend.length >= 5 ? `<div class="card"><div class="kicker">Accuracy over time</div>${lineChart([{ name: 'Accuracy', color: '#25a898', points: S.accuracy.trend.map((p) => ({ x: p.t, y: Math.round(p.a) })) }], { h: 150, yFmt: (v) => `${v}%` })}</div>` : ''}`);

  // engine
  const E = S.engine;
  const engine = sec('engine', 'Move quality (engine)', E ? `From ${E.games} games reviewed with Stockfish here.` : 'Review games (or deep-scan) to unlock blunder rates, accuracy by phase and missed tactics.', `
    <div class="card scan">
      <div><b>Deep scan</b><p class="muted">Stockfish reviews your recent games in the background (depth 10, ~10s each) and adds them to these stats.</p></div>
      ${scan ? `<div class="scan-prog"><div class="progress"><i style="width:${(scan.done / scan.total) * 100}%"></i></div><small>${scan.done} / ${scan.total} games${scan.current ? ` · vs ${esc(scan.current)}` : ''}</small><button class="btn small" id="scanStop">Stop</button></div>`
        : `<div class="acts"><button class="btn small primary" data-scan="10">Scan last 10</button><button class="btn small" data-scan="25">Scan last 25</button><button class="btn small" data-scan="50">50</button></div>`}
    </div>
    ${E ? `<div class="stats-row">
      ${stat(E.perGame.blunder.toFixed(1), 'blunders / game')}
      ${stat(E.perGame.mistake.toFixed(1), 'mistakes / game')}
      ${stat(E.perGame.inaccuracy.toFixed(1), 'inaccuracies / game')}
      ${stat(E.missedWins, 'missed chances')}
      ${stat(E.perGame.brilliant + E.perGame.great, 'brilliant + great')}
    </div>
    <div class="grid2">
      <div class="card"><div class="kicker">Accuracy by phase</div>${Object.entries(E.phases).map(([k, v]) => `<div class="phase-bar"><span>${k}</span><span class="pb"><i style="width:${v ?? 0}%"></i></span><b>${r0(v)}%</b></div>`).join('')}</div>
      <div class="card"><div class="kicker">Where your errors happen</div>${Object.entries(E.errPhase).map(([k, v]) => `<div class="phase-bar"><span>${k}</span><span class="pb"><i class="err" style="width:${(v / Math.max(1, ...Object.values(E.errPhase))) * 100}%"></i></span><b>${v}</b></div>`).join('')}
        <p class="note">${E.hung} hung pieces · ${E.allowedMate} allowed mates · ${E.missedMate} missed mates.</p></div>
    </div>` : ''}`);

  void coursesById;
  return `${filters}${overview}${plan}${rating}${openings}${results}${when}${time}${habits}${engine}`;
}

// ---------- Wrapped ----------
export function wrappedSlides(S, { profile, periodLabel }) {
  if (!S.n) return [];
  const O = S.overall;
  const name = profile?.name?.split(' ')[0] || profile?.username || 'you';
  const topOpening = S.openings[0];
  const favWhite = S.openings.filter((o) => o.color === 'w' && o.n >= 3).sort((a, b) => b.score - a.score)[0];
  const favBlack = S.openings.filter((o) => o.color === 'b' && o.n >= 3).sort((a, b) => b.score - a.score)[0];
  const blk = [...S.byBlock].sort((a, b) => b.n - a.n)[0];
  const bestBlk = S.byBlock.filter((b) => b.n >= 5).sort((a, b) => b.score - a.score)[0];
  const persona = (() => {
    const h = S.habits;
    if (S.time.perMove.middlegame < 4) return ['The Speed Demon', 'You move fast and trust your gut.'];
    if (h.mates / Math.max(1, O.w) > 0.45) return ['The Executioner', `${h.mates} of your ${O.w} wins ended in checkmate. You finish the job.`];
    if (S.byLength[3].score >= 60) return ['The Grinder', `In games that go past move 50 you score ${r0(S.byLength[3].score)}%. Long games are your home.`];
    if (h.queenEarly.n / S.n > 0.25) return ['The Gunslinger', 'Queen out early, attack first, ask questions later.'];
    return ['The Fighter', 'Draws are rare for you — every game is a battle.'];
  })();
  const rs = Object.entries(S.ratingSummary).sort((a, b) => b[1].games - a[1].games)[0];
  const slides = [
    { bg: 'a', html: `<div class="w-k">${esc(periodLabel)}</div><h1>${esc(name)}'s<br/><em>chess, wrapped.</em></h1><p>Tap to start.</p>` },
    { bg: 'b', html: `<div class="w-k">You played</div><div class="w-big">${S.n}</div><p>games — that's <b>${S.hours.toFixed(0)} hours</b> at the board across ${S.sessions} sessions.</p>` },
    { bg: 'c', html: `<div class="w-k">Your record</div><div class="w-trio"><span class="w">${O.w}<small>wins</small></span><span class="d">${O.d}<small>draws</small></span><span class="l">${O.l}<small>losses</small></span></div><p>A <b>${r0(scorePct(O))}%</b> score. Longest win streak: <b>${S.streaks.longestWin}</b>.</p>` },
    rs ? { bg: 'd', html: `<div class="w-k">${rs[0]} rating</div><div class="w-big">${rs[1].start} → ${rs[1].now}</div><p>${rs[1].now >= rs[1].start ? `Up <b>${rs[1].now - rs[1].start}</b>` : `Down <b>${rs[1].start - rs[1].now}</b>`} · peak <b>${rs[1].peak}</b>.</p>` } : null,
    topOpening ? { bg: 'e', html: `<div class="w-k">Your most-played opening</div><div class="w-mid">${esc(topOpening.family)}</div><p>${topOpening.n} games as ${topOpening.color === 'w' ? 'White' : 'Black'} · ${r0(topOpening.score)}% score.</p>${favWhite ? `<p>Best as White: <b>${esc(favWhite.family)}</b> (${r0(favWhite.score)}%)</p>` : ''}${favBlack ? `<p>Best as Black: <b>${esc(favBlack.family)}</b> (${r0(favBlack.score)}%)</p>` : ''}` } : null,
    { bg: 'f', html: `<div class="w-k">You are</div><div class="w-mid">${persona[0]}</div><p>${persona[1]}</p>` },
    S.bestWin ? { bg: 'b', html: `<div class="w-k">Biggest scalp</div><div class="w-mid">${esc(S.bestWin.name)}</div><p>Rated <b>${S.bestWin.rating}</b>. Beaten by ${HOW[S.bestWin.how] || S.bestWin.how} in ${S.bestWin.moves} moves.</p>` } : null,
    { bg: 'c', html: `<div class="w-k">Your chess hours</div><div class="w-mid">${blk.label} player</div><p>Most of your games are in the ${blk.label.toLowerCase()} — but you play best in the <b>${bestBlk?.label.toLowerCase() || blk.label.toLowerCase()}</b> (${r0(bestBlk?.score)}%).</p>` },
    S.nemesis ? { bg: 'd', html: `<div class="w-k">Your nemesis</div><div class="w-mid">${esc(S.nemesis.name)}</div><p>${S.nemesis.n} games · ${S.nemesis.w}W ${S.nemesis.d}D ${S.nemesis.l}L.</p>` } : null,
    S.accuracy.n ? { bg: 'e', html: `<div class="w-k">Average accuracy</div><div class="w-big">${r0(S.accuracy.avg)}%</div><p>${r0(S.accuracy.inWins)}% in wins, ${r0(S.accuracy.inLosses)}% in losses.</p>` } : null,
    { bg: 'f', html: `<div class="w-k">Clock</div><div class="w-big">${S.time.timeouts}</div><p>losses on time. You spend <b>${S.time.perMove.middlegame?.toFixed(1)}s</b> a move in the middlegame${S.time.longestThink ? `, and once thought for <b>${Math.round(S.time.longestThink.s)}s</b> about ${esc(S.time.longestThink.san)}` : ''}.</p>` },
    { bg: 'a', html: `<div class="w-k">To get better</div><div class="w-mid">Your next steps</div><div class="w-list" data-tips></div><a class="btn primary" href="#/insights">See full insights →</a>` },
  ].filter(Boolean);
  return slides;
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
