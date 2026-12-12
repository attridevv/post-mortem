import { Chess } from '../vendor/chess.js';
import { createBrowserEngine } from './engine.js';
import { play, playMove, isMuted, toggleMute } from './sound.js';
import { explainMove } from './explain.js';
import { reviewGame, buildReview, parseGame, uciToSan, CLASSES, CLASS_ORDER, fmtScore, winPct } from './review.js';

const DEFAULT_USER = 'attridev';
const $app = document.getElementById('app');
const $tag = document.getElementById('engineTag');
const DEPTHS = { quick: 12, standard: 14, deep: 18 };
const THEMES = {
  sage: { light: '#e9e3d3', dark: '#8b9a7c', label: 'Sage' },
  walnut: { light: '#f0d9b5', dark: '#a87b54', label: 'Walnut' },
  ice: { light: '#dee6ef', dark: '#7d93ab', label: 'Ice' },
  ember: { light: '#ece0d6', dark: '#b2604a', label: 'Ember' },
  night: { light: '#9aa3b2', dark: '#4b5466', label: 'Night' },
};
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or blocked */ } },
};

const state = {
  view: 'home',
  username: LS.get('pm-user', DEFAULT_USER) || DEFAULT_USER,
  depthKey: LS.get('pm-depth', 'standard'),
  theme: LS.get('pm-theme', 'sage'),
  showBest: LS.get('pm-showbest', true),
  profile: null,
  archives: [], archiveIdx: -1, games: [], loading: false, error: '', filter: 'all',
  review: null, game: null, ply: 0, flipped: false,
  practice: null,
  hoverLine: null,
  anim: null,
  abort: null,
};

let engine = null;
const getEngine = () => (engine ||= createBrowserEngine());
let book = null;
const getBook = async () => (book ||= await fetch(new URL('../data/openings.json', import.meta.url)).then((r) => r.json()));

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const badge = (cls, extra = '') => `<span class="badge ${extra}" style="--c:${CLASSES[cls].color}" title="${CLASSES[cls].label}">${CLASSES[cls].glyph}</span>`;
const isMine = (name) => !!name && name.toLowerCase() === state.username;

function applyTheme() {
  const t = THEMES[state.theme] || THEMES.sage;
  document.documentElement.style.setProperty('--sq-light', t.light);
  document.documentElement.style.setProperty('--sq-dark', t.dark);
}
applyTheme();

// ======================= chess.com =======================
async function api(url) {
  let r;
  try { r = await fetch(url); } catch { throw new Error('Couldn’t reach chess.com. Check your connection (or an ad-blocker) and try again.'); }
  if (r.status === 404) throw new Error('No chess.com player with that username.');
  if (!r.ok) throw new Error(`chess.com API error (${r.status}). Try again in a moment.`);
  return r.json();
}

async function loadUser(name) {
  state.username = name.trim().toLowerCase();
  LS.set('pm-user', state.username);
  state.loading = true; state.error = ''; state.games = []; state.archives = []; state.profile = null; render();
  const base = `https://api.chess.com/pub/player/${encodeURIComponent(state.username)}`;
  try {
    const [profile, stats, { archives }] = await Promise.all([api(base), api(`${base}/stats`).catch(() => ({})), api(`${base}/games/archives`)]);
    state.profile = { ...profile, stats };
    state.archives = archives || [];
    if (!state.archives.length) throw new Error('This player has no games yet.');
    await loadArchive(state.archives.length - 1);
  } catch (e) { state.error = e.message; state.loading = false; render(); }
}

async function loadArchive(idx) {
  state.archiveIdx = idx; state.loading = true; render();
  try {
    const { games } = await api(state.archives[idx]);
    state.games = (games || []).filter((g) => g.rules === 'chess' && g.pgn).reverse();
    state.error = '';
  } catch (e) { state.error = e.message; }
  state.loading = false; render();
}

const HOW = { checkmated: 'by checkmate', resigned: 'by resignation', timeout: 'on time', abandoned: 'by abandonment', lose: '' };
const DRAW_WORD = { agreed: 'Draw agreed', repetition: 'Draw by repetition', stalemate: 'Stalemate', insufficient: 'Insufficient material', '50move': '50-move rule', timevsinsufficient: 'Timeout vs insufficient material' };
function gameSummary(g) {
  const meWhite = g.white.username.toLowerCase() === state.username;
  const me = meWhite ? g.white : g.black;
  const opp = meWhite ? g.black : g.white;
  const outcome = me.result === 'win' ? 'win' : opp.result === 'win' ? 'loss' : 'draw';
  const how = outcome === 'win' ? `Won ${HOW[opp.result] ?? ''}` : outcome === 'loss' ? `Lost ${HOW[me.result] ?? ''}` : DRAW_WORD[me.result] || 'Draw';
  return { me, opp, meWhite, outcome, how };
}
const tcLabel = (tc) => {
  if (!tc) return '';
  if (tc.includes('/')) return 'daily';
  const [base, inc] = tc.split('+');
  return `${Math.round(+base / 60) || (+base / 60).toFixed(1)}${inc ? `+${inc}` : ''}`;
};

// ======================= review flow =======================
const cacheKey = (id, depth) => `pm-rev:${id}:${depth}`;
const gameId = (pgn, url) => url || `pgn-${hash(pgn)}`;
function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }

async function startReview(pgn, meta = {}) {
  let game;
  try { game = parseGame(pgn); } catch { state.error = 'That PGN could not be read.'; render(); return; }
  if (!game.moves.length) { state.error = 'That game has no moves to review.'; render(); return; }

  const depth = DEPTHS[state.depthKey];
  const id = gameId(pgn, meta.url);
  state.game = { pgn, meta, id, depth };
  const b = await getBook();
  const cached = LS.get(cacheKey(id, depth), null);
  if (cached) return openReview(buildReview(game, cached, b));

  state.view = 'progress'; render();
  const ctrl = new AbortController();
  state.abort = ctrl;
  $tag.innerHTML = `<i class="pulse"></i>Stockfish 19 · depth ${depth} · analysing`; $tag.classList.add('busy');
  const t0 = performance.now();
  try {
    const { review, evals } = await reviewGame(pgn, getEngine(), {
      depth, book: b, signal: ctrl.signal,
      onProgress: (p, i) => {
        const el = document.querySelector('.progress i');
        if (!el) return;
        el.style.width = `${(p * 100).toFixed(1)}%`;
        const secs = (performance.now() - t0) / 1000;
        const eta = p > 0.03 ? Math.max(0, secs / p - secs) : null;
        document.querySelector('.progress-meta').innerHTML = `<span>Position ${i + 1} / ${game.moves.length + 1}</span><span>${eta == null ? '' : `~${Math.ceil(eta)}s left`}</span>`;
        document.querySelector('.pct').textContent = `${Math.round(p * 100)}%`;
        renderMiniBoard(i === 0 ? game.startFen : game.moves[i - 1].after);
      },
    });
    LS.set(cacheKey(id, depth), evals);
    rememberReviewed(id);
    play('start');
    openReview(review);
  } catch (e) {
    if (e.name !== 'AbortError') { state.error = `Analysis failed: ${e.message}`; state.view = 'home'; render(); }
  } finally {
    $tag.innerHTML = '<i class="pulse idle"></i>Stockfish 19 · in your browser'; $tag.classList.remove('busy');
    state.abort = null;
  }
}

