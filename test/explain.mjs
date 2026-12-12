import { explainMove } from '../src/explain.js';
const cases = [
  ['fork', 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4', ['h5f7'], { mate: 1 }],
  ['knight fork', 'r3k3/8/8/8/8/8/4N3/4K3 w - - 0 1', ['e2d4'], { cp: 0 }],
  ['royal fork', 'r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1', ['b5c7', 'e8d7', 'c7a8'], { cp: 500 }],
  ['pin', '4k3/8/2n5/8/8/8/8/4KB2 w - - 0 1', ['f1b5'], { cp: 100 }],
  ['develop', 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', ['g1f3', 'b8c6'], { cp: 30 }],
  ['castle', 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 6 5', ['e1g1'], { cp: 30 }],
  ['save', '4k3/8/8/3p4/4N3/8/8/4K3 w - - 0 1', ['e4c3'], { cp: 200 }],
  ['win material', 'rnb1kbnr/pppp1ppp/8/4p1q1/4P3/3P4/PPP2PPP/RNBQKBNR w KQkq - 1 3', ['c1g5'], { cp: 900 }],
];
for (const [n, fen, pv, sc] of cases) console.log(n.padEnd(13), '→', explainMove(fen, pv, sc).text);
