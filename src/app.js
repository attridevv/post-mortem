import { Chess } from '../vendor/chess.js';
import { createBrowserEngine } from './engine.js';
import { play, playMove, isMuted, toggleMute, say, speakText, isNarrating, toggleNarrate, canNarrate, stopSpeaking } from './sound.js';
import { createAnalysis } from './analysis.js';
import { reviewGame, buildReview, parseGame, CLASSES } from './review.js';
import { USER, setUser, clearUser, LS, loadAllGames, pullLatest, cachedGames, loadProfile, cachedProfile, side as gameSide, openingName } from './games.js';
import { facts, filterFacts, periodLabel, computeStats, summarizeReview, scorePct } from './stats.js';
import { controlsHTML, insightsHTML, mistakesHTML, wireCharts } from './insights.js';
import { aggregate, SUMMARY_VERSION } from './patterns.js';
import { boardHTML } from './board.js';

const $app = document.getElementById('app');
const $tag = document.getElementById('engineTag');
const DEPTHS = { quick: 12, standard: 14, deep: 18 };
const THEMES = {
  brown: { light: '#f0d9b5', dark: '#b58863', label: 'Brown' },
  sage: { light: '#e9e3d3', dark: '#8b9a7c', label: 'Sage' },
  walnut: { light: '#f0d9b5', dark: '#a87b54', label: 'Walnut' },
  ice: { light: '#dee6ef', dark: '#7d93ab', label: 'Ice' },
  ember: { light: '#ece0d6', dark: '#b2604a', label: 'Ember' },
  night: { light: '#9aa3b2', dark: '#4b5466', label: 'Night' },
};
const POLL_MS = 30000;
const LIST_VIEWS = ['home', 'games', 'insights', 'mistakes'];

const state = {
  view: 'games',
  depthKey: LS.get('pm-depth', 'standard'),
  theme: LS.get('pm-theme', 'brown'),
  showBest: LS.get('pm-showbest', true),
  profile: cachedProfile(),
  games: cachedGames(), loading: false, error: '', filter: 'all', shown: 30,
  lastPull: null, pulling: false, newGames: [],
  ins: { period: LS.get('pm-ins-period', '7d'), tc: 'all', from: '', to: '' },
  mis: { period: LS.get('pm-mis-period', 'since'), tc: 'all', from: '', to: '' },
  tcTab: null, scan: null,
  review: null, game: null, analysis: null, abort: null,
};

let engine = null;
const getEngine = () => (engine ||= createBrowserEngine());
let book = null;
const getBook = async () => (book ||= await fetch(new URL('../data/openings.json', import.meta.url)).then((r) => r.json()));

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isMine = (name) => !!name && name.toLowerCase() === USER;

function applyTheme() {
  const t = THEMES[state.theme] || THEMES.brown;
  document.documentElement.style.setProperty('--sq-light', t.light);
  document.documentElement.style.setProperty('--sq-dark', t.dark);
}
applyTheme();

// ======================= data: always up to date =======================
async function initialLoad() {
  paintPlayer();
  if (!USER) { state.ready = false; render(); return; }
  state.loading = !state.games.length; state.error = ''; render();
  try {
    const [p, { games }] = await Promise.all([loadProfile(true).catch(() => state.profile), loadAllGames()]);
    state.profile = p; state.games = games; state.lastPull = Date.now(); invalidateStats();
  } catch (e) { state.error = e.message; }
  state.loading = false; state.ready = true;
  if (LIST_VIEWS.includes(state.view)) render();
}

async function pull({ manual = false } = {}) {
  if (!USER) { if (manual) toast('Pick a player first.'); return; }
  if (manual && !state.ready) { toast('Still loading your full history…'); return; }
  if (state.pulling || !state.ready) return; // wait for the first full load

  state.pulling = true; paintPull();
  const before = new Set(state.games.map((g) => g.url));
  try {
    const { games } = await pullLatest();
    const fresh = games.filter((g) => !before.has(g.url));
    state.games = games; state.lastPull = Date.now(); state.error = '';
    if (fresh.length) {
      invalidateStats();
      state.newGames = fresh.map((g) => g.url);
      toast(fresh.length === 1 ? newGameText(fresh[0]) : `${fresh.length} new games pulled.`, fresh.length === 1 ? fresh[0] : null);
      if (manual || LIST_VIEWS.includes(state.view)) render();
      loadProfile(true).then((p) => { state.profile = p; if (state.view === 'home') render(); }).catch(() => {});
    } else if (manual) toast('You’re up to date.');
  } catch (e) { if (manual) toast(e.message); }
  state.pulling = false; paintPull();
}
function newGameText(g) {
  const s = gameSide(g);
  return `New game vs ${s.opp.username}: ${s.outcome === 'win' ? 'you won' : s.outcome === 'loss' ? 'you lost' : 'draw'}.`;
}
setInterval(() => { if (document.visibilityState === 'visible' && state.view !== 'review' && state.view !== 'progress') pull(); }, POLL_MS);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pull(); });
window.addEventListener('focus', () => pull());
setInterval(paintPull, 5000);

