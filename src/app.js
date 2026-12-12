import { Chess } from '../vendor/chess.js';
import { createBrowserEngine } from './engine.js';
import { play, playMove, isMuted, toggleMute } from './sound.js';
import { reviewGame, buildReview, parseGame, CLASSES, CLASS_ORDER, fmtScore, winPct } from './review.js';

const $app = document.getElementById('app');
const $tag = document.getElementById('engineTag');
const DEPTHS = { quick: 12, standard: 14, deep: 18 };
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or blocked */ } },
};

const state = {
  view: 'home',
  username: LS.get('pm-user', ''),
  depthKey: LS.get('pm-depth', 'standard'),
  archives: [], archiveIdx: -1, games: [], loading: false, error: '', filter: 'all',
  review: null, game: null, ply: 0, flipped: false,
  practice: null, // { ply, selected, result: 'ok'|'no'|null, tried }
  abort: null,
};

let engine = null;
const getEngine = () => (engine ||= createBrowserEngine());
let book = null;
const getBook = async () => (book ||= await fetch(new URL('../data/openings.json', import.meta.url)).then((r) => r.json()));

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const badge = (cls) => `<span class="badge" style="background:${CLASSES[cls].color}" title="${CLASSES[cls].label}">${CLASSES[cls].glyph}</span>`;

// ======================= chess.com =======================
async function api(url) {
  let r;
  try { r = await fetch(url); } catch { throw new Error('Couldn\u2019t reach chess.com. Check your connection (or an ad-blocker) and try again.'); }
  if (r.status === 404) throw new Error('No chess.com player with that username.');
  if (!r.ok) throw new Error(`chess.com API error (${r.status}). Try again in a moment.`);
  return r.json();
}

