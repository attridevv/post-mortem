# Post-Mortem — free chess game review

Type any chess.com username (or open the sample game, or paste a PGN). Zero-build web app; Stockfish 19 runs in the browser, so there is no server.

The home screen offers three ways in:

- **Analysis** — your latest games split into Bullet / Blitz / Rapid / Daily tabs (last 12 months, re-pulled every 30s). Open one for the review board (`src/analysis.js`): a game report with accuracy and estimated rating per side, a counter for every move class (Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake, Miss, Blunder; click to jump), opening / middlegame / endgame grades, badges on every move in the list, the top 3 engine lines as plain move sequences (no explanations), the best line after each error, variations, eval and move-time charts, PGN export and "Learn from your mistakes".
- **Insights** — last 7 days, 30 days, last 30 games or custom dates, per time control: rating, score, accuracy, phase grades and move quality (from analysed games), openings as White and Black, results by colour, opponent, time of day, game length and session, clock use, how games end.
- **Mistakes** — recent games only (7 days, 30 days, since the start of last month, or custom). Analyses them in the browser, tags every error (walked into mate, missed mate, hung a piece, missed fork / pin / free material, ignored a threat, missed a breakthrough, didn't punish, positional) and ranks the patterns, with example positions that open the review at that move. Also: where errors happen, low-clock share, pieces involved, openings that cost you.

## Run
`python3 -m http.server 4890` → http://localhost:4890 (any static host works; live at attridevv.github.io/post-mortem).

## Files
`src/app.js` UI + routing · `src/games.js` chess.com data · `src/stats.js` stats + game summaries · `src/patterns.js` mistake tagging + aggregation · `src/insights.js` Insights/Mistakes views · `src/review.js` classification · `src/explain.js` tactical motif detection (used to tag mistakes) · `src/engine.js` Stockfish UCI · `src/sound.js` sounds + narration · `src/board.js` board renderer · `data/sample.json` pre-computed depth-14 review of Kasparov–Topalov 1999.

## Tests (Playwright from ~/max-workspace, server on :4890)
`node test/e2e.mjs <outdir>` review flow · `node test/views.mjs <outdir>` sample, hub, tabs, insights windows, mistakes scan + example · `node test/sound.mjs` sound levels · `node test/stats.mjs <games.json>` stats engine · `node test/explain.mjs` explanations.
chess.com's API blocks headless user agents, so the browser tests set a normal UA.