function paintPull() {
  const el = document.getElementById('pullBtn');
  if (!el) return;
  el.classList.toggle('spin', state.pulling);
  const ago = state.lastPull ? Math.round((Date.now() - state.lastPull) / 1000) : null;
  document.getElementById('pullAgo').textContent = state.pulling ? 'pulling…' : ago == null ? '' : ago < 60 ? `updated ${ago}s ago` : `updated ${Math.round(ago / 60)}m ago`;
}

let toastTimer;
function toast(text, game) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; document.body.appendChild(el); }
  el.innerHTML = `<span>${esc(text)}</span>${game ? '<button class="btn small primary" id="toastGo">Review</button>' : ''}`;
  el.classList.add('show');
  if (game) el.querySelector('#toastGo').onclick = () => { el.classList.remove('show'); startReview(game.pgn, { url: game.url }); };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), game ? 9000 : 3000);
  if (game) play('start');
}

// ---------- stats cache ----------
let factsCache = null;
const summaries = () => LS.get('pm-sum', {});
function invalidateStats() { factsCache = null; }
function getFacts() {
  if (!factsCache) { const sum = summaries(); factsCache = state.games.map((g) => facts(g, sum)); }
  return factsCache;
}
function saveSummary(url, review) {
  if (!url) return;
  const h = review.headers;
  const color = isMine(h.White) ? 'w' : isMine(h.Black) ? 'b' : null;
  if (!color) return;
  const all = summaries();
  all[url] = summarizeReview(review, color);
  LS.set('pm-sum', all);
  invalidateStats();
}

const HOW = { checkmated: 'by checkmate', resigned: 'by resignation', timeout: 'on time', abandoned: 'by abandonment', lose: '' };
const DRAW_WORD = { agreed: 'Draw agreed', repetition: 'Draw by repetition', stalemate: 'Stalemate', insufficient: 'Insufficient material', '50move': '50-move rule', timevsinsufficient: 'Timeout vs insufficient material' };
function gameSummary(g) {
  const s = gameSide(g);
  const how = s.outcome === 'win' ? `Won ${HOW[s.opp.result] ?? ''}` : s.outcome === 'loss' ? `Lost ${HOW[s.me.result] ?? ''}` : DRAW_WORD[s.me.result] || 'Draw';
  return { ...s, meWhite: s.white, how };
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
  if (state.scan) stopScan();

  const depth = DEPTHS[state.depthKey];
  const id = gameId(pgn, meta.url);
  state.game = { pgn, meta, id, depth };
  const b = await getBook();
  const cached = meta.evals || LS.get(cacheKey(id, depth), null);
  if (cached) return openReview(buildReview(game, cached, b));

  if (location.hash !== '#/review') history.pushState(null, '', '#/review');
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
    if (e.name !== 'AbortError') { state.error = `Analysis failed: ${e.message}`; navigate('#/'); }
  } finally {
    $tag.innerHTML = '<i class="pulse idle"></i>Stockfish 19 · in your browser'; $tag.classList.remove('busy');
    state.abort = null;
  }
}

function rememberReviewed(id) {
  const s = new Set(LS.get('pm-done', []).filter((x) => x !== id));
  s.add(id);
  LS.set('pm-done', [...s].slice(-300));
}

function openReview(review) {
  state.analysis?.pause();
  state.review = review; state.view = 'review';
  state.analysis = createAnalysis(review, state.game, anaCtx);
  saveSummary(state.game.meta.url, review);
  if (location.hash !== '#/review') history.pushState(null, '', '#/review');
  render();
  if (state.game.meta.ply != null) state.analysis.gotoMain(state.game.meta.ply + 1);
  state.analysis.start();
  window.scrollTo({ top: 0 });
  const me = isMine(review.headers.White) ? review.white : isMine(review.headers.Black) ? review.black : null;
  if (me?.accuracy != null) say(`Review ready. Your accuracy was ${Math.round(me.accuracy)} percent.`);
}