async function loadUser(name) {
  state.username = name.trim().toLowerCase();
  LS.set('pm-user', state.username);
  state.loading = true; state.error = ''; state.games = []; render();
  try {
    const { archives } = await api(`https://api.chess.com/pub/player/${encodeURIComponent(state.username)}/games/archives`);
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

  state.view = 'progress'; state.progress = 0; render();
  const ctrl = new AbortController();
  state.abort = ctrl;
  $tag.textContent = `Stockfish 19 · depth ${depth} · analysing…`; $tag.classList.add('busy');
  const t0 = performance.now();
  try {
    const { review, evals } = await reviewGame(pgn, getEngine(), {
      depth, book: b, signal: ctrl.signal,
      onProgress: (p, i) => {
        state.progress = p;
        const el = document.querySelector('.progress i');
        if (el) {
          el.style.width = `${(p * 100).toFixed(1)}%`;
          const secs = (performance.now() - t0) / 1000;
          const eta = p > 0.03 ? Math.max(0, secs / p - secs) : null;
          document.querySelector('.progress-meta').innerHTML = `<span>Position ${i + 1} / ${game.moves.length + 1}</span><span>${eta == null ? '' : `~${Math.ceil(eta)}s left`}</span>`;
          renderMiniBoard(i === 0 ? game.startFen : game.moves[i - 1].after);
        }
      },
    });
    LS.set(cacheKey(id, depth), evals);
    rememberReviewed(id);
    play('start');
    openReview(review);
  } catch (e) {
    if (e.name !== 'AbortError') { state.error = `Analysis failed: ${e.message}`; state.view = 'home'; render(); }
  } finally {
    $tag.textContent = 'Stockfish 19 · in your browser'; $tag.classList.remove('busy');
    state.abort = null;
  }
}

function rememberReviewed(id) {
  const s = new Set(LS.get('pm-done', []));
  s.add(id);
  LS.set('pm-done', [...s].slice(-300));
}

function openReview(review) {
  state.review = review; state.view = 'review'; state.ply = 0; state.practice = null;
  const meta = state.game.meta;
  // orient the board for the user if we know who they are
  const h = review.headers;
  state.flipped = !!state.username && (h.Black || '').toLowerCase() === state.username;
  void meta;
  render();
}

function goHome() {
  if (state.abort) { state.abort.abort(); engine?.stop(); }
  state.view = 'home'; state.review = null; state.practice = null; render();
}

// ======================= rendering =======================
function render() {
  if (state.view === 'home') renderHome();
  else if (state.view === 'progress') renderProgress();
  else renderReview();
}

function renderHome() {
  const done = new Set(LS.get('pm-done', []));
  const month = state.archives[state.archiveIdx]?.match(/(\d{4})\/(\d{2})$/);
  const monthLabel = month ? new Date(+month[1], +month[2] - 1).toLocaleString('en', { month: 'long', year: 'numeric' }) : '';
  const classes = ['all', ...new Set(state.games.map((g) => g.time_class))];
  const list = state.games.filter((g) => state.filter === 'all' || g.time_class === state.filter);

  $app.innerHTML = `
    <section class="hero">
      <h1>Every game has a <em>story</em>.<br/>Read yours.</h1>
      <p>Full game review for your chess.com games — accuracy, move-by-move classifications, key moments, and a retry mode for your mistakes. Stockfish 19 runs right here in your browser. Free, private, unlimited.</p>
      <form class="lookup" id="lookup">
        <input id="user" placeholder="chess.com username" value="${esc(state.username)}" autocomplete="off" autocapitalize="off" spellcheck="false" required />
        <button class="btn primary" type="submit">Find my games</button>
      </form>
      <div class="options">
        <span>Engine depth</span>
        <span class="seg" id="depth">
          ${Object.entries(DEPTHS).map(([k, d]) => `<button type="button" data-depth="${k}" class="${state.depthKey === k ? 'on' : ''}">${k[0].toUpperCase() + k.slice(1)} · ${d}</button>`).join('')}
        </span>
      </div>
    </section>

    ${state.error ? `<div class="error">${esc(state.error)}</div>` : ''}

    ${state.archives.length ? `
      <div class="games-head">
        <h2>${esc(state.username)} · ${monthLabel}</h2>
        <div class="nav">
          <button class="btn small" id="older" ${state.archiveIdx <= 0 ? 'disabled' : ''}>← Older</button>
          <button class="btn small" id="newer" ${state.archiveIdx >= state.archives.length - 1 ? 'disabled' : ''}>Newer →</button>
        </div>
      </div>
      <div class="filters">${classes.map((c) => `<button class="chip ${state.filter === c ? 'on' : ''}" data-filter="${c}">${c}</button>`).join('')}</div>
      ${state.loading ? '<div class="empty">Loading games…</div>' : list.length ? `<div class="games">${list.map((g, i) => {
        const s = gameSummary(g);
        const date = new Date(g.end_time * 1000).toLocaleDateString('en', { day: 'numeric', month: 'short' });
        const opening = ((g.eco || '').split('/openings/')[1] || '').split(/\.\.\.|-\d/)[0].replace(/-/g, ' ');
        return `<button class="game ${s.outcome}" data-game="${state.games.indexOf(g)}">
          <span class="bar"></span>
          <span class="who"><b>${esc(s.me.username)}</b> <span class="r">(${s.me.rating})</span><span class="vs">vs</span><b>${esc(s.opp.username)}</b> (${s.opp.rating})
            <span class="sub">${s.meWhite ? '♔ White' : '♚ Black'} · ${esc(s.how)} · ${esc(opening)}</span></span>
          <span class="tag">${g.time_class} ${tcLabel(g.time_control)} · ${date}${done.has(g.url) ? ' <span class="done">reviewed</span>' : ''}</span>
          <span class="res">${s.outcome === 'win' ? 'WIN' : s.outcome === 'loss' ? 'LOSS' : 'DRAW'}</span>
        </button>`; void i;
      }).join('')}</div>` : '<div class="empty">No standard chess games this month.</div>'}
    ` : state.loading ? '<div class="empty">Looking up player…</div>' : ''}

    <details class="paste" ${state.archives.length ? '' : 'open'}>
      <summary>…or paste any PGN</summary>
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

function renderProgress() {
  $app.innerHTML = `
    <div class="progress-wrap">
      <div class="mini-board" id="mini"></div>
      <h2>Reviewing your game</h2>
      <p>Stockfish is checking every position at depth ${DEPTHS[state.depthKey]}. Keep this tab open.</p>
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
  const defs = arrows.map((a, i) => `<marker id="ah${i}" markerWidth="4" markerHeight="4" refX="2.2" refY="2" orient="auto" markerUnits="strokeWidth"><path d="M0,0 L4,2 L0,4 z" fill="${a.color}"/></marker>`).join('');
  const lines = arrows.map((a, i) => {
    const [x1, y1] = squareXY(a.from, flipped), [x2, y2] = squareXY(a.to, flipped);
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
    const ex = x2 - (dx / len) * 0.38, ey = y2 - (dy / len) * 0.38;
    return `<line x1="${x1}" y1="${y1}" x2="${ex}" y2="${ey}" stroke="${a.color}" stroke-width="0.17" stroke-linecap="round" marker-end="url(#ah${i})" opacity="0.85"/>`;
  }).join('');
  return `<svg class="arrows" viewBox="0 0 8 8"><defs>${defs}</defs>${lines}</svg>`;
}

function boardHTML(chess, { flipped, last, badgeCls, arrows = [], selected, targets = [], mini } = {}) {
  const board = chess.board();
  const inCheck = chess.inCheck() ? chess.turn() : null;
  let html = '<div class="board"><div class="squares">';
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const r = flipped ? 7 - row : row, c = flipped ? 7 - col : col;
    const p = board[r][c];
    const sq = FILES[c] + (8 - r);
    const light = (r + c) % 2 === 0;
    const cls = ['sq', light ? 'l' : 'd'];
    if (last && (sq === last.from || sq === last.to)) cls.push('hl');
    if (selected === sq) cls.push('sel');
    if (p && p.type === 'k' && p.color === inCheck) cls.push('check');
    let inner = p ? `<span class="pc" style="background-image:url(pieces/${p.color}${p.type.toUpperCase()}.svg)"></span>` : '';
    if (!mini) {
      if (row === 7) inner += `<span class="coord f">${FILES[c]}</span>`;
      if (col === 0) inner += `<span class="coord r">${8 - r}</span>`;
    }
    const t = targets.find((m) => m.to === sq);
    if (t) inner += `<span class="dotmv ${t.captured ? 'cap' : ''}"></span>`;
    if (badgeCls && last && sq === last.to) inner += `<span class="badge" style="background:${CLASSES[badgeCls].color}">${CLASSES[badgeCls].glyph}</span>`;
    html += `<div class="${cls.join(' ')}" data-sq="${sq}">${inner}</div>`;
  }
  html += `</div>${arrowSVG(arrows, flipped)}</div>`;
  return html;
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
  if (practice && practice.ply != null) {
    const c = new Chess(practice.fen || review.fens[practice.ply]);
    return { chess: c, last: practice.lastMove || (practice.ply > 0 ? review.plies[practice.ply - 1].move : null), badgeCls: null };
  }
  const c = new Chess(review.fens[ply]);
  const p = ply > 0 ? review.plies[ply - 1] : null;
  return { chess: c, last: p?.move, badgeCls: p?.cls, plyObj: p };
}