function rememberReviewed(id) {
  const s = new Set(LS.get('pm-done', []));
  s.add(id);
  LS.set('pm-done', [...s].slice(-300));
}

function openReview(review) {
  state.review = review; state.view = 'review'; state.ply = 0; state.practice = null; state.anim = null;
  state.flipped = isMine(review.headers.Black);
  render();
  window.scrollTo({ top: 0 });
}

function goHome() {
  if (state.abort) { state.abort.abort(); engine?.stop(); }
  state.view = 'home'; state.review = null; state.practice = null; render();
}

// ======================= rendering =======================
function render() {
  document.body.dataset.view = state.view;
  if (state.view === 'home') renderHome();
  else if (state.view === 'progress') renderProgress();
  else renderReview();
}

// ---------- home ----------
function profileCard() {
  const p = state.profile;
  if (!p) return '';
  const st = p.stats || {};
  const modes = [['chess_rapid', 'Rapid'], ['chess_blitz', 'Blitz'], ['chess_bullet', 'Bullet'], ['chess_daily', 'Daily']]
    .filter(([k]) => st[k]?.last)
    .map(([k, l]) => {
      const s = st[k];
      const rec = s.record ? `${s.record.win}W ${s.record.loss}L ${s.record.draw}D` : '';
      return `<div class="rating"><span class="lab">${l}</span><b>${s.last.rating}</b><span class="sub">${[s.best ? `best ${s.best.rating}` : '', rec].filter(Boolean).join(' · ')}</span></div>`;
    }).join('');

  // this month's form
  const mine = state.games.map(gameSummary);
  const w = mine.filter((s) => s.outcome === 'win').length, l = mine.filter((s) => s.outcome === 'loss').length, d = mine.length - w - l;
  const pts = [...state.games].reverse().map((g) => gameSummary(g).me.rating);
  const spark = sparkline(pts);
  return `<section class="profile card glass">
    <div class="pid">
      ${p.avatar ? `<img class="avatar" src="${esc(p.avatar)}" alt="" width="64" height="64" />` : `<div class="avatar ph">${esc(p.username[0].toUpperCase())}</div>`}
      <div>
        <div class="kicker">Your chess.com</div>
        <h2>${esc(p.name || p.username)}</h2>
        <div class="meta-line"><a href="${esc(p.url)}" target="_blank" rel="noopener">@${esc(p.username)} ↗</a>${p.location ? ` · ${esc(p.location)}` : ''}${p.league ? ` · ${esc(p.league)} league` : ''}</div>
      </div>
    </div>
    <div class="ratings">${modes}</div>
    ${mine.length ? `<div class="form">
      <div><div class="kicker">This month</div><div class="wld"><span class="w">${w}W</span><span class="l">${l}L</span><span class="d">${d}D</span></div></div>
      ${spark}
    </div>` : ''}
  </section>`;
}

function sparkline(pts) {
  if (pts.length < 2) return '';
  const W = 220, H = 48, min = Math.min(...pts), max = Math.max(...pts), span = Math.max(1, max - min);
  const xy = pts.map((v, i) => [(i / (pts.length - 1)) * W, H - 6 - ((v - min) / span) * (H - 12)]);
  const d = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  const up = pts[pts.length - 1] >= pts[0];
  return `<div class="spark"><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" preserveAspectRatio="none">
    <defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${up ? '#81b64c' : '#e0533f'}" stop-opacity=".35"/><stop offset="1" stop-color="${up ? '#81b64c' : '#e0533f'}" stop-opacity="0"/></linearGradient></defs>
    <path d="${d}L${W},${H}L0,${H}Z" fill="url(#sg)"/><path d="${d}" fill="none" stroke="${up ? '#81b64c' : '#e0533f'}" stroke-width="2" stroke-linejoin="round"/>
  </svg><span class="${up ? 'up' : 'down'}">${up ? '▲' : '▼'} ${Math.abs(pts[pts.length - 1] - pts[0])}</span></div>`;
}

