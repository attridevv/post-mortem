// Analysis board: a move tree (game mainline + your own variations + engine suggestions),
// live Stockfish that keeps deepening on whatever position you're looking at, drag/click
// to move, right-click to draw, lichess-style move list with glyphs and inline comments.
import { Chess } from '../vendor/chess.js';
import { CLASSES, CLASS_ORDER, fmtScore, winPct, uciToSan } from './review.js';
import { squareXY, arrowSVG, boardHTML } from './board.js';
import { LS } from './games.js';

const ERR = ['inaccuracy', 'mistake', 'miss', 'blunder'];
const GLYPH = { brilliant: '!!', great: '!', inaccuracy: '?!', mistake: '?', miss: '?', blunder: '??' };
const GCOL = { brilliant: '#26c2a3', great: '#5aa0e0', inaccuracy: '#56b4e9', mistake: '#e69f00', miss: '#e69f00', blunder: '#df5353' };
const NAG = { brilliant: '$3', great: '$1', inaccuracy: '$6', mistake: '$2', miss: '$2', blunder: '$4' };
const PHRASE = { brilliant: 'brilliant!!', great: 'a great move!', best: 'the best move', excellent: 'excellent', good: 'good', book: 'a book move', forced: 'the only move', inaccuracy: 'an inaccuracy', mistake: 'a mistake', miss: 'a missed chance', blunder: 'a blunder' };
const MAX_DEPTH = 22;
const ENGINE_BLUE = '#4a9ef0';
const SHAPE = { g: '#15a03a', r: '#d83b3b', b: '#2f7fd8', y: '#e6b422' };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const badge = (cls, extra = '') => `<span class="badge ${extra}" style="--c:${CLASSES[cls].color}" title="${CLASSES[cls].label}">${CLASSES[cls].glyph}</span>`;
const toWp = (s) => (s.mate == null && Math.abs(s.cp) >= 10000 ? (s.cp > 0 ? 100 : 0) : winPct(s));
const evalShort = (s) => {
  if (!s) return '';
  if (s.mate != null) return `M${Math.abs(s.mate)}`;
  if (Math.abs(s.cp) >= 10000) return s.cp > 0 ? '1-0' : '0-1';
  return Math.abs(s.cp / 100).toFixed(1);
};
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createAnalysis(review, game, ctx) {
  // ---------------- tree ----------------
  let seq = 0;
  const byId = new Map();
  const mk = (o) => { const n = { id: `n${seq++}`, children: [], ...o }; byId.set(n.id, n); return n; };
  const root = mk({ fen: review.fens[0], ply: 0, idx: 0, parent: null });
  const main = [root];
  review.plies.forEach((p, i) => {
    const n = mk({ fen: review.fens[i + 1], san: p.san, uci: p.uci, move: p.move, parent: main[i], idx: i + 1, rp: p });
    main[i].children.push(n); main.push(n);
  });
  function addLine(parent, ucis, extra = {}) {
    let cur = parent;
    const c = new Chess(parent.fen);
    for (const u of ucis) {
      let mv;
      try { mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || 'q' }); } catch { break; }
      const uci = mv.from + mv.to + (mv.promotion || '');
      let n = cur.children.find((k) => k.uci === uci);
      if (!n) { n = mk({ fen: c.fen(), san: mv.san, uci, move: mv, parent: cur, idx: null, ...extra }); cur.children.push(n); }
      cur = n;
    }
    return cur;
  }
  // engine's better line after every error, like lichess' computer analysis
  review.plies.forEach((p, i) => {
    if (!ERR.includes(p.cls) || !p.best || p.best.uci === p.uci) return;
    const pv = review.evals[i].lines[0]?.pv;
    if (pv?.length) addLine(main[i], pv.slice(0, 8), { engine: true });
  });

  const moveNo = (n) => +n.parent.fen.split(' ')[5];
  const colorOf = (n) => n.parent.fen.split(' ')[1];
  const isMain = (n) => n.idx != null;
  const mainAnchor = (n) => { while (!isMain(n)) n = n.parent; return n; };
  const pathTo = (n) => { const p = []; while (n) { p.unshift(n); n = n.parent; } return p; };

  const myColor = ctx.isMine(review.headers.White) ? 'w' : ctx.isMine(review.headers.Black) ? 'b' : null;

  const A = {
    node: root, flipped: myColor === 'b',
    ceval: LS.get('pm-ceval', true), multipv: LS.get('pm-multipv', 3), showArrows: LS.get('pm-showbest', true),
    live: null, shapes: [], selected: null, practice: null, tab: LS.get('pm-anatab', 'eval'),
    hoverLine: null, anim: null, menu: false,
  };
  let el = null;          // root element we render into
  let liveTok = 0, paintQueued = false, drawFrom = null, drag = null, wheelAt = 0;

  // ---------------- live engine ----------------
  function stopLive() { liveTok++; if (A.live?.running) ctx.getEngine().stop(); if (A.live) A.live.running = false; }
  function startLive() {
    const n = A.node;
    const tok = ++liveTok;
    const c = new Chess(n.fen);
    const seed = isMain(n) ? review.evals[n.idx].lines.filter((l) => l.pv?.length) : [];
    const seedDepth = seed[0]?.depth ?? 0;
    A.live = { fen: n.fen, lines: seed, depth: seedDepth, search: 0, running: false, over: c.isGameOver() };
    if (A.live.over || !A.ceval || A.practice) return;
    A.live.running = true;
    const eng = ctx.getEngine();
    eng.stop();
    eng.analyse(n.fen, {
      depth: MAX_DEPTH, multipv: A.multipv, isStale: () => tok !== liveTok,
      onInfo: (lines) => {
        if (tok !== liveTok || !lines.length) return;
        A.live.search = lines[0].depth;
        if (lines[0].depth >= seedDepth || lines.length > A.live.lines.length) { A.live.lines = lines; A.live.depth = lines[0].depth; }
        paintLiveSoon();
      },
    }).then((lines) => {
      if (tok !== liveTok) return;
      if (lines.length && (lines[0].depth >= seedDepth || !A.live.lines.length)) { A.live.lines = lines; A.live.depth = lines[0].depth; }
      A.live.running = false; paintLiveSoon();
    }).catch(() => {});
  }
  function paintLiveSoon() {
    if (paintQueued) return;
    paintQueued = true;
    setTimeout(() => { paintQueued = false; paintLive(); }, 120);
  }
  function paintLive() {
    if (!el?.isConnected) return;
    const c = el.querySelector('#ceval'); if (c) c.innerHTML = cevalHead();
    const p = el.querySelector('#pvs'); if (p) p.innerHTML = pvsHTML();
    const g = el.querySelector('#gauge'); if (g) g.outerHTML = gaugeHTML();
    const co = el.querySelector('#comment'); if (co && !isMain(A.node)) co.innerHTML = commentHTML();
    paintArrows();
  }
  const liveLines = () => (A.live && A.live.fen === A.node.fen ? A.live.lines : []);
  function nodeEval(n = A.node) {
    const ll = liveLines();
    if (ll.length && n === A.node) return ll[0];
    if (isMain(n)) return n.idx === 0 ? review.evals[0].lines[0] : review.plies[n.idx - 1].evalAfter;
    return null;
  }

  // ---------------- lines as numbered move sequences ----------------
  function lineText(fen, sans, max = 8) {
    const num0 = +fen.split(' ')[5], white0 = fen.split(' ')[1] === 'w';
    return sans.slice(0, max).map((s, k) => {
      const wm = (white0 ? k : k + 1) % 2 === 0;
      const n = num0 + Math.floor((white0 ? k : k + 1) / 2);
      return `${wm ? `${n}. ` : k === 0 ? `${n}… ` : ''}${s}`;
    }).join(' ');
  }

  // ---------------- navigation ----------------
  function goto(n, { sound = true, narrate = true } = {}) {
    if (!n || n === A.node) return;
    const prev = A.node;
    A.node = n; A.selected = null; A.shapes = []; A.hoverLine = null; A.menu = false;
    if (n.parent === prev && n.move) {
      A.anim = { from: n.move.from, to: n.move.to };
      if (sound) ctx.playMove(n.move, { cls: n.rp?.cls, gameOver: !n.children.length && /#/.test(n.san) });
    } else if (sound && n.move) ctx.playMove(n.move, { cls: n.rp?.cls });
    else if (sound) ctx.play('move');
    render();
    startLive();
    if (narrate) narrate_();
  }
  const next = () => goto(A.node.children[0]);
  const prevN = () => goto(A.node.parent);
  const first = () => goto(root);
  const last = () => { let n = A.node; while (n.children[0]) n = n.children[0]; goto(n); };
  function gotoMain(i) { goto(main[Math.max(0, Math.min(main.length - 1, i))]); }

  function playUci(fromNode, ucis) { goto(addLine(fromNode, ucis)); }

  function narrate_() {
    if (!ctx.isNarrating()) return;
    const n = A.node;
    if (n === root) { ctx.say('Back to the start.'); return; }
    if (!isMain(n)) { ctx.say(ctx.speakText(`${n.san}.`)); return; }
    const p = n.rp;
    const who = myColor ? (p.color === myColor ? 'You played' : 'Your opponent played') : `${p.color === 'w' ? 'White' : 'Black'} played`;
    let text = `${who} ${p.san}. ${CLASSES[p.cls].label}.`;
    if (p.best && p.best.uci !== p.uci && ERR.includes(p.cls)) text += ` Best was ${p.best.san}.`;
    setTimeout(() => ctx.say(ctx.speakText(text)), 220);
  }

  // ---------------- board ----------------
  function boardFen() { return A.practice?.fen || A.node.fen; }
  function arrowsNow() {
    const arrows = [];
    let bestSquares = [];
    const pr = A.practice;
    if (pr) {
      const p = review.plies[pr.i];
      if (pr.showAnswer && p.best) arrows.push({ from: p.best.uci.slice(0, 2), to: p.best.uci.slice(2, 4), color: ENGINE_BLUE, cls: 'live', w: 0.19 });
    } else {
      const rp = A.node.rp;
      if (rp && rp.best && rp.best.uci !== rp.uci && !['book', 'forced'].includes(rp.cls) && A.showArrows) {
        arrows.push({ from: rp.best.uci.slice(0, 2), to: rp.best.uci.slice(2, 4), color: '#629924', op: 0.5, w: 0.12 });
      }
      const lines = liveLines().filter((l) => l.pv?.length);
      if (A.ceval && (A.showArrows || A.hoverLine != null)) {
        lines.forEach((l, i) => {
          const hov = A.hoverLine === i;
          if (A.hoverLine != null && !hov) return;
          if (A.hoverLine == null && i > 0 && l !== lines[0]) {
            // secondary lines: thin, only when close to the best
            if (Math.abs(toWp(lines[0]) - toWp(l)) > 8) return;
          }
          const u = l.pv[0];
          arrows.push({ from: u.slice(0, 2), to: u.slice(2, 4), color: ENGINE_BLUE, cls: i === 0 || hov ? 'live' : '', w: i === 0 || hov ? 0.18 : 0.1, op: i === 0 || hov ? 0.85 : 0.4 });
          if (i === 0 || hov) bestSquares = [u.slice(0, 2), u.slice(2, 4)];
        });
      }
    }
    A.shapes.forEach((s) => arrows.push({ ...s, color: SHAPE[s.c], op: 0.8, w: 0.15 }));
    return { arrows, bestSquares };
  }
  function boardHTML_() {
    const c = new Chess(boardFen());
    const pr = A.practice;
    const last = pr ? (pr.lastMove || A.node.move) : A.node.move;
    const { arrows, bestSquares } = arrowsNow();
    const targets = A.selected ? c.moves({ square: A.selected, verbose: true }) : [];
    return boardHTML(c, { flipped: A.flipped, last, badgeCls: !pr && A.node.rp ? A.node.rp.cls : null, arrows, selected: A.selected, targets, bestSquares });
  }
  function paintBoard() {
    const w = el?.querySelector('#boardWrap');
    if (!w) return;
    w.innerHTML = boardHTML_();
  }
  function paintArrows() {
    const b = el?.querySelector('#boardWrap .board');
    if (!b) return;
    const { arrows, bestSquares } = arrowsNow();
    b.querySelectorAll('.sq.best').forEach((s) => s.classList.remove('best'));
    bestSquares.forEach((s) => b.querySelector(`[data-sq="${s}"]`)?.classList.add('best'));
    b.querySelector('.arrows')?.remove();
    b.insertAdjacentHTML('beforeend', arrowSVG(arrows, A.flipped));
  }
  function animate() {
    const a = A.anim; A.anim = null;
    if (!a || reduced()) return;
    const pc = el.querySelector(`#boardWrap [data-pc="${a.to}"]`);
    if (!pc) return;
    const [fx, fy] = squareXY(a.from, A.flipped), [tx, ty] = squareXY(a.to, A.flipped);
    pc.style.transition = 'none';
    pc.style.transform = `translate(${(fx - tx) * 100}%, ${(fy - ty) * 100}%)`;
    pc.style.zIndex = 5;
    pc.getBoundingClientRect();
    pc.style.transition = 'transform .16s cubic-bezier(.3,.7,.4,1)';
    pc.style.transform = '';
  }
  function sqAt(e) {
    const b = el.querySelector('#boardWrap .board');
    const r = b.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * 8), y = Math.floor(((e.clientY - r.top) / r.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    const f = A.flipped ? 7 - x : x, rank = A.flipped ? y + 1 : 8 - y;
    return 'abcdefgh'[f] + rank;
  }
  const canInput = () => !A.practice || !['ok', 'thinking'].includes(A.practice.result);
  function legal(from, to) { return new Chess(boardFen()).moves({ square: from, verbose: true }).some((m) => m.to === to); }

  function wireBoard() {
    const w = el.querySelector('#boardWrap');
    w.addEventListener('contextmenu', (e) => e.preventDefault());
    w.addEventListener('pointerdown', (e) => {
      const sq = sqAt(e); if (!sq) return;
      if (e.button === 2) { drawFrom = sq; return; }
      if (e.button !== 0) return;
      if (A.shapes.length) { A.shapes = []; }
      if (!canInput()) return;
      if (A.practice?.result === 'no') { A.practice.result = null; A.practice.fen = null; A.practice.lastMove = null; }
      if (A.selected && A.selected !== sq && legal(A.selected, sq)) { const f = A.selected; A.selected = null; tryMove(f, sq); return; }
      const c = new Chess(boardFen());
      const p = c.get(sq);
      if (p && p.color === c.turn()) {
        const wasSel = A.selected === sq;
        A.selected = sq; paintBoard();
        const pc = w.querySelector(`[data-pc="${sq}"]`);
        if (pc) {
          const r = w.querySelector('.board').getBoundingClientRect();
          drag = { from: sq, pc, x0: e.clientX, y0: e.clientY, size: r.width / 8, moved: false, wasSel };
          w.setPointerCapture(e.pointerId);
        }
      } else { A.selected = null; paintBoard(); }
    });
    w.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      drag.pc.style.transition = 'none'; drag.pc.style.zIndex = 20; drag.pc.classList.add('dragging');
      drag.pc.style.transform = `translate(${(dx / drag.size) * 100}%, ${(dy / drag.size) * 100}%) scale(1.12)`;
    });
    w.addEventListener('pointerup', (e) => {
      if (e.button === 2 && drawFrom) {
        const to = sqAt(e);
        if (to) {
          const c = e.shiftKey ? 'r' : e.altKey ? 'b' : e.ctrlKey || e.metaKey ? 'y' : 'g';
          const same = (s) => s.from === drawFrom && s.to === to && !!s.circle === (to === drawFrom);
          const had = A.shapes.find(same);
          A.shapes = A.shapes.filter((s) => !same(s));
          if (!had || had.c !== c) A.shapes.push(to === drawFrom ? { from: to, to, circle: true, c } : { from: drawFrom, to, c });
          paintArrows();
        }
        drawFrom = null; return;
      }
      if (!drag) return;
      const d = drag; drag = null;
      const to = sqAt(e);
      if (d.moved) {
        if (to && to !== d.from && legal(d.from, to)) { A.selected = null; tryMove(d.from, to, true); return; }
        d.pc.style.transform = ''; d.pc.classList.remove('dragging');
        if (to === d.from && d.wasSel) { A.selected = null; paintBoard(); }
      } else if (d.wasSel) { A.selected = null; paintBoard(); }
    });
    w.addEventListener('wheel', (e) => {
      if (A.practice) return;
      e.preventDefault();
      const now = performance.now();
      if (now - wheelAt < 70) return;
      wheelAt = now;
      if (e.deltaY > 0) next(); else if (e.deltaY < 0) prevN();
    }, { passive: false });
  }

  function tryMove(from, to, dragged = false) {
    if (A.practice) { tryPracticeMove(from, to, dragged); return; }
    const c = new Chess(A.node.fen);
    let mv;
    try { mv = c.move({ from, to, promotion: 'q' }); } catch { A.selected = null; paintBoard(); return; }
    const uci = mv.from + mv.to + (mv.promotion || '');
    let n = A.node.children.find((k) => k.uci === uci);
    if (!n) { n = mk({ fen: c.fen(), san: mv.san, uci, move: mv, parent: A.node, idx: null, mine: true }); A.node.children.push(n); }
    A.node = n; A.selected = null; A.shapes = []; A.hoverLine = null;
    if (!dragged) A.anim = { from: mv.from, to: mv.to };
    ctx.playMove(mv, { cls: n.rp?.cls });
    render(); startLive();
  }

  // ---------------- learn from your mistakes ----------------
  function practiceTargets() {
    return review.plies.filter((p) => ERR.includes(p.cls) && p.best && (!myColor || p.color === myColor));
  }
  function startPractice(i) {
    stopLive();
    A.practice = { i, result: null, fen: null, lastMove: null, san: null, showAnswer: false };
    A.node = main[i]; A.selected = null; A.shapes = [];
    A.flipped = review.plies[i].color === 'b';
    render();
  }
  function nextMistake(from = -1) {
    const t = practiceTargets().find((p) => p.i > from);
    if (t) startPractice(t.i);
    else { const was = A.practice; A.practice = null; ctx.play('end'); render(); startLive(); if (was) ctx.toast?.('That was the last one — nice work.'); }
  }
  function exitPractice() { const i = A.practice.i; A.practice = null; A.node = main[i + 1] || main[i]; render(); startLive(); }
  async function tryPracticeMove(from, to, dragged) {
    const pr = A.practice;
    const p = review.plies[pr.i];
    const c = new Chess(review.fens[pr.i]);
    let mv;
    try { mv = c.move({ from, to, promotion: 'q' }); } catch { A.selected = null; paintBoard(); return; }
    const uci = mv.from + mv.to + (mv.promotion || '');
    pr.fen = c.fen(); pr.lastMove = mv; pr.san = mv.san; A.selected = null;
    if (!dragged) A.anim = { from: mv.from, to: mv.to };
    ctx.playMove(mv);
    if (uci === p.best.uci) { pr.result = 'ok'; pr.exact = true; ctx.play('correct'); render(); ctx.say(ctx.speakText(`Correct! ${mv.san} is the engine's top move.`)); return; }
    if (uci === p.uci) { pr.result = 'no'; pr.evalTxt = 'that was the game move'; ctx.play('wrong'); render(); ctx.say('That was the game move. Try again.'); return; }
    pr.result = 'thinking'; render();
    const depth = Math.min(14, game.depth);
    const lines = c.isCheckmate() ? [{ cp: c.turn() === 'w' ? -10000 : 10000, mate: null }] : await ctx.getEngine().analyse(c.fen(), { depth, multipv: 1 });
    if (A.practice !== pr) return;
    const pov = (wp) => (p.color === 'w' ? wp : 100 - wp);
    if (pov(toWp(p.best.score)) - pov(toWp(lines[0])) <= 2.5) { pr.result = 'ok'; pr.exact = false; ctx.play('correct'); ctx.say(ctx.speakText(`Correct! ${mv.san} works just as well.`)); }
    else { pr.result = 'no'; pr.evalTxt = fmtScore(lines[0]); ctx.play('wrong'); ctx.say(ctx.speakText(`${mv.san} isn't it. Try again.`)); }
    render();
  }

  // ---------------- pieces of UI ----------------
  function clockAt(color) {
    const upto = A.practice ? A.practice.i : mainAnchor(A.node).idx;
    let c = null;
    for (let i = 0; i < upto; i++) if (review.plies[i].color === color && review.plies[i].clock) c = review.plies[i].clock;
    if (!c) return review.plies.some((p) => p.clock) ? startClock() : null;
    return fmtClock(c);
  }
  function fmtClock(c) {
    const secs = c.split(':').reduce((t, x) => t * 60 + parseFloat(x), 0);
    const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), sec = secs % 60;
    const ss = secs < 20 ? sec.toFixed(1).padStart(4, '0') : String(Math.floor(sec)).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  }
  function startClock() {
    const tc = review.headers.TimeControl;
    if (!tc || tc.includes('/')) return null;
    const s = +tc.split('+')[0];
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  function gaugeHTML() {
    const ev = A.practice ? null : nodeEval();
    const wp = ev ? toWp(ev) : 50;
    const ticks = [1, 2, 3, 4, 5, 6, 7].map((k) => `<i class="tick ${k === 4 ? 'mid' : ''}" style="top:${k * 12.5}%"></i>`).join('');
    return `<div class="gauge ${A.flipped ? 'flipped' : ''} ${ev ? '' : 'off'}" id="gauge">
      <div class="white" style="height:${wp.toFixed(1)}%"></div>${ticks}
      <div class="num ${(wp >= 50) !== A.flipped ? 'bottom' : 'top'}">${ev ? evalShort(ev) : ''}</div>
    </div>`;
  }

  function playerStrip(color) {
    const h = review.headers;
    const name = color === 'w' ? h.White || 'White' : h.Black || 'Black';
    const elo = color === 'w' ? h.WhiteElo : h.BlackElo;
    const ck = clockAt(color);
    const turn = new Chess(boardFen()).turn();
    const side = review[color === 'w' ? 'white' : 'black'];
    return `<div class="pstrip">
      <span class="pname"><i class="pdot ${color}"></i>${esc(name)}${elo ? ` <span class="elo">${esc(elo)}</span>` : ''}${ctx.isMine(name) ? '<span class="you">you</span>' : ''}${side.accuracy != null ? `<span class="acc-chip">${side.accuracy.toFixed(1)}%</span>` : ''}</span>
      ${ck ? `<span class="clock ${turn === color ? 'active' : ''}">${ck}</span>` : ''}
    </div>`;
  }

  function cevalHead() {
    const L = A.live;
    const ev = nodeEval();
    const shownDepth = L?.depth || 0;
    const status = !A.ceval ? 'Engine off · press L'
      : L?.over ? (new Chess(A.node.fen).isCheckmate() ? 'Checkmate' : 'Game over')
        : L?.running ? `depth ${Math.max(shownDepth, L.search || 0)}/${MAX_DEPTH} <span class="spin-dot"></span>`
          : shownDepth ? `depth ${shownDepth}` : '';
    const neg = ev && (ev.mate != null ? ev.mate < 0 : ev.cp < 0);
    return `<label class="switch" title="Toggle engine (L)"><input type="checkbox" id="cevalToggle" ${A.ceval ? 'checked' : ''}/><span></span></label>
      <span class="ceval-score ${neg ? 'neg' : ''}">${A.ceval && ev && !A.practice ? fmtScore(ev) : '–'}</span>
      <span class="ceval-info"><b>Stockfish 19</b><small>${status}</small></span>
      <button class="ceval-gear ${A.menu ? 'on' : ''}" id="gear" title="Engine settings" aria-label="Engine settings">⚙</button>`;
  }
  function menuHTML() {
    if (!A.menu) return '';
    return `<div class="ceval-menu">
      <div class="mrow-set"><span>Lines</span>${[1, 2, 3].map((k) => `<button class="seg ${A.multipv === k ? 'on' : ''}" data-mpv="${k}">${k}</button>`).join('')}</div>
      <div class="mrow-set"><span>Best-move arrows</span><label class="switch sm"><input type="checkbox" id="arrowsToggle" ${A.showArrows ? 'checked' : ''}/><span></span></label></div>
      <div class="mrow-set"><span>Board</span><span class="themes">${Object.entries(ctx.themes).map(([k, t]) => `<button class="sw ${ctx.theme() === k ? 'on' : ''}" data-theme="${k}" title="${t.label}" style="background:linear-gradient(135deg, ${t.light} 50%, ${t.dark} 50%)"></button>`).join('')}</span></div>
      <div class="hint">Right-click drag to draw arrows (Shift red · Alt blue · Ctrl yellow). Scroll on the board to step through moves.</div>
    </div>`;
  }
  function pvsHTML() {
    if (A.practice || !A.ceval) return '';
    const lines = liveLines().filter((l) => l.pv?.length);
    if (!lines.length) return A.live?.over ? '' : '<div class="pv-line empty">Thinking…</div>';
    const fen = A.node.fen;
    return lines.map((l, i) => {
      const san = uciToSan(fen, l.pv, 12);
      const neg = l.mate != null ? l.mate < 0 : l.cp < 0;
      const num0 = +fen.split(' ')[5], white0 = fen.split(' ')[1] === 'w';
      const moves = san.map((s, k) => {
        const wm = (white0 ? k : k + 1) % 2 === 0;
        const n = num0 + Math.floor((white0 ? k : k + 1) / 2);
        const pre = wm ? `<i>${n}.</i>` : k === 0 ? `<i>${n}…</i>` : '';
        return `${pre}<span class="pvm" data-pv="${i}" data-k="${k}">${esc(s)}</span>`;
      }).join(' ');
      return `<div class="pv-line ${i === 0 ? 'top' : ''}" data-line="${i}">
        <span class="pv-ev ${neg ? 'neg' : ''}">${fmtScore(l)}</span>
        <div class="pv-body"><div class="pv-moves">${moves}</div></div>
      </div>`;
    }).join('');
  }

  function practiceHTML() {
    const pr = A.practice;
    const p = review.plies[pr.i];
    const label = CLASSES[p.cls].label.toLowerCase();
    const total = practiceTargets(), at = total.findIndex((t) => t.i === pr.i) + 1;
    let msg, icon = '?';
    if (pr.result === 'ok') { icon = '✓'; msg = `<b>${esc(pr.san)}</b> — ${pr.exact ? 'that’s the best move!' : 'good move, just as strong.'}`; }
    else if (pr.result === 'no') { icon = '✗'; msg = `<b>${esc(pr.san)}</b> isn’t it${pr.evalTxt ? ` (${esc(pr.evalTxt)})` : ''}. Try another move.`; }
    else if (pr.result === 'thinking') { icon = '…'; msg = `Checking <b>${esc(pr.san)}</b>…`; }
    else msg = `<b>${p.color === 'w' ? 'White' : 'Black'} to play.</b> You played <b>${esc(p.san)}</b> here — ${/^[aeiou]/.test(label) ? 'an' : 'a'} ${label}. Find a better move.`;
    return `<div class="learn ${pr.result || 'ask'}">
      <div class="learn-top"><span class="learn-ico">${icon}</span><div><div class="kicker">Learn from your mistakes · ${at}/${total.length}</div><div class="learn-msg">${msg}</div></div></div>
      ${(pr.showAnswer || pr.result === 'ok') && p.best ? `<div class="linebox"><span class="kicker">Best line</span><div class="line">${esc(lineText(review.fens[pr.i], p.bestLine, 8))}</div></div>` : ''}
      <div class="acts">
        ${pr.result === 'ok' ? `<button class="btn small primary" id="nextMistake">Next mistake →</button>` : `<button class="btn small" id="showAns">${pr.showAnswer ? 'Hide solution' : 'View the solution'}</button><button class="btn small" id="nextMistake">Skip this move</button>`}
        <button class="btn small ghost" id="exitPrac">Done</button>
      </div>
    </div>`;
  }

  function verdict() {
    if (!myColor) return '';
    const mine = myColor === 'w' ? review.white : review.black;
    const c = mine.counts, acc = mine.accuracy ?? 0;
    const big = c.blunder + c.miss, mid = c.mistake;
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    if (acc >= 90 && !big) return 'Clean game. Hardly a slip.';
    if (c.brilliant) return `You found ${plural(c.brilliant, 'brilliant move')}${big ? ' — but the blunders cost you' : '. Sharp game'}.`;
    if (big >= 3) return `${plural(big, 'big error')} decided this one.`;
    if (big && acc < 70) return `${big === 1 ? 'One blunder' : plural(big, 'blunder')} swung this game.`;
    if (big || mid) return `Mostly solid, but ${plural(big + mid, 'costly moment')}.`;
    if (acc >= 80) return 'Solid, steady game.';
    return 'Lots of small inaccuracies added up.';
  }

  function commentHTML() {
    const n = A.node;
    if (n === root) {
      const v = verdict();
      return `<div class="cmt start"><div class="cmt-head"><span class="cmt-cls">${esc(review.opening?.name || review.headers.Opening || 'Starting position')}</span></div>
        ${v ? `<div class="cmt-msg">${esc(v)}</div>` : ''}
        <div class="cmt-msg dim">Step through with → or scroll on the board. Move any piece to explore your own line.</div></div>`;
    }
    if (!isMain(n)) {
      const ll = liveLines().filter((l) => l.pv?.length);
      const anchor = mainAnchor(n);
      let depth = 0; for (let k = n; k !== anchor; k = k.parent) depth++;
      const bestSeq = ll[0] ? uciToSan(n.fen, ll[0].pv, 6) : null;
      return `<div class="cmt var"><div class="cmt-head"><span class="cmt-cls">${n.engine ? 'Engine line' : 'Your variation'}</span><span class="cmt-sub">${depth} move${depth === 1 ? '' : 's'} off the game</span></div>
        ${bestSeq?.length ? `<div class="linebox"><span class="kicker">Best now</span><div class="line">${esc(lineText(n.fen, bestSeq, 6))}</div></div>` : A.ceval ? '' : '<div class="cmt-msg dim">Turn the engine on (L) to see the best reply.</div>'}
        <div class="acts"><button class="btn small" id="backMain">↩ Back to the game</button>${n.mine ? '<button class="btn small ghost" id="delVar">Delete line</button>' : ''}</div></div>`;
    }
    const p = n.rp;
    const playedBest = p.best && p.best.uci === p.uci;
    const isErr = ERR.includes(p.cls);
    const showBest = p.best && !playedBest && !['book', 'forced'].includes(p.cls);
    return `<div class="cmt cls-${p.cls}" style="--c:${CLASSES[p.cls].color}">
      <div class="cmt-head">${badge(p.cls)}<span class="cmt-cls">${moveNo(n)}${colorOf(n) === 'w' ? '.' : '…'} ${esc(p.san)}</span><span class="cmt-lab" style="color:${CLASSES[p.cls].color}">${CLASSES[p.cls].label}</span><span class="cmt-sub">${p.phase[0].toUpperCase() + p.phase.slice(1)}</span></div>
      ${showBest ? `<div class="linebox"><span class="kicker">Best was ${esc(p.best.san)}</span><div class="line">${esc(lineText(review.fens[p.i], p.bestLine, 8))}</div></div>` : ''}
      ${isErr && p.best ? `<div class="acts"><button class="btn small primary" id="retry">Retry this move</button></div>` : ''}
    </div>`;
  }

  // ---- move list (lichess "tview") ----
  function mvSpan(n, withNum) {
    const c = n.rp && n.rp.cls !== 'forced' ? n.rp.cls : null;
    const num = withNum ? `<i class="vnum">${moveNo(n)}${colorOf(n) === 'w' ? '.' : '…'}</i>` : '';
    return `${num}<span class="vm ${n === A.node ? 'cur' : ''} ${n.engine ? 'eng' : ''}" data-id="${n.id}">${esc(n.san)}${c ? `<i class="mb" style="--c:${CLASSES[c].color}" title="${CLASSES[c].label}">${CLASSES[c].glyph}</i>` : ''}</span>`;
  }
  function seqHTML(n, depth) {
    let h = mvSpan(n, true);
    let cur = n, needNum = false;
    while (cur.children.length) {
      const [m, ...alts] = cur.children;
      h += ' ' + mvSpan(m, needNum || colorOf(m) === 'w');
      needNum = false;
      if (alts.length) {
        h += alts.map((a) => ` <span class="paren">(${seqHTML(a, depth + 1)})</span>`).join('');
        needNum = true;
      }
      cur = m;
    }
    return h;
  }
  function inlineComment(n) {
    const p = n.rp;
    if (!p) return '';
    if (ERR.includes(p.cls)) {
      const lab = CLASSES[p.cls].label;
      return `<div class="icmt"><b style="color:${GCOL[p.cls]}">${lab}.</b> ${p.best ? `<span class="best-san">${esc(p.best.san)}</span> was best.` : ''}</div>`;
    }
    if (p.cls === 'brilliant' || p.cls === 'great') return `<div class="icmt"><b style="color:${GCOL[p.cls]}">${CLASSES[p.cls].label} move!</b></div>`;
    return '';
  }
  function tviewHTML() {
    let h = '';
    const cur = A.practice ? null : A.node;
    let needBlackNum = false;
    for (let i = 1; i < main.length; i++) {
      const n = main[i];
      const white = colorOf(n) === 'w';
      const ev = n.rp.evalAfter;
      const mvCell = (x) => {
        const c = x.rp.cls !== 'forced' ? x.rp.cls : null;
        return `<span class="tm ${x === cur ? 'cur' : ''} ${A.practice && x.idx > A.practice.i ? 'spoiler' : ''}" data-id="${x.id}">${c ? `<i class="mb" style="--c:${CLASSES[c].color}" title="${CLASSES[c].label}">${CLASSES[c].glyph}</i>` : '<i class="mb none"></i>'}<span class="tsan">${esc(x.san)}</span><em>${fmtScore(ev)}</em></span>`;
      };
      if (white) { h += `<span class="ti">${moveNo(n)}</span>${mvCell(n)}`; needBlackNum = false; }
      else {
        if (needBlackNum || i === 1) h += `<span class="ti">${moveNo(n)}</span><span class="tm blank">…</span>`;
        h += mvCell(n); needBlackNum = false;
      }
      const alts = n.parent.children.filter((k) => k !== n);
      const extra = inlineComment(n) + alts.map((a) => `<div class="tvar">${seqHTML(a, 1)}</div>`).join('');
      if (extra) {
        if (white) h += '<span class="tm blank">…</span>';
        h += `<div class="tint">${extra}</div>`;
        if (white) needBlackNum = true;
      }
    }
    const res = review.headers.Result;
    if (res && res !== '*') h += `<div class="tres">${esc(res)}<small>${esc(review.headers.Termination || '')}</small></div>`;
    return h;
  }

  // ---- under the board: charts + export ----
  function evalChart() {
    const W = 600, H = 120, n = review.wps.length;
    const x = (i) => (i / Math.max(1, n - 1)) * W;
    const y = (wp) => H - (wp / 100) * H;
    const pts = review.wps.map((wp, i) => `${x(i).toFixed(1)},${y(wp).toFixed(1)}`).join(' ');
    const dots = review.plies.filter((p) => ['brilliant', 'great', 'blunder', 'mistake', 'miss', 'inaccuracy'].includes(p.cls))
      .map((p) => `<circle cx="${x(p.i + 1)}" cy="${y(p.wpWhite)}" r="${p.cls === 'inaccuracy' ? 2.6 : 3.6}" fill="${GCOL[p.cls]}" stroke="#262421" stroke-width="1.2" vector-effect="non-scaling-stroke"/>`).join('');
    const curI = A.practice ? A.practice.i : mainAnchor(A.node).idx;
    return `<svg class="chart-svg" id="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Evaluation over the game">
      <rect width="${W}" height="${H}" fill="#2b2926"/>
      <polygon points="0,${H} ${pts} ${W},${H}" fill="#d9d4cc"/>
      <polyline points="${pts}" fill="none" stroke="#f3efe8" stroke-width="1.2" vector-effect="non-scaling-stroke"/>
      <line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#8a857c" stroke-width="1" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/>
      <line x1="${x(curI)}" x2="${x(curI)}" y1="0" y2="${H}" stroke="${ENGINE_BLUE}" stroke-width="2" vector-effect="non-scaling-stroke"/>
      ${dots}
    </svg>`;
  }
  function moveTimes() {
    const tc = review.headers.TimeControl || '';
    const inc = +(tc.split('+')[1] || 0);
    const base = +tc.split('+')[0] || null;
    const secs = (c) => c.split(':').reduce((t, v) => t * 60 + parseFloat(v), 0);
    const last = { w: base, b: base };
    return review.plies.map((p) => {
      if (!p.clock) return null;
      const now = secs(p.clock);
      const before = last[p.color];
      last[p.color] = now;
      return before == null ? null : Math.max(0, before - now + inc);
    });
  }
  function timeChart() {
    const t = moveTimes();
    if (!t.some((v) => v != null)) return '<div class="empty-chart">No clock data in this game.</div>';
    const W = 600, H = 120, n = t.length, max = Math.max(5, ...t.filter((v) => v != null));
    const bw = W / Math.max(n, 1);
    const curI = A.practice ? A.practice.i : mainAnchor(A.node).idx;
    const bars = t.map((v, i) => {
      if (v == null) return '';
      const h = Math.max(1.5, (Math.sqrt(v) / Math.sqrt(max)) * (H / 2 - 4));
      const white = review.plies[i].color === 'w';
      const xx = i * bw + bw * 0.12, ww = Math.max(1, bw * 0.76);
      const fill = white ? '#e6e1d8' : '#8d877d';
      const cls = review.plies[i].cls;
      const stroke = ERR.includes(cls) && cls !== 'inaccuracy' ? ` stroke="${GCOL[cls]}" stroke-width="1.5" vector-effect="non-scaling-stroke"` : '';
      return `<rect x="${xx.toFixed(2)}" y="${(white ? H / 2 - h : H / 2).toFixed(2)}" width="${ww.toFixed(2)}" height="${h.toFixed(2)}" rx="1" fill="${fill}"${stroke}/>`;
    }).join('');
    return `<svg class="chart-svg" id="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Time spent per move">
      <rect width="${W}" height="${H}" fill="#2b2926"/>${bars}
      <line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#55514a" stroke-width="1" vector-effect="non-scaling-stroke"/>
      ${curI ? `<line x1="${(curI - 0.5) * bw}" x2="${(curI - 0.5) * bw}" y1="0" y2="${H}" stroke="${ENGINE_BLUE}" stroke-width="2" vector-effect="non-scaling-stroke"/>` : ''}
    </svg>`;
  }
  function pgnText() {
    const h = review.headers;
    const head = ['Event', 'Site', 'Date', 'White', 'Black', 'Result', 'WhiteElo', 'BlackElo', 'TimeControl', 'ECO', 'Termination']
      .filter((k) => h[k]).map((k) => `[${k} "${String(h[k]).replace(/"/g, "'")}"]`).join('\n');
    const mv = (n, num) => `${num ? `${moveNo(n)}${colorOf(n) === 'w' ? '.' : '...'} ` : ''}${n.san}${n.rp && NAG[n.rp.cls] ? ` ${NAG[n.rp.cls]}` : ''}`;
    const cmt = (n) => {
      const p = n.rp; if (!p) return '';
      if (ERR.includes(p.cls) && p.best) return ` { ${CLASSES[p.cls].label}. ${p.best.san} was best. }`;
      if (p.cls === 'brilliant' || p.cls === 'great') return ` { ${CLASSES[p.cls].label} move. }`;
      return '';
    };
    const line = (n) => {
      let out = mv(n, true) + cmt(n), cur = n, need = false;
      while (cur.children.length) {
        const [m, ...alts] = cur.children;
        out += ' ' + mv(m, need || colorOf(m) === 'w') + cmt(m);
        need = !!cmt(m);
        if (alts.length) { out += alts.map((a) => ` (${line(a)})`).join(''); need = true; }
        cur = m;
      }
      return out;
    };
    return `${head}\n\n${root.children[0] ? line(root.children[0]) : ''} ${h.Result || '*'}`;
  }
  function accRow(color) {
    const s = review[color === 'w' ? 'white' : 'black'];
    const name = review.headers[color === 'w' ? 'White' : 'Black'] || (color === 'w' ? 'White' : 'Black');
    const c = s.counts;
    const PL = { inaccuracy: ['inaccuracy', 'inaccuracies'], mistake: ['mistake', 'mistakes'], miss: ['miss', 'misses'], blunder: ['blunder', 'blunders'] };
    const item = (k) => `<button class="adv ${c[k] ? '' : 'zero'}" data-jump="${k}" data-color="${color}"><b style="color:${GCOL[k]}">${c[k]}</b> ${PL[k][c[k] === 1 ? 0 : 1]}</button>`;
    return `<div class="acc-side">
      <div class="acc-name"><i class="pdot ${color}"></i>${esc(name)}${ctx.isMine(name) ? '<span class="you">you</span>' : ''}</div>
      <div class="adv-list">
        ${item('inaccuracy')}${item('mistake')}${c.miss ? item('miss') : ''}${item('blunder')}
        <span class="adv st"><b>${s.acpl != null ? Math.round(s.acpl) : '–'}</b> avg centipawn loss</span>
        <span class="adv st"><b>${s.accuracy != null ? s.accuracy.toFixed(0) : '–'}%</b> accuracy · ≈${s.rating ?? '–'}</span>
      </div>
    </div>`;
  }
  function underHTML() {
    const tabs = [['eval', 'Evaluation'], ['times', 'Move times'], ['pgn', 'FEN & PGN']];
    let body;
    if (A.tab === 'times') body = `<div class="chart-box">${timeChart()}<div class="ctip" id="ctip"></div></div><div class="chart-cap"><span><i style="background:#e6e1d8"></i>White · seconds per move</span><span><i style="background:#8d877d"></i>Black</span><span><i class="outline"></i>outlined = mistake/blunder</span></div>`;
    else if (A.tab === 'pgn') body = `<label class="fen-row"><span>FEN</span><input id="fenBox" readonly value="${esc(boardFen())}"/><button class="btn small" data-copy="fenBox">Copy</button></label>
      <textarea id="pgnBox" readonly rows="7">${esc(pgnText())}</textarea>
      <div class="acts"><button class="btn small" data-copy="pgnBox">Copy annotated PGN</button>${game.meta?.url ? `<a class="btn small ghost" href="${esc(game.meta.url)}" target="_blank" rel="noopener">Open on chess.com ↗</a>` : ''}</div>`;
    else body = `<div class="chart-box">${evalChart()}<div class="ctip" id="ctip"></div></div><div class="acc-grid">${accRow('w')}${accRow('b')}</div>`;
    return `<div class="under-tabs">${tabs.map(([k, l]) => `<button class="${A.tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div><div class="under-body">${body}</div>`;
  }
  // ---- game report: accuracy, every move class, phase grades ----
  const GRADES = [[90, 'Excellent', '#81b64c'], [80, 'Good', '#95b776'], [70, 'Okay', '#f0c13a'], [55, 'Shaky', '#f59a3c'], [0, 'Poor', '#e02f22']];
  const grade = (acc) => GRADES.find(([t]) => acc >= t);
  const REPORT_CLASSES = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];
  function reportHTML() {
    const W = review.white, B = review.black, h = review.headers;
    const nm = (c) => esc((c === 'w' ? h.White : h.Black) || (c === 'w' ? 'White' : 'Black'));
    const accCell = (s, c) => `<div class="rp-acc ${myColor === c ? 'me' : ''}"><span class="rp-name"><i class="pdot ${c}"></i>${nm(c)}${myColor === c ? '<span class="you">you</span>' : ''}</span><b>${s.accuracy != null ? s.accuracy.toFixed(1) : '–'}</b><small>accuracy</small><span class="rp-rating">${s.rating ? `plays like ≈${s.rating}` : ''}</span></div>`;
    const rows = REPORT_CLASSES.map((k) => {
      const w = W.counts[k], b = B.counts[k];
      return `<button class="rp-row ${w + b ? '' : 'zero'}" data-jump="${k}" style="--c:${CLASSES[k].color}"><span class="n ${w ? '' : 'z'}">${w}</span><span class="lab"><i class="mb" style="--c:${CLASSES[k].color}">${CLASSES[k].glyph}</i>${CLASSES[k].label}</span><span class="n ${b ? '' : 'z'}">${b}</span></button>`;
    }).join('');
    const phCell = (s, name) => {
      const p = s.phases[name];
      if (!p) return '<span class="ph-v none">—</span>';
      const [, label, color] = grade(p.accuracy);
      return `<span class="ph-v" style="--c:${color}" title="${p.accuracy.toFixed(0)}% accuracy"><b>${label}</b><small>${p.accuracy.toFixed(0)}%</small></span>`;
    };
    const phases = ['opening', 'middlegame', 'endgame'].map((n) => `<div class="ph-row">${phCell(W, n)}<span class="ph-n">${n[0].toUpperCase() + n.slice(1)}</span>${phCell(B, n)}</div>`).join('');
    return `<div class="panel report">
      <div class="rp-accs">${accCell(W, 'w')}${accCell(B, 'b')}</div>
      <div class="rp-table">${rows}</div>
      <div class="rp-phases"><div class="kicker">Phase grades</div>${phases}</div>
    </div>`;
  }

  function gameCard() {
    const h = review.headers;
    const tc = h.TimeControl ? (h.TimeControl.includes('/') ? 'Daily' : (() => { const [b, i] = h.TimeControl.split('+'); return `${Math.round(+b / 60) || (+b / 60).toFixed(1)}+${i || 0}`; })()) : '';
    const date = (h.UTCDate || h.Date || '').replace(/\./g, '-');
    const res = h.Result || '*';
    const meW = ctx.isMine(h.White), meB = ctx.isMine(h.Black);
    const outcome = res === '1/2-1/2' ? 'draw' : (res === '1-0' && meW) || (res === '0-1' && meB) ? 'win' : (meW || meB) && res !== '*' ? 'loss' : '';
    const sideOf = (c) => {
      const s = review[c === 'w' ? 'white' : 'black'];
      const nm = c === 'w' ? h.White : h.Black;
      return `<div class="gc-player"><i class="pdot ${c}"></i><span>${esc(nm || (c === 'w' ? 'White' : 'Black'))}</span><span class="elo">${esc((c === 'w' ? h.WhiteElo : h.BlackElo) || '')}</span><span class="gc-acc">${s.accuracy != null ? s.accuracy.toFixed(1) + '%' : ''}</span></div>`;
    };
    return `<div class="panel gamecard">
      <div class="gc-top"><span class="gc-tc">${esc(tc)}${tc ? ' · ' : ''}${esc(h.Event && !/Live Chess/i.test(h.Event) ? h.Event : 'Rated')}</span><span class="gc-date">${esc(date)}</span></div>
      ${sideOf('w')}${sideOf('b')}
      <div class="gc-res ${outcome}">${esc(res)} <small>${esc(h.Termination || '')}</small></div>
      <div class="gc-open">${esc(review.opening?.name || h.Opening || '')}</div>
      <div class="gc-depth">Stockfish 19 · depth ${game.depth}</div>
    </div>`;
  }

  // ---------------- render ----------------
  function render(target) {
    if (target) el = target;
    if (!el) return;
    const pr = A.practice;
    const learnN = practiceTargets().length;
    el.innerHTML = `
      <div class="ana">
        <aside class="ana-side">
          ${gameCard()}
          ${reportHTML()}
          <div class="panel side-acts">
            ${myColor ? `<button class="btn primary block" id="learn" ${learnN ? '' : 'disabled'}>${pr ? 'Restart practice' : `Learn from your mistakes${learnN ? ` · ${learnN}` : ''}`}</button>` : ''}
            ${review.keyMoments.length ? `<div class="km"><button class="btn small" data-key="-1">◀ Key moment</button><button class="btn small" data-key="1">Key moment ▶</button></div>` : ''}
            ${ctx.canNarrate() ? `<button class="btn small ghost block" id="narrate" aria-pressed="${ctx.isNarrating()}">${ctx.isNarrating() ? '🗣 Narration on' : '🗣 Narrate the review'} <kbd>N</kbd></button>` : ''}
            <button class="btn small ghost block" id="back">← Back to games</button>
          </div>

        </aside>
        <section class="ana-main">
          ${playerStrip(A.flipped ? 'w' : 'b')}
          <div class="board-row">
            ${gaugeHTML()}
            <div id="boardWrap" class="board-wrap">${boardHTML_()}</div>
          </div>
          ${playerStrip(A.flipped ? 'b' : 'w')}
        </section>
        <section class="panel under">${underHTML()}</section>
        <aside class="ana-tools panel">
          ${pr ? practiceHTML() : `<div class="ceval" id="ceval">${cevalHead()}</div>${menuHTML()}<div class="pvs" id="pvs">${pvsHTML()}</div>`}
          <div id="comment" class="comment">${pr ? '' : commentHTML()}</div>
          <div class="tview" id="tview">${tviewHTML()}</div>
          <div class="ana-controls">
            <button data-nav="first" title="First move (↑)" aria-label="First move">⏮</button>
            <button data-nav="prev" title="Previous (←)" aria-label="Previous move">◀</button>
            <button data-nav="next" title="Next (→)" aria-label="Next move">▶</button>
            <button data-nav="last" title="Last move (↓)" aria-label="Last move">⏭</button>
            <button data-nav="flip" title="Flip board (F)" aria-label="Flip board">⇅</button>
            <button data-nav="best" title="Play the best move (Space)" aria-label="Play best move" ${pr ? 'disabled' : ''}>★</button>
          </div>
        </aside>
      </div>`;
    wire();
    animate();
    const curEl = el.querySelector('#tview .cur');
    if (curEl) { const box = el.querySelector('#tview'); box.scrollTop = curEl.offsetTop - box.clientHeight / 2; }
  }

  function wire() {
    wireBoard();
    const on = (sel, fn) => el.querySelector(sel)?.addEventListener('click', fn);
    el.querySelectorAll('[data-nav]').forEach((b) => (b.onclick = () => {
      const a = b.dataset.nav;
      if (a === 'flip') { A.flipped = !A.flipped; render(); return; }
      if (a === 'best') { playBest(); return; }
      if (A.practice) { const i = A.practice.i; A.practice = null; A.node = main[i]; }
      ({ first, prev: prevN, next, last })[a]();
    }));
    el.querySelectorAll('[data-id]').forEach((s) => (s.onclick = () => { if (A.practice) A.practice = null; goto(byId.get(s.dataset.id)); }));
    el.querySelectorAll('[data-key]').forEach((b) => (b.onclick = () => jumpKey(+b.dataset.key)));
    el.querySelectorAll('[data-jump]').forEach((r) => (r.onclick = () => {
      const k = r.dataset.jump, col = r.dataset.color;
      const cands = review.plies.filter((p) => p.cls === k && (!col || p.color === col));
      if (!cands.length) return;
      const curI = mainAnchor(A.node).idx;
      const p = cands.find((x) => x.i + 1 > curI) || cands[0];
      A.practice = null; gotoMain(p.i + 1);
    }));
    wireUnder();
    wireCeval();
    on('#learn', () => nextMistake(-1));
    on('#back', ctx.onBack);
    on('#narrate', () => { ctx.toggleNarrate(); render(); if (ctx.isNarrating()) narrate_(); });
    // the comment box is repainted by the live engine, so delegate its clicks
    const cm = el.querySelector('#comment');
    if (cm) cm.onclick = (e) => {
      const id = e.target.closest('button')?.id;
      if (id === 'retry') startPractice(A.node.idx - 1);
      else if (id === 'backMain') goto(mainAnchor(A.node));
      else if (id === 'delVar') {
        let n = A.node;
        while (n.parent && !isMain(n.parent) && n.parent.children.length === 1 && n.parent.mine) n = n.parent;
        const par = n.parent; par.children = par.children.filter((k) => k !== n);
        goto(par, { sound: false });
      }
    };
    on('#nextMistake', () => nextMistake(A.practice.i));
    on('#exitPrac', exitPractice);
    on('#showAns', () => { A.practice.showAnswer = !A.practice.showAnswer; render(); });
  }
  function wireCeval() {
    const t = el.querySelector('#cevalToggle');
    if (t) t.onchange = () => toggleCeval();
    el.querySelector('#gear')?.addEventListener('click', () => { A.menu = !A.menu; render(); });
    el.querySelectorAll('[data-mpv]').forEach((b) => (b.onclick = () => { A.multipv = +b.dataset.mpv; LS.set('pm-multipv', A.multipv); render(); startLive(); }));
    el.querySelector('#arrowsToggle')?.addEventListener('change', (e) => { A.showArrows = e.target.checked; LS.set('pm-showbest', A.showArrows); paintArrows(); });
    el.querySelectorAll('[data-theme]').forEach((b) => (b.onclick = () => { ctx.setTheme(b.dataset.theme); render(); }));
    const pvs = el.querySelector('#pvs');
    if (pvs) {
      pvs.onmouseover = (e) => { const l = e.target.closest('[data-line]'); const i = l ? +l.dataset.line : null; if (i !== A.hoverLine) { A.hoverLine = i; paintArrows(); } };
      pvs.onmouseleave = () => { A.hoverLine = null; paintArrows(); };
      pvs.onclick = (e) => {
        const m = e.target.closest('.pvm');
        const line = liveLines()[m ? +m.dataset.pv : +(e.target.closest('[data-line]')?.dataset.line ?? -1)];
        if (!line) return;
        playUci(A.node, line.pv.slice(0, m ? +m.dataset.k + 1 : 1));
      };
    }
  }
  function wireUnder() {
    el.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { A.tab = b.dataset.tab; LS.set('pm-anatab', A.tab); el.querySelector('.under').innerHTML = underHTML(); wireUnder(); }));
    el.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = async () => {
      const box = el.querySelector(`#${b.dataset.copy}`);
      try { await navigator.clipboard.writeText(box.value); b.textContent = 'Copied ✓'; } catch { box.select(); }
    }));
    el.querySelector('#fenBox')?.addEventListener('focus', (e) => e.target.select());
    el.querySelectorAll('.under [data-jump]').forEach((r) => (r.onclick = () => {
      const k = r.dataset.jump, col = r.dataset.color;
      const cands = review.plies.filter((p) => p.cls === k && (!col || p.color === col));
      if (!cands.length) return;
      const curI = mainAnchor(A.node).idx;
      const p = cands.find((x) => x.i + 1 > curI) || cands[0];
      A.practice = null; gotoMain(p.i + 1);
    }));
    const chart = el.querySelector('#chart');
    const tip = el.querySelector('#ctip');
    if (!chart || !tip) return;
    const n = review.plies.length;
    const times = A.tab === 'times' ? moveTimes() : null;
    const plyAt = (e) => {
      const r = chart.getBoundingClientRect();
      const f = (e.clientX - r.left) / r.width;
      return times ? Math.max(1, Math.min(n, Math.floor(f * n) + 1)) : Math.max(0, Math.min(n, Math.round(f * n)));
    };
    chart.onclick = (e) => { A.practice = null; gotoMain(plyAt(e)); };
    chart.onmousemove = (e) => {
      const i = plyAt(e);
      const r = chart.getBoundingClientRect();
      if (i === 0) { tip.style.opacity = 0; return; }
      const p = review.plies[i - 1];
      const extra = times ? (times[i - 1] != null ? `${times[i - 1] < 10 ? times[i - 1].toFixed(1) : Math.round(times[i - 1])}s` : '') : fmtScore(p.evalAfter);
      tip.innerHTML = `${badge(p.cls)} ${Math.floor(p.i / 2) + 1}${p.color === 'w' ? '.' : '…'} ${esc(p.san)} <b>${extra}</b>`;
      tip.style.left = `${Math.min(r.width - 130, Math.max(0, e.clientX - r.left - 60))}px`;
      tip.style.opacity = 1;
    };
    chart.onmouseleave = () => { tip.style.opacity = 0; };
  }

  function toggleCeval() {
    A.ceval = !A.ceval; LS.set('pm-ceval', A.ceval);
    if (!A.ceval) stopLive();
    render();
    if (A.ceval) startLive();
  }
  function playBest() {
    if (A.practice) return;
    const l = liveLines()[0];
    if (l?.pv?.[0]) playUci(A.node, [l.pv[0]]);
  }
  function jumpKey(dir) {
    A.practice = null;
    const km = review.keyMoments.map((i) => i + 1);
    const curI = mainAnchor(A.node).idx;
    const t = dir > 0 ? km.find((k) => k > curI) : [...km].reverse().find((k) => k < curI);
    if (t != null) gotoMain(t);
  }

  function key(e) {
    const k = e.key;
    const leavePractice = () => { if (A.practice) { const i = A.practice.i; A.practice = null; A.node = main[i]; } };
    const map = {
      ArrowLeft: () => { leavePractice(); prevN(); },
      ArrowRight: () => { leavePractice(); next(); },
      ArrowUp: () => { leavePractice(); first(); }, Home: () => { leavePractice(); first(); },
      ArrowDown: () => { leavePractice(); last(); }, End: () => { leavePractice(); last(); },
      f: () => { A.flipped = !A.flipped; render(); },
      l: () => toggleCeval(),
      ' ': () => playBest(),
      x: () => { if (A.shapes.length) { A.shapes = []; paintArrows(); } },
      Escape: () => { if (A.practice) exitPractice(); else if (A.menu) { A.menu = false; render(); } },
    };
    if (!map[k]) return false;
    e.preventDefault();
    map[k]();
    return true;
  }

  return {
    A, main, byId, render, key,
    start() { startLive(); },
    pause() { stopLive(); },
    goto: (id) => goto(byId.get(id)),
    gotoMain, startPractice, nextMistake, tryMove,
  };
}
