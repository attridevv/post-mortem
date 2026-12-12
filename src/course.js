// Opening course: learn lines, drill them with spaced repetition, and check real games against the repertoire.
import { Chess } from '../vendor/chess.js';
import { COURSES } from './course-data.js';
import { boardHTML } from './board.js';
import { soundFor, isNarrating, toggleNarrate, canNarrate, speakText, stopSpeaking } from './sound.js';
import { side as gameSide, quickParse } from './games.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KEY = 'pm-course';
const BOXES = [0, 1, 3, 7, 14, 30, 60]; // days until next review per Leitner box
const DAY = 864e5;
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const save = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* ignore */ } };
const posKey = (fen) => fen.split(' ').slice(0, 4).join(' ');

// ---------- course index ----------
const LINES = new Map();
for (const c of COURSES) for (const ch of c.chapters) for (const l of ch.lines) LINES.set(l.id, { ...l, course: c, chapter: ch });

// position -> student's move, per course
const TREES = new Map();
function tree(course) {
  if (TREES.has(course.id)) return TREES.get(course.id);
  const t = new Map();
  for (const ch of course.chapters) for (const l of ch.lines) {
    const c = new Chess();
    for (const [san] of l.moves) {
      const k = posKey(c.fen());
      if (c.turn() === course.side && !t.has(k)) t.set(k, { san, line: l.id, moveNo: Math.floor(c.history().length / 2) + 1 });
      if (c.turn() !== course.side && !t.has(`o|${k}|${san}`)) t.set(`o|${k}|${san}`, true);
      c.move(san);
    }
  }
  TREES.set(course.id, t);
  return t;
}

function status(id, prog = load()) {
  const p = prog[id];
  if (!p) return 'new';
  if (p.box >= 4) return 'mastered';
  return Date.now() >= p.due ? 'due' : 'learning';
}
function dueLines(course) {
  const prog = load();
  const ids = [];
  for (const ch of course.chapters) for (const l of ch.lines) if (prog[l.id] && Date.now() >= prog[l.id].due) ids.push(l.id);
  return ids;
}
function courseProgress(course) {
  const prog = load();
  let total = 0, learned = 0, mastered = 0;
  for (const ch of course.chapters) for (const l of ch.lines) { total++; if (prog[l.id]) learned++; if (prog[l.id]?.box >= 4) mastered++; }
  return { total, learned, mastered };
}
function grade(id, mistakes) {
  const prog = load();
  const p = prog[id] || { box: 0, reps: 0 };
  p.box = mistakes === 0 ? Math.min(BOXES.length - 1, p.box + 1) : mistakes <= 1 ? Math.max(1, p.box) : 1;
  p.reps++; p.last = Date.now(); p.due = Date.now() + BOXES[p.box] * DAY;
  prog[id] = p; save(prog);
  return p;
}

