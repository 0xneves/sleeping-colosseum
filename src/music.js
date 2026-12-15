import { rng } from './util.js';
// Calm night music, made of code (no file, no library). voices -> lowpass (slow LFO) -> dry + generated-noise reverb -> master -> speakers.
// The page never waits for this module: every export is wrapped, one failure closes the context and the visitor plays in silence.
export const S = [0, 3, 5, 7, 10], LV = 0.6, PAD = [110, 7, 4], BELL = [220, 3, 5]; // A minor pentatonic; master level; [base Hz, min gap s, gap spread s]
const walk = (j, r) => { const s = (r() < 0.5 ? -1 : 1) * (1 + (r() < 0.3)); j += s; return j < 0 || j > 9 ? j - 2 * s : j; }; // reflected random walk on 10 degrees (two octaves): never stands still, never leaves the scale
// Pure score, one melody per maze seed: each call returns the next event { v: 0 pad | 1 bell, t: s from the start, f: Hz }, in time order.
export function score(seed) {
  const r = rng(Math.imul(seed ^ 0x5bd1e995, 2654435761)), t = [0, BELL[1]], j = [3, 5];
  return () => {
    const v = +(t[1] < t[0]), d = (j[v] = walk(j[v], r)), [h, g, w] = v ? BELL : PAD, e = { v, t: t[v], f: h * 2 ** ((S[d % 5] + 12 * ((d / 5) | 0)) / 12) };
    t[v] += g + r() * w;
    return e;
  };
}
let C, G, P, nx, ev, b, iv, to, on, X, k = 1; // X: audio failed once, stay silent; k: the ending's fade factor 0..1
const ig = (p) => p?.catch?.(() => 0); // resume / suspend / close return promises: a rejection must never go unhandled
const sf = (f) => (...a) => { try { return f(...a); } catch { clearInterval(iv); iv = 0; on = 0; try { ig(C.close()); } catch {} C = 0; X = 1; } };
const vox = (t, f, v) => {
  const g = C.createGain(), p = g.gain, a = v ? 0.02 : 3, tc = v ? 1.2 : 2;
  p.setValueAtTime(0, t); p.linearRampToValueAtTime(v ? 0.03 : 0.04, t + a); p.setTargetAtTime(0, t + a + !v * 2, tc);
  g.connect(P);
  for (const [m, c] of v ? [[1, 0], [2, 0]] : [[1, -6], [1, 6]]) { const o = C.createOscillator(); o.frequency.value = f * m; o.detune.value = c; o.connect(g); o.start(t); o.stop(t + a + 2 + tc * 6); }
};
const tick = sf(() => { for (; b + ev.t < C.currentTime + 4; ev = nx()) b + ev.t > C.currentTime && vox(b + ev.t, ev.f, ev.v); }); // 4 s ahead on the audio clock; past events are skipped, never burst
export const prime = sf((seed) => { // inside the user gesture; silent until mOn(1)
  if (C || X) return;
  C = new AudioContext(); G = C.createGain(); G.gain.value = 0; G.connect(C.destination);
  P = C.createBiquadFilter(); P.frequency.value = 1200; P.Q.value = 0.5; // default type: lowpass
  const c = C.createConvolver(), w = C.createGain(), L = (C.sampleRate * 3) | 0, B = C.createBuffer(2, L, C.sampleRate), l = C.createOscillator(), m = C.createGain();
  for (let q = 0; q < 2; q++) for (let d = B.getChannelData(q), i = 0; i < L; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / L) ** 4;
  c.buffer = B; w.gain.value = 0.5; P.connect(G); P.connect(c); c.connect(w); w.connect(G);
  l.frequency.value = 0.05; m.gain.value = 400; l.connect(m); m.connect(P.frequency); l.start();
  nx = score(seed); ev = nx(); b = C.currentTime + 0.3;
});
export const mOn = sf((x) => { // 1: playing and enabled; 0: menu, paused or off (ramp down, then suspend)
  if (!C) return;
  clearTimeout(to); on = x = !!x; G.gain.setTargetAtTime(x ? LV * k : 0, C.currentTime, x ? 0.8 : 0.1);
  if (x) { ig(C.resume()); tick(); iv ||= setInterval(tick, 1e3); }
  else clearInterval(iv), (iv = 0), (to = setTimeout(sf(() => ig(C.suspend())), 800));
});
export const mFade = sf((x) => { if (x != k) (k = x), on && G.gain.setTargetAtTime(LV * x, C.currentTime, 0.05); }); // the ending: the same 0..1 as the screen's opacity (1 restores the level)
