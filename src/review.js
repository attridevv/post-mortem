// Game review core: turns a PGN + engine evaluations into move classifications,
// accuracy, phase breakdowns and coach notes. Engine-agnostic: pass any object
// with analyse(fen, { depth, multipv }) -> Promise<[{ cp, mate, pv: [uci] }]>
// where scores are from WHITE's point of view.

import { Chess } from '../vendor/chess.js';

export const CLASSES = {
  brilliant:  { label: 'Brilliant',  glyph: '!!', color: '#1baca6' },
  great:      { label: 'Great',      glyph: '!',  color: '#5c8bb0' },
  best:       { label: 'Best',       glyph: '★',  color: '#81b64c' },
  excellent:  { label: 'Excellent',  glyph: '✓',  color: '#96bc4b' },
  good:       { label: 'Good',       glyph: '✓',  color: '#95b776' },
  book:       { label: 'Book',       glyph: '≡',  color: '#a88865' },
  forced:     { label: 'Forced',     glyph: '→',  color: '#97928a' },
  inaccuracy: { label: 'Inaccuracy', glyph: '?!', color: '#f0c13a' },
  mistake:    { label: 'Mistake',    glyph: '?',  color: '#f59a3c' },
  miss:       { label: 'Miss',       glyph: '✕',  color: '#ee6b55' },
  blunder:    { label: 'Blunder',    glyph: '??', color: '#e02f22' },
};
export const CLASS_ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'forced', 'inaccuracy', 'mistake', 'miss', 'blunder'];

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PIECE_NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const MATE_CP = 10000;