// ---------- repertoire check against real games ----------
export function repertoireCheck(course, games) {
  const t = tree(course);
  const res = { eligible: 0, adopted: 0, instead: new Map(), followed: 0, depth: [], deviations: new Map(), scoreFollow: { n: 0, s: 0 }, scoreDev: { n: 0, s: 0 }, scoreAdopt: { n: 0, s: 0 }, scoreOther: { n: 0, s: 0 } };
  for (const g of games) {
    const s = gameSide(g);
    if (s.color !== course.side) continue;
    const { sans } = quickParse(g.pgn);
    const c = new Chess();
    let firstChoice = null, dev = null, depth = 0, decisions = 0;
    for (let i = 0; i < Math.min(sans.length, 40); i++) {
      const k = posKey(c.fen());
      if (c.turn() === course.side) {
        const exp = t.get(k);
        if (!exp) break; // opponent took the game out of the course
        decisions++;
        if (sans[i] !== exp.san) {
          if (decisions === 1) firstChoice = { played: sans[i], expected: exp.san, history: c.history().slice() };
          else dev = { k, played: sans[i], expected: exp.san, moveNo: Math.floor(i / 2) + 1, line: exp.line, history: c.history().slice() };
          break;
        }
        depth = Math.floor(i / 2) + 1;
      }
      try { c.move(sans[i]); } catch { break; }
    }
    if (!decisions) continue;
    res.eligible++;
    const pts = s.outcome === 'win' ? 1 : s.outcome === 'draw' ? 0.5 : 0;
    if (firstChoice) {
      const key = `${histText(firstChoice.history)}|${firstChoice.played}`;
      const d = res.instead.get(key) || { ...firstChoice, n: 0, s: 0 };
      d.n++; d.s += pts; res.instead.set(key, d);
      res.scoreOther.n++; res.scoreOther.s += pts;
      continue;
    }
    res.adopted++; res.scoreAdopt.n++; res.scoreAdopt.s += pts;
    res.depth.push(depth);
    if (dev) {
      const key = `${dev.k}|${dev.played}`;
      const d = res.deviations.get(key) || { ...dev, n: 0, s: 0 };
      d.n++; d.s += pts; res.deviations.set(key, d);
      res.scoreDev.n++; res.scoreDev.s += pts;
    } else { res.followed++; res.scoreFollow.n++; res.scoreFollow.s += pts; }
  }
  res.avgDepth = res.depth.length ? res.depth.reduce((a, b) => a + b, 0) / res.depth.length : 0;
  res.devList = [...res.deviations.values()].sort((a, b) => b.n - a.n);
  res.insteadList = [...res.instead.values()].sort((a, b) => b.n - a.n);
  return res;
}
const histText = (h) => h.map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}.${m}` : m)).join(' ');

// ---------- view state ----------
const V = { line: null, mode: 'learn', idx: 0, chess: null, selected: null, mistakes: 0, wrongHere: 0, done: false, queue: [], flash: null, timer: null };
let ctx = null;
let root = null;

function params() {
  const q = location.hash.split('?')[1] || '';
  return Object.fromEntries(new URLSearchParams(q));
}

export function renderCourse(el, context) {
  root = el; ctx = context;
  const p = params();
  if (p.l && LINES.has(p.l)) return renderTrainer(p.l, p.mode || 'learn');
  if (p.c) { const c = COURSES.find((x) => x.id === p.c); if (c) return renderCoursePage(c); }
  return renderIndex();
}
const rerender = () => renderCourse(root, ctx);

function renderIndex() {
  clearTimeout(V.timer); stopSpeaking();
  const cards = COURSES.map((c) => {
    const pr = courseProgress(c), due = dueLines(c).length;
    const rc = repertoireCheck(c, ctx.games);
    const pct = pr.total ? (pr.learned / pr.total) * 100 : 0;
    return `<a class="course-card card" href="#/course?c=${c.id}">
      <div class="cc-top"><span class="cc-side ${c.side}">${c.side === 'w' ? 'White' : 'Black'}</span>${due ? `<span class="due-pill">${due} due</span>` : ''}</div>
      <h3>${esc(c.name)}</h3>
      <p>${esc(c.tagline)}</p>
      <div class="cc-prog"><span class="pb"><i style="width:${pct}%"></i></span><small>${pr.learned}/${pr.total} lines · ${pr.mastered} mastered</small></div>
      ${rc.eligible ? `<div class="cc-rc">${rc.adopted ? `You played it in <b>${rc.adopted}</b> of ${rc.eligible} games · ~${rc.avgDepth.toFixed(1)} moves deep` : `Not in your games yet — you usually play <b>${esc(rc.insteadList[0]?.played)}</b> here (${rc.insteadList[0]?.n}×)`}</div>` : ''}
    </a>`;
  }).join('');
  const totalDue = COURSES.reduce((t, c) => t + dueLines(c).length, 0);
  root.innerHTML = `<div class="ins-head"><div class="eyebrow">Your repertoire</div><h1>Opening course</h1>
    <p>Mainline theory for the English as White, and the Sicilian and Dutch as Black. Learn a line, then drill it from memory — lines come back for review on a spaced schedule until they stick.</p></div>
    ${totalDue ? `<div class="card due-banner"><b>${totalDue} line${totalDue === 1 ? '' : 's'} due for review</b><button class="btn primary small" id="reviewAll">Start review</button></div>` : ''}
    <div class="course-grid">${cards}</div>`;
  root.querySelector('#reviewAll')?.addEventListener('click', () => {
    V.queue = COURSES.flatMap((c) => dueLines(c));
    const first = V.queue.shift();
    if (first) ctx.navigate(`#/course?l=${first}&mode=drill`);
  });
}