// ---------- deep scan: background engine reviews for stats ----------
const hasV2 = (url) => (summaries()[url]?.v || 0) >= SUMMARY_VERSION;
async function startScan(list) {
  const todo = list.filter((g) => !hasV2(g.url));
  if (!todo.length) { toast('Those games are already analysed.'); return; }
  const b = await getBook();
  const ctrl = new AbortController();
  state.scan = { total: todo.length, done: 0, ctrl, current: null };
  render();
  for (const g of todo) {
    if (ctrl.signal.aborted) break;
    state.scan.current = gameSide(g).opp.username; paintScan();
    try {
      const { review } = await reviewGame(g.pgn, getEngine(), { depth: 10, book: b, signal: ctrl.signal });
      const color = gameSide(g).color;
      const all = summaries(); all[g.url] = summarizeReview(review, color); LS.set('pm-sum', all);
    } catch (e) { if (e.name === 'AbortError') break; }
    state.scan.done++; invalidateStats();
    if (['insights', 'mistakes'].includes(state.view)) render(); else paintScan();
  }
  state.scan = null; invalidateStats();
  if (['insights', 'mistakes'].includes(state.view)) render();
  if (!ctrl.signal.aborted) toast('Analysis finished.');
}
function stopScan() { state.scan?.ctrl.abort(); engine?.stop(); state.scan = null; invalidateStats(); }
function paintScan() {
  const s = state.scan, el = document.querySelector('.scanning');
  if (!s || !el) return;
  el.querySelector('i').style.width = `${(s.done / s.total) * 100}%`;
  el.querySelector('span').textContent = `Analysing ${Math.min(s.done + 1, s.total)} of ${s.total}${s.current ? ` · vs ${s.current}` : ''}`;
}

// ======================= routing =======================
const ROUTES = { '': 'home', '#/': 'home', '#/analysis': 'games', '#/insights': 'insights', '#/mistakes': 'mistakes', '#/review': 'review' };
function navigate(hash) { if (location.hash !== hash) location.hash = hash; else route(); }
function route() {
  const base = location.hash.split('?')[0];
  let v = ROUTES[base] ?? 'home';
  if (v === 'review' && !state.review && state.view !== 'progress') v = 'home';
  if (v !== 'review' && state.abort) { state.abort.abort(); engine?.stop(); }
  if (v !== 'review') { state.analysis?.pause(); stopSpeaking(); }
  else if (state.view !== 'review' && state.analysis) setTimeout(() => state.analysis?.start(), 0);
  state.view = v;
  render();
  window.scrollTo({ top: 0 });
}
window.addEventListener('hashchange', route);
function goHome() { navigate('#/'); }

// ======================= rendering =======================
function render() {
  document.body.dataset.view = state.view;
  document.querySelectorAll('[data-nav-tab]').forEach((a) => a.classList.toggle('on', a.dataset.navTab === state.view || ((state.view === 'progress' || state.view === 'review') && a.dataset.navTab === 'games')));
  if (!USER && LIST_VIEWS.includes(state.view)) renderPick();
  else if (state.view === 'home') renderHub();
  else if (state.view === 'games') renderHome();
  else if (state.view === 'mistakes') renderMistakes();
  else if (state.view === 'progress') renderProgress();
  else if (state.view === 'insights') renderInsights();
  else renderReview();
}