function renderHome() {
  const done = new Set(LS.get('pm-done', []));
  const month = state.archives[state.archiveIdx]?.match(/(\d{4})\/(\d{2})$/);
  const monthLabel = month ? new Date(+month[1], +month[2] - 1).toLocaleString('en', { month: 'long', year: 'numeric' }) : '';
  const classes = ['all', ...new Set(state.games.map((g) => g.time_class))];
  const list = state.games.filter((g) => state.filter === 'all' || g.time_class === state.filter);

  $app.innerHTML = `
    <section class="hero">
      <div class="eyebrow">Game review · Stockfish 19 · free & unlimited</div>
      <h1>Every game has a <em>story</em>.<br/>Read yours.</h1>
      <form class="lookup" id="lookup">
        <span class="at">@</span>
        <input id="user" placeholder="chess.com username" value="${esc(state.username)}" autocomplete="off" autocapitalize="off" spellcheck="false" required />
        <button class="btn primary" type="submit">Load games</button>
      </form>
      <div class="options">
        <span>Engine depth</span>
        <span class="seg" id="depth">
          ${Object.entries(DEPTHS).map(([k, d]) => `<button type="button" data-depth="${k}" class="${state.depthKey === k ? 'on' : ''}">${k[0].toUpperCase() + k.slice(1)} · ${d}</button>`).join('')}
        </span>
      </div>
    </section>

    ${state.error ? `<div class="error">${esc(state.error)}</div>` : ''}
    ${profileCard()}

    ${state.archives.length ? `
      <div class="games-head">
        <h2>${monthLabel}</h2>
        <div class="nav">
          <button class="btn small" id="older" ${state.archiveIdx <= 0 ? 'disabled' : ''}>← Older</button>
          <button class="btn small" id="newer" ${state.archiveIdx >= state.archives.length - 1 ? 'disabled' : ''}>Newer →</button>
        </div>
      </div>
      <div class="filters">${classes.map((c) => `<button class="chip ${state.filter === c ? 'on' : ''}" data-filter="${c}">${c}</button>`).join('')}</div>
      ${state.loading ? skeleton() : list.length ? `<div class="games">${list.map((g) => {
        const s = gameSummary(g);
        const date = new Date(g.end_time * 1000).toLocaleDateString('en', { day: 'numeric', month: 'short' });
        const opening = ((g.eco || '').split('/openings/')[1] || '').split(/\.\.\.|-\d/)[0].replace(/-/g, ' ');
        return `<button class="game ${s.outcome}" data-game="${state.games.indexOf(g)}">
          <span class="res-pill">${s.outcome === 'win' ? 'W' : s.outcome === 'loss' ? 'L' : 'D'}</span>
          <span class="who"><span class="l1"><span class="swatch ${s.meWhite ? 'w' : 'b'}" title="You played ${s.meWhite ? 'White' : 'Black'}"></span><span class="vs">vs</span><b>${esc(s.opp.username)}</b><span class="r">${s.opp.rating}</span></span>
            <span class="sub">${esc(s.how)} · ${esc(opening || 'Unknown opening')}</span></span>
          <span class="tag">${g.time_class} ${tcLabel(g.time_control)}<br/>${date}</span>
          <span class="go">${done.has(g.url) ? '<span class="done">✓ reviewed</span>' : 'Review →'}</span>
        </button>`;
      }).join('')}</div>` : '<div class="empty">No standard chess games this month.</div>'}
    ` : state.loading ? skeleton() : ''}

    <details class="paste">
      <summary>Paste any PGN instead</summary>
      <textarea id="pgn" placeholder="[Event &quot;Live Chess&quot;]&#10;1. e4 e5 2. Nf3 …"></textarea>
      <button class="btn" id="pgnGo">Review this PGN</button>
    </details>`;

  $app.querySelector('#lookup').onsubmit = (e) => { e.preventDefault(); const v = $app.querySelector('#user').value; if (v.trim()) loadUser(v); };
  $app.querySelectorAll('[data-depth]').forEach((b) => (b.onclick = () => { state.depthKey = b.dataset.depth; LS.set('pm-depth', state.depthKey); render(); }));
  $app.querySelectorAll('[data-filter]').forEach((b) => (b.onclick = () => { state.filter = b.dataset.filter; render(); }));
  $app.querySelector('#older')?.addEventListener('click', () => loadArchive(state.archiveIdx - 1));
  $app.querySelector('#newer')?.addEventListener('click', () => loadArchive(state.archiveIdx + 1));
  $app.querySelectorAll('[data-game]').forEach((b) => (b.onclick = () => {
    const g = state.games[+b.dataset.game];
    startReview(g.pgn, { url: g.url, timeClass: g.time_class });
  }));
  $app.querySelector('#pgnGo').onclick = () => { const v = $app.querySelector('#pgn').value; if (v.trim()) startReview(v, {}); };
}
const skeleton = () => `<div class="games">${'<div class="game skel"></div>'.repeat(5)}</div>`;

function renderProgress() {
  $app.innerHTML = `
    <div class="progress-wrap">
      <div class="mini-board" id="mini"></div>
      <div class="pct">0%</div>
      <h2>Reviewing your game</h2>
      <p>Stockfish is checking every position at depth ${DEPTHS[state.depthKey]}.</p>
      <div class="progress"><i></i></div>
      <div class="progress-meta"><span>Starting engine…</span><span></span></div>
      <button class="btn small" id="cancel">Cancel</button>
    </div>`;
  $app.querySelector('#cancel').onclick = goHome;
  renderMiniBoard(new Chess().fen());
}
function renderMiniBoard(fen) {
  const el = document.getElementById('mini');
  if (el) el.innerHTML = boardHTML(new Chess(fen), { flipped: false, mini: true });
}

// ---------- board ----------
const FILES = 'abcdefgh';
function squareXY(sq, flipped) {
  const f = FILES.indexOf(sq[0]), r = +sq[1] - 1;
  return flipped ? [7 - f + 0.5, r + 0.5] : [f + 0.5, 7 - r + 0.5];
}
function arrowSVG(arrows, flipped) {
  if (!arrows.length) return '';
  const defs = arrows.map((a, i) => `<marker id="ah${i}" markerWidth="3.4" markerHeight="3.4" refX="1.9" refY="1.7" orient="auto" markerUnits="strokeWidth"><path d="M0,0 L3.4,1.7 L0,3.4 z" fill="${a.color}"/></marker>`).join('');
  const lines = arrows.map((a, i) => {
    const [x1, y1] = squareXY(a.from, flipped), [x2, y2] = squareXY(a.to, flipped);
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
    const ex = x2 - (dx / len) * 0.42, ey = y2 - (dy / len) * 0.42;
    // knight moves get an L-shaped arrow
    const knight = (Math.abs(dx) === 1 && Math.abs(dy) === 2) || (Math.abs(dx) === 2 && Math.abs(dy) === 1);
    let d;
    if (knight) {
      const [cx, cy] = Math.abs(dx) > Math.abs(dy) ? [x2, y1] : [x1, y2];
      const ddx = x2 - cx, ddy = y2 - cy, l2 = Math.hypot(ddx, ddy);
      d = `M${x1},${y1} L${cx},${cy} L${x2 - (ddx / l2) * 0.42},${y2 - (ddy / l2) * 0.42}`;
    } else d = `M${x1},${y1} L${ex},${ey}`;
    return `<path class="arrow ${a.cls || ''}" d="${d}" stroke="${a.color}" stroke-width="${a.w || 0.16}" fill="none" stroke-linecap="round" stroke-linejoin="round" marker-end="url(#ah${i})" opacity="${a.op || 0.9}"/>`;
  }).join('');
  return `<svg class="arrows" viewBox="0 0 8 8"><defs>${defs}</defs>${lines}</svg>`;
}