function renderReview() {
  const { review, flipped } = state;
  const h = review.headers;
  const W = { name: h.White || 'White', elo: h.WhiteElo }, B = { name: h.Black || 'Black', elo: h.BlackElo };
  const top = flipped ? { ...W, c: 'w' } : { ...B, c: 'b' };
  const bot = flipped ? { ...B, c: 'b' } : { ...W, c: 'w' };
  const { chess, last, badgeCls, plyObj } = currentPosition();

  // arrows: best move for the position BEFORE the shown move, when the played move wasn't best
  const arrows = [];
  if (!state.practice) {
    if (plyObj && plyObj.best && plyObj.best.uci !== plyObj.uci && !['book', 'forced'].includes(plyObj.cls)) {
      arrows.push({ from: plyObj.best.uci.slice(0, 2), to: plyObj.best.uci.slice(2, 4), color: '#81b64c' });
    }
  } else if (state.practice.showAnswer) {
    const p = review.plies[state.practice.ply];
    if (p.best) arrows.push({ from: p.best.uci.slice(0, 2), to: p.best.uci.slice(2, 4), color: '#81b64c' });
  }

  const pr = state.practice;
  const targets = pr && pr.selected && !pr.result ? chess.moves({ square: pr.selected, verbose: true }) : [];
  const turn = chess.turn();
  const ev = state.practice ? review.plies[state.practice.ply].evalBefore : state.ply === 0 ? review.evals[0].lines[0] : review.plies[state.ply - 1].evalAfter;
  const wp = (() => { const s = ev; if (s.mate == null && Math.abs(s.cp) >= 10000) return s.cp > 0 ? 100 : 0; return winPct(s); })();

  const playerBar = (p) => {
    const ck = clockAt(p.c);
    return `<div class="player"><span class="name"><span class="dot ${p.c}"></span>${esc(p.name)} <span class="r">${p.elo ? `(${esc(p.elo)})` : ''}</span></span>${ck ? `<span class="clock ${turn === p.c ? 'active' : ''}">${ck}</span>` : ''}</div>`;
  };

  $app.innerHTML = `
    <div class="review">
      <div class="board-col">
        ${playerBar(top)}
        <div class="evalbar ${flipped ? 'flipped' : ''}">
          <div class="white" style="height:${wp.toFixed(1)}%"></div>
          <div class="num ${(wp >= 50) !== flipped ? 'bottom' : 'top'}">${evalShort(ev)}</div>
        </div>
        ${boardHTML(chess, { flipped, last, badgeCls, arrows, selected: pr?.selected, targets })}
        ${playerBar(bot)}
        <div class="controls">
          <button data-nav="start" title="Start (Home)">⏮</button>
          <button data-nav="prev" title="Previous (←)">◀</button>
          <button data-nav="next" title="Next (→)">▶</button>
          <button data-nav="end" title="End (End)">⏭</button>
          <button data-nav="flip" title="Flip board (F)">⇅</button>
        </div>
      </div>
      <aside class="side">
        ${state.ply === 0 && !pr ? summaryCard() : coachCard()}
        <div class="card">
          <div class="kicker">Evaluation</div>
          ${graphSVG()}
          <div class="moves" id="moves" style="margin-top:12px">${moveList()}</div>
        </div>
        ${state.ply !== 0 || pr ? `<div class="sidebar-actions"><button class="btn small" id="toSummary">Game summary</button><button class="btn small" id="back">New game</button></div>` : `<div class="sidebar-actions"><button class="btn small" id="back">← All games</button></div>`}
      </aside>
    </div>`;

  wireReview();
  const cur = $app.querySelector('.mv.cur');
  if (cur) { const box = $app.querySelector('#moves'); box.scrollTop = cur.offsetTop - box.clientHeight / 2; }
}

