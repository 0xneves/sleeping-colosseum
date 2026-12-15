// The giant's ENDING (src/giant.js, mode 5), simulation side: the trigger, the one-way latch, the clock the page reads, determinism, and (steps 2 and 3) the kneel, the lowered hand and the wrapper. Pure, Node only.
// Slots are read as literals, exactly as the release page does: ST[1] = mode (5 = ending), ST[56] = the ending clock in seconds (from 0 at the moment the mode becomes 5), ST[30] = horizontal distance to the nearest mass, ST[62] = the hand that goes down.
import assert from 'node:assert/strict';
import * as g from '../src/giant.js';
import * as w from '../src/giantw.js';

const { ST, X, LIMB, EV } = g, DT = 1 / 60, FA = 5.8, E = 45 / 35;
const KNEEL = 4, FEET = 7; // the kneel's design constants: the pelvis drops 4 m, the feet draw back 7 m (src/giant.js layout())
const DWELL = 0.4, NEAR4 = 4; // the design constants of the trigger: the walker under 4 m of a HOLDING giant for 0.4 s running
const W0 = [88.4, FA, -6.3]; // a walker who stands still here is held at ~10 m
const snap = () => Buffer.concat([X, ST, LIMB, EV].map((a) => Buffer.from(a.buffer.slice(0))));
// a holding giant, the walker still at W0
const hold = () => { g.setGround(g.arenaGround); g.seek(80, W0[0], W0[1], W0[2]); assert.equal(ST[1], 4, 'the giant holds'); };
// the ground point on the line from W0 to the giant's body origin whose horizontal distance to the nearest mass is d (bisection on g.near)
const spot = (d) => {
  let lo = 0, hi = 1, x = 0, z = 0;
  for (let k = 0; k < 60; k++) { const s = (lo + hi) / 2; x = W0[0] + (ST[4] - W0[0]) * s; z = W0[2] + (ST[5] - W0[2]) * s; if (g.near(x, z) > d) lo = s; else hi = s; }
  assert.ok(Math.abs(g.near(x, z) - d) < 1e-3, 'spot at ' + d);
  return [x, z];
};
// step to the first frame in mode 5 with the walker at p; returns the frame count (0 = never within n frames)
const until5 = (p, n) => { for (let k = 1; k <= n; k++) { g.step(DT, p[0], FA, p[1]); if (ST[1] == 5) return k; } return 0; };

