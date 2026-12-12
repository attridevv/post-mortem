// Synthesised board sounds (Web Audio, no audio files).
let ctx = null;
let muted = (() => { try { return localStorage.getItem('pm-muted') === '1'; } catch { return false; } })();

const ac = () => {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
};

// Wooden "tock": filtered noise burst + short low body.
function knock(t, { gain = 0.5, freq = 1800, body = 180, len = 0.07 } = {}) {
  const c = ac();
  const buf = c.createBuffer(1, Math.floor(c.sampleRate * len), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3;
  const src = c.createBufferSource(); src.buffer = buf;
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 1.4;
  const g = c.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
  src.connect(bp).connect(g).connect(c.destination); src.start(t);

  const o = c.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(body, t); o.frequency.exponentialRampToValueAtTime(body * 0.6, t + 0.08);
  const og = c.createGain(); og.gain.setValueAtTime(gain * 0.6, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
  o.connect(og).connect(c.destination); o.start(t); o.stop(t + 0.1);
}

function tone(t, freq, { len = 0.18, gain = 0.12, type = 'sine' } = {}) {
  const c = ac();
  const o = c.createOscillator(); o.type = type; o.frequency.value = freq;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + len + 0.02);
}

const SOUNDS = {
  move: (t) => knock(t),
  capture: (t) => { knock(t, { gain: 0.7, freq: 2600, body: 140, len: 0.09 }); knock(t + 0.035, { gain: 0.35, freq: 1400 }); },
  castle: (t) => { knock(t); knock(t + 0.09, { gain: 0.45 }); },
  check: (t) => { knock(t, { gain: 0.55 }); tone(t + 0.02, 880, { len: 0.12, gain: 0.08, type: 'triangle' }); tone(t + 0.1, 1175, { len: 0.16, gain: 0.08, type: 'triangle' }); },
  promote: (t) => { knock(t); [523, 659, 784].forEach((f, i) => tone(t + 0.05 + i * 0.06, f, { len: 0.16, gain: 0.07, type: 'triangle' })); },
  end: (t) => [392, 523, 659, 784].forEach((f, i) => tone(t + i * 0.09, f, { len: 0.5, gain: 0.07 })),
  brilliant: (t) => [1047, 1319, 1568, 2093].forEach((f, i) => tone(t + 0.08 + i * 0.05, f, { len: 0.25, gain: 0.045, type: 'triangle' })),
  great: (t) => [784, 1047].forEach((f, i) => tone(t + 0.08 + i * 0.07, f, { len: 0.2, gain: 0.05, type: 'triangle' })),
  blunder: (t) => { tone(t + 0.08, 196, { len: 0.35, gain: 0.08, type: 'sawtooth' }); tone(t + 0.08, 207.6, { len: 0.35, gain: 0.06, type: 'sawtooth' }); },
  correct: (t) => [659, 880].forEach((f, i) => tone(t + i * 0.08, f, { len: 0.22, gain: 0.08, type: 'triangle' })),
  wrong: (t) => tone(t, 165, { len: 0.25, gain: 0.08, type: 'square' }),
  start: (t) => [523, 784].forEach((f, i) => tone(t + i * 0.1, f, { len: 0.3, gain: 0.06 })),
};

export function play(...names) {
  if (muted) return;
  try {
    const t = ac().currentTime + 0.005;
    names.filter(Boolean).forEach((n) => SOUNDS[n]?.(t));
  } catch { /* audio unavailable */ }
}

// Pick the sound for a chess.js verbose move (+ optional review class).
export function playMove(move, { cls, gameOver } = {}) {
  if (!move) return;
  let base = 'move';
  if (move.san.includes('+') || move.san.includes('#')) base = 'check';
  else if (move.promotion) base = 'promote';
  else if (move.flags.includes('k') || move.flags.includes('q')) base = 'castle';
  else if (move.captured) base = 'capture';
  const extra = cls === 'brilliant' ? 'brilliant' : cls === 'great' ? 'great' : cls === 'blunder' ? 'blunder' : null;
  play(base, extra, gameOver ? 'end' : null);
}

export const isMuted = () => muted;
export function toggleMute() {
  muted = !muted;
  try { localStorage.setItem('pm-muted', muted ? '1' : '0'); } catch { /* ignore */ }
  if (!muted) play('move');
  return muted;
}