function boardHTML(chess, { flipped, last, badgeCls, arrows = [], selected, targets = [], mini, bestSquares = [] } = {}) {
  const board = chess.board();
  const inCheck = chess.inCheck() ? chess.turn() : null;
  let html = `<div class="board ${mini ? 'mini' : ''}"><div class="squares">`;
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const r = flipped ? 7 - row : row, c = flipped ? 7 - col : col;
    const p = board[r][c];
    const sq = FILES[c] + (8 - r);
    const light = (r + c) % 2 === 0;
    const cls = ['sq', light ? 'l' : 'd'];
    if (last && (sq === last.from || sq === last.to)) cls.push('hl');
    if (bestSquares.includes(sq)) cls.push('best');
    if (selected === sq) cls.push('sel');
    if (p && p.type === 'k' && p.color === inCheck) cls.push('check');
    let inner = p ? `<span class="pc" data-pc="${sq}" style="background-image:url(pieces/${p.color}${p.type.toUpperCase()}.svg)"></span>` : '';
    if (!mini) {
      if (row === 7) inner += `<span class="coord f">${FILES[c]}</span>`;
      if (col === 0) inner += `<span class="coord r">${8 - r}</span>`;
    }
    const t = targets.find((m) => m.to === sq);
    if (t) inner += `<span class="dotmv ${t.captured ? 'cap' : ''}"></span>`;
    if (badgeCls && last && sq === last.to) inner += badge(badgeCls, 'onboard');
    html += `<div class="${cls.join(' ')}" data-sq="${sq}">${inner}</div>`;
  }
  html += `</div>${arrowSVG(arrows, flipped)}</div>`;
  return html;
}