// ---------- pick a player ----------
function renderPick(err = '') {
  $app.innerHTML = `
    <section class="hero pick">
      <div class="eyebrow">Free game review · Stockfish 19 · runs in your browser</div>
      <h1>Every game has a <em>story</em>.</h1>
      <p class="pick-sub">Type your chess.com username. Post-Mortem pulls your last 12 months of games and reviews any of them move by move: accuracy, blunders, best moves, and why.</p>
      <form class="pick-form card glass" id="pickForm" autocomplete="off">
        <label for="pickUser" class="kicker">chess.com username</label>
        <div class="pick-row">
          <input id="pickUser" name="u" placeholder="your username" spellcheck="false" autocapitalize="off" required />
          <button class="btn primary" id="pickGo" type="submit">Review my games</button>
        </div>
        <div class="pick-err" id="pickErr" role="alert">${esc(err)}</div>
      </form>
      <p class="pick-note">Nothing to sign up for. Your games stay in this browser.</p>
      <button class="btn sample-btn" id="sampleGo" type="button">Or see a sample review: Kasparov's Immortal, 1999 →</button>
    </section>
    <details class="paste">
      <summary>No chess.com account? Paste a PGN instead</summary>
      <textarea id="pgn" placeholder="[Event &quot;Club game&quot;]&#10;1. e4 e5 2. Nf3 …"></textarea>
      <button class="btn" id="pgnGo">Review this PGN</button>
    </details>`;
  const f = $app.querySelector('#pickForm');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $app.querySelector('#pickGo'), out = $app.querySelector('#pickErr');
    btn.disabled = true; btn.textContent = 'Looking up…'; out.textContent = '';
    try {
      await setUser($app.querySelector('#pickUser').value);
      state.games = []; state.profile = null; state.newGames = []; state.lastPull = null; state.filter = 'all'; state.shown = 30;
      invalidateStats();
      if (state.view !== 'games') navigate('#/');
      initialLoad();
    } catch (er) { out.textContent = er.message; btn.disabled = false; btn.textContent = 'Review my games'; }
  };
  $app.querySelector('#pgnGo').onclick = () => { const v = $app.querySelector('#pgn').value; if (v.trim()) startReview(v, {}); };
  $app.querySelector('#sampleGo').onclick = openSample;
  setTimeout(() => $app.querySelector('#pickUser')?.focus({ preventScroll: true }), 0);
}

async function openSample() {
  try {
    const d = await fetch(new URL('../data/sample.json', import.meta.url)).then((r) => r.json());
    const depth = DEPTHS[state.depthKey];
    state.depthKey = Object.keys(DEPTHS).find((k) => DEPTHS[k] === d.depth) || state.depthKey;
    await startReview(d.pgn, { evals: d.evals, sample: true });
    state.depthKey = Object.keys(DEPTHS).find((k) => DEPTHS[k] === depth) || state.depthKey;
  } catch { toast('Couldn’t load the sample game.'); }
}

function paintPlayer() {
  const b = document.getElementById('playerBtn');
  if (!b) return;
  b.hidden = !USER;
  b.innerHTML = USER ? `<span>@${esc(USER)}</span><small>switch</small>` : '';
}

// ---------- hub: three ways in ----------
function renderHub() {
  const F = getFacts();
  const last = state.games[state.games.length - 1];
  const wk = filterFacts(F, { period: '7d' });
  const wkScore = wk.length ? Math.round(scorePct({ n: wk.length, w: wk.filter((f) => f.outcome === 'win').length, d: wk.filter((f) => f.outcome === 'draw').length })) : null;
  const M = aggregate(filterFacts(F, state.mis));
  const top = M.patterns?.[0];
  const lastTxt = last ? (() => { const s = gameSummary(last); return `Last: ${s.outcome === 'win' ? 'won' : s.outcome === 'loss' ? 'lost' : 'drew'} vs ${esc(s.opp.username)} · ${last.time_class}`; })() : 'Your latest games';
  $app.innerHTML = `
    ${state.error ? `<div class="error">${esc(state.error)}</div>` : ''}
    ${profileCard()}
    <div class="hub">
      <a class="hub-tile" href="#/analysis">
        <span class="hub-k">01</span><h2>Analysis</h2>
        <p>Your latest games by bullet, blitz and rapid. Open any one for a full move-by-move review.</p>
        <span class="hub-stat">${state.loading ? 'Loading games…' : lastTxt}</span>
      </a>
      <a class="hub-tile" href="#/insights">
        <span class="hub-k">02</span><h2>Insights</h2>
        <p>Last 7 days, 30 days or any dates: rating, openings, phases, clock and results, the stats a subscription would charge for.</p>
        <span class="hub-stat">${wk.length ? `This week: ${wk.length} games · ${wkScore}% score` : 'No games this week yet'}</span>
      </a>
      <a class="hub-tile" href="#/mistakes">
        <span class="hub-k">03</span><h2>Mistakes</h2>
        <p>The errors you keep repeating, the ideas you miss and the patterns behind them, from your recent games only.</p>
        <span class="hub-stat">${top ? `Top pattern: ${esc(top.title.toLowerCase())} (${top.n}×)` : M.total ? `${M.total} recent games ready to analyse` : 'No recent games yet'}</span>
      </a>
    </div>`;
}

