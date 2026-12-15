// Stockfish UCI wrapper. Scores are normalised to WHITE's point of view.

export function createUciEngine(send, onLine) {
  let queue = Promise.resolve();
  let listener = null;
  onLine((line) => listener?.(line));

  const waitFor = (pred) => new Promise((res) => {
    listener = (l) => { if (pred(l)) { listener = null; res(l); } };
  });

  const ready = (async () => {
    const p = waitFor((l) => l === 'uciok');
    send('uci');
    await p;
    send('setoption name Hash value 32');
    const r = waitFor((l) => l === 'readyok');
    send('isready');
    await r;
  })();

  // onInfo(lines) streams partial results; isStale() lets a queued job skip itself.
  function analyse(fen, { depth = 14, multipv = 2, onInfo, isStale } = {}) {
    const job = queue.then(async () => {
      await ready;
      if (isStale?.()) return [];
      const whiteToMove = fen.split(' ')[1] === 'w';
      const lines = [];
      const done = new Promise((res) => {
        listener = (l) => {
          if (l.startsWith('info') && l.includes(' pv ') && l.includes(' score ')) {
            const mpv = +(l.match(/ multipv (\d+)/)?.[1] || 1);
            const d = +(l.match(/ depth (\d+)/)?.[1] || 0);
            const sc = l.match(/ score (cp|mate) (-?\d+)/);
            if (!sc || l.includes(' lowerbound') || l.includes(' upperbound')) return;
            const raw = +sc[2];
            const sign = whiteToMove ? 1 : -1;
            const pv = l.split(' pv ')[1].trim().split(/\s+/);
            lines[mpv - 1] = {
              depth: d,
              cp: sc[1] === 'cp' ? raw * sign : null,
              mate: sc[1] === 'mate' ? raw * sign : null,
              pv,
            };
            if (onInfo) onInfo(lines.filter(Boolean));
          } else if (l.startsWith('bestmove')) {
            listener = null;
            res(lines.filter(Boolean));
          }
        };
      });
      send(`setoption name MultiPV value ${multipv}`);
      send(`position fen ${fen}`);
      send(`go depth ${depth}`);
      return done;
    });
    queue = job.catch(() => {});
    return job;
  }

  return { analyse, ready };
}

export function createBrowserEngine(url = new URL('../vendor/stockfish/stockfish-19-lite-single.js', import.meta.url)) {
  const worker = new Worker(url);
  const subs = [];
  worker.onmessage = (e) => { const line = typeof e.data === 'string' ? e.data : String(e.data); subs.forEach((f) => f(line)); };
  const engine = createUciEngine((cmd) => worker.postMessage(cmd), (f) => subs.push(f));
  engine.stop = () => worker.postMessage('stop');
  engine.terminate = () => worker.terminate();
  return engine;
}
