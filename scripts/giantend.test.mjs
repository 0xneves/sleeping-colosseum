// The giant's ENDING (src/giant.js, mode 5), simulation side: the trigger, the one-way latch, the clock the page reads, determinism, and (steps 2 and 3) the kneel, the lowered hand and the wrapper. Pure, Node only.
// Slots are read as literals, exactly as the release page does: ST[1] = mode (5 = ending), ST[56] = the ending clock in seconds (from 0 at the moment the mode becomes 5), ST[30] = horizontal distance to the nearest mass, ST[62] = the hand that goes down.
import assert from 'node:assert/strict';
import * as g from '../src/giant.js';

const { ST, X, LIMB, EV } = g, DT = 1 / 60, FA = 5.8;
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
};
