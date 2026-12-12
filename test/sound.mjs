// Renders every board sound offline in Chromium and prints peak/RMS levels.
import { createRequire } from 'module';
const require = createRequire('/Users/devattri/max-workspace/package.json');
const { chromium } = require('playwright');
const b = await chromium.launch(); const p = await b.newPage();
await p.goto((process.argv[2] || 'http://localhost:4890/') + 'pieces/wK.svg');
const res = await p.evaluate(async () => {
  const m = await import('/src/sound.js');
  const out = {};
  for (const n of ['move', 'capture', 'castle', 'check', 'promote', 'end', 'blunder', 'correct', 'wrong']) out[n] = await m.measure(n);
  out.say = [m.speakText('Qxf7 is a blunder — it allows Nxf7+. h5 was best (-0.74).'), m.speakSan('O-O'), m.speakSan('exd8=Q+')];
  return out;
});
for (const [k, v] of Object.entries(res)) console.log(k.padEnd(8), k === 'say' ? v : `peak ${v.peak.toFixed(2)}  rms ${v.rms.toFixed(3)}`);
await b.close();