// ---------- analysis: game list ----------
function profileCard() {
  const p = state.profile;
  if (!p) return '';
  const st = p.stats || {};
  const modes = [['chess_rapid', 'Rapid'], ['chess_blitz', 'Blitz'], ['chess_bullet', 'Bullet']]
    .filter(([k]) => st[k]?.last)
    .map(([k, l]) => {
      const s = st[k];
      const rec = s.record ? `${s.record.win}W ${s.record.loss}L ${s.record.draw}D` : '';
      return `<div class="rating"><span class="lab">${l}</span><b>${s.last.rating}</b><span class="sub">${[s.best ? `best ${s.best.rating}` : '', rec].filter(Boolean).join(' · ')}</span></div>`;
    }).join('');
  const now = Date.now();
  const month = state.games.filter((g) => now - g.end_time * 1000 < 30 * 864e5).map(gameSummary);
  const w = month.filter((s) => s.outcome === 'win').length, l = month.filter((s) => s.outcome === 'loss').length, d = month.length - w - l;
  const pts = state.games.filter((g) => now - g.end_time * 1000 < 30 * 864e5 && g.time_class === 'rapid').map((g) => gameSide(g).me.rating);
  return `<section class="profile card glass">
    <div class="pid">
      ${p.avatar ? `<img class="avatar" src="${esc(p.avatar)}" alt="" width="64" height="64" />` : `<div class="avatar ph">${esc(p.username[0].toUpperCase())}</div>`}
      <div>
        <div class="kicker">chess.com</div>
        <h2>${esc(p.name || p.username)}</h2>
        <div class="meta-line"><a href="${esc(p.url)}" target="_blank" rel="noopener">@${esc(p.username)} ↗</a>${p.location ? ` · ${esc(p.location)}` : ''}${p.league ? ` · ${esc(p.league)} league` : ''}</div>
      </div>
    </div>
    <div class="ratings">${modes}</div>
    ${month.length ? `<div class="form">
      <div><div class="kicker">Last 30 days</div><div class="wld"><span class="w">${w}W</span><span class="l">${l}L</span><span class="d">${d}D</span></div></div>
      ${sparkline(pts)}
    </div>` : ''}
  </section>`;
}

function sparkline(pts) {
  if (pts.length < 2) return '';
  const W = 220, H = 48, min = Math.min(...pts), max = Math.max(...pts), span = Math.max(1, max - min);
  const xy = pts.map((v, i) => [(i / (pts.length - 1)) * W, H - 6 - ((v - min) / span) * (H - 12)]);
  const d = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  const up = pts[pts.length - 1] >= pts[0];
  const c = up ? '#73a542' : '#d9503c';
  return `<div class="spark" title="Rapid rating, last 30 days"><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" preserveAspectRatio="none">
    <defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".35"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient></defs>
    <path d="${d}L${W},${H}L0,${H}Z" fill="url(#sg)"/><path d="${d}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/>
  </svg><span class="${up ? 'up' : 'down'}">${up ? '▲' : '▼'} ${Math.abs(pts[pts.length - 1] - pts[0])} rapid</span></div>`;
}