// ---------- maths ----------
export const toCp = (s) => (s.mate != null ? Math.sign(s.mate || 1) * (MATE_CP - Math.abs(s.mate) * 10) : s.cp);
export const winPct = (s) => {
  if (s.mate != null) return s.mate > 0 ? 100 : s.mate < 0 ? 0 : 50;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * s.cp)) - 1);
};
const moveAccuracy = (loss) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669 + 1));
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const std = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const harmonic = (a) => (a.length ? a.length / a.reduce((s, x) => s + 1 / Math.max(x, 1), 0) : 0);
export const fmtScore = (s) => {
  if (s.mate != null) return s.mate === 0 ? '#' : `${s.mate > 0 ? '' : '-'}M${Math.abs(s.mate)}`;
  if (Math.abs(s.cp) >= MATE_CP) return s.cp > 0 ? '1-0' : '0-1';
  const v = s.cp / 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}`;
};
const flip = (s) => ({ cp: s.cp == null ? null : -s.cp, mate: s.mate == null ? null : -s.mate });
const fenKey = (fen) => fen.split(' ').slice(0, 4).join(' ');

// Lichess-style game accuracy: volatility-weighted mean blended with harmonic mean.
function gameAccuracy(wps, plies, color) {
  // wps: white win% for every position (len = plies+1)
  const n = wps.length;
  const win = Math.max(2, Math.min(8, Math.floor(n / 10)));
  const windows = [];
  for (let i = 0; i < n - 1; i++) {
    const start = Math.max(0, Math.min(i - Math.floor(win / 2), n - win));
    windows.push(wps.slice(start, start + win));
  }
  const accs = [], weights = [];
  plies.forEach((p, i) => {
    if (p.color !== color) return;
    accs.push(p.accuracy);
    weights.push(Math.max(0.5, Math.min(12, std(windows[i] || [50]))));
  });
  if (!accs.length) return null;
  const wsum = weights.reduce((a, b) => a + b, 0);
  const weighted = accs.reduce((s, a, i) => s + a * weights[i], 0) / wsum;
  return (weighted + harmonic(accs)) / 2;
}

// Rough "this game was played like a ___-rated player" estimate from avg centipawn loss.
function estimateRating(acpl, accuracy) {
  const fromAcpl = 3100 * Math.exp(-0.0105 * acpl);
  const fromAcc = 250 + 30 * Math.max(0, accuracy - 40) ** 1.12;
  return Math.round(Math.max(100, Math.min(3200, (fromAcpl + fromAcc) / 2)) / 25) * 25;
}

// ---------- board helpers ----------
function nonPawnMaterial(chess) {
  let t = 0;
  for (const row of chess.board()) for (const sq of row) if (sq && sq.type !== 'p' && sq.type !== 'k') t += VALUE[sq.type];
  return t;
}

// Is the piece on `square` (owned by `color`) en prise? Cheap static check.
function hanging(chess, square, color) {
  const piece = chess.get(square);
  if (!piece || piece.color !== color || piece.type === 'k') return false;
  const them = color === 'w' ? 'b' : 'w';
  const attackers = chess.attackers(square, them);
  if (!attackers.length) return false;
  const defenders = chess.attackers(square, color);
  const cheapest = Math.min(...attackers.map((s) => VALUE[chess.get(s).type] || 99));
  return !defenders.length || cheapest < VALUE[piece.type];
}

// Did `move` leave material en prise (a genuine sacrifice)?
function sacrificed(after, move) {
  const captured = move.captured ? VALUE[move.captured] : 0;
  let worst = 0, sq = null;
  for (const row of after.board()) for (const p of row) {
    if (!p || p.color !== move.color || p.type === 'p' || p.type === 'k') continue;
    if (hanging(after, p.square, move.color) && VALUE[p.type] > worst) { worst = VALUE[p.type]; sq = p.square; }
  }
  if (worst - captured >= 2) return { square: sq, value: worst };
  return null;
}

export function uciToSan(fen, uciLine, max = 6) {
  const c = new Chess(fen);
  const out = [];
  for (const u of uciLine.slice(0, max)) {
    try {
      const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      out.push(m.san);
    } catch { break; }
  }
  return out;
}

// ---------- the review ----------
export function parseGame(pgn) {
  const chess = new Chess();
  chess.loadPgn(pgn.trim());
  const headers = chess.getHeaders ? chess.getHeaders() : chess.header();
  const moves = chess.history({ verbose: true });
  const clocks = [...pgn.matchAll(/\[%clk\s+([0-9:.]+)\]/g)].map((m) => m[1]);
  const startFen = moves.length ? moves[0].before : chess.fen();
  return { headers, moves, clocks, startFen, finalFen: chess.fen() };
}

export async function reviewGame(pgn, engine, { depth = 14, book = {}, onProgress, signal } = {}) {
  const game = parseGame(pgn);
  const { moves } = game;
  const fens = [game.startFen, ...moves.map((m) => m.after)];
  const evals = [];

  for (let i = 0; i < fens.length; i++) {
    if (signal?.aborted) throw new DOMException('Review cancelled', 'AbortError');
    const c = new Chess(fens[i]);
    if (c.isCheckmate()) {
      evals.push({ lines: [{ cp: c.turn() === 'w' ? -MATE_CP : MATE_CP, mate: null, pv: [] }], terminal: true });
    } else if (c.isDraw() || c.isStalemate()) {
      evals.push({ lines: [{ cp: 0, mate: null, pv: [] }], terminal: true });
    } else {
      const lines = await engine.analyse(fens[i], { depth, multipv: 2 });
      evals.push({ lines: lines.map((l) => ({ cp: l.cp, mate: l.mate, pv: l.pv.slice(0, 10) })) });
    }
    onProgress?.((i + 1) / fens.length, i);
  }
  return { review: buildReview(game, evals, book), evals };
}

// Separated so it can be re-run from cached evals without the engine.
export function buildReview(game, evals, book = {}) {
  const { moves, clocks, headers } = game;
  const fens = [game.startFen, ...moves.map((m) => m.after)];
  const top = (i) => evals[i].lines[0];
  const wpWhite = (i) => {
    const s = top(i);
    if (s.mate == null && Math.abs(s.cp) >= MATE_CP) return s.cp > 0 ? 100 : 0;
    return winPct(s);
  };
  const wps = fens.map((_, i) => wpWhite(i));

  let inBook = true;
  let opening = null;
  const plies = [];

  moves.forEach((m, i) => {
    const color = m.color;
    const pov = (s) => (color === 'w' ? s : flip(s));
    const povWp = (wp) => (color === 'w' ? wp : 100 - wp);
    const before = new Chess(fens[i]);
    const after = new Chess(fens[i + 1]);
    const bestLine = evals[i].lines[0];
    const second = evals[i].lines[1];
    const uci = m.from + m.to + (m.promotion || '');
    const bestUci = bestLine?.pv?.[0];
    const isBest = bestUci === uci;

    const wpBefore = povWp(wps[i]);
    const wpAfter = povWp(wps[i + 1]);
    const loss = isBest ? 0 : Math.max(0, wpBefore - wpAfter);
    const cpBefore = toCp(pov(top(i)));
    const cpAfter = toCp(pov(top(i + 1)));
    const cpLoss = isBest ? 0 : Math.max(0, Math.min(1000, Math.min(cpBefore, 1500) - Math.min(cpAfter, 1500)));

    const bookHit = book[fenKey(m.after)];
    if (inBook && bookHit && i < 40) {
      if (bookHit[1]) opening = { eco: bookHit[0], name: bookHit[1] };
    } else inBook = false;

    let cls;
    const legal = before.moves().length;
    const prev = plies[i - 1];
    const secondLoss = second ? povWp(winPct(bestLine)) - povWp(winPct(second)) : 0;

    if (inBook && bookHit) cls = 'book';
    else if (legal === 1) cls = 'forced';
    else if (isBest || loss < 0.3) cls = 'best';
    else if (loss < 2) cls = 'excellent';
    else if (loss < 5) cls = 'good';
    else if (loss < 10) cls = 'inaccuracy';
    else if (loss < 20) cls = 'mistake';
    else cls = 'blunder';

    // Miss: opponent just erred and you didn't punish it.
    if (prev && ['mistake', 'blunder', 'miss'].includes(prev.cls) && ['inaccuracy', 'mistake', 'blunder'].includes(cls) && loss >= 7) {
      const stillOk = wpAfter >= 35;
      if (cls !== 'blunder' || stillOk) cls = 'miss';
    }
    // Missed a forced mate entirely
    const bestPov = pov(bestLine || { cp: 0 });
    if (bestPov.mate > 0 && !(pov(top(i + 1)).mate > 0) && wpAfter < 90 && cls !== 'blunder') cls = 'miss';

    // Brilliant: a good sacrifice in a position that isn't already won.
    const sac = (cls === 'best' || cls === 'excellent') ? sacrificed(after, m) : null;
    const recaptureOnly = prev && m.captured && prev.move.to === m.to;
    if (sac && wpAfter >= 50 && wpBefore < 97 && !recaptureOnly) cls = 'brilliant';
    // Great: the only move that keeps the evaluation — and not just grabbing what was left hanging.
    else if (cls === 'best' && second && secondLoss >= 20 && !recaptureOnly && wpBefore < 95 && wpBefore > 5
      && !(prev && ['mistake', 'blunder', 'miss'].includes(prev.cls))
      && !(m.captured && VALUE[m.captured] >= VALUE[m.piece])) cls = 'great';

    const ply = {
      i, color, move: m, san: m.san, uci, cls, loss, cpLoss,
      accuracy: cls === 'book' || cls === 'forced' ? 100 : moveAccuracy(loss),
      evalBefore: top(i), evalAfter: top(i + 1), wpWhite: wps[i + 1],
      best: bestUci ? { uci: bestUci, san: uciToSan(fens[i], [bestUci])[0], score: bestLine } : null,
      bestLine: bestLine ? uciToSan(fens[i], bestLine.pv, 8) : [],
      reply: evals[i + 1].lines?.[0]?.pv ? uciToSan(fens[i + 1], evals[i + 1].lines[0].pv, 6) : [],
      clock: clocks[i] || null, sac,
      phase: null, opening: inBook ? opening : null,
    };
    ply.note = coachNote(ply, before, after);
    plies.push(ply);
  });

  // Phases: opening = book + first 10 moves; endgame = little material left.
  let phase = 'opening';
  plies.forEach((p, i) => {
    const after = new Chess(fens[i + 1]);
    const npm = nonPawnMaterial(after);
    if (phase === 'opening' && p.cls !== 'book' && i >= 20) phase = 'middlegame';
    if (phase !== 'endgame' && npm <= 26 && i > 10) phase = 'endgame';
    p.phase = phase;
  });

  const side = (color) => {
    const mine = plies.filter((p) => p.color === color);
    const counts = Object.fromEntries(CLASS_ORDER.map((k) => [k, 0]));
    mine.forEach((p) => counts[p.cls]++);
    const acc = gameAccuracy(wps, plies, color);
    const acpl = mean(mine.filter((p) => p.cls !== 'book').map((p) => p.cpLoss));
    const phases = {};
    for (const ph of ['opening', 'middlegame', 'endgame']) {
      const ps = mine.filter((p) => p.phase === ph);
      phases[ph] = ps.length ? { accuracy: mean(ps.map((p) => p.accuracy)), worst: ps.reduce((w, p) => (p.loss > (w?.loss ?? -1) ? p : w), null)?.cls } : null;
    }
    return { accuracy: acc, acpl, counts, rating: acc == null ? null : estimateRating(acpl, acc), phases };
  };

  const keyMoments = plies
    .filter((p) => ['brilliant', 'great', 'blunder', 'miss', 'mistake'].includes(p.cls))
    .map((p) => p.i);

  return {
    headers, plies, fens, wps, evals,
    white: side('w'), black: side('b'),
    opening, keyMoments,
    startFen: game.startFen,
  };
}

// ---------- coach notes ----------
function coachNote(p, before, after) {
  const { cls, san, best, color } = p;
  const pov = (s) => (color === 'w' ? s : flip(s));
  const evA = pov(p.evalAfter);
  const evB = best ? pov(best.score) : null;
  const bestTxt = best && best.san !== san ? `${best.san} was best` : '';
  const parts = [];

  if (cls === 'book') return `${san} is a book move${p.opening ? ` — ${p.opening.name}` : ''}.`;
  if (cls === 'forced') return `${san} was the only legal move.`;
  if (cls === 'brilliant') {
    return `${san}!! Sacrifices the ${PIECE_NAME[pieceAt(after, p.sac.square)] || 'material'} on ${p.sac.square} — and the engine agrees it works.`;
  }
  if (cls === 'great') return `${san} is the only move that holds the position. Everything else loses ground.`;
  if (cls === 'best') return `${san} is the engine's top choice.`;
  if (cls === 'excellent') return `${san} is excellent — almost as good as ${best?.san}.`;
  if (cls === 'good') return `${san} is fine. ${best ? `${best.san} was a little sharper.` : ''}`;

  // errors: explain what went wrong
  if (evA.mate != null && evA.mate < 0) parts.push(`it allows mate in ${Math.abs(evA.mate)}`);
  else {
    const them = color === 'w' ? 'b' : 'w';
    let hung = null;
    for (const row of after.board()) for (const pc of row) {
      if (pc && pc.color === color && pc.type !== 'p' && hanging(after, pc.square, color) && (!hung || VALUE[pc.type] > VALUE[hung.type])) hung = pc;
    }
    const reply = p.reply[0];
    if (hung && VALUE[hung.type] >= 3) parts.push(`it leaves your ${PIECE_NAME[hung.type]} on ${hung.square} hanging`);
    else if (reply && /x/.test(reply)) parts.push(`it allows ${reply}`);
    else if (reply && /\+/.test(reply)) parts.push(`it walks into ${reply}`);
    void them;
  }
  if (evB && evB.mate != null && evB.mate > 0) parts.push(`you had mate in ${evB.mate}`);

  const label = CLASSES[cls].label.toLowerCase();
  const article = /^[aeiou]/.test(label) ? 'an' : 'a';
  const why = parts.length ? ` — ${parts.join('; ')}` : '';
  const verb = cls === 'miss' ? `${san} is a miss` : `${san} is ${article} ${label}`;
  return `${verb}${why}. ${bestTxt ? bestTxt + ` (${fmtScore(evB)}).` : ''}`.trim();
}

function pieceAt(chess, sq) { return sq ? chess.get(sq)?.type : null; }