const evalShort = (s) => {
  if (s.mate != null) return `M${Math.abs(s.mate)}`;
  if (Math.abs(s.cp) >= 10000) return s.cp > 0 ? '1-0' : '0-1';
  return Math.abs(s.cp / 100).toFixed(1);
};

function summaryCard() {
  const { review } = state;
  const h = review.headers;
  const W = review.white, B = review.black;
  const fmt = (a) => (a == null ? '—' : a.toFixed(1));
  const rows = CLASS_ORDER.map((k) => {
    const w = W.counts[k], b = B.counts[k];
    return `<tr class="${w + b === 0 ? 'zero' : 'click'}" data-jump="${k}"><td class="n">${w}</td><td class="lab">${badge(k)} ${CLASSES[k].label}</td><td class="n">${b}</td></tr>`;
  }).join('');
  const ph = (side, name) => {
    const p = side.phases[name];
    if (!p) return '<span class="v">—</span>';
    return `<span class="v">${p.accuracy.toFixed(0)}% ${p.worst ? badge(p.worst) : ''}</span>`;
  };
  const link = state.game.meta.url ? `<a href="${esc(state.game.meta.url)}" target="_blank" rel="noopener">open on chess.com ↗</a>` : '';
  return `<div class="card">
    <div class="kicker">Game review · depth ${state.game.depth}</div>
    <h3>${esc(review.opening?.name || h.Opening || 'Game summary')}</h3>
    <div class="meta-line" style="margin:-6px 0 14px">${esc(h.Result || '')} · ${esc(h.Termination || '')} ${link ? '· ' + link : ''}</div>
    <div class="acc-row">
      <div class="p"><div class="n">${esc(h.White)}</div><div class="acc-box w">${fmt(W.accuracy)}</div></div>
      <div class="mid">Accuracy</div>
      <div class="p"><div class="n">${esc(h.Black)}</div><div class="acc-box b">${fmt(B.accuracy)}</div></div>
    </div>
    <div class="est"><div>${W.rating ?? '—'}</div><div class="mid">Game rating ≈</div><div>${B.rating ?? '—'}</div></div>
    <table class="counts">${rows}</table>
    <div class="phases">
      ${ph(W, 'opening')}<span class="ph">Opening</span>${ph(B, 'opening')}
      ${ph(W, 'middlegame')}<span class="ph">Middlegame</span>${ph(B, 'middlegame')}
      ${ph(W, 'endgame')}<span class="ph">Endgame</span>${ph(B, 'endgame')}
    </div>
    <div style="display:flex;gap:8px;margin-top:16px">
      <button class="btn primary" style="flex:1" data-nav="next">Start review →</button>
      ${review.keyMoments.length ? `<button class="btn" data-key="next" title="Jump to the next key moment">Key moments</button>` : ''}
    </div>
  </div>`;
}

