// chess.com data layer for one player: all archives, cached past months,
// live current month (5s CDN cache on chess.com's side, so a pull is near real-time).

export const USER = 'attridev';
const API = `https://api.chess.com/pub/player/${USER}`;

const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch {
      pruneReviews(15);
      try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; }
    }
  },
};
export { LS };

// Drop the oldest cached engine evaluations to free space.
export function pruneReviews(n) {
  try {
    const keys = Object.keys(localStorage).filter((k) => k.startsWith('pm-rev:'));
    const order = LS.get('pm-done', []);
    keys.sort((a, b) => order.indexOf(a.split(':').slice(1, -1).join(':')) - order.indexOf(b.split(':').slice(1, -1).join(':')));
    keys.slice(0, n).forEach((k) => localStorage.removeItem(k));
  } catch { /* ignore */ }
}

async function getJSON(url, fresh) {
  let r;
  try {
    r = await fetch(fresh ? `${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}` : url, { cache: fresh ? 'no-store' : 'default' });
  } catch { throw new Error('Couldn’t reach chess.com. Check your connection (or an ad-blocker) and try again.'); }
  if (!r.ok) throw new Error(`chess.com API error (${r.status}). Try again in a moment.`);
  return r.json();
}

// keep only what the app needs
const slim = (g) => ({
  url: g.url, pgn: g.pgn, time_class: g.time_class, time_control: g.time_control, end_time: g.end_time,
  rated: g.rated, rules: g.rules, eco: g.eco, accuracies: g.accuracies,
  white: { username: g.white.username, rating: g.white.rating, result: g.white.result },
  black: { username: g.black.username, rating: g.black.rating, result: g.black.result },
});

export async function loadProfile(fresh = false) {
  const [profile, stats] = await Promise.all([getJSON(API, fresh), getJSON(`${API}/stats`, fresh).catch(() => ({}))]);
  const p = { ...profile, stats };
  LS.set('pm-profile', p);
  return p;
}
export const cachedProfile = () => LS.get('pm-profile', null);

// All games, oldest -> newest. Past months come from cache; the current month is always refetched.
export async function loadAllGames({ fresh = false, onProgress } = {}) {
  const { archives = [] } = await getJSON(`${API}/games/archives`, true);
  const months = LS.get('pm-months', {});
  const last = archives[archives.length - 1];
  const todo = archives.filter((a) => a === last || !months[a] || fresh === 'all');
  let done = 0;
  await Promise.all(todo.map(async (a) => {
    const { games = [] } = await getJSON(a, a === last || fresh);
    months[a] = games.filter((g) => g.rules === 'chess' && g.pgn).map(slim);
    onProgress?.(++done / todo.length);
  }));
  LS.set('pm-months', { ...LS.get('pm-months', {}), ...months });
  const all = archives.flatMap((a) => months[a] || []);
  all.sort((x, y) => x.end_time - y.end_time);
  return { games: all, archives };
}
export function cachedGames() {
  const months = LS.get('pm-months', {});
  return Object.values(months).flat().sort((x, y) => x.end_time - y.end_time);
}

// Lightweight refresh: only the current month. Returns new games since `sinceEnd`.
export async function pullLatest() {
  const { archives = [] } = await getJSON(`${API}/games/archives`, true);
  const recent = archives.slice(-2); // current + previous month (month rollover)
  const fetched = {};
  for (const a of recent) {
    const { games = [] } = await getJSON(a, true);
    fetched[a] = games.filter((g) => g.rules === 'chess' && g.pgn).map(slim);
  }
  // re-read right before writing so we never clobber months saved by a concurrent full load
  const months = { ...LS.get('pm-months', {}), ...fetched };
  LS.set('pm-months', months);
  const all = archives.flatMap((a) => months[a] || []).sort((x, y) => x.end_time - y.end_time);
  return { games: all, archives };
}

// ---------- per-game helpers ----------
export function side(g) {
  const white = g.white.username.toLowerCase() === USER;
  const me = white ? g.white : g.black, opp = white ? g.black : g.white;
  const outcome = me.result === 'win' ? 'win' : opp.result === 'win' ? 'loss' : 'draw';
  return { white, color: white ? 'w' : 'b', me, opp, outcome, how: outcome === 'win' ? opp.result : outcome === 'loss' ? me.result : me.result };
}

// Fast PGN parse without chess.js: SAN list, clocks, headers.
export function quickParse(pgn) {
  const headers = {};
  for (const m of pgn.matchAll(/^\[(\w+)\s+"([^"]*)"\]/gm)) headers[m[1]] = m[2];
  const body = pgn.replace(/^\[.*\]\s*$/gm, '');
  const clocks = [...body.matchAll(/\[%clk\s+([0-9:.]+)\]/g)].map((m) => m[1].split(':').reduce((t, x) => t * 60 + parseFloat(x), 0));
  const sans = body.replace(/\{[^}]*\}/g, ' ').replace(/\$\d+/g, ' ').replace(/\d+\.(\.\.)?/g, ' ')
    .replace(/(1-0|0-1|1\/2-1\/2|\*)\s*$/, '').trim().split(/\s+/).filter((s) => s && !/^\d/.test(s));
  return { headers, sans, clocks };
}

export function openingName(g) {
  const slug = ((g.eco || '').split('/openings/')[1] || '').split(/\.\.\.|-\d/)[0].replace(/-/g, ' ').trim();
  return slug || 'Unknown';
}
// family = first 2-3 words before a sub-variation ("Sicilian Defense", "Queens Pawn Opening")
export function openingFamily(name) {
  const m = name.match(/^(.*?(Defense|Opening|Gambit|Game|Attack|System|Variation))\b/);
  return (m ? m[1] : name.split(' ').slice(0, 2).join(' ')).replace(/\s+(Declined|Accepted)$/, '');
}
