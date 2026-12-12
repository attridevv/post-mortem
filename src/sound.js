// Synthesised board sounds (Web Audio, no audio files) + spoken narration.
let ctx = null;
let master = null;
let muted = (() => { try { return localStorage.getItem('pm-muted') === '1'; } catch { return false; } })();
let volume = (() => { try { return +(localStorage.getItem('pm-vol') ?? 0.9); } catch { return 0.9; } })();

function setup(c) {
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -14; comp.knee.value = 8; comp.ratio.value = 4; comp.attack.value = 0.002; comp.release.value = 0.12;
  const g = c.createGain(); g.gain.value = volume * 1.6;
  g.connect(comp).connect(c.destination);
  return g;
}

function ac() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    master = setup(ctx);
    // iOS: let Web Audio play even with the silent switch on.
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* unsupported */ }
  }
  if (ctx.state !== 'running') ctx.resume();
  return ctx;
}

// Unlock audio on the first interaction anywhere (Safari/iOS need a gesture).
const unlock = () => {
  try {
    const c = ac();
    const b = c.createBuffer(1, 1, 22050), s = c.createBufferSource();
    s.buffer = b; s.connect(c.destination); s.start(0);
  } catch { /* no audio */ }
  window.removeEventListener('pointerdown', unlock, true);
  window.removeEventListener('keydown', unlock, true);
};
window.addEventListener('pointerdown', unlock, true);
window.addEventListener('keydown', unlock, true);