function coachCard() {
  const { review, ply } = state;
  const pr = state.practice;
  if (pr) {
    const p = review.plies[pr.ply];
    const side = p.color === 'w' ? 'White' : 'Black';
    let msg;
    if (pr.result === 'ok') msg = `<div class="prac ok"><b>${esc(pr.san)}</b> — that's it! ${pr.exact ? 'The engine’s top move.' : 'Just as good as the engine’s choice.'}</div>`;
    else if (pr.result === 'no') msg = `<div class="prac no"><b>${esc(pr.san)}</b> isn't it${pr.evalTxt ? ` (${pr.evalTxt})` : ''}. Try again.</div>`;
    else if (pr.result === 'thinking') msg = `<div class="prac ask">Checking <b>${esc(pr.san)}</b>…</div>`;
    else msg = `<div class="prac ask">${side} to move. In the game, <b>${esc(p.san)}</b> was ${/^[aeiou]/i.test(CLASSES[p.cls].label) ? 'an' : 'a'} ${CLASSES[p.cls].label.toLowerCase()}. Find a better move.</div>`;
    return `<div class="card coach">
      <div class="kicker">Retry · move ${Math.floor(p.i / 2) + 1}</div>
      ${msg}
      ${pr.showAnswer && p.best ? `<div class="line"><span>Best:</span> ${esc(p.bestLine.slice(0, 6).join(' '))}</div>` : ''}
      <div class="acts">
        ${pr.result === 'ok' ? '' : `<button class="btn small" id="showAns">${pr.showAnswer ? 'Hide answer' : 'Show answer'}</button>`}
        ${pr.result && pr.result !== 'thinking' ? `<button class="btn small" id="resetPrac">Reset</button>` : ''}
        <button class="btn small" id="nextMistake">Next mistake →</button>
        <button class="btn small" id="exitPrac">Done</button>
      </div>
    </div>`;
  }
  const p = review.plies[ply - 1];
  const evA = p.evalAfter;
  const neg = (evA.mate != null ? evA.mate < 0 : evA.cp < 0);
  const moveNo = `${Math.floor(p.i / 2) + 1}${p.color === 'w' ? '.' : '…'}`;
  const isError = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(p.cls);
  return `<div class="card coach">
    <div class="kicker">${moveNo} ${esc(p.san)} · ${p.phase}</div>
    <div class="head">${badge(p.cls)}<div class="msg">${esc(p.note)}</div><span class="ev ${neg ? 'neg' : ''}">${fmtScore(evA)}</span></div>
    ${p.best && p.best.uci !== p.uci && !['book', 'forced'].includes(p.cls) ? `<div class="line"><span>Best line:</span> ${esc(p.bestLine.slice(0, 6).join(' '))}</div>` : ''}
    ${p.reply.length && isError ? `<div class="line"><span>After ${esc(p.san)}:</span> ${esc(p.reply.slice(0, 5).join(' '))}</div>` : ''}
    <div class="acts">
      ${isError && p.best ? `<button class="btn small primary" id="retry">Retry this move</button>` : ''}
      ${review.keyMoments.length ? `<button class="btn small" data-key="prev">◀ Key</button><button class="btn small" data-key="next">Key ▶</button>` : ''}
    </div>
  </div>`;
}

