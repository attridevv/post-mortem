# Post-Mortem — AttriDev's chess coach

A personal, zero-build web app for one chess.com account (`attridev`, set in `src/games.js`). Stockfish 19 runs in the browser.

- **Games** — every game, live: the current month is re-pulled every 30s, on tab focus, and on demand (⟳). chess.com's API caches for only 5s, so a finished game shows up within seconds. Past months are cached locally.
- **Analysis board** (lichess-style, `src/analysis.js`) — move tree with your own variations (drag or click pieces anywhere), the engine's better line inserted after every error, live Stockfish that keeps deepening (up to depth 22, 1–3 lines, toggle with L), move list with ?! ? ?? glyphs and inline comments, right-click arrows/circles, scroll-to-step, Space plays the best move, eval chart, move-times chart, annotated PGN export, accuracy/ACPL per side, "Learn from your mistakes", rule-based "why" for each engine line, sounds and narration (N).
- **Insights** — deep stats over all games, filterable by period and time control: improvement plan (ranked tips), rating journey, openings (first moves, replies vs 1.e4/1.d4, per-family W/D/L, accuracy), how games end, opponent strength, time of day, session/tilt effects, time management (seconds per move vs opponents), habits (castling, early queen), accuracy, and engine move quality (deep-scan recent games).
- **Wrapped** — a slide-by-slide story of your chess for any period.
- **Openings** — a course for the English (White), Najdorf Sicilian and Leningrad Dutch (Black): 43 lines with commented moves, Learn and Drill modes, spaced repetition, and a check of your real games against the repertoire.

## Run
`python3 -m http.server 4890` → http://localhost:4890 (any static host works; live at attridevv.github.io/post-mortem).

## Files
`src/app.js` UI + routing · `src/games.js` chess.com data · `src/stats.js` stats + tips · `src/insights.js` Insights/Wrapped views · `src/course.js` + `src/course-data.js` opening course · `src/review.js` classification · `src/explain.js` "why" engine · `src/engine.js` Stockfish UCI · `src/sound.js` sounds + narration · `src/board.js` board renderer.

## Tests (Playwright from ~/max-workspace, server on :4890)
`node test/e2e.mjs <outdir>` review flow · `node test/views.mjs <outdir>` all views + a full drill · `node test/sound.mjs` sound levels · `node test/stats.mjs <games.json>` stats engine · `node test/explain.mjs` explanations.
chess.com's API blocks headless user agents, so the browser tests set a normal UA.
