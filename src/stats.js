// Deep stats over a player's games (pure functions, no DOM).
import { side, quickParse, openingName, openingFamily } from './games.js';
import { errorDetails, SUMMARY_VERSION } from './patterns.js';

const pct = (a, b) => (b ? (a / b) * 100 : 0);
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const score = (r) => r.w + r.d * 0.5;
const rec = () => ({ n: 0, w: 0, l: 0, d: 0 });
const add = (r, o) => { r.n++; r[o[0]]++; return r; }; // 'win'->w 'loss'->l 'draw'->d
const scorePct = (r) => (r.n ? (score(r) / r.n) * 100 : 0);
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Normalise one game into the facts every stat needs.
export function facts(g, summaries = {}) {
  const s = side(g);
  const { headers, sans, clocks } = quickParse(g.pgn);
  const base = g.time_control && !g.time_control.includes('/') ? +g.time_control.split('+')[0] : null;
  const inc = g.time_control && g.time_control.includes('+') ? +g.time_control.split('+')[1] : 0;
  const myIdx = s.white ? 0 : 1;
  const myClocks = clocks.filter((_, i) => i % 2 === myIdx), oppClocks = clocks.filter((_, i) => i % 2 !== myIdx);
  // time spent per own move
  const spent = myClocks.map((c, i) => Math.max(0, (i === 0 ? base ?? c : myClocks[i - 1]) - c + inc));
  const myMoves = sans.filter((_, i) => i % 2 === myIdx);
  const castleAt = myMoves.findIndex((m) => m.startsWith('O-O'));
  const queenEarly = myMoves.slice(0, 5).some((m) => m.startsWith('Q'));
  const name = openingName(g);
  const end = new Date(g.end_time * 1000);
  const start = headers.StartTime && headers.Date ? null : null;
  void start;
  return {
    g, url: g.url, ...s, tc: g.time_class, base, inc, end, hour: end.getHours(), day: end.getDay(),
    rated: g.rated !== false, myRating: s.me.rating, oppRating: s.opp.rating, diff: s.opp.rating - s.me.rating,
    opening: name, family: openingFamily(name), sans, plies: sans.length, moves: Math.ceil(sans.length / 2),
    first: sans[0], reply: sans[1], firstFour: sans.slice(0, 4).join(' '),
    myClocks, oppClocks, spent, minClock: myClocks.length ? Math.min(...myClocks) : null,
    endClock: myClocks.length ? myClocks[myClocks.length - 1] : null,
    castled: castleAt >= 0, castleMove: castleAt >= 0 ? castleAt + 1 : null, castleSide: castleAt >= 0 ? (myMoves[castleAt].startsWith('O-O-O') ? 'Q' : 'K') : null,
    queenEarly,
    mated: s.outcome === 'loss' && s.how === 'checkmated', mating: s.outcome === 'win' && s.how === 'checkmated',
    accCC: g.accuracies ? g.accuracies[s.white ? 'white' : 'black'] : null,
    oppAccCC: g.accuracies ? g.accuracies[s.white ? 'black' : 'white'] : null,
    eng: summaries[g.url] || null,
  };
}

// period: '7d' | '30d' | '30g' (last 30 games) | 'since' (start of last month) | 'custom' (from/to 'YYYY-MM-DD') | 'all'
export function filterFacts(all, { period = 'all', tc = 'all', from, to } = {}) {
  let F = all.filter((f) => tc === 'all' || f.tc === tc);
  const now = Date.now(), day = 864e5;
  if (period === '7d') F = F.filter((f) => now - f.end.getTime() <= 7 * day);
  else if (period === '30d') F = F.filter((f) => now - f.end.getTime() <= 30 * day);
  else if (period === '30g') F = F.slice(-30);
  else if (period === 'since') { const d = new Date(); const s = new Date(d.getFullYear(), d.getMonth() - 1, 1); F = F.filter((f) => f.end >= s); }
  else if (period === 'custom') {
    const a = from ? new Date(`${from}T00:00:00`) : null, b = to ? new Date(`${to}T23:59:59`) : null;
    F = F.filter((f) => (!a || f.end >= a) && (!b || f.end <= b));
  }
  return F;
}
export function periodLabel({ period, from, to }) {
  if (period === '7d') return 'Last 7 days';
  if (period === '30d') return 'Last 30 days';
  if (period === '30g') return 'Last 30 games';
  if (period === 'since') { const d = new Date(); return `Since ${new Date(d.getFullYear(), d.getMonth() - 1, 1).toLocaleDateString('en', { day: 'numeric', month: 'short' })}`; }
  if (period === 'custom') { const f = (x) => (x ? new Date(`${x}T00:00:00`).toLocaleDateString('en', { day: 'numeric', month: 'short' }) : '…'); return `${f(from)} – ${f(to)}`; }
  return 'All time';
}