export default async (t) => {
  await t('giant ending: the trigger is the walker under 4 m of a HOLDING giant for 0.4 s running (not before 0.4 - 2 frames, there by 0.4 + 2), the ending clock starts at 0 and counts seconds, and the nearer hand is chosen', () => {
    hold(); assert.equal(ST[56], 0, 'no dwell while the walker is far');
    const p = spot(3.5), m = Math.round(DWELL / DT); // 24 frames at 60 Hz
    const first = until5(p, 120);
    assert.ok(first > m - 2 && first <= m + 2 + 1, 'mode 5 entered after ' + first + ' frames (dwell ' + m + ')'); // the frame count includes the one that starts the dwell
    assert.equal(ST[56], 0, 'the clock starts at 0 when mode 5 begins, not at the dwell'); g.step(DT, p[0], FA, p[1]); assert.ok(Math.abs(ST[56] - DT) < 1e-12);
    for (let k = 0; k < 59; k++) g.step(DT, p[0], FA, p[1]); assert.ok(Math.abs(ST[56] - 1) < 1e-9, 'one second after: ' + ST[56]); assert.equal(ST[1], 5);
    // the chosen hand is the one that was nearer to the walker where it stood (ties: the right hand, 1); the target lies 6.8 m from the walker unless the floor edge pulls it in
    hold(); const p2 = spot(3.5), a0 = [LIMB[0], LIMB[1], LIMB[12], LIMB[13]];
    until5(p2, 120); const c = Math.hypot(a0[0] - p2[0], a0[1] - p2[1]) < Math.hypot(a0[2] - p2[0], a0[3] - p2[1]) ? 0 : 1; assert.equal(ST[62], c, 'the hand nearer to the walker');
    assert.ok(Math.hypot(ST[20] - p2[0], ST[21] - p2[1]) <= 6.8 + 1e-9, 'the hand target is at most 6.8 m from the walker');
    assert.deepEqual([ST[22], ST[23]], [a0[2 * c], a0[2 * c + 1]], 'where the hand stood');
  });
  await t('giant ending: no flicker: a walker who jitters across 4 m (3.5 / 4.5 m every 0.2 s for 30 s) never starts it; 4.5 m for 60 s never starts it; the dwell is under 0.4 s at all times', () => {
    hold(); const a = spot(NEAR4 - 0.5), b = spot(NEAR4 + 0.5); let maxDwell = 0;
    for (let k = 0; k < 1800; k++) { const p = Math.floor(k / 12) % 2 ? b : a; g.step(DT, p[0], FA, p[1]); assert.notEqual(ST[1], 5, 'mode 5 at frame ' + k); maxDwell = Math.max(maxDwell, ST[56]); }
    assert.ok(maxDwell > 0.15 && maxDwell < DWELL, 'the dwell does run (' + maxDwell + ') and is cut by the walker stepping back');
    hold(); for (let k = 0; k < 3600; k++) { g.step(DT, b[0], FA, b[1]); assert.notEqual(ST[1], 5); } assert.equal(ST[56], 0);
  });
  await t('giant ending: one way: once it began, a walker 30 m away for 20 s does not end it (the clock keeps running), and only reset() leaves it', () => {
    hold(); const p = spot(3.5); assert.ok(until5(p, 120)); for (let k = 0; k < 120; k++) g.step(DT, p[0], FA, p[1]);
    for (let k = 0; k < 1200; k++) { g.step(DT, W0[0], FA, W0[2]); assert.equal(ST[1], 5, 'mode at ' + k); }
    assert.ok(Math.abs(ST[56] - 22) < 1e-6, 'clock ' + ST[56]); assert.ok(ST[0] > 80, 'time runs');
    g.reset(); assert.equal(ST[1], 0); assert.equal(ST[56], 0); assert.equal(ST[62], 0); assert.equal(ST[20] + ST[21] + ST[22] + ST[23], 0);
  });
  await t('giant ending: deterministic: two runs through the whole ending are bit identical, also when the run starts from seek(T) instead of stepping from the first frame', () => {
    const go = (viaSeek) => {
      g.setGround(g.arenaGround); if (viaSeek) g.seek(80, W0[0], W0[1], W0[2]); else { g.reset(); for (let k = 0; k < 80 * 60; k++) g.step(DT, W0[0], W0[1], W0[2]); }
      assert.equal(ST[1], 4); const p = spot(3.5), o = [];
      for (let k = 0; k < 60 * 14; k++) { g.step(DT, p[0], FA, p[1]); if (k % 5 == 0) o.push(snap()); }
      assert.equal(ST[1], 5); return o;
    };
    const A = go(0), B = go(0), C = go(1); assert.equal(A.length, B.length); assert.equal(A.length, C.length);
    for (let i = 0; i < A.length; i++) { assert.ok(A[i].equals(B[i]), 'second run ' + i); assert.ok(A[i].equals(C[i]), 'via seek ' + i); }
    g.reset();
  });
  // ---- the pose (step 2): geometry from the exported masses (X, SH), independent of the module's own boxes
  const { SH, IKA } = g, REG = new Float64Array([108, 0, 25, 25 / (45 / 35)]), SPH = [0.3, 0.9, 1.5], SAFE = 1.5 + 0.3; // SAFE: the safety freeze distance (cl(): sphere centre to a mass < 1.5 + 0.3)
  const obb = (i) => {
    const [x, y, z, w] = [X[i * 7 + 3], X[i * 7 + 4], X[i * 7 + 5], X[i * 7 + 6]];
    return { c: [X[i * 7], X[i * 7 + 1], X[i * 7 + 2]], a: [[1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)], [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)], [2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)]], h: [SH[i * 8], SH[i * 8 + 1], SH[i * 8 + 2]] };
  };
  const pdist = (b, p) => { const d = [p[0] - b.c[0], p[1] - b.c[1], p[2] - b.c[2]]; let s = 0; for (let k = 0; k < 3; k++) { const e = Math.max(0, Math.abs(d[0] * b.a[k][0] + d[1] * b.a[k][1] + d[2] * b.a[k][2]) - b.h[k]); s += e * e; } return Math.sqrt(s); };
  const gap = (p) => { let m = 1e9; for (let i = 0; i < 17; i++) for (const h of SPH) m = Math.min(m, pdist(obb(i), [p[0], FA + h, p[1]])); return m; }; // nearest walker sphere centre to any mass
  const headTop = () => { const b = obb(4); let m = -1e9; for (let k = 0; k < 8; k++) m = Math.max(m, b.c[1] + (k & 1 ? 1 : -1) * b.a[0][1] * b.h[0] + (k & 2 ? 1 : -1) * b.a[1][1] * b.h[1] + (k & 4 ? 1 : -1) * b.a[2][1] * b.h[2]); return m; };
  const to = (E, p) => { while (ST[56] < E - 1e-9) g.step(DT, p[0], FA, p[1]); }; // run the ending to clock E (a whole number of frames, to within one)
  const begin = (d) => { hold(); const p = spot(d); assert.ok(until5(p, 120)); return p; };
  // a walker standing at the floor edge (ring 20.5, north / south of the floor centre): the giant is blocked by the edge, comes to < 4 m and the hand target is pulled in by the floor clamp
  const edge = (s) => { g.setGround(g.arenaGround); g.reset(); const q = [108, s * 15.94]; for (let k = 0; k < 60 * 120 && ST[1] != 5; k++) g.step(DT, q[0], FA, q[1]); assert.equal(ST[1], 5, 'the edge walker reaches the ending'); return q; };
  const starts = [() => begin(2.6), () => begin(3.2), () => begin(3.95), () => edge(1), () => edge(-1)];
  const hand = () => { const a = ST[62], m = 7 + 3 * a; return { a, y: X[m * 7 + 1], x: X[m * 7], z: X[m * 7 + 2] }; };

  await t('giant ending: it never fights the safety rule or the shove: for walkers entering at 2.6, 3.2 and 3.95 m and two at the floor edge, through the 10 s of the ending the walker spheres stay > 1.8 m from every mass, collide() never moves the walker and returns 0, the shove radius stays 0.3 (S[58] 0), the clock is never frozen', () => {
    for (const [n, go] of starts.entries()) {
      const p = go(); let min = 1e9, last = -1;
      for (let k = 0; k < 60 * 10; k++) {
        g.step(DT, p[0], FA, p[1]); assert.equal(ST[1], 5); assert.ok(ST[56] > last, 'the clock runs ' + k); last = ST[56]; min = Math.min(min, gap(p));
        const w = Float64Array.from([p[0], FA, p[1]]), r = g.collide(w, REG); assert.equal(r, 0, 'collide resolved, start ' + n + ' frame ' + k); assert.ok(w[0] == p[0] && w[1] == FA && w[2] == p[1], 'the walker was shoved, start ' + n + ' frame ' + k);
        assert.equal(ST[58], 0);
      }
      assert.ok(min > SAFE, 'start ' + n + ': closest sphere centre ' + min.toFixed(3) + ' m <= ' + SAFE);
    }
    g.reset();
  });
  await t('giant ending: the chosen arm reaches the target the whole ending (no clamped limb at all, wrist exact) for walkers entering at 2.6, 3.2 and 3.95 m; the legs fold without over-extending', () => {
    for (const [n, go] of starts.slice(0, 3).entries()) { // the floor-edge starts are NOT here: with the giant jammed against the edge a planted hand lies under a shoulder and the arm over-folds (measured: d0 1.9 m < the 4.14 m fold limit); see the report
      const p = go(), a = ST[62];
      for (let k = 0; k < 60 * 10; k++) { g.step(DT, p[0], FA, p[1]); for (let i = 0; i < 4; i++) assert.equal(IKA[3 * i + 2], 0, 'limb ' + i + ' clamped at E ' + ST[56].toFixed(2) + ' start ' + n + ' (chosen arm ' + a + ')'); }
      const m = 7 + 3 * a, w = [X[m * 7], X[m * 7 + 2]]; assert.ok(Math.hypot(w[0] - ST[20], w[1] - ST[21]) < 0.01, 'hand at its target, start ' + n);
    }
    g.reset();
  });
  await t('giant ending: the hand: at E = 2 it hangs >= 5 m above the floor, at E = 5.5 its plinth rests on the floor (centre 1 m up, +-2 cm) at the target (+-1 cm), from then on it stays; the other hand never moves', () => {
    const p = begin(3.2), a = ST[62], o = 1 - a, H = [ST[20], ST[21]], s0 = hand(), other = [X[(7 + 3 * o) * 7], X[(7 + 3 * o) * 7 + 1], X[(7 + 3 * o) * 7 + 2]];
    to(2, p); assert.ok(hand().y - (FA + 1) >= 5, 'hand ' + (hand().y - (FA + 1)) + ' m above the floor at E 2');
    to(5.5, p); const h = hand(); assert.ok(Math.abs(h.y - (FA + 1)) <= 0.02, 'resting height ' + (h.y - FA)); assert.ok(Math.hypot(h.x - H[0], h.z - H[1]) < 0.01, 'at the target ' + Math.hypot(h.x - H[0], h.z - H[1]));
    to(9.5, p); assert.ok(Math.abs(hand().y - (FA + 1)) <= 0.02 && Math.hypot(hand().x - H[0], hand().z - H[1]) < 0.01);
    assert.deepEqual([X[(7 + 3 * o) * 7], X[(7 + 3 * o) * 7 + 1], X[(7 + 3 * o) * 7 + 2]], other, 'the other hand stays planted'); g.reset();
  });
  await t('giant ending: the wrapper keeps the ending clock running while the walker is held bad: with settle() always failing and the walker pressed into a plinth every frame (gok = 0) ST[56] still advances one frame at a time', () => {
    w.setD([0, 0, 0]); const P = new Float64Array(6), RC = 424242; P[1] = FA; w.frame(DT, P, () => 0, 1, RC); // rc differs from any earlier caller: the giant is reset and the wrapper is in a known state
    hold(); const s = spot(3.2); P[0] = s[0]; P[1] = FA; P[2] = s[1];
    for (let k = 0; k < 120 && ST[1] != 5; k++) assert.equal(w.frame(DT, P, () => 0, 1, RC), 1);
    assert.equal(ST[1], 5); for (let k = 0; k < 6; k++) w.frame(DT, P, () => 0, 1, RC);
    // the first ground point around the giant where collide() moves the walker (a plinth within the 0.3 m shove)
    const q = new Float64Array(3), c = new Float64Array(3); let found = 0;
    for (let a = -20; a <= 20 && !found; a += 0.25) for (let b = -20; b <= 20 && !found; b += 0.25) { q[0] = ST[4] + a; q[1] = FA; q[2] = ST[5] + b; c.set(q); g.collide(c, REG); if (c[0] != q[0] || c[2] != q[2]) found = 1; }
    assert.ok(found, 'the walker can be pressed into the kneeling giant');
    const t0 = ST[56]; let bad = 0;
    for (let k = 0; k < 30; k++) { P[0] = q[0]; P[1] = FA; P[2] = q[2]; bad += w.frame(DT, P, () => 1, 1, RC) == 0 ? 1 : 0; }
    assert.equal(bad, 30, 'the frame reports the giant frozen (unresolved) every frame'); assert.ok(Math.abs(ST[56] - (t0 + 30 * DT)) < 1e-9, 'the clock ran ' + (ST[56] - t0) + ' s of 0.5 s');
    w.reset(); w.setD([0, 0, 0]);
  });
  await t('giant ending: the kneel: by E = 3.5 the head top is >= 4 m (the pelvis drop) lower than at E = 0 and stays there, the feet draw back 7 m while their contacts stay planted (LIMB unchanged)', () => {
    const p = begin(3.2), top0 = headTop(), f0 = [13, 16].map((m) => [X[m * 7], X[m * 7 + 2]]), L0 = [24, 25, 36, 37].map((k) => LIMB[k]);
    to(3.5, p); const top1 = headTop(); assert.ok(top0 - top1 >= KNEEL, 'head top lowered by ' + (top0 - top1)); // the pelvis alone drops KNEEL m; the lean and the nod only lower the head further
    for (let i = 0; i < 2; i++) { const m = [13, 16][i], mv = Math.hypot(X[m * 7] - f0[i][0], X[m * 7 + 2] - f0[i][1]); const ring = Math.hypot(X[m * 7] - 108, X[m * 7 + 2] * E), rcl = 24.2 + 3 * E - E * (3 + Math.hypot(SH[m * 8], SH[m * 8 + 2])); assert.ok(mv >= 5 && mv <= FEET + 0.2, 'foot ' + i + ' moved ' + mv); assert.ok(ring <= rcl + 1e-6, 'foot ' + i + ' ring ' + ring + ' of ' + rcl + ' (the whole plinth stays on the flat floor)'); }
    assert.deepEqual([24, 25, 36, 37].map((k) => LIMB[k]), L0, 'the contacts stay planted'); to(9, p); assert.ok(Math.abs(headTop() - top1) < 0.05, 'it stays down');
    g.reset();
  });
};
