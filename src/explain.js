// "Why is this move good?" — rule-based explanations built from the engine line.
// Plays the principal variation forward and looks for concrete ideas:
// mate, material won, forks, pins, threats, saving/defending pieces, development, etc.

import { Chess } from '../vendor/chess.js';

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const FILES = 'abcdefgh';

function material(chess, color) {
  let t = 0;
  for (const row of chess.board()) for (const p of row) if (p && p.type !== 'k') t += p.color === color ? VALUE[p.type] : -VALUE[p.type];
  return t;
}

function hanging(chess, sq, color) {
  const p = chess.get(sq);
  if (!p || p.color !== color || p.type === 'k') return false;
  const them = color === 'w' ? 'b' : 'w';
  const att = chess.attackers(sq, them);
  if (!att.length) return false;
  const def = chess.attackers(sq, color);
  const cheapest = Math.min(...att.map((s) => VALUE[chess.get(s).type]));
  return !def.length || cheapest < VALUE[p.type];
}

function pieces(chess, color) {
  const out = [];
  for (const row of chess.board()) for (const p of row) if (p && p.color === color) out.push(p);
  return out;
}

// squares a piece on `sq` attacks (pseudo-legal, ignoring pins)
function attacksFrom(chess, sq) {
  const p = chess.get(sq);
  if (!p) return [];
  const out = [];
  const f = FILES.indexOf(sq[0]), r = +sq[1];
  const at = (df, dr) => { const ff = f + df, rr = r + dr; return ff >= 0 && ff < 8 && rr >= 1 && rr <= 8 ? FILES[ff] + rr : null; };
  const rays = (dirs) => dirs.forEach(([df, dr]) => { for (let k = 1; k < 8; k++) { const s = at(df * k, dr * k); if (!s) break; out.push(s); if (chess.get(s)) break; } });
  const steps = (dirs) => dirs.forEach(([df, dr]) => { const s = at(df, dr); if (s) out.push(s); });
  const D = [[1, 1], [1, -1], [-1, 1], [-1, -1]], O = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  if (p.type === 'n') steps([[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]);
  else if (p.type === 'b') rays(D);
  else if (p.type === 'r') rays(O);
  else if (p.type === 'q') rays([...D, ...O]);
  else if (p.type === 'k') steps([...D, ...O]);
  else { const dir = p.color === 'w' ? 1 : -1; steps([[1, dir], [-1, dir]]); }
  return out;
}

// pin / skewer along the moved slider's lines
function findPin(chess, sq) {
  const p = chess.get(sq);
  if (!p || !'brq'.includes(p.type)) return null;
  const f = FILES.indexOf(sq[0]), r = +sq[1];
  const dirs = [];
  if ('bq'.includes(p.type)) dirs.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
  if ('rq'.includes(p.type)) dirs.push([1, 0], [-1, 0], [0, 1], [0, -1]);
  for (const [df, dr] of dirs) {
    let first = null;
    for (let k = 1; k < 8; k++) {
      const ff = f + df * k, rr = r + dr * k;
      if (ff < 0 || ff > 7 || rr < 1 || rr > 8) break;
      const s = FILES[ff] + rr, q = chess.get(s);
      if (!q) continue;
      if (q.color === p.color) break;
      if (!first) { first = { ...q, square: s }; continue; }
      if (VALUE[q.type] > VALUE[first.type] && VALUE[q.type] > VALUE[p.type] - (q.type === 'k' ? 0 : 1)) {
        return { pinned: first, behind: { ...q, square: s }, skewer: VALUE[first.type] > VALUE[q.type] };
      }
      break;
    }
  }
  return null;
}

const gainWords = (g) => (g >= 8 ? 'wins the queen' : g >= 5 ? 'wins a rook' : g >= 3 ? 'wins a piece' : g >= 2 ? 'wins the exchange' : 'wins a pawn');

/**
 * @param fen position before the move
 * @param pv  engine line starting with the move to explain (uci strings)
 * @param score engine score of that line, WHITE point of view {cp, mate}
 * @returns { reasons: string[], text: string }
 */
export function explainMove(fen, pv, score, { prevMove } = {}) {
  if (!pv?.length) return { reasons: [], text: '' };
  const c = new Chess(fen);
  const me = c.turn(), them = me === 'w' ? 'b' : 'w';
  const before = new Chess(fen);
  let m;
  try { m = c.move({ from: pv[0].slice(0, 2), to: pv[0].slice(2, 4), promotion: pv[0][4] }); } catch { return { reasons: [], text: '' }; }
  const reasons = [];
  const myMate = score?.mate != null && (me === 'w' ? score.mate > 0 : score.mate < 0);
  const theirMate = score?.mate != null && !myMate;

  if (c.isCheckmate()) return { reasons: ['delivers checkmate'], text: `${m.san} is checkmate.` };
  if (myMate) reasons.push(`forces mate in ${Math.abs(score.mate)}`);

  // material over the line (look 2-6 plies ahead, even lengths so exchanges complete)
  const startMat = material(before, me);
  const line = new Chess(fen);
  const sans = [];
  const mats = [];
  for (let i = 0; i < Math.min(pv.length, 7); i++) {
    try { const mv = line.move({ from: pv[i].slice(0, 2), to: pv[i].slice(2, 4), promotion: pv[i][4] }); sans.push(mv.san); } catch { break; }
    if (i % 2 === 1) mats.push(material(line, me) - startMat);
  }
  const settled = mats.length ? Math.min(...mats.slice(-2)) : 0;

  // tactical features of the move itself
  if (m.promotion) reasons.push(`promotes to a ${NAME[m.promotion]}`);
  if (m.flags.includes('k') || m.flags.includes('q')) reasons.push('castles the king to safety');

  const recapture = prevMove && prevMove.captured && prevMove.to === m.to && m.captured;
  if (m.captured && !recapture) {
    if (!hanging(c, m.to, me) || VALUE[m.captured] >= VALUE[m.piece]) reasons.push(`takes the ${NAME[m.captured]} on ${m.to}`);
  } else if (recapture) reasons.push(`recaptures on ${m.to}`);

  // targets the moved piece now hits: the king, anything bigger, or anything undefended
  const real = attacksFrom(c, m.to)
    .map((s) => ({ s, p: c.get(s) }))
    .filter(({ s, p }) => p && p.color === them && (p.type === 'k' || VALUE[p.type] > VALUE[m.piece] || !c.attackers(s, them).length));
  const safe = !hanging(c, m.to, me);
  if (real.length >= 2 && (safe || real.some(({ p }) => p.type === 'k'))) {
    const names = real.sort((a, b) => VALUE[b.p.type] - VALUE[a.p.type]).slice(0, 2).map(({ p }) => NAME[p.type]);
    reasons.push(`forks the ${names[0]} and ${names[1]}`);
  } else if (c.inCheck()) {
    reasons.push('gives check');
  } else if (real.length === 1 && safe) {
    reasons.push(`attacks the ${NAME[real[0].p.type]} on ${real[0].s}`);
  }

  const pin = findPin(c, m.to);
  if (pin && !reasons.some((r) => r.startsWith('forks'))) {
    reasons.push(pin.skewer
      ? `skewers the ${NAME[pin.pinned.type]} to the ${NAME[pin.behind.type]}`
      : `pins the ${NAME[pin.pinned.type]} to the ${NAME[pin.behind.type]}`);
  }

  // defence: did it rescue something?
  if (hanging(before, m.from, me) && !hanging(c, m.to, me) && !m.captured) reasons.push(`saves the ${NAME[m.piece]} from capture`);
  for (const p of pieces(before, me)) {
    if (p.square === m.from || p.type === 'k') continue;
    if (hanging(before, p.square, me) && c.get(p.square)?.type === p.type && !hanging(c, p.square, me)) {
      reasons.push(`defends the ${NAME[p.type]} on ${p.square}`);
      break;
    }
  }
  // stops a threat against the king
  if (!reasons.length && theirMate === false && before.inCheck()) reasons.push('gets out of check');

  if (settled >= 1 && !reasons.some((r) => r.startsWith('takes') && settled <= VALUE[m.captured || 'p'])) {
    const when = sans.length > 2 ? ` after ${sans.slice(0, Math.min(sans.length, 5)).join(' ')}` : '';
    reasons.push(`${gainWords(settled)}${when}`);
  }

  // quieter ideas
  const moveNo = +fen.split(' ')[5];
  const backRank = me === 'w' ? '1' : '8';
  if ('nb'.includes(m.piece) && !m.captured && m.from[1] === backRank && moveNo <= 15) reasons.unshift(`develops the ${NAME[m.piece]}`);
  else if (!reasons.length) {
    if (m.piece === 'p' && ['d4', 'e4', 'd5', 'e5', 'c4', 'c5'].includes(m.to) && moveNo <= 12) reasons.push('grabs space in the centre');
    else if (m.piece === 'p' && isPassed(c, m.to, me)) reasons.push('pushes the passed pawn');
    else if (m.piece === 'k' && pieces(c, me).filter((p) => p.type !== 'p' && p.type !== 'k').length <= 2) reasons.push('activates the king for the endgame');
    else if (canCastleNow(c, me) && !canCastleNow(before, me)) reasons.push('clears the way to castle');
    else if (m.piece === 'k') reasons.push('tucks the king into a safer spot');
    else if (['d4', 'e4', 'd5', 'e5'].includes(m.to) && m.piece !== 'p') reasons.push(`centralises the ${NAME[m.piece]}`);
    else {
      const mob0 = before.moves().length;
      let mob1 = 0;
      try {
        const f = c.fen().split(' '); f[1] = me; f[3] = '-';
        mob1 = new Chess(f.join(' ')).moves().length;
      } catch { /* side-to-move flip can be illegal (e.g. giving check) */ }
      if (mob1 > mob0 + 3 && m.piece !== 'k') reasons.push(`improves the ${NAME[m.piece]}'s activity`);
    }
  }
  if (theirMate) reasons.push(`is the most stubborn defence (mate in ${Math.abs(score.mate)} anyway)`);

  const idea = sans.length > 1 ? sans.slice(0, 5).join(' ') : '';
  let text;
  if (reasons.length) text = `${m.san} ${joinNice(reasons.slice(0, 3))}.`;
  else text = `${m.san} keeps everything under control${idea ? ` — the idea is ${idea}` : ''}.`;
  return { reasons, text, idea };
}

function isPassed(chess, sq, color) {
  const f = FILES.indexOf(sq[0]), r = +sq[1];
  const dir = color === 'w' ? 1 : -1;
  for (let rr = r + dir; rr >= 1 && rr <= 8; rr += dir) {
    for (const df of [-1, 0, 1]) {
      const ff = f + df; if (ff < 0 || ff > 7) continue;
      const p = chess.get(FILES[ff] + rr);
      if (p && p.type === 'p' && p.color !== color) return false;
    }
  }
  return true;
}

function joinNice(a) {
  if (a.length <= 1) return a[0] || '';
  return `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
}

// Could `color` castle on its next turn (ignoring whose move it is)?
function canCastleNow(chess, color) {
  const fen = chess.fen().split(' ');
  fen[1] = color;
  fen[3] = '-';
  try { return new Chess(fen.join(' ')).moves({ verbose: true }).some((m) => m.flags.includes('k') || m.flags.includes('q')); } catch { return false; }
}