function renderCoursePage(c) {
  clearTimeout(V.timer); stopSpeaking();
  const prog = load();
  const due = dueLines(c);
  const rc = repertoireCheck(c, ctx.games);
  const chapters = c.chapters.map((ch) => `<div class="card chapter">
    <h3>${esc(ch.name)}</h3><p class="muted">${esc(ch.summary || '')}</p>
    <div class="lines-list">${ch.lines.map((l) => {
      const st = status(l.id, prog);
      const n = Math.ceil(l.moves.length / 2);
      return `<div class="line-row st-${st}">
        <span class="dot" title="${st}"></span>
        <div class="ln"><b>${esc(l.name)}</b><small>${n} moves · ${st === 'new' ? 'not started' : st === 'mastered' ? 'mastered' : st === 'due' ? 'due now' : `next review ${new Date(prog[l.id].due).toLocaleDateString('en', { day: 'numeric', month: 'short' })}`}</small></div>
        <a class="btn small" href="#/course?l=${l.id}&mode=learn">Learn</a>
        <a class="btn small ${st === 'due' ? 'primary' : ''}" href="#/course?l=${l.id}&mode=drill">Drill</a>
      </div>`;
    }).join('')}</div></div>`).join('');

  const fmtScore = (o) => (o.n ? `${Math.round((o.s / o.n) * 100)}%` : '—');
  const devs = rc.devList.slice(0, 6).map((d) => `<div class="dev">
      <div><span class="muted">After</span> <span class="mono">${esc(histText(d.history) || 'the start')}</span></div>
      <div>you played <b class="bad">${esc(d.played)}</b> instead of <b class="good">${esc(d.expected)}</b> <span class="muted">· ${d.n} game${d.n === 1 ? '' : 's'} · scored ${fmtScore(d)}</span></div>
      <a class="tlink" href="#/course?l=${d.line}&mode=drill">Drill this line →</a>
    </div>`).join('');

  root.innerHTML = `<div class="crumbs"><a href="#/course">← All courses</a></div>
    <div class="ins-head"><div class="eyebrow">${c.side === 'w' ? 'As White' : 'As Black'} · ${courseProgress(c).learned}/${courseProgress(c).total} lines started</div><h1>${esc(c.name)}</h1><p>${esc(c.overview)}</p></div>
    <div class="course-actions">
      ${due.length ? `<button class="btn primary" id="drillDue">Review ${due.length} due line${due.length === 1 ? '' : 's'}</button>` : ''}
      <button class="btn" id="drillNew">Learn the next new line</button>
    </div>
    <section class="ins-sec"><div class="sec-head"><h2>Your games vs this repertoire</h2><p>Every one of your ${c.side === 'w' ? 'White' : 'Black'} games where this course has an answer, checked move by move.</p></div>
      <div class="stats-row">
        <div class="stat"><b>${rc.adopted}<small> / ${rc.eligible}</small></b><span>games where you played it</span></div>
        <div class="stat"><b>${rc.adopted ? rc.avgDepth.toFixed(1) : '—'}</b><span>moves you stay in book</span></div>
        <div class="stat"><b>${fmtScore(rc.scoreAdopt)}</b><span>score with this repertoire</span></div>
        <div class="stat"><b>${fmtScore(rc.scoreOther)}</b><span>score with what you play instead</span></div>
      </div>
      ${rc.insteadList.length ? `<div class="card"><div class="kicker">What you play instead</div>${rc.insteadList.slice(0, 5).map((d) => `<div class="dev">
        <div><span class="muted">${d.history.length ? `After <span class="mono">${esc(histText(d.history))}</span>` : 'On move 1'}</span> you play <b class="bad">${esc(d.played)}</b> — the course plays <b class="good">${esc(d.expected)}</b> <span class="muted">· ${d.n} game${d.n === 1 ? '' : 's'} · you scored ${fmtScore(d)}</span></div></div>`).join('')}</div>` : ''}
      ${devs ? `<div class="card"><div class="kicker">Where you leave the theory</div>${devs}</div>` : rc.adopted ? '<div class="card muted">You haven\u2019t left the course lines in any game yet. 👌</div>' : ''}
    </section>
    <section class="ins-sec"><div class="sec-head"><h2>Chapters</h2></div><div class="chapters">${chapters}</div></section>`;

  root.querySelector('#drillDue')?.addEventListener('click', () => { V.queue = due.slice(1); ctx.navigate(`#/course?l=${due[0]}&mode=drill`); });
  root.querySelector('#drillNew').onclick = () => {
    const next = c.chapters.flatMap((ch) => ch.lines).find((l) => !prog[l.id]) || c.chapters[0].lines[0];
    ctx.navigate(`#/course?l=${next.id}&mode=learn`);
  };
}