function renderHome() {
  const done = new Set(LS.get('pm-done', []));
  const sums = summaries();
  const all = [...state.games].reverse();
  const order = ['bullet', 'blitz', 'rapid', 'daily'];
  const classes = order.filter((c) => all.some((g) => g.time_class === c));
  if (!state.tcTab || !classes.includes(state.tcTab)) state.tcTab = all[0]?.time_class || classes[0] || 'rapid';
  const list = all.filter((g) => g.time_class === state.tcTab);
  const fresh = new Set(state.newGames);
  let lastDay = '';

  $app.innerHTML = `
    ${state.error ? `<div class="error">${esc(state.error)}</div>` : ''}
    <div class="games-head page">
      <div><div class="kicker">Analysis</div><h1>Your games</h1></div>
      <div class="nav">
        <span class="seg depth" title="Engine depth for reviews">${Object.entries(DEPTHS).map(([k, d]) => `<button type="button" data-depth="${k}" class="${state.depthKey === k ? 'on' : ''}">${k[0].toUpperCase() + k.slice(1)} ${d}</button>`).join('')}</span>
      </div>
    </div>
    <div class="tc-tabs">${classes.map((c) => { const n = all.filter((g) => g.time_class === c).length; const r = state.profile?.stats?.[`chess_${c}`]?.last?.rating; return `<button class="tc-tab ${state.tcTab === c ? 'on' : ''}" data-tctab="${c}"><b>${c[0].toUpperCase() + c.slice(1)}</b><span>${r ? `${r} · ` : ''}${n} games</span></button>`; }).join('')}</div>
    ${state.loading ? skeleton() : list.length ? `<div class="games">${list.slice(0, state.shown).map((g) => {
      const s = gameSummary(g);
      const dt = new Date(g.end_time * 1000);
      const day = dt.toLocaleDateString('en', { weekday: 'short', day: 'numeric', month: 'short', year: dt.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
      const head = day !== lastDay ? `<div class="day">${relDay(dt) || day}</div>` : '';
      lastDay = day;
      const acc = sums[g.url]?.accuracy ?? (g.accuracies ? g.accuracies[s.white ? 'white' : 'black'] : null);
      return `${head}<button class="game ${s.outcome} ${fresh.has(g.url) ? 'fresh' : ''}" data-game="${esc(g.url)}">
        <span class="res-pill">${s.outcome === 'win' ? 'W' : s.outcome === 'loss' ? 'L' : 'D'}</span>
        <span class="who"><span class="l1"><span class="swatch ${s.white ? 'w' : 'b'}" title="You played ${s.white ? 'White' : 'Black'}"></span><span class="vs">vs</span><b>${esc(s.opp.username)}</b><span class="r">${s.opp.rating}</span>${fresh.has(g.url) ? '<span class="new">NEW</span>' : ''}</span>
          <span class="sub">${esc(s.how)} · ${esc(openingName(g))}</span></span>
        <span class="tag">${g.time_class} ${tcLabel(g.time_control)}<br/>${dt.toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })}</span>
        <span class="go">${acc != null ? `<span class="acc-chip">${Math.round(acc)}%</span>` : ''}${done.has(g.url) ? '<span class="done">✓</span>' : 'Review →'}</span>
      </button>`;
    }).join('')}</div>${list.length > state.shown ? `<button class="btn more" id="more">Show more (${list.length - state.shown} older)</button>` : ''}` : '<div class="empty">No games yet.</div>'}

    <details class="paste">
      <summary>Review an over-the-board game (paste PGN)</summary>
      <textarea id="pgn" placeholder="[Event &quot;Club game&quot;]&#10;1. c4 e5 2. Nc3 …"></textarea>
      <button class="btn" id="pgnGo">Review this PGN</button>
    </details>`;

  $app.querySelectorAll('[data-depth]').forEach((b) => (b.onclick = () => { state.depthKey = b.dataset.depth; LS.set('pm-depth', state.depthKey); render(); }));
  $app.querySelectorAll('[data-tctab]').forEach((b) => (b.onclick = () => { state.tcTab = b.dataset.tctab; state.shown = 30; render(); }));
  $app.querySelector('#more')?.addEventListener('click', () => { state.shown += 40; render(); });
  $app.querySelectorAll('[data-game]').forEach((b) => (b.onclick = () => {
    const g = state.games.find((x) => x.url === b.dataset.game);
    state.newGames = state.newGames.filter((u) => u !== g.url);
    startReview(g.pgn, { url: g.url, timeClass: g.time_class });
  }));
  $app.querySelector('#pgnGo').onclick = () => { const v = $app.querySelector('#pgn').value; if (v.trim()) startReview(v, {}); };
}
function relDay(d) {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const x = new Date(d); x.setHours(0, 0, 0, 0);
  const diff = (t - x) / 864e5;
  return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : '';
}
const skeleton = () => `<div class="games">${'<div class="game skel"></div>'.repeat(5)}</div>`;

// ---------- insights + mistakes ----------
const tcsIn = () => ['bullet', 'blitz', 'rapid', 'daily'].filter((c) => state.games.some((g) => g.time_class === c));
function wireControls(key, store) {
  const st = state[key];
  $app.querySelectorAll('[data-period]').forEach((b) => (b.onclick = () => {
    st.period = b.dataset.period; LS.set(store, st.period);
    if (st.period === 'custom' && !st.from) { const d = new Date(); st.to = d.toISOString().slice(0, 10); d.setDate(d.getDate() - 14); st.from = d.toISOString().slice(0, 10); }
    render();
  }));
  $app.querySelectorAll('[data-tc]').forEach((b) => (b.onclick = () => { st.tc = b.dataset.tc; render(); }));
  $app.querySelector('#dFrom')?.addEventListener('change', (e) => { st.from = e.target.value; render(); });
  $app.querySelector('#dTo')?.addEventListener('change', (e) => { st.to = e.target.value; render(); });
  $app.querySelector('#scanStop')?.addEventListener('click', () => { stopScan(); render(); });
}
function renderInsights() {
  if (state.loading && !state.games.length) { $app.innerHTML = `<div class="ins-head"><h1>Insights</h1></div>${skeleton()}`; return; }
  const F = filterFacts(getFacts(), state.ins);
  const S = computeStats(F);
  const unscanned = F.slice(-30).filter((f) => !hasV2(f.url));
  $app.innerHTML = `<div class="ins-head"><div class="kicker">Insights · ${esc(periodLabel(state.ins))}</div><h1>How you're playing</h1></div>
    ${controlsHTML(state.ins, { periods: ['7d', '30d', '30g', 'custom'], tcs: tcsIn() })}
    <div class="insights">${insightsHTML(S, { unscanned: unscanned.length, scan: state.scan })}</div>`;
  wireControls('ins', 'pm-ins-period');
  $app.querySelectorAll('[data-scan]').forEach((b) => (b.onclick = () => startScan([...unscanned].reverse().map((f) => f.g))));
  wireCharts($app);
}
function renderMistakes() {
  if (state.loading && !state.games.length) { $app.innerHTML = `<div class="ins-head"><h1>Mistakes</h1></div>${skeleton()}`; return; }
  const F = filterFacts(getFacts(), state.mis);
  const M = aggregate(F);
  $app.innerHTML = `<div class="ins-head"><div class="kicker">Mistakes · ${esc(periodLabel(state.mis))}</div><h1>What you keep missing</h1><p>Only recent games count here, so this is how you play now, not how you played a year ago.</p></div>
    ${controlsHTML(state.mis, { periods: ['7d', '30d', 'since', 'custom'], tcs: tcsIn() })}
    <div class="insights">${mistakesHTML(M, { scan: state.scan, label: periodLabel(state.mis) })}</div>`;
  wireControls('mis', 'pm-mis-period');
  $app.querySelector('[data-mscan]')?.addEventListener('click', () => startScan([...M.todo].reverse().map((f) => f.g)));
  $app.querySelectorAll('[data-ex]').forEach((b) => (b.onclick = () => {
    const g = state.games.find((x) => x.url === b.dataset.ex);
    if (g) startReview(g.pgn, { url: g.url, timeClass: g.time_class, ply: +b.dataset.ply });
  }));
}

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

// ---------- analysis board ----------
const anaCtx = {
  getEngine, play, playMove, say, speakText, isNarrating, toggleNarrate, canNarrate, isMine,
  onBack: () => navigate(state.game?.meta?.sample ? '#/' : '#/analysis'), toast: (t) => toast(t),
  themes: THEMES, theme: () => state.theme,
  setTheme: (k) => { state.theme = k; LS.set('pm-theme', k); applyTheme(); },
};
function renderReview() {
  if (!state.analysis) { goHome(); return; }
  state.analysis.render($app);
}

document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea')) return;
  if (e.key === 'm') { toggleMute(); paintMute(); return; }
  if (e.key === 'n' && state.view === 'review') { toggleNarrate(); render(); toast(isNarrating() ? 'Narration on' : 'Narration off'); return; }
  if (state.view !== 'review' || !state.analysis || e.metaKey || e.ctrlKey || e.altKey) return;
  state.analysis.key(e);
});

const $mute = document.getElementById('mute');
function paintMute() { $mute.textContent = isMuted() ? '🔇' : '🔊'; $mute.title = isMuted() ? 'Sound off (M)' : 'Sound on (M)'; $mute.setAttribute('aria-pressed', String(!isMuted())); }
$mute.onclick = () => { toggleMute(); paintMute(); };
paintMute();
document.querySelector('[data-home]').addEventListener('click', (e) => { e.preventDefault(); goHome(); });
document.getElementById('playerBtn').onclick = () => {
  clearUser();
  state.games = []; state.profile = null; state.ready = false; state.lastPull = null; state.newGames = [];
  invalidateStats(); paintPlayer(); paintPull();
  document.getElementById('pullAgo').textContent = '';
  navigate('#/');
};
document.getElementById('pullBtn').onclick = () => pull({ manual: true });

route();
initialLoad();
globalThis.__pm = state; // handy for debugging in the console
