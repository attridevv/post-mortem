# Post-Mortem — chess game review

Premium-style Game Review for chess.com games, running 100% in the browser. Zero build, zero server.

- Enter a chess.com username → pick a game (public API, month by month) — or paste any PGN.
- Stockfish 19 (lite, single-threaded WASM) evaluates every position (MultiPV 2) at depth 12 / 14 / 18.
- Per-move classification: Brilliant, Great, Best, Excellent, Good, Book, Forced, Inaccuracy, Mistake, Miss, Blunder.
- Accuracy per player (Lichess-style win% model), estimated game rating, phase accuracy (opening / middlegame / endgame).
- Coach notes per move (hanging pieces, allowed mates, missed mates, best line, opponent's punishing reply).
- Eval bar, clickable eval graph, best-move arrows, clocks, key-moment navigation, keyboard (← → Home End F).
- **Retry mode**: replay your mistakes and find the better move; any move within 2.5% win chance of best counts.
- Reviews cached in localStorage (`pm-rev:<game>:<depth>`), so re-opening is instant.

## Run
```
python3 -m http.server 4890   # then open http://localhost:4890
```
Any static host works (GitHub Pages included) — no special headers needed.

## Files
- `src/review.js` — classification, accuracy, coach notes (pure, engine-agnostic)
- `src/engine.js` — Stockfish UCI wrapper (Web Worker; same parser drives Node in tests)
- `src/app.js` — UI · `styles.css` · `index.html`
- `data/openings.json` — position → opening name, built from lichess-org/chess-openings (CC0)
- `vendor/` — chess.js 1.4.0, stockfish.js 19.0.2 (GPLv3), `pieces/` cburnett SVGs (CC BY-SA)

## Tests
- `node test/run.mjs test/sample.pgn <path-to-stockfish-npm-index.js> [depth]` — CLI review
- `node test/e2e.mjs <outdir>` / `node test/retry.mjs` — Playwright (needs a server on :4890)

Note: chess.com's API blocks headless-browser user agents, so the Playwright tests set a normal UA.