// ---------- trainer ----------
function setupLine(id, mode) {
  clearTimeout(V.timer);
  V.line = LINES.get(id); V.mode = mode; V.idx = 0; V.chess = new Chess(); V.selected = null;
  V.mistakes = 0; V.wrongHere = 0; V.done = false; V.flash = null; V.hint = false;
}

function renderTrainer(id, mode) {
  if (!V.line || V.line.id !== id || V.mode !== mode) { setupLine(id, mode); if (mode === 'drill') autoOpponent(); else narrate(); }
  const L = V.line, C = L.course, flipped = C.side === 'b';
  const c = V.chess;
  const last = c.history({ verbose: true }).slice(-1)[0];
  const studentTurn = c.turn() === C.side;
  const targets = V.selected && V.mode === 'drill' && !V.done ? c.moves({ square: V.selected, verbose: true }) : [];
  const arrows = [];
  if (V.mode === 'drill' && V.hint && !V.done && studentTurn) {
    const exp = new Chess(c.fen()).move(L.moves[V.idx][0]);
    arrows.push({ from: exp.from, to: exp.to, color: '#3cc7b4', cls: 'live', w: 0.19 });
  }
  if (V.mode === 'learn' && V.idx < L.moves.length) {
    const nxt = new Chess(c.fen()).move(L.moves[V.idx][0]);
    arrows.push({ from: nxt.from, to: nxt.to, color: c.turn() === C.side ? '#3cc7b4' : '#8b74e8', cls: 'live', w: 0.17, op: 0.75 });
  }
  const comment = V.idx > 0 ? L.moves[V.idx - 1][1] : null;
  const nextComment = V.mode === 'learn' && V.idx < L.moves.length ? null : null;
  void nextComment;

  const moveList = [];
  for (let i = 0; i < L.moves.length; i += 2) {
    const cell = (k) => {
      if (k >= L.moves.length) return '<span></span>';
      const hidden = V.mode === 'drill' && k >= V.idx && !V.done;
      return `<button class="mv ${k === V.idx - 1 ? 'cur' : ''} ${hidden ? 'hidden' : ''}" data-k="${k + 1}" ${V.mode === 'drill' ? 'disabled' : ''}>${hidden ? '···' : esc(L.moves[k][0])}</button>`;
    };
    moveList.push(`<div class="mrow"><span class="no">${i / 2 + 1}</span>${cell(i)}${cell(i + 1)}</div>`);
  }

  let panel;
  if (V.mode === 'learn') {
    panel = `<div class="card coach">
      <div class="kicker">Learn · ${esc(L.chapter.name)}</div>
      <h3>${esc(L.name)}</h3>
      <div class="comment">${V.idx === 0 ? `<p>${esc(C.overview)}</p><p class="muted">Step through with → or the buttons. Teal arrow = your move, purple = theirs.</p>` : comment ? `<p><b>${esc(L.moves[V.idx - 1][0])}</b> — ${esc(comment)}</p>` : `<p><b>${esc(L.moves[V.idx - 1][0])}</b></p>`}</div>
      ${V.idx >= L.moves.length ? `<div class="whybox"><span class="tag-best">PLAN</span>${esc(L.plan)}</div><button class="btn primary" id="toDrill">Now drill it from memory →</button>` : ''}
    </div>`;
  } else {
    const msg = V.done
      ? `<div class="prac ${V.mistakes ? 'ask' : 'ok'}"><b>Line complete.</b> ${V.mistakes ? `${V.mistakes} mistake${V.mistakes === 1 ? '' : 's'} — it’ll come back sooner.` : 'Perfect — see you in a few days.'} Next review: ${new Date(load()[L.id].due).toLocaleDateString('en', { weekday: 'short', day: 'numeric', month: 'short' })}.</div>
         <div class="whybox"><span class="tag-best">PLAN</span>${esc(L.plan)}</div>`
      : V.flash === 'wrong' ? `<div class="prac no">Not the repertoire move. ${V.hint ? 'Follow the teal arrow.' : 'Try again.'}</div>`
        : studentTurn ? `<div class="prac ask">Your move${V.idx > 0 ? ` after <b>${esc(L.moves[V.idx - 1][0])}</b>` : ''}. Play the repertoire move.</div>`
          : '<div class="prac ask">Opponent is moving…</div>';
    panel = `<div class="card coach">
      <div class="kicker">Drill · ${esc(L.chapter.name)}</div>
      <h3>${esc(L.name)}</h3>
      ${msg}
      ${V.flash === 'ok' && comment && !V.done ? `<div class="comment"><p><b>${esc(L.moves[V.idx - 1][0])}</b> — ${esc(comment)}</p></div>` : ''}
      <div class="acts">
        ${V.done ? `${V.queue.length ? `<button class="btn primary small" id="nextQueued">Next due line (${V.queue.length}) →</button>` : ''}<button class="btn small" id="again">Drill again</button><a class="btn small" href="#/course?c=${C.id}">Back to course</a>`
          : `<button class="btn small" id="hint">${V.hint ? 'Hint shown' : 'Hint'}</button><a class="btn small" href="#/course?l=${L.id}&mode=learn">Switch to Learn</a>`}
      </div>
    </div>`;
  }

  root.innerHTML = `<div class="crumbs"><a href="#/course">Courses</a> / <a href="#/course?c=${C.id}">${esc(C.name)}</a></div>
    <div class="review trainer">
      <div class="board-col">
        <div class="player"><span class="name"><span class="dot ${flipped ? 'w' : 'b'}"></span>Opponent</span><span class="clock">${Math.min(V.idx, L.moves.length)}/${L.moves.length}</span></div>
        <div class="evalbar" style="visibility:hidden"></div>
        ${boardHTML(c, { flipped, last, arrows, selected: V.selected, targets })}
        <div class="player"><span class="name"><span class="dot ${flipped ? 'b' : 'w'}"></span>You · ${C.side === 'w' ? 'White' : 'Black'}</span>${V.mode === 'drill' ? `<span class="clock">${V.mistakes} ✕</span>` : ''}</div>
        <div class="controls">
          ${V.mode === 'learn' ? '<button data-step="start">⏮</button><button data-step="prev">◀</button><button data-step="next" class="main">▶</button><button data-step="end">⏭</button>' : '<button data-step="restart" title="Restart line">↺</button>'}
          ${canNarrate() ? `<button id="cnarr" class="${isNarrating() ? 'on' : ''}" title="Narrate comments">🗣</button>` : ''}
        </div>
      </div>
      <aside class="side">
        ${panel}
        <div class="card"><div class="kicker">Moves</div><div class="moves">${moveList.join('')}</div></div>
      </aside>
    </div>`;
  wireTrainer();
}

