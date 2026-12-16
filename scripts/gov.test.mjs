import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Q, TIERS, fit, gov, GOV0, rafMs } from '../src/quality.js';
import { rng } from '../src/util.js';
// Drives the shipped governor at 60 Hz. f(now, g) -> ms sample (or null). Returns the changes [t, g] and the end state.
const run = (f, secs, s = GOV0, dt = 1000 / 60, t0 = 1000) => {
  const ch = []; let now = t0;
  for (; now < t0 + secs * 1000; now += dt) { const o = s.n; s = gov(s, f(now, s.n / 20), now); if (s.n != o) ch.push([now, s.n / 20]); }
  return { ch, s };
};
const gaps = (ch) => ch.slice(1).map((c, i) => c[0] - ch[i][0]);
export default async (t) => {
  await t('gov.cap: High 3200x1800 -> 2560x1440; aspect kept; below budget untouched; Medium and Low budgets; never upscaled', () => {
    const B = { Low: 921600, Medium: 2073600, High: 3686400 }, f = (w, h, d, tier, g) => fit(w, h, d, Q[tier].scale, g);
    assert.deepEqual(f(1600, 900, 2, 'High'), [2560, 1440]);
    assert.deepEqual(f(1600, 900, 1, 'High'), [1600, 900]);
    assert.deepEqual(f(1600, 900, 2, 'Medium'), [1920, 1080]);
    assert.deepEqual(f(1600, 900, 2, 'Low'), [1280, 720]);
    assert.deepEqual(f(2560, 1440, 1, 'High'), [2560, 1440]);
    assert.deepEqual(f(1000.5, 500.25, 1, 'Low'), [500, 250]);
    assert.deepEqual(f(1920, 1080, 3, 'Low'), [1280, 720]);
    for (const [w, h] of [[3456, 2234], [5120, 2880], [2000, 3000], [1234, 777]]) for (const tier of TIERS) for (const d of [1, 2, 3]) {
      const [x, y] = f(w, h, d, tier), n = w * d * Q[tier].scale;
      assert.ok(x * y <= B[tier] * 1.002 && x <= n + 1, `${w}x${h} ${tier} ${d}`);
      if (w * h * d * d * Q[tier].scale ** 2 > B[tier]) assert.ok(Math.abs(x / y - w / h) < 2 / y, 'aspect');
    }
    assert.deepEqual(f(1600, 900, 2, 'High', 0.5), [1280, 720]);
    assert.deepEqual(f(1600, 900, 1, 'High', 0.5), [800, 450]);
  });
  await t('gov.step: sustained 20 ms lowers step by step, >= 1 s apart, down to the 0.5 floor', () => {
    const { ch, s } = run(() => 20, 40);
    assert.equal(ch[0][1], 0.95); assert.equal(ch.length, 10); assert.equal(s.n / 20, 0.5);
    assert.ok(gaps(ch).every((x) => x >= 1000), gaps(ch).join());
    assert.ok(ch.every((c, i) => c[1] == +(1 - 0.05 * (i + 1)).toFixed(2)));
    assert.ok(ch[0][0] - 1000 < 2000, 'first change within ~2 s');
    // the timestamp readings that used to sit under the 15.5 trigger (wall 16+ ms) now lower; 13.7 lowers, 13.5 holds
    for (const v of [13.7, 14.9, 15.4]) assert.equal(run(() => v, 5).ch[0][1], 0.95, 'ms ' + v);
    assert.equal(run(() => 13.5, 30).ch.length, 0);
  });
  await t('gov.recover: sustained 8 ms raises back to 1 and never above', () => {
    const { ch, s } = run(() => 8, 60, { ...GOV0, n: 12 });
    assert.equal(s.n, 20); assert.ok(ch.every((c) => c[1] <= 1)); assert.equal(ch.length, 8);
    assert.ok(gaps(ch).every((x) => x >= 1000));
    assert.equal(run(() => 8, 30).ch.length, 0, 'already at the ceiling');
    // raise only below 11 ms, after 3 s
    assert.equal(run(() => 11.1, 60, { ...GOV0, n: 12 }).ch.length, 0);
    const up = run(() => 10.9, 60, { ...GOV0, n: 12 }); assert.equal(up.s.n, 20); assert.ok(up.ch[0][0] - 1000 >= 3000, 'first raise after 3 s');
  });
  await t('gov.hysteresis: constant 12 ms, alternating 11.5/13 ms and 11.1..13.5 hold the scale', () => {
    for (const f of [() => 12, (n) => (Math.floor(n / 16.67) % 2 ? 13 : 11.5), (n) => (Math.floor(n / 16.67) % 2 ? 13.5 : 11.1)])
      for (const g of [1, 0.8]) assert.equal(run(f, 120, { ...GOV0, n: g * 20 }).ch.length, 0);
  });
  await t('gov.noise: seeded noisy 12.3 ms signal (sd ~1.7) makes no change over 5 minutes', () => {
    const r = rng(7);
    for (const g of [1, 0.75]) assert.equal(run(() => 12.3 + (r() - 0.5) * 6, 300, { ...GOV0, n: g * 20 }).ch.length, 0);
  });
  await t('gov.gating: gaps, non-play (0), resize skips and missing samples feed nothing', () => {
    // 20 ms frames interrupted every 0.9 s by a menu / tab-hidden gap: windows restart, never reach 1 s
    let s = GOV0, now = 1000, n = 0;
    for (let i = 0; i < 400; i++, now += 16.7) { s = gov(s, i % 54 == 53 ? 250 : i % 54 == 52 ? 0 : 20, now); n += s.n != 20; }
    assert.equal(n, 0);
    assert.deepEqual(gov(GOV0, null, 5), GOV0);
    // after a change the next 4 samples are dropped and smoothing restarts
    let a = GOV0, c = 0; for (let now = 1000; c < 1; now += 16.7) { a = gov(a, 20, now); c += a.n != 20; }
    assert.equal(a.k, 4); assert.equal(a.e, 0);
    const b = gov(gov(gov(gov(a, 5, 9e3), 5, 9e3), 5, 9e3), 5, 9e3); assert.equal(b.e, 0); assert.equal(gov(b, 5, 9e3).k, 0);
  });
  await t('gov.loop: plant ms = k g^2 (k 18.6 and 30, GPU signal) settles under 13.6 ms with zero changes in a long tail', () => {
    for (const k of [18.6, 30, 60]) {
      const { ch } = run((n, g) => k * g * g, 600);
      const last = ch.at(-1), g = last[1];
      assert.ok(k * g * g < 13.6 && g >= 0.5 || g == 0.5, `k ${k} g ${g}`);
      assert.ok(last[0] < 1000 + 12e3, 'settled within 12 s'); // tail of 588 s without a change
      assert.ok(gaps(ch).every((x) => x >= 1000));
    }
    // the settling scale under 13.6 ms: 0.85 for 18.6, 0.65 for 30
    assert.equal(run((n, g) => 18.6 * g * g, 60).s.n, 17); assert.equal(run((n, g) => 30 * g * g, 60).s.n, 13);
  });
  await t('gov.loop: noisy plant (seeded +-1.5 ms) settles and holds', () => {
    const r = rng(11), { ch } = run((n, g) => 18.6 * g * g + (r() - 0.5) * 3, 600);
    assert.ok(ch.at(-1)[0] < 30e3 && ch.at(-1)[1] <= 0.95, ch.length + ' changes, last ' + ch.at(-1));
  });
  await t('gov.backoff: a raise that fails is followed by a 120 s pause before the next probe', () => {
    // true plant: 10 ms at g <= 0.9, 17 ms above (the raise predictor cannot see the cliff)
    const { ch } = run((n, g) => (g > 0.9 ? 17 : 10), 400, { ...GOV0, n: 17 });
    const up = ch.filter((c, i) => i && c[1] > ch[i - 1][1]).map((c) => c[0]);
    assert.ok(up.length >= 2 && up.length <= 6, 'probes ' + up.length);
    const d = up.slice(1).map((x, i) => x - up[i]); assert.ok(d.every((x) => x >= 12e4), 'fixed 120 s pause: ' + d.join());
  });
  await t('gov.raf: vsync-locked 16.7 ms deltas with a 5 ms GPU never ratchet down; heavy GPU does, with bounded probing', () => {
    const r = rng(3), sim = (k, secs, g0 = 1) => {
      let p = 0, st = { ...GOV0, n: g0 * 20 }, now = 1000; const ch = [];
      for (let i = 0; i < 120; i++) p = rafMs(p, 16.667)[0]; // menu frames: the display period is learned before play starts
      for (; now < 1000 + secs * 1000; ) {
        const gpu = k * (st.n / 20) ** 2, d = Math.max(16.667, Math.ceil(gpu / 16.667 - 1e-9) * 16.667) + (r() - 0.5) * 0.4; // vsync: whole periods
        now += d; const [np, ms] = rafMs(p, d); p = np; const o = st.n; st = gov(st, ms, now); if (st.n != o) ch.push([now, st.n / 20]);
      }
      return ch;
    };
    assert.equal(sim(5, 300).length, 0, '5 ms GPU at g = 1');
    assert.equal(sim(18.6 * 0.25, 300).length, 0, 'light GPU');
    const up = sim(5, 120, 0.6); assert.equal(up.at(-1)[1], 1, 'recovers to 1 when frames are on time');
    const hv = sim(40, 600); // GPU 40 ms at g = 1 (3 periods): must lower; the plant is a staircase (periods), so probing is allowed but must back off
    assert.ok(hv.at(-1)[1] <= 0.75 && hv.length < 40, 'changes ' + hv.length + ' last ' + hv.at(-1));
    const late = hv.filter((c) => c[0] > 300e3).length; assert.ok(late <= 4, 'late changes ' + late);
    // 60 Hz: isolated misses (one 33 ms frame per 2 s) never lower; a miss on every 3rd frame does; raises stay reachable (on time < 11)
    const miss = (every) => { let p = 16.667, st = { ...GOV0 }, now = 1000, i = 0; for (; now < 61e3; i++) { const d = i % every ? 16.667 : 33.3; now += d; const [np, ms] = rafMs(p, d); p = np; st = gov(st, ms, now); } return st.n; };
    assert.equal(miss(120), 20); assert.ok(miss(3) < 20); assert.ok(rafMs(16.667, 16.667)[1] < 11);
    // display period: a 120 Hz display stays on time at 8.3 ms deltas, and its slow frames are seen
    assert.equal(rafMs(8.33, 8.33)[1], 9); assert.equal(rafMs(8.33, 16.7)[1], 16.7); assert.ok(rafMs(16.7, 250)[0] < 17 && rafMs(16.7, 250)[1] == 250);
  });
  await t('gov.wiring: main feeds the governor only in play, resizes on a change, shows the scale vs native', () => {
    const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    assert.match(src, /if \(g\.ts\) m = mmin\(draw\.t, 99\) \|\| null, draw\.t = 0; else \[pd, m\] = rafMs\(pd, d\)/);
    assert.match(src, /gov\(gv, st == 1 \? m : 0, now\)/);
    assert.equal(src.split('gov(gv, st').length, 2); // the DEV bench drives its own copy (`gov(gv, g.ts ? ...`), stripped from the release
    assert.match(src, /fit\(canvas\.clientWidth, canvas\.clientHeight, p \? devicePixelRatio \|\| 1 : 1, q\.scale, p \? gv\.n \/ 20 : 1\)/);
    assert.match(src, /canvas\.width \/ \(canvas\.clientWidth \* devicePixelRatio\)/);
    assert.match(readFileSync(new URL('../src/gpu.js', import.meta.url), 'utf8'), /requiredFeatures: \['timestamp-query', 'rg11b10ufloat-renderable'\]\.filter\(\(f\) => ad\.features\.has\(f\)\)[^;]*, ts = device\.features\.has\('timestamp-query'\)/);
  });
};