// slide the moved piece from its origin after a render
function animateMove() {
  const a = state.anim;
  state.anim = null;
  if (!a || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const el = $app.querySelector(`.board [data-pc="${a.to}"]`);
  if (!el) return;
  const [fx, fy] = squareXY(a.from, state.flipped), [tx, ty] = squareXY(a.to, state.flipped);
  el.style.transition = 'none';
  el.style.transform = `translate(${(fx - tx) * 100}%, ${(fy - ty) * 100}%)`;
  el.style.zIndex = 5;
  el.getBoundingClientRect();
  el.style.transition = 'transform .16s cubic-bezier(.3,.7,.4,1)';
  el.style.transform = '';
}

// ---------- engine lines + "why" ----------
const whyCache = new Map();
function why(fen, line, prevMove) {
  const k = `${fen}|${line.pv?.[0]}`;
  if (!whyCache.has(k)) whyCache.set(k, explainMove(fen, line.pv, line, { prevMove }));
  return whyCache.get(k);
}

function linesFor(ply) {
  const { review } = state;
  const fen = review.fens[ply];
  const lines = review.evals[ply].lines.filter((l) => l.pv?.length);
  const prevMove = ply > 0 ? review.plies[ply - 1].move : null;
  return lines.map((l, i) => ({
    i, fen, score: l, san: uciToSan(fen, l.pv, 8), uci: l.pv[0],
    why: why(fen, l, prevMove),
  }));
}

function linesCard() {
  const { review } = state;
  const ply = state.practice ? null : state.ply;
  if (ply == null) return '';
  const c = new Chess(review.fens[ply]);
  if (c.isGameOver()) {
    return `<div class="card"><div class="kicker">Engine</div><div class="msg">${c.isCheckmate() ? 'Checkmate — game over.' : 'Game drawn.'}</div></div>`;
  }
  const lines = linesFor(ply);
  const side = c.turn() === 'w' ? 'White' : 'Black';
  return `<div class="card lines">
    <div class="kicker-row"><span class="kicker">Best moves now · ${side} to play</span>
      <label class="toggle"><input type="checkbox" id="showBest" ${state.showBest ? 'checked' : ''}/> <span>arrow</span></label></div>
    ${lines.map((l) => {
      const neg = l.score.mate != null ? l.score.mate < 0 : l.score.cp < 0;
      return `<div class="eline ${l.i === 0 ? 'top' : ''}" data-line="${l.i}">
        <span class="ev ${neg ? 'neg' : ''}">${fmtScore(l.score)}</span>
        <div class="body">
          <div class="pv"><b>${esc(l.san[0])}</b> ${esc(l.san.slice(1, 7).join(' '))}</div>
          <div class="why">${l.i === 0 ? '<span class="tag-best">BEST</span>' : ''}${esc(l.why.text)}</div>
        </div>
      </div>`;
    }).join('')}
  </div>`;
}

// ---------- review screen ----------
function clockAt(color) {
  const { plies } = state.review;
  const upto = state.practice ? state.practice.ply : state.ply;
  let c = null;
  for (let i = 0; i < upto; i++) if (plies[i].color === color && plies[i].clock) c = plies[i].clock;
  if (!c) return plies.some((p) => p.clock) ? startClock() : null;
  return fmtClock(c);
}
function fmtClock(c) {
  const secs = c.split(':').reduce((t, x) => t * 60 + parseFloat(x), 0);
  const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), sec = secs % 60;
  const ss = secs < 20 ? sec.toFixed(1).padStart(4, '0') : String(Math.floor(sec)).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
function startClock() {
  const tc = state.review.headers.TimeControl;
  if (!tc || tc.includes('/')) return null;
  const s = +tc.split('+')[0];
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function currentPosition() {
  const { review, ply, practice } = state;
  if (practice) {
    const c = new Chess(practice.fen || review.fens[practice.ply]);
    return { chess: c, last: practice.lastMove || (practice.ply > 0 ? review.plies[practice.ply - 1].move : null), badgeCls: null };
  }
  const c = new Chess(review.fens[ply]);
  const p = ply > 0 ? review.plies[ply - 1] : null;
  return { chess: c, last: p?.move, badgeCls: p?.cls, plyObj: p };
}

const toWp = (s) => (s.mate == null && Math.abs(s.cp) >= 10000 ? (s.cp > 0 ? 100 : 0) : winPct(s));

function renderReview() {
  const { review, flipped } = state;
  const h = review.headers;
  const W = { name: h.White || 'White', elo: h.WhiteElo }, B = { name: h.Black || 'Black', elo: h.BlackElo };
  const top = flipped ? { ...W, c: 'w' } : { ...B, c: 'b' };
  const bot = flipped ? { ...B, c: 'b' } : { ...W, c: 'w' };
  const { chess, last, badgeCls, plyObj } = currentPosition();
  const pr = state.practice;

  const arrows = [];
  let bestSquares = [];
  if (!pr) {
    // what should have been played instead of the move just shown
    if (plyObj && plyObj.best && plyObj.best.uci !== plyObj.uci && !['book', 'forced'].includes(plyObj.cls)) {
      arrows.push({ from: plyObj.best.uci.slice(0, 2), to: plyObj.best.uci.slice(2, 4), color: '#81b64c', op: 0.55, w: 0.13 });
    }
    // best move in the current position (hover a line to preview it)
    const lines = review.evals[state.ply].lines.filter((l) => l.pv?.length);
    const pick = lines[state.hoverLine ?? 0];
    if ((state.showBest || state.hoverLine != null) && pick) {
      const u = pick.pv[0];
      arrows.push({ from: u.slice(0, 2), to: u.slice(2, 4), color: state.hoverLine ? '#7fb2e5' : '#3cc7b4', cls: 'live', w: 0.19 });
      bestSquares = [u.slice(0, 2), u.slice(2, 4)];
    }
  } else if (pr.showAnswer) {
    const p = review.plies[pr.ply];
    if (p.best) arrows.push({ from: p.best.uci.slice(0, 2), to: p.best.uci.slice(2, 4), color: '#3cc7b4', cls: 'live', w: 0.19 });
  }

  const targets = pr && pr.selected && !pr.result ? chess.moves({ square: pr.selected, verbose: true }) : [];
  const turn = chess.turn();
  const ev = pr ? review.plies[pr.ply].evalBefore : state.ply === 0 ? review.evals[0].lines[0] : review.plies[state.ply - 1].evalAfter;
  const wp = toWp(ev);

  const playerBar = (p) => {
    const ck = clockAt(p.c);
    const acc = review[p.c === 'w' ? 'white' : 'black'].accuracy;
    return `<div class="player"><span class="name"><span class="dot ${p.c}"></span>${esc(p.name)} <span class="r">${p.elo ? esc(p.elo) : ''}</span>${isMine(p.name) ? '<span class="you">you</span>' : ''}${acc != null ? `<span class="acc-chip">${acc.toFixed(1)}%</span>` : ''}</span>${ck ? `<span class="clock ${turn === p.c ? 'active' : ''}">${ck}</span>` : ''}</div>`;
  };

  $app.innerHTML = `
    <div class="review">
      <div class="board-col">
        ${playerBar(top)}
        <div class="evalbar ${flipped ? 'flipped' : ''}">
          <div class="white" style="height:${wp.toFixed(1)}%"></div>
          <div class="num ${(wp >= 50) !== flipped ? 'bottom' : 'top'}">${evalShort(ev)}</div>
        </div>
        ${boardHTML(chess, { flipped, last, badgeCls, arrows, selected: pr?.selected, targets, bestSquares })}
        ${playerBar(bot)}
        <div class="controls">
          <button data-nav="start" title="Start (Home)" aria-label="Start">⏮</button>
          <button data-nav="prev" title="Previous (←)" aria-label="Previous">◀</button>
          <button data-nav="next" class="main" title="Next (→)" aria-label="Next">▶</button>
          <button data-nav="end" title="End (End)" aria-label="End">⏭</button>
          <button data-nav="flip" title="Flip board (F)" aria-label="Flip">⇅</button>
        </div>
        <div class="legend">
          <span><i style="background:#3cc7b4"></i>best move now</span>
          <span><i style="background:#81b64c;opacity:.6"></i>what was better</span>
          <span class="themes">${Object.entries(THEMES).map(([k, t]) => `<button class="sw ${state.theme === k ? 'on' : ''}" data-theme="${k}" title="${t.label} board" style="background:linear-gradient(135deg, ${t.light} 50%, ${t.dark} 50%)"></button>`).join('')}</span>
        </div>
      </div>
      <aside class="side">
        ${state.ply === 0 && !pr ? summaryCard() : coachCard()}
        ${linesCard()}
        <div class="card">
          <div class="kicker">Evaluation</div>
          <div class="graph-wrap">${graphSVG()}<div class="gtip" id="gtip"></div></div>
          <div class="moves" id="moves">${moveList()}</div>
        </div>
        <div class="sidebar-actions">
          ${state.ply !== 0 || pr ? '<button class="btn small" id="toSummary">Game summary</button>' : ''}
          <button class="btn small" id="back">← All games</button>
        </div>
      </aside>
    </div>`;

  wireReview();
  animateMove();
  const cur = $app.querySelector('.mv.cur');
  if (cur) { const box = $app.querySelector('#moves'); box.scrollTop = cur.offsetTop - box.clientHeight / 2; }
}

const evalShort = (s) => {
  if (s.mate != null) return `M${Math.abs(s.mate)}`;
  if (Math.abs(s.cp) >= 10000) return s.cp > 0 ? '1-0' : '0-1';
  return Math.abs(s.cp / 100).toFixed(1);
};

function ring(value, cls) {
  const r = 34, C = 2 * Math.PI * r, v = value == null ? 0 : value;
  const color = v >= 90 ? '#3cc7b4' : v >= 80 ? '#81b64c' : v >= 65 ? '#f0c13a' : v >= 50 ? '#f59a3c' : '#e0533f';
  return `<div class="ring ${cls}"><svg viewBox="0 0 80 80" width="88" height="88">
    <circle cx="40" cy="40" r="${r}" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="7"/>
    <circle class="arc" cx="40" cy="40" r="${r}" fill="none" stroke="${color}" stroke-width="7" stroke-linecap="round"
      stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - v / 100)}" style="--from:${C}" transform="rotate(-90 40 40)"/>
  </svg><span>${value == null ? '—' : value.toFixed(1)}</span></div>`;
}

function summaryCard() {
  const { review } = state;
  const h = review.headers;
  const Wd = review.white, Bd = review.black;
  const maxCount = Math.max(1, ...CLASS_ORDER.flatMap((k) => [Wd.counts[k], Bd.counts[k]]));
  const rows = CLASS_ORDER.map((k) => {
    const w = Wd.counts[k], b = Bd.counts[k];
    return `<div class="crow ${w + b === 0 ? 'zero' : 'click'}" data-jump="${k}">
      <span class="bar l"><i style="width:${(w / maxCount) * 100}%;background:${CLASSES[k].color}"></i></span>
      <span class="n">${w}</span>
      <span class="lab">${badge(k)}${CLASSES[k].label}</span>
      <span class="n">${b}</span>
      <span class="bar r"><i style="width:${(b / maxCount) * 100}%;background:${CLASSES[k].color}"></i></span>
    </div>`;
  }).join('');
  const ph = (side, name) => {
    const p = side.phases[name];
    if (!p) return '<span class="v">—</span>';
    return `<span class="v">${p.accuracy.toFixed(0)}%${p.worst ? badge(p.worst) : ''}</span>`;
  };
  const link = state.game.meta.url ? `<a href="${esc(state.game.meta.url)}" target="_blank" rel="noopener">chess.com ↗</a>` : '';
  const me = isMine(h.White) ? 'w' : isMine(h.Black) ? 'b' : null;
  const verdict = (() => {
    if (!me) return '';
    const mine = me === 'w' ? Wd : Bd;
    const c = mine.counts, acc = mine.accuracy ?? 0;
    const big = c.blunder + c.miss, mid = c.mistake;
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    if (acc >= 90 && !big) return 'Clean game. Hardly a slip.';
    if (c.brilliant) return `You found ${plural(c.brilliant, 'brilliant move')}${big ? ' — but the blunders cost you' : '. Sharp game'}.`;
    if (big >= 3) return `${plural(big, 'big error')} decided this one. Retry them below.`;
    if (big && acc < 70) return `${big === 1 ? 'One blunder' : plural(big, 'blunder')} swung this game. Retry ${big === 1 ? 'it' : 'them'} below.`;
    if (big || mid) return `Mostly solid, but ${plural(big + mid, 'costly moment')}.`;
    if (acc >= 80) return 'Solid, steady game.';
    return 'Lots of small inaccuracies added up.';
  })();
  return `<div class="card summary glass">
    <div class="kicker">Game review · depth ${state.game.depth}</div>
    <h3>${esc(review.opening?.name || h.Opening || 'Game summary')}</h3>
    <div class="meta-line">${esc(h.Result || '')} · ${esc(h.Termination || '')} ${link ? '· ' + link : ''}</div>
    ${verdict ? `<div class="verdict">${verdict}</div>` : ''}
    <div class="acc-row">
      <div class="p">${ring(Wd.accuracy, 'w')}<div class="n">${esc(h.White)}${me === 'w' ? ' <span class="you">you</span>' : ''}</div><div class="rt">≈ ${Wd.rating ?? '—'}</div></div>
      <div class="mid">Accuracy<br/><small>game rating ≈</small></div>
      <div class="p">${ring(Bd.accuracy, 'b')}<div class="n">${esc(h.Black)}${me === 'b' ? ' <span class="you">you</span>' : ''}</div><div class="rt">≈ ${Bd.rating ?? '—'}</div></div>
    </div>
    <div class="counts">${rows}</div>
    <div class="phases">
      ${ph(Wd, 'opening')}<span class="ph">Opening</span>${ph(Bd, 'opening')}
      ${ph(Wd, 'middlegame')}<span class="ph">Middlegame</span>${ph(Bd, 'middlegame')}
      ${ph(Wd, 'endgame')}<span class="ph">Endgame</span>${ph(Bd, 'endgame')}
    </div>
    <div class="cta">
      <button class="btn primary" data-nav="next">Start review →</button>
      ${review.keyMoments.length ? `<button class="btn" data-key="next">Key moments</button>` : ''}
      ${me ? `<button class="btn" id="practiceAll">Retry my mistakes</button>` : ''}
    </div>
  </div>`;
}

function coachCard() {
  const { review, ply } = state;
  const pr = state.practice;
  if (pr) {
    const p = review.plies[pr.ply];
    const side = p.color === 'w' ? 'White' : 'Black';
    const label = CLASSES[p.cls].label.toLowerCase();
    let msg;
    if (pr.result === 'ok') msg = `<div class="prac ok"><b>${esc(pr.san)}</b> — that's it! ${pr.exact ? 'The engine’s top move.' : 'Just as good as the engine’s choice.'}</div>`;
    else if (pr.result === 'no') msg = `<div class="prac no"><b>${esc(pr.san)}</b> isn't it${pr.evalTxt ? ` (${esc(pr.evalTxt)})` : ''}. Try again.</div>`;
    else if (pr.result === 'thinking') msg = `<div class="prac ask">Checking <b>${esc(pr.san)}</b>…</div>`;
    else msg = `<div class="prac ask">${side} to move. In the game, <b>${esc(p.san)}</b> was ${/^[aeiou]/.test(label) ? 'an' : 'a'} ${label}. Find a better move.</div>`;
    const bw = p.best ? why(review.fens[pr.ply], { ...p.best.score, pv: review.evals[pr.ply].lines[0].pv }, pr.ply > 0 ? review.plies[pr.ply - 1].move : null) : null;
    return `<div class="card coach">
      <div class="kicker">Retry · move ${Math.floor(p.i / 2) + 1}</div>
      ${msg}
      ${(pr.showAnswer || pr.result === 'ok') && bw ? `<div class="whybox"><span class="tag-best">WHY</span>${esc(bw.text)}</div><div class="line"><span>Line:</span> ${esc(p.bestLine.slice(0, 6).join(' '))}</div>` : ''}
      <div class="acts">
        ${pr.result === 'ok' ? '' : `<button class="btn small" id="showAns">${pr.showAnswer ? 'Hide answer' : 'Show answer'}</button>`}
        ${pr.result && pr.result !== 'thinking' ? `<button class="btn small" id="resetPrac">Reset</button>` : ''}
        <button class="btn small primary" id="nextMistake">Next mistake →</button>
        <button class="btn small" id="exitPrac">Done</button>
      </div>
    </div>`;
  }
  const p = review.plies[ply - 1];
  const evA = p.evalAfter;
  const neg = (evA.mate != null ? evA.mate < 0 : evA.cp < 0);
  const moveNo = `${Math.floor(p.i / 2) + 1}${p.color === 'w' ? '.' : '…'}`;
  const isError = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(p.cls);
  const prevMove = p.i > 0 ? review.plies[p.i - 1].move : null;
  const fenBefore = review.fens[p.i];
  // why the played move works (if it was best) or why the engine move was better
  const playedBest = p.best && p.best.uci === p.uci;
  const bestWhy = p.best && !['book', 'forced'].includes(p.cls)
    ? why(fenBefore, { ...p.best.score, pv: review.evals[p.i].lines[0].pv }, prevMove) : null;
  return `<div class="card coach cls-${p.cls}" style="--c:${CLASSES[p.cls].color}">
    <div class="kicker">${moveNo} ${esc(p.san)} · ${p.phase}${p.opening ? ` · ${esc(p.opening.name)}` : ''}</div>
    <div class="head">${badge(p.cls, 'big')}<div><div class="cls-name">${CLASSES[p.cls].label}</div><div class="msg">${esc(p.note)}</div></div><span class="ev ${neg ? 'neg' : ''}">${fmtScore(evA)}</span></div>
    ${bestWhy?.text ? `<div class="whybox"><span class="tag-best">${playedBest ? 'WHY IT WORKS' : `WHY ${esc(p.best.san)}`}</span>${esc(bestWhy.text)}</div>` : ''}
    ${!playedBest && p.best && !['book', 'forced'].includes(p.cls) ? `<div class="line"><span>Best line:</span> ${esc(p.bestLine.slice(0, 6).join(' '))}</div>` : ''}
    ${p.reply.length && isError ? `<div class="line"><span>After ${esc(p.san)}:</span> ${esc(p.reply.slice(0, 5).join(' '))}</div>` : ''}
    <div class="acts">
      ${isError && p.best ? `<button class="btn small primary" id="retry">Retry this move</button>` : ''}
      ${review.keyMoments.length ? `<button class="btn small" data-key="prev">◀ Key moment</button><button class="btn small" data-key="next">Key moment ▶</button>` : ''}
    </div>
  </div>`;
}

function graphSVG() {
  const { review } = state;
  const W = 400, H = 96, n = review.wps.length;
  const x = (i) => (i / Math.max(1, n - 1)) * W;
  const y = (wp) => H - (wp / 100) * H;
  const pts = review.wps.map((wp, i) => `${x(i).toFixed(1)},${y(wp).toFixed(1)}`).join(' ');
  const dots = review.plies.filter((p) => ['brilliant', 'great', 'blunder', 'mistake', 'miss'].includes(p.cls))
    .map((p) => `<circle cx="${x(p.i + 1)}" cy="${y(p.wpWhite)}" r="3.6" fill="${CLASSES[p.cls].color}" stroke="#111" stroke-width="1.2" vector-effect="non-scaling-stroke"/>`).join('');
  const cur = state.practice ? state.practice.ply : state.ply;
  return `<svg class="graph" id="graph" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <rect width="${W}" height="${H}" fill="#202227"/>
    <polygon points="0,${H} ${pts} ${W},${H}" fill="#eeeae1"/>
    <line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#888" stroke-width="0.6" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/>
    <line x1="${x(cur)}" x2="${x(cur)}" y1="0" y2="${H}" stroke="#e8b04b" stroke-width="2" vector-effect="non-scaling-stroke"/>
    ${dots}
  </svg>`;
}

function moveList() {
  const { review } = state;
  const cur = state.practice ? -1 : state.ply;
  let html = '';
  for (let i = 0; i < review.plies.length; i += 2) {
    const w = review.plies[i], b = review.plies[i + 1];
    const cell = (p) => p ? `<button class="mv ${cur === p.i + 1 ? 'cur' : ''}" data-ply="${p.i + 1}">${badge(p.cls)}${esc(p.san)}</button>` : '<span></span>';
    html += `<div class="mrow"><span class="no">${i / 2 + 1}</span>${cell(w)}${cell(b)}</div>`;
  }
  return html;
}

// ---------- interaction ----------
function setPly(n) {
  const max = state.review.plies.length;
  const prev = state.ply;
  state.ply = Math.max(0, Math.min(max, n));
  state.practice = null; state.hoverLine = null;
  if (state.ply === prev + 1) {
    const p = state.review.plies[state.ply - 1];
    state.anim = { from: p.move.from, to: p.move.to };
    playMove(p.move, { cls: p.cls, gameOver: state.ply === max && /#/.test(p.san) });
  } else if (state.ply === prev - 1) {
    play('move');
  } else if (state.ply !== prev && state.ply > 0) {
    const p = state.review.plies[state.ply - 1];
    playMove(p.move, { cls: p.cls });
  }
  render();
}
function jumpKey(dir) {
  const km = state.review.keyMoments.map((i) => i + 1);
  const target = dir > 0 ? km.find((k) => k > state.ply) : [...km].reverse().find((k) => k < state.ply);
  if (target != null) setPly(target);
}

function startPractice(plyIndex) {
  state.practice = { ply: plyIndex, selected: null, result: null, fen: null, lastMove: null, showAnswer: false };
  state.flipped = state.review.plies[plyIndex].color === 'b';
  render();
}

function myColor() {
  const h = state.review.headers;
  return isMine(h.White) ? 'w' : isMine(h.Black) ? 'b' : null;
}
function nextMistake(fromPly) {
  const mc = myColor();
  const next = state.review.plies.find((p) => p.i > fromPly && ['mistake', 'blunder', 'miss', 'inaccuracy'].includes(p.cls) && p.best && (!mc || p.color === mc));
  if (next) startPractice(next.i);
  else { state.practice = null; state.ply = 0; play('end'); render(); }
}

async function tryPracticeMove(from, to) {
  const pr = state.practice;
  const p = state.review.plies[pr.ply];
  const c = new Chess(state.review.fens[pr.ply]);
  let mv;
  try { mv = c.move({ from, to, promotion: 'q' }); } catch { pr.selected = null; render(); return; }
  const uci = mv.from + mv.to + (mv.promotion || '');
  pr.fen = c.fen(); pr.lastMove = mv; pr.san = mv.san; pr.selected = null;
  state.anim = { from: mv.from, to: mv.to };
  playMove(mv);
  if (uci === p.best.uci) { pr.result = 'ok'; pr.exact = true; play('correct'); render(); return; }
  if (uci === p.uci) { pr.result = 'no'; pr.evalTxt = 'that was the game move'; play('wrong'); render(); return; }
  pr.result = 'thinking'; render();
  const depth = Math.min(14, state.game.depth);
  const lines = c.isCheckmate() ? [{ cp: c.turn() === 'w' ? -10000 : 10000, mate: null }] : await getEngine().analyse(c.fen(), { depth, multipv: 1 });
  if (state.practice !== pr) return;
  const pov = (wp) => (p.color === 'w' ? wp : 100 - wp);
  if (pov(toWp(p.best.score)) - pov(toWp(lines[0])) <= 2.5) { pr.result = 'ok'; pr.exact = false; play('correct'); }
  else { pr.result = 'no'; pr.evalTxt = fmtScore(lines[0]); play('wrong'); }
  render();
}

function wireReview() {
  $app.querySelectorAll('[data-nav]').forEach((b) => (b.onclick = () => {
    const a = b.dataset.nav;
    if (a === 'flip') { state.flipped = !state.flipped; render(); return; }
    if (state.practice) { const base = state.practice.ply; state.practice = null; state.ply = base; }
    if (a === 'start') setPly(0); else if (a === 'end') setPly(Infinity);
    else if (a === 'prev') setPly(state.ply - 1); else setPly(state.ply + 1);
  }));
  $app.querySelectorAll('[data-ply]').forEach((b) => (b.onclick = () => setPly(+b.dataset.ply)));
  $app.querySelectorAll('[data-key]').forEach((b) => (b.onclick = () => jumpKey(b.dataset.key === 'next' ? 1 : -1)));
  $app.querySelectorAll('[data-jump]').forEach((r) => (r.onclick = () => {
    const p = state.review.plies.find((x) => x.cls === r.dataset.jump);
    if (p) setPly(p.i + 1);
  }));
  $app.querySelectorAll('[data-theme]').forEach((b) => (b.onclick = () => { state.theme = b.dataset.theme; LS.set('pm-theme', state.theme); applyTheme(); render(); }));
  $app.querySelector('#showBest')?.addEventListener('change', (e) => { state.showBest = e.target.checked; LS.set('pm-showbest', state.showBest); render(); });
  $app.querySelectorAll('[data-line]').forEach((el) => {
    el.onmouseenter = () => { state.hoverLine = +el.dataset.line; redrawArrowsOnly(); };
    el.onmouseleave = () => { state.hoverLine = null; redrawArrowsOnly(); };
    el.onclick = () => { // play the first move of that line on the board as a preview
      const l = state.review.evals[state.ply].lines[+el.dataset.line];
      if (l?.pv?.[0]) { state.hoverLine = +el.dataset.line; redrawArrowsOnly(); }
    };
  });
  $app.querySelector('#back')?.addEventListener('click', goHome);
  $app.querySelector('#toSummary')?.addEventListener('click', () => setPly(0));
  $app.querySelector('#retry')?.addEventListener('click', () => startPractice(state.ply - 1));
  $app.querySelector('#practiceAll')?.addEventListener('click', () => nextMistake(-1));
  $app.querySelector('#exitPrac')?.addEventListener('click', () => { const base = state.practice.ply; state.practice = null; state.ply = base + 1; render(); });
  $app.querySelector('#nextMistake')?.addEventListener('click', () => nextMistake(state.practice.ply));
  $app.querySelector('#showAns')?.addEventListener('click', () => { state.practice.showAnswer = !state.practice.showAnswer; render(); });
  $app.querySelector('#resetPrac')?.addEventListener('click', () => startPractice(state.practice.ply));

  const graph = $app.querySelector('#graph');
  const tip = $app.querySelector('#gtip');
  const plyAt = (e) => { const r = graph.getBoundingClientRect(); return Math.max(0, Math.min(state.review.plies.length, Math.round(((e.clientX - r.left) / r.width) * state.review.plies.length))); };
  graph.onclick = (e) => setPly(plyAt(e));
  graph.onmousemove = (e) => {
    const i = plyAt(e);
    const r = graph.getBoundingClientRect();
    if (i === 0) { tip.style.opacity = 0; return; }
    const p = state.review.plies[i - 1];
    tip.innerHTML = `${badge(p.cls)} ${Math.floor(p.i / 2) + 1}${p.color === 'w' ? '.' : '…'} ${esc(p.san)} <b>${fmtScore(p.evalAfter)}</b>`;
    tip.style.left = `${Math.min(r.width - 120, Math.max(0, e.clientX - r.left - 60))}px`;
    tip.style.opacity = 1;
  };
  graph.onmouseleave = () => { tip.style.opacity = 0; };

  // practice: click-to-move
  $app.querySelectorAll('.board .sq').forEach((el) => (el.onclick = () => {
    const pr = state.practice;
    if (!pr || pr.result === 'ok' || pr.result === 'thinking') return;
    if (pr.result === 'no') { pr.result = null; pr.fen = null; pr.lastMove = null; }
    const sq = el.dataset.sq;
    const c = new Chess(state.review.fens[pr.ply]);
    const piece = c.get(sq);
    if (pr.selected && pr.selected !== sq && c.moves({ square: pr.selected, verbose: true }).some((m) => m.to === sq)) {
      tryPracticeMove(pr.selected, sq); return;
    }
    pr.selected = piece && piece.color === c.turn() ? (pr.selected === sq ? null : sq) : null;
    render();
  }));
}

// Update just the arrow overlay (hovering engine lines shouldn't rebuild the page).
function redrawArrowsOnly() {
  const board = $app.querySelector('.board-col .board');
  if (!board || state.practice) return;
  const { plyObj } = currentPosition();
  const arrows = [];
  if (plyObj && plyObj.best && plyObj.best.uci !== plyObj.uci && !['book', 'forced'].includes(plyObj.cls)) {
    arrows.push({ from: plyObj.best.uci.slice(0, 2), to: plyObj.best.uci.slice(2, 4), color: '#81b64c', op: 0.55, w: 0.13 });
  }
  const lines = state.review.evals[state.ply].lines.filter((l) => l.pv?.length);
  const pick = lines[state.hoverLine ?? 0];
  board.querySelectorAll('.sq.best').forEach((s) => s.classList.remove('best'));
  if ((state.showBest || state.hoverLine != null) && pick) {
    const u = pick.pv[0];
    arrows.push({ from: u.slice(0, 2), to: u.slice(2, 4), color: state.hoverLine ? '#7fb2e5' : '#3cc7b4', cls: 'live', w: 0.19 });
    [u.slice(0, 2), u.slice(2, 4)].forEach((s) => board.querySelector(`[data-sq="${s}"]`)?.classList.add('best'));
  }
  board.querySelector('.arrows')?.remove();
  board.insertAdjacentHTML('beforeend', arrowSVG(arrows, state.flipped));
}

document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea')) return;
  if (e.key === 'm') { toggleMute(); paintMute(); return; }
  if (state.view !== 'review') return;
  const map = { ArrowLeft: () => setPly(state.ply - 1), ArrowRight: () => setPly(state.ply + 1), Home: () => setPly(0), End: () => setPly(Infinity), f: () => { state.flipped = !state.flipped; render(); } };
  if (map[e.key]) { e.preventDefault(); if (state.practice && e.key !== 'f') { state.ply = state.practice.ply; state.practice = null; } map[e.key](); }
});

const $mute = document.getElementById('mute');
function paintMute() { $mute.textContent = isMuted() ? '🔇' : '🔊'; $mute.title = isMuted() ? 'Sound off (M)' : 'Sound on (M)'; $mute.setAttribute('aria-pressed', String(!isMuted())); }
$mute.onclick = () => { toggleMute(); paintMute(); };
paintMute();
document.querySelector('[data-home]').addEventListener('click', (e) => { e.preventDefault(); goHome(); });

render();
loadUser(state.username);
globalThis.__pm = state; // handy for debugging in the console