function step(to) {
  const L = V.line;
  to = Math.max(0, Math.min(L.moves.length, to));
  const fwd = to === V.idx + 1;
  V.chess = new Chess();
  for (let i = 0; i < to; i++) V.chess.move(L.moves[i][0]);
  const lastMv = V.chess.history({ verbose: true }).slice(-1)[0];
  V.idx = to;
  if (lastMv && to) ctx.play(fwd ? soundFor(lastMv) : 'move');
  rerender();
  if (fwd || to === 0) narrate();
}

function narrate() {
  if (!isNarrating() || !V.line) return;
  const L = V.line;
  let text;
  if (V.idx === 0) text = `${L.name}. ${L.course.side === 'w' ? 'You have the white pieces.' : 'You have the black pieces.'}`;
  else {
    const [san, cmt] = L.moves[V.idx - 1];
    text = `${san}. ${cmt || ''}`;
    if (V.idx === L.moves.length && V.mode === 'learn') text += ` The plan: ${L.plan}`;
  }
  setTimeout(() => ctx.say(speakText(text)), 200);
}

function autoOpponent() {
  const L = V.line, C = L.course;
  clearTimeout(V.timer);
  if (V.done) return;
  if (V.idx >= L.moves.length) return finishDrill();
  if (V.chess.turn() !== C.side) {
    V.timer = setTimeout(() => {
      const mv = V.chess.move(L.moves[V.idx][0]);
      V.idx++; V.flash = null; V.hint = false; V.wrongHere = 0;
      ctx.play(soundFor(mv));
      if (V.idx >= L.moves.length) return finishDrill();
      rerender();
    }, V.idx === 0 ? 350 : 520);
  }
}