// A wooden piece landing: a bright click + a couple of quickly-decaying partials.
function knock(c, out, t, { gain = 1, pitch = 1, len = 0.11 } = {}) {
  const n = Math.floor(c.sampleRate * 0.025);
  const buf = c.createBuffer(1, n, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 2;
  const src = c.createBufferSource(); src.buffer = buf;
  const hp = c.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 3200 * pitch; hp.Q.value = 0.8;
  const ng = c.createGain(); ng.gain.setValueAtTime(0.9 * gain, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
  src.connect(hp).connect(ng).connect(out); src.start(t);

  for (const [f, a, dec] of [[520, 0.55, len], [1150, 0.35, len * 0.6], [2350, 0.18, len * 0.35]]) {
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(f * pitch, t);
    o.frequency.exponentialRampToValueAtTime(f * pitch * 0.92, t + dec);
    const g = c.createGain(); g.gain.setValueAtTime(a * gain, t); g.gain.exponentialRampToValueAtTime(0.0005, t + dec);
    o.connect(g).connect(out); o.start(t); o.stop(t + dec + 0.02);
  }
}

function tone(c, out, t, freq, { len = 0.2, gain = 0.3, type = 'sine' } = {}) {
  const o = c.createOscillator(); o.type = type; o.frequency.value = freq;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(out); o.start(t); o.stop(t + len + 0.02);
}

const SOUNDS = {
  move: (c, o, t) => knock(c, o, t),
  capture: (c, o, t) => { knock(c, o, t, { gain: 1.2, pitch: 0.85, len: 0.14 }); knock(c, o, t + 0.045, { gain: 0.7, pitch: 1.25 }); },
  castle: (c, o, t) => { knock(c, o, t); knock(c, o, t + 0.11, { gain: 0.8, pitch: 1.1 }); },
  check: (c, o, t) => { knock(c, o, t, { gain: 1.1 }); tone(c, o, t + 0.03, 880, { len: 0.14, gain: 0.22, type: 'triangle' }); tone(c, o, t + 0.12, 1175, { len: 0.2, gain: 0.22, type: 'triangle' }); },
  promote: (c, o, t) => { knock(c, o, t); [523, 659, 784, 1047].forEach((f, i) => tone(c, o, t + 0.05 + i * 0.06, f, { len: 0.2, gain: 0.18, type: 'triangle' })); },
  end: (c, o, t) => [392, 523, 659, 784].forEach((f, i) => tone(c, o, t + i * 0.1, f, { len: 0.6, gain: 0.2 })),
  brilliant: (c, o, t) => [1047, 1319, 1568, 2093].forEach((f, i) => tone(c, o, t + 0.1 + i * 0.055, f, { len: 0.3, gain: 0.13, type: 'triangle' })),
  great: (c, o, t) => [784, 1047].forEach((f, i) => tone(c, o, t + 0.1 + i * 0.08, f, { len: 0.25, gain: 0.15, type: 'triangle' })),
  blunder: (c, o, t) => { tone(c, o, t + 0.1, 196, { len: 0.4, gain: 0.16, type: 'sawtooth' }); tone(c, o, t + 0.1, 207.6, { len: 0.4, gain: 0.12, type: 'sawtooth' }); },
  correct: (c, o, t) => [659, 880, 1175].forEach((f, i) => tone(c, o, t + i * 0.08, f, { len: 0.25, gain: 0.2, type: 'triangle' })),
  wrong: (c, o, t) => { tone(c, o, t, 220, { len: 0.18, gain: 0.18, type: 'square' }); tone(c, o, t + 0.12, 165, { len: 0.25, gain: 0.18, type: 'square' }); },
  start: (c, o, t) => [523, 784].forEach((f, i) => tone(c, o, t + i * 0.1, f, { len: 0.35, gain: 0.18 })),
  tick: (c, o, t) => knock(c, o, t, { gain: 0.5, pitch: 1.6, len: 0.05 }),
};

export function play(...names) {
  if (muted) return;
  try {
    const c = ac();
    const t = c.currentTime + 0.01;
    names.filter(Boolean).forEach((n) => SOUNDS[n]?.(c, master, t));
  } catch { /* audio unavailable */ }
}

export function soundFor(move) {
  if (move.san.includes('+') || move.san.includes('#')) return 'check';
  if (move.promotion) return 'promote';
  if (move.flags.includes('k') || move.flags.includes('q')) return 'castle';
  if (move.captured) return 'capture';
  return 'move';
}

export function playMove(move, { cls, gameOver } = {}) {
  if (!move) return;
  const extra = cls === 'brilliant' ? 'brilliant' : cls === 'great' ? 'great' : cls === 'blunder' ? 'blunder' : null;
  play(soundFor(move), extra, gameOver ? 'end' : null);
}

export const isMuted = () => muted;
export function toggleMute() {
  muted = !muted;
  try { localStorage.setItem('pm-muted', muted ? '1' : '0'); } catch { /* ignore */ }
  if (!muted) play('move'); else stopSpeaking();
  return muted;
}

// For tests: render a sound offline and return its peak level (0..1).
export async function measure(name) {
  const c = new OfflineAudioContext(1, 44100, 44100);
  const out = setup(c);
  SOUNDS[name](c, out, 0);
  const buf = await c.startRendering();
  const d = buf.getChannelData(0);
  let peak = 0, sum = 0;
  for (const v of d) { peak = Math.max(peak, Math.abs(v)); sum += v * v; }
  return { peak, rms: Math.sqrt(sum / d.length) };
}

// ---------------- narration (Web Speech API) ----------------
let narrate = (() => { try { return localStorage.getItem('pm-narrate') === '1'; } catch { return false; } })();
let voice = null;
const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
function pickVoice() {
  if (!synth) return null;
  const vs = synth.getVoices();
  const pref = ['Daniel', 'Samantha', 'Google UK English Male', 'Google US English', 'Alex', 'Karen', 'Moira'];
  return pref.map((n) => vs.find((v) => v.name.startsWith(n))).find(Boolean) || vs.find((v) => /^en[-_]/i.test(v.lang)) || vs[0] || null;
}
synth?.addEventListener?.('voiceschanged', () => { voice = pickVoice(); });

export const canNarrate = () => !!synth;
export const isNarrating = () => narrate;
export function toggleNarrate() {
  narrate = !narrate;
  try { localStorage.setItem('pm-narrate', narrate ? '1' : '0'); } catch { /* ignore */ }
  if (!narrate) stopSpeaking(); else say('Narration on.');
  return narrate;
}
export function stopSpeaking() { try { synth?.cancel(); } catch { /* ignore */ } }

// Make chess notation speakable: "Nxf7+" -> "knight takes f7, check"
const PIECE = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight' };
export function speakSan(san) {
  if (san.startsWith('O-O-O')) return 'castles queenside';
  if (san.startsWith('O-O')) return 'castles';
  let s = san.replace(/[!?]+/g, '');
  const check = s.endsWith('#') ? ', checkmate' : s.endsWith('+') ? ', check' : '';
  s = s.replace(/[+#]/g, '');
  const promo = s.match(/=([QRBN])/);
  s = s.replace(/=[QRBN]/, '');
  const piece = PIECE[s[0]] || '';
  if (piece) s = s.slice(1);
  const cap = s.includes('x');
  const sqs = s.replace('x', ' ');
  const parts = sqs.trim().split(' ');
  const dest = parts.pop();
  const from = parts.join('');
  const words = [piece || (from ? `${from} pawn` : 'pawn'), piece && from ? from : '', cap ? 'takes' : 'to', dest.split('').join(' ')];
  return `${words.filter(Boolean).join(' ')}${promo ? `, promotes to ${PIECE[promo[1]]}` : ''}${check}`;
}
export function speakText(text) {
  // turn SAN tokens inside prose into words
  return text.replace(/\b(O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](=[QRBN])?[+#]?)(?=[\s.,;:)—-]|$)/g, (m) => speakSan(m))
    .replace(/\(([-+]?\d+\.\d+)\)/g, (_, n) => `, evaluation ${n.replace('-', 'minus ').replace('+', 'plus ')},`)
    .replace(/—/g, ', ');
}
export function say(text, { force = false } = {}) {
  if (!synth || (!narrate && !force) || muted) return;
  try {
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    voice ||= pickVoice();
    if (voice) u.voice = voice;
    u.rate = 1.04; u.pitch = 1; u.volume = Math.min(1, volume + 0.1);
    synth.speak(u);
  } catch { /* ignore */ }
}
