// Mistake patterns: tag every error in a reviewed game with what went wrong,
// then roll those tags up across recent games into "what you keep doing".
import { explainMove } from './explain.js';

export const SUMMARY_VERSION = 2;

export const KINDS = {
  allowedMate:  { title: 'Walked into mate',          fix: 'Before every move, check your opponent’s checks and captures against your king.' },
  missedMate:   { title: 'Missed a checkmate',        fix: 'When their king is exposed, look at every check first. Forcing moves before quiet ones.' },
  hung:         { title: 'Left a piece hanging',      fix: 'After choosing a move, ask: what does it leave undefended? A two-second blunder check.' },
  missedFork:   { title: 'Missed a fork',             fix: 'Look for squares where one piece hits two targets, especially knight jumps and queen checks.' },
  missedPin:    { title: 'Missed a pin or skewer',    fix: 'Pieces lined up with their king or queen are targets. Look along files, ranks and diagonals.' },
  missedWin:    { title: 'Missed free material',      fix: 'Scan for loose pieces every move: anything attacked more than it is defended.' },
  missedThreat: { title: 'Ignored a threat',          fix: 'Ask what your opponent’s last move wants to do before you carry on with your plan.' },
  missedPush:   { title: 'Missed a pawn breakthrough', fix: 'In endgames, count passed-pawn races and look for pushes that can’t be stopped.' },
  noPunish:     { title: 'Didn’t punish their mistake', fix: 'When they slip, slow down: the best move is usually forcing and is often a capture.' },
  positional:   { title: 'Quiet positional slip',     fix: 'Improve your worst piece, keep pawns healthy and don’t trade your active pieces.' },
};

const PIECE = { K: 'King', Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight', O: 'King' };
const pieceOf = (san) => PIECE[san[0]] || 'Pawn';

function kindOf(p, review) {
  if (/allows mate/.test(p.note)) return 'allowedMate';
  if (/you had mate/.test(p.note)) return 'missedMate';
  if (/hanging/.test(p.note)) return 'hung';
  let reasons = [];
  try {
    const line = review.evals[p.i].lines[0];
    reasons = explainMove(review.fens[p.i], line.pv, line, { prevMove: p.i > 0 ? review.plies[p.i - 1].move : null }).reasons || [];
  } catch { /* no explanation available */ }
  const r = reasons.join(' | ');
  if (/mate/.test(r)) return 'missedMate';
  if (/fork/.test(r)) return 'missedFork';
  if (/pin|skewer/.test(r)) return 'missedPin';
  if (/takes the|wins/.test(r)) return 'missedWin';
  if (/saves the|defends|out of check/.test(r)) return 'missedThreat';
  if (/promotes|passed pawn/.test(r)) return 'missedPush';
  if (p.cls === 'miss') return 'noPunish';
  return 'positional';
}

// Errors (mistake / miss / blunder) for one side of a reviewed game.
export function errorDetails(review, color) {
  const tc = review.headers.TimeControl || '';
  const base = tc && !tc.includes('/') ? +tc.split('+')[0] : null;
  return review.plies
    .filter((p) => p.color === color && ['mistake', 'miss', 'blunder'].includes(p.cls))
    .map((p) => ({
      i: p.i, n: Math.floor(p.i / 2) + 1, ph: p.phase, cls: p.cls, san: p.san,
      best: p.best?.san || null, line: (p.bestLine || []).slice(0, 5), fen: review.fens[p.i],
      kind: kindOf(p, review), piece: pieceOf(p.san), loss: Math.round(p.loss),
      tt: !!(base && p.clock != null && p.clock < Math.max(10, base * 0.1)),
    }));
}

const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

// F = facts (see stats.js) already filtered to the window. Only games with v2 summaries count.
export function aggregate(F) {
  const done = F.filter((f) => f.eng?.v >= SUMMARY_VERSION);
  const out = { total: F.length, analysed: done.length, todo: F.filter((f) => !(f.eng?.v >= SUMMARY_VERSION)) };
  if (!done.length) return out;

  const errs = done.flatMap((f) => (f.eng.errors || []).map((e) => ({ ...e, f })));
  const per = (k) => done.reduce((t, f) => t + (f.eng.counts?.[k] || 0), 0) / done.length;
  out.perGame = { blunder: per('blunder'), mistake: per('mistake'), miss: per('miss'), inaccuracy: per('inaccuracy') };
  out.accuracy = avg(done.map((f) => f.eng.accuracy).filter((x) => x != null));
  out.errors = errs.length;

  // patterns, most frequent first, newest examples first
  const by = {};
  errs.forEach((e) => (by[e.kind] ||= []).push(e));
  out.patterns = Object.entries(by).map(([kind, list]) => ({
    kind, ...KINDS[kind], n: list.length, games: new Set(list.map((e) => e.f.url)).size,
    blunders: list.filter((e) => e.cls === 'blunder').length,
    examples: [...list].sort((a, b) => b.f.end - a.f.end || b.loss - a.loss).slice(0, 3),
  })).sort((a, b) => (a.kind === 'positional') - (b.kind === 'positional') || b.n - a.n || b.blunders - a.blunders); // concrete patterns first

  // where they happen
  const phase = { opening: 0, middlegame: 0, endgame: 0 };
  errs.forEach((e) => { phase[e.ph] = (phase[e.ph] || 0) + 1; });
  out.phase = phase;
  out.phaseAcc = Object.fromEntries(['opening', 'middlegame', 'endgame'].map((ph) => [ph, avg(done.map((f) => f.eng.phases?.[ph]?.accuracy).filter((x) => x != null))]));
  out.timeTrouble = errs.filter((e) => e.tt).length;
  const pieces = {};
  errs.forEach((e) => { pieces[e.piece] = (pieces[e.piece] || 0) + 1; });
  out.pieces = Object.entries(pieces).map(([piece, n]) => ({ piece, n })).sort((a, b) => b.n - a.n);

  // openings that produce the most errors per game (2+ games)
  const op = {};
  done.forEach((f) => {
    const o = op[`${f.color}|${f.family}`] ||= { color: f.color, family: f.family, games: 0, errors: 0, early: 0 };
    o.games++; o.errors += (f.eng.errors || []).length; o.early += (f.eng.errors || []).filter((e) => e.n <= 12).length;
  });
  out.openings = Object.values(op).filter((o) => o.games >= 2).map((o) => ({ ...o, perGame: o.errors / o.games })).sort((a, b) => b.perGame - a.perGame).slice(0, 5);

  // trend: newest half vs older half (games sorted oldest -> newest)
  if (done.length >= 6) {
    const mid = Math.floor(done.length / 2);
    const bl = (arr) => arr.reduce((t, f) => t + (f.eng.counts?.blunder || 0) + (f.eng.counts?.miss || 0), 0) / arr.length;
    out.trend = { older: bl(done.slice(0, mid)), newer: bl(done.slice(mid)) };
  }
  return out;
}