function finishDrill() {
  V.done = true;
  grade(V.line.id, V.mistakes);
  ctx.play(V.mistakes ? 'end' : 'correct');
  rerender();
  if (isNarrating()) ctx.say(speakText(`Line complete${V.mistakes ? ` with ${V.mistakes} mistakes` : ', perfect'}. The plan: ${V.line.plan}`));
}

function tryMove(from, to) {
  const L = V.line;
  const expected = new Chess(V.chess.fen()).move(L.moves[V.idx][0]);
  const test = new Chess(V.chess.fen());
  let mv;
  try { mv = test.move({ from, to, promotion: 'q' }); } catch { V.selected = null; rerender(); return; }
  V.selected = null;
  if (mv.san === expected.san) {
    V.chess.move(mv.san); V.idx++; V.flash = 'ok'; V.hint = false; V.wrongHere = 0;
    ctx.play(soundFor(mv));
    rerender();
    const cmt = L.moves[V.idx - 1][1];
    if (cmt && isNarrating()) setTimeout(() => ctx.say(speakText(cmt)), 200);
    autoOpponent();
  } else {
    V.mistakes += V.wrongHere === 0 ? 1 : 0; V.wrongHere++; V.flash = 'wrong';
    if (V.wrongHere >= 2) V.hint = true;
    ctx.play('wrong');
    rerender();
    const b = root.querySelector('.board-col .board'); b?.classList.add('shake'); setTimeout(() => b?.classList.remove('shake'), 400);
  }
}

function wireTrainer() {
  const L = V.line;
  root.querySelectorAll('[data-step]').forEach((b) => (b.onclick = () => {
    const a = b.dataset.step;
    if (a === 'restart') { setupLine(L.id, 'drill'); rerender(); autoOpponent(); return; }
    step(a === 'start' ? 0 : a === 'end' ? L.moves.length : a === 'prev' ? V.idx - 1 : V.idx + 1);
  }));
  root.querySelectorAll('.mv[data-k]').forEach((b) => (b.onclick = () => V.mode === 'learn' && step(+b.dataset.k)));
  root.querySelector('#toDrill')?.addEventListener('click', () => ctx.navigate(`#/course?l=${L.id}&mode=drill`));
  root.querySelector('#again')?.addEventListener('click', () => { setupLine(L.id, 'drill'); rerender(); autoOpponent(); });
  root.querySelector('#nextQueued')?.addEventListener('click', () => { const n = V.queue.shift(); ctx.navigate(`#/course?l=${n}&mode=drill`); });
  root.querySelector('#hint')?.addEventListener('click', () => { if (!V.hint) { V.hint = true; V.mistakes += V.wrongHere ? 0 : 1; V.wrongHere++; rerender(); } });
  root.querySelector('#cnarr')?.addEventListener('click', () => { toggleNarrate(); rerender(); });
  const cur = root.querySelector('.mv.cur');
  if (cur) { const box = root.querySelector('.moves'); box.scrollTop = cur.offsetTop - box.clientHeight / 2; }
  if (V.mode !== 'drill' || V.done) return;
  root.querySelectorAll('.board .sq').forEach((el) => (el.onclick = () => {
    if (V.chess.turn() !== L.course.side) return;
    const sq = el.dataset.sq, piece = V.chess.get(sq);
    if (V.selected && V.selected !== sq && V.chess.moves({ square: V.selected, verbose: true }).some((m) => m.to === sq)) { tryMove(V.selected, sq); return; }
    V.selected = piece && piece.color === V.chess.turn() ? (V.selected === sq ? null : sq) : null;
    rerender();
  }));
}

// keyboard for learn mode
document.addEventListener('keydown', (e) => {
  if (!root || !V.line || !location.hash.includes('l=') || V.mode !== 'learn' || e.target.closest('input, textarea')) return;
  if (e.key === 'ArrowRight') { e.preventDefault(); step(V.idx + 1); }
  if (e.key === 'ArrowLeft') { e.preventDefault(); step(V.idx - 1); }
});