function graphSVG() {
  const { review } = state;
  const W = 400, H = 90, n = review.wps.length;
  const x = (i) => (i / Math.max(1, n - 1)) * W;
  const y = (wp) => H - (wp / 100) * H;
  const pts = review.wps.map((wp, i) => `${x(i).toFixed(1)},${y(wp).toFixed(1)}`).join(' ');
  const dots = review.plies.filter((p) => ['brilliant', 'great', 'blunder', 'mistake', 'miss'].includes(p.cls))
    .map((p) => `<circle cx="${x(p.i + 1)}" cy="${y(p.wpWhite)}" r="3.5" fill="${CLASSES[p.cls].color}" stroke="#111" stroke-width="1"/>`).join('');
  const cur = state.practice ? state.practice.ply : state.ply;
  return `<svg class="graph" id="graph" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <rect width="${W}" height="${H}" fill="#2a2b2f"/>
    <polygon points="0,${H} ${pts} ${W},${H}" fill="#eeeae1"/>
    <line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#888" stroke-width="0.6" stroke-dasharray="3 3"/>
    <line x1="${x(cur)}" x2="${x(cur)}" y1="0" y2="${H}" stroke="${'#e8b04b'}" stroke-width="1.5"/>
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
    html += `<div class="mrow"><span class="no">${i / 2 + 1}.</span>${cell(w)}${cell(b)}</div>`;
  }
  return html;
}

// ---------- interaction ----------
function setPly(n) {
  const max = state.review.plies.length;
  const prev = state.ply;
  state.ply = Math.max(0, Math.min(max, n));
  state.practice = null;
  if (state.ply !== prev && state.ply > 0) {
    const p = state.review.plies[state.ply - 1];
    // stepping forward one move plays its sound + verdict; jumps/back just play the landing move
    playMove(p.move, { cls: state.ply === prev + 1 || Math.abs(state.ply - prev) > 1 ? p.cls : null, gameOver: state.ply === max && /#/.test(p.san) });
  } else if (state.ply !== prev) play('move');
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

function nextMistake(fromPly) {
  const { plies } = state.review;
  const me = state.username;
  const h = state.review.headers;
  const myColor = (h.White || '').toLowerCase() === me ? 'w' : (h.Black || '').toLowerCase() === me ? 'b' : null;
  const next = plies.find((p) => p.i > fromPly && ['mistake', 'blunder', 'miss', 'inaccuracy'].includes(p.cls) && p.best && (!myColor || p.color === myColor));
  if (next) startPractice(next.i);
  else { state.practice = null; state.ply = 0; render(); }
}

async function tryPracticeMove(from, to) {
  const pr = state.practice;
  const p = state.review.plies[pr.ply];
  const c = new Chess(state.review.fens[pr.ply]);
  let mv;
  try { mv = c.move({ from, to, promotion: 'q' }); } catch { pr.selected = null; render(); return; }
  const uci = mv.from + mv.to + (mv.promotion || '');
  pr.fen = c.fen(); pr.lastMove = mv; pr.san = mv.san; pr.selected = null;
  playMove(mv);
  if (uci === p.best.uci) { pr.result = 'ok'; pr.exact = true; play('correct'); render(); return; }
  if (uci === p.uci) { pr.result = 'no'; pr.evalTxt = 'that was the game move'; play('wrong'); render(); return; }
  pr.result = 'thinking'; render();
  const depth = Math.min(14, state.game.depth);
  const lines = c.isCheckmate() ? [{ cp: c.turn() === 'w' ? -10000 : 10000, mate: null }] : await getEngine().analyse(c.fen(), { depth, multipv: 1 });
  if (state.practice !== pr) return;
  const toWp = (s) => (s.mate == null && Math.abs(s.cp) >= 10000 ? (s.cp > 0 ? 100 : 0) : winPct(s));
  const pov = (wp) => (p.color === 'w' ? wp : 100 - wp);
  const bestWp = pov(toWp(p.best.score));
  const gotWp = pov(toWp(lines[0]));
  if (bestWp - gotWp <= 2.5) { pr.result = 'ok'; pr.exact = false; play('correct'); }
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
  $app.querySelector('#back')?.addEventListener('click', goHome);
  $app.querySelector('#toSummary')?.addEventListener('click', () => setPly(0));
  $app.querySelector('#retry')?.addEventListener('click', () => startPractice(state.ply - 1));
  $app.querySelector('#exitPrac')?.addEventListener('click', () => { const base = state.practice.ply; state.practice = null; setPly(base + 1); });
  $app.querySelector('#nextMistake')?.addEventListener('click', () => nextMistake(state.practice.ply));
  $app.querySelector('#showAns')?.addEventListener('click', () => { state.practice.showAnswer = !state.practice.showAnswer; render(); });
  $app.querySelector('#resetPrac')?.addEventListener('click', () => startPractice(state.practice.ply));

  const graph = $app.querySelector('#graph');
  graph.onclick = (e) => {
    const r = graph.getBoundingClientRect();
    setPly(Math.round(((e.clientX - r.left) / r.width) * state.review.plies.length));
  };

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

document.addEventListener('keydown', (e) => {
  if (state.view !== 'review' || e.target.closest('input, textarea')) return;
  const map = { ArrowLeft: () => setPly(state.ply - 1), ArrowRight: () => setPly(state.ply + 1), Home: () => setPly(0), End: () => setPly(Infinity), f: () => { state.flipped = !state.flipped; render(); } };
  if (map[e.key]) { e.preventDefault(); if (state.practice && e.key !== 'f') { state.ply = state.practice.ply; state.practice = null; } map[e.key](); }
});
const $mute = document.getElementById('mute');
const paintMute = () => { $mute.textContent = isMuted() ? '🔇' : '🔊'; $mute.title = isMuted() ? 'Sound off (M)' : 'Sound on (M)'; $mute.setAttribute('aria-pressed', String(!isMuted())); };
$mute.onclick = () => { toggleMute(); paintMute(); };
paintMute();
document.addEventListener('keydown', (e) => { if (e.key === 'm' && !e.target.closest('input, textarea')) { toggleMute(); paintMute(); } });
document.querySelector('[data-home]').addEventListener('click', (e) => { e.preventDefault(); goHome(); });

render();
if (state.username) loadUser(state.username);