export function computeStats(F) {
  const S = { n: F.length };
  if (!F.length) return S;
  const overall = rec(); F.forEach((f) => add(overall, f.outcome)); S.overall = overall;

  // colours / time controls
  S.byColor = { w: rec(), b: rec() }; F.forEach((f) => add(S.byColor[f.color], f.outcome));
  S.byTc = {}; F.forEach((f) => add(S.byTc[f.tc] ||= rec(), f.outcome));

  // rating journey per time control
  S.rating = {};
  F.forEach((f) => { if (f.rated) (S.rating[f.tc] ||= []).push({ t: f.end.getTime(), r: f.myRating }); });
  S.ratingSummary = Object.fromEntries(Object.entries(S.rating).map(([k, a]) => {
    const peak = a.reduce((m, x) => (x.r > m.r ? x : m), a[0]);
    return [k, { start: a[0].r, now: a[a.length - 1].r, peak: peak.r, peakAt: peak.t, low: Math.min(...a.map((x) => x.r)), games: a.length }];
  }));

  // streaks
  let cur = null, len = 0, best = { win: 0, loss: 0 };
  F.forEach((f) => {
    if (f.outcome === cur) len++; else { cur = f.outcome; len = 1; }
    if (cur !== 'draw') best[cur] = Math.max(best[cur], len);
  });
  S.streaks = { longestWin: best.win, longestLoss: best.loss, current: { type: cur, len } };

  // time played
  S.hours = F.reduce((t, f) => {
    if (!f.base) return t;
    const used = (f.base * 2) + f.inc * f.plies - (f.endClock ?? 0) - (f.oppClocks.length ? f.oppClocks[f.oppClocks.length - 1] : 0);
    return t + Math.max(0, used);
  }, 0) / 3600;

  // how games end
  const ends = { win: {}, loss: {}, draw: {} };
  F.forEach((f) => { ends[f.outcome][f.how] = (ends[f.outcome][f.how] || 0) + 1; });
  S.ends = ends;

  // ---------- openings ----------
  const fam = {};
  F.forEach((f) => {
    const k = `${f.color}|${f.family}`;
    const o = fam[k] ||= { color: f.color, family: f.family, ...rec(), names: {}, accs: [], lens: [] };
    add(o, f.outcome);
    o.names[f.opening] = (o.names[f.opening] || 0) + 1;
    if (f.accCC != null) o.accs.push(f.accCC);
    o.lens.push(f.moves);
  });
  S.openings = Object.values(fam).map((o) => ({
    ...o, score: scorePct(o), acc: avg(o.accs), avgLen: avg(o.lens),
    top: Object.entries(o.names).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, c]) => ({ name: n, n: c })),
  })).sort((a, b) => b.n - a.n);

  // as White: first move; as Black: reply to 1.e4 / 1.d4 / other
  const firstW = {};
  F.filter((f) => f.color === 'w' && f.first).forEach((f) => add(firstW[f.first] ||= rec(), f.outcome));
  S.firstMoves = Object.entries(firstW).map(([m, r]) => ({ move: m, ...r, score: scorePct(r) })).sort((a, b) => b.n - a.n);
  const vs = {};
  F.filter((f) => f.color === 'b' && f.first).forEach((f) => {
    const k = ['e4', 'd4', 'c4', 'Nf3'].includes(f.first) ? f.first : 'other';
    const o = vs[k] ||= { against: k, ...rec(), replies: {} };
    add(o, f.outcome);
    const rr = o.replies[f.reply] ||= rec(); add(rr, f.outcome);
  });
  S.asBlack = Object.values(vs).map((o) => ({
    ...o, score: scorePct(o),
    replies: Object.entries(o.replies).map(([m, r]) => ({ move: m, ...r, score: scorePct(r) })).sort((a, b) => b.n - a.n),
  })).sort((a, b) => b.n - a.n);

  // ---------- opponents ----------
  const bands = [['Much stronger (+150)', (d) => d >= 150], ['Stronger (+50…150)', (d) => d >= 50 && d < 150], ['Even (±50)', (d) => Math.abs(d) < 50], ['Weaker (−50…150)', (d) => d <= -50 && d > -150], ['Much weaker (−150)', (d) => d <= -150]];
  S.byOpp = bands.map(([label, fn]) => { const r = rec(); F.filter((f) => f.rated && fn(f.diff)).forEach((f) => add(r, f.outcome)); return { label, ...r, score: scorePct(r) }; });
  const upset = F.filter((f) => f.outcome === 'win').sort((a, b) => b.oppRating - a.oppRating)[0];
  S.bestWin = upset ? { name: upset.opp.username, rating: upset.oppRating, url: upset.url, opening: upset.opening, how: upset.how, moves: upset.moves } : null;
  const opps = {};
  F.forEach((f) => { const o = opps[f.opp.username] ||= { name: f.opp.username, ...rec() }; add(o, f.outcome); });
  const oppList = Object.values(opps).filter((o) => o.n >= 2);
  S.nemesis = oppList.sort((a, b) => b.l - a.l || b.n - a.n)[0] || null;
  S.mostPlayed = [...oppList].sort((a, b) => b.n - a.n)[0] || null;

  // ---------- when you play ----------
  S.byHour = Array.from({ length: 24 }, () => rec()); F.forEach((f) => add(S.byHour[f.hour], f.outcome));
  S.byDay = DAYS.map(() => rec()); F.forEach((f) => add(S.byDay[f.day], f.outcome));
  const blocks = [['Morning', 5, 12], ['Afternoon', 12, 17], ['Evening', 17, 22], ['Night', 22, 29]];
  S.byBlock = blocks.map(([label, a, b]) => {
    const r = rec(); F.filter((f) => { const h = f.hour < 5 ? f.hour + 24 : f.hour; return h >= a && h < b; }).forEach((f) => add(r, f.outcome));
    return { label, ...r, score: scorePct(r) };
  });

  // sessions (gap > 45 min starts a new one) — tilt + fatigue
  const sessions = [];
  F.forEach((f, i) => {
    if (!i || f.end - F[i - 1].end > 45 * 60e3) sessions.push([]);
    sessions[sessions.length - 1].push(f);
  });
  S.sessions = sessions.length;
  const byIdx = [rec(), rec(), rec(), rec()]; // game 1, 2, 3, 4+
  sessions.forEach((s) => s.forEach((f, i) => add(byIdx[Math.min(3, i)], f.outcome)));
  S.byGameInSession = byIdx.map((r, i) => ({ label: i === 3 ? 'Game 4+' : `Game ${i + 1}`, ...r, score: scorePct(r) }));
  const afterWin = rec(), afterLoss = rec(), after2Loss = rec();
  sessions.forEach((s) => s.forEach((f, i) => {
    if (!i) return;
    if (s[i - 1].outcome === 'win') add(afterWin, f.outcome);
    if (s[i - 1].outcome === 'loss') add(afterLoss, f.outcome);
    if (i >= 2 && s[i - 1].outcome === 'loss' && s[i - 2].outcome === 'loss') add(after2Loss, f.outcome);
  }));
  S.tilt = { afterWin: { ...afterWin, score: scorePct(afterWin) }, afterLoss: { ...afterLoss, score: scorePct(afterLoss) }, after2Loss: { ...after2Loss, score: scorePct(after2Loss) } };

  // ---------- time management ----------
  const timed = F.filter((f) => f.base && f.myClocks.length > 4);
  const phaseSpend = (a, b) => avg(timed.flatMap((f) => f.spent.slice(a, b)));
  S.time = {
    games: timed.length,
    perMove: { opening: phaseSpend(0, 10), middlegame: phaseSpend(10, 25), endgame: phaseSpend(25, 999) },
    timeouts: F.filter((f) => f.outcome === 'loss' && f.how === 'timeout').length,
    timeoutWinsForOpp: F.filter((f) => f.outcome === 'win' && f.how === 'timeout').length,
    lowClock: pct(timed.filter((f) => f.minClock != null && f.minClock < f.base * 0.1).length, timed.length),
    lowClockScore: (() => { const r = rec(); timed.filter((f) => f.minClock < f.base * 0.1).forEach((f) => add(r, f.outcome)); return scorePct(r); })(),
    okClockScore: (() => { const r = rec(); timed.filter((f) => f.minClock >= f.base * 0.1).forEach((f) => add(r, f.outcome)); return scorePct(r); })(),
    // share of base time used by the end, wins vs losses
    usedInLoss: avg(timed.filter((f) => f.outcome === 'loss').map((f) => 1 - (f.endClock ?? 0) / f.base)),
    usedInWin: avg(timed.filter((f) => f.outcome === 'win').map((f) => 1 - (f.endClock ?? 0) / f.base)),
    longestThink: (() => {
      let best = null;
      timed.forEach((f) => f.spent.forEach((s, i) => { if (!best || s > best.s) best = { s, move: i + 1, url: f.url, san: f.sans[i * 2 + (f.color === 'w' ? 0 : 1)], tc: f.tc }; }));
      return best;
    })(),
    // where you burn time: avg seconds per move by move number (1-40)
    curve: Array.from({ length: 40 }, (_, i) => avg(timed.map((f) => f.spent[i]).filter((x) => x != null))),
    oppCurve: Array.from({ length: 40 }, (_, i) => avg(timed.map((f) => {
      const oc = f.oppClocks; if (oc.length <= i) return null;
      return Math.max(0, (i === 0 ? f.base : oc[i - 1]) - oc[i] + f.inc);
    }).filter((x) => x != null))),
  };

  // ---------- habits ----------
  const castled = rec(), notCastled = rec(), earlyCastle = rec(), lateCastle = rec(), qEarly = rec(), qLate = rec();
  F.filter((f) => f.moves >= 12).forEach((f) => {
    add(f.castled ? castled : notCastled, f.outcome);
    if (f.castled) add(f.castleMove <= 10 ? earlyCastle : lateCastle, f.outcome);
    add(f.queenEarly ? qEarly : qLate, f.outcome);
  });
  const withS = (r) => ({ ...r, score: scorePct(r) });
  S.habits = {
    castleRate: pct(castled.n, castled.n + notCastled.n),
    castleMove: avg(F.filter((f) => f.castled).map((f) => f.castleMove)),
    kingside: pct(F.filter((f) => f.castleSide === 'K').length, F.filter((f) => f.castled).length),
    castled: withS(castled), notCastled: withS(notCastled), earlyCastle: withS(earlyCastle), lateCastle: withS(lateCastle),
    queenEarly: withS(qEarly), queenLate: withS(qLate),
    avgMoves: avg(F.map((f) => f.moves)),
    resignMove: avg(F.filter((f) => f.outcome === 'loss' && f.how === 'resigned').map((f) => f.moves)),
    quickLosses: F.filter((f) => f.outcome === 'loss' && f.moves <= 20).length,
    mates: F.filter((f) => f.mating).length, mated: F.filter((f) => f.mated).length,
  };
  const lenBuckets = [['≤ 20 moves', 0, 20], ['21–35', 21, 35], ['36–50', 36, 50], ['51+', 51, 999]];
  S.byLength = lenBuckets.map(([label, a, b]) => { const r = rec(); F.filter((f) => f.moves >= a && f.moves <= b).forEach((f) => add(r, f.outcome)); return { label, ...r, score: scorePct(r) }; });

  // ---------- accuracy (chess.com game reviews + our engine reviews) ----------
  const accs = F.map((f) => f.eng?.accuracy ?? f.accCC).filter((x) => x != null);
  const accFacts = F.filter((f) => (f.eng?.accuracy ?? f.accCC) != null);
  S.accuracy = {
    n: accs.length, avg: avg(accs), median: median(accs),
    inWins: avg(accFacts.filter((f) => f.outcome === 'win').map((f) => f.eng?.accuracy ?? f.accCC)),
    inLosses: avg(accFacts.filter((f) => f.outcome === 'loss').map((f) => f.eng?.accuracy ?? f.accCC)),
    vsOpp: avg(accFacts.filter((f) => f.oppAccCC != null || f.eng?.oppAccuracy != null).map((f) => (f.eng?.accuracy ?? f.accCC) - (f.eng?.oppAccuracy ?? f.oppAccCC))),
    trend: accFacts.map((f) => ({ t: f.end.getTime(), a: f.eng?.accuracy ?? f.accCC })),
    best: accFacts.sort((a, b) => (b.eng?.accuracy ?? b.accCC) - (a.eng?.accuracy ?? a.accCC))[0] || null,
  };
  // move-quality profile from engine reviews
  const eng = F.filter((f) => f.eng);
  if (eng.length) {
    const sum = (k) => eng.reduce((t, f) => t + (f.eng.counts?.[k] || 0), 0);
    const phases = {};
    for (const ph of ['opening', 'middlegame', 'endgame']) phases[ph] = avg(eng.map((f) => f.eng.phases?.[ph]?.accuracy).filter((x) => x != null));
    const errPhase = { opening: 0, middlegame: 0, endgame: 0 };
    eng.forEach((f) => Object.entries(f.eng.errorsByPhase || {}).forEach(([k, v]) => { errPhase[k] += v; }));
    S.engine = {
      games: eng.length,
      perGame: { blunder: sum('blunder') / eng.length, mistake: sum('mistake') / eng.length, inaccuracy: sum('inaccuracy') / eng.length, miss: sum('miss') / eng.length, brilliant: sum('brilliant'), great: sum('great'), best: sum('best') / eng.length },
      phases, errPhase,
      leftBook: avg(eng.map((f) => f.eng.leftBook).filter((x) => x != null)),
      hung: eng.reduce((t, f) => t + (f.eng.hung || 0), 0),
      allowedMate: eng.reduce((t, f) => t + (f.eng.allowedMate || 0), 0),
      missedMate: eng.reduce((t, f) => t + (f.eng.missedMate || 0), 0),
      missedWins: eng.reduce((t, f) => t + (f.eng.misses || 0), 0),
    };
  }
  return S;
}

export { pct, avg, scorePct };

// Compact engine summary of one reviewed game, from the player's point of view.
export function summarizeReview(review, color) {
  const me = color === 'w' ? review.white : review.black, opp = color === 'w' ? review.black : review.white;
  const mine = review.plies.filter((p) => p.color === color);
  const errorsByPhase = { opening: 0, middlegame: 0, endgame: 0 };
  mine.filter((p) => ['mistake', 'blunder', 'miss'].includes(p.cls)).forEach((p) => { errorsByPhase[p.phase]++; });
  const firstNonBook = mine.find((p) => p.cls !== 'book');
  return {
    v: SUMMARY_VERSION, errors: errorDetails(review, color),
    accuracy: me.accuracy, oppAccuracy: opp.accuracy, counts: me.counts, phases: me.phases, errorsByPhase,
    leftBook: firstNonBook ? Math.floor(firstNonBook.i / 2) + 1 : null,
    hung: mine.filter((p) => /hanging/.test(p.note)).length,
    allowedMate: mine.filter((p) => /allows mate/.test(p.note)).length,
    missedMate: mine.filter((p) => /you had mate/.test(p.note)).length,
    misses: me.counts.miss,
  };
}
