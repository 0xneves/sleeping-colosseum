// The giant's ENDING (src/giant.js, mode 5), simulation side: the trigger, the one-way latch, the clock the page reads, determinism, and (steps 2 and 3) the kneel, the lowered hand and the wrapper. Pure, Node only.
// Slots are read as literals, exactly as the release page does: ST[1] = mode (5 = ending), ST[56] = the ending clock in seconds (from 0 at the moment the mode becomes 5), ST[30] = horizontal distance to the nearest mass, ST[62] = the hand that goes down.
import assert from 'node:assert/strict';
import * as g from '../src/giant.js';
import * as w from '../src/giantw.js';

const { ST, X, LIMB, EV } = g, DT = 1 / 60, FA = 5.8, E = 45 / 35;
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
  const DEG = Math.PI / 180, LG = 4.4, sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const yr = (i) => { const b = obb(i); let lo = 1e9, hi = -1e9; for (let k = 0; k < 8; k++) { const y = b.c[1] + (k & 1 ? 1 : -1) * b.a[0][1] * b.h[0] + (k & 2 ? 1 : -1) * b.a[1][1] * b.h[1] + (k & 4 ? 1 : -1) * b.a[2][1] * b.h[2]; lo = Math.min(lo, y); hi = Math.max(hi, y); } return [lo, hi]; }; // lowest and highest corner of mass i
  const endsOf = (i) => { const b = obb(i), y = b.a[1], h = b.h[1]; return [[0, 1, 2].map((k) => b.c[k] - y[k] * h), [0, 1, 2].map((k) => b.c[k] + y[k] * h)]; }; // the two ends of a bone box along its axis
  const joints = (up, lo) => { const A = endsOf(up), B = endsOf(lo); let best = 1e9, r; for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { const d = Math.hypot(...sub3(A[i], B[j])); if (d < best) { best = d; r = { knee: [0, 1, 2].map((k) => (A[i][k] + B[j][k]) / 2), hip: A[1 - i], ank: B[1 - j] }; } } return r; }; // joint = where the two boxes meet; the far ends are the hip (or shoulder) and the ankle (or wrist)
  const headTop = () => { const b = obb(4); let m = -1e9; for (let k = 0; k < 8; k++) m = Math.max(m, b.c[1] + (k & 1 ? 1 : -1) * b.a[0][1] * b.h[0] + (k & 2 ? 1 : -1) * b.a[1][1] * b.h[1] + (k & 4 ? 1 : -1) * b.a[2][1] * b.h[2]); return m; };
  const to = (E, p) => { while (ST[56] < E - 1e-9) g.step(DT, p[0], FA, p[1]); }; // run the ending to clock E (a whole number of frames, to within one)
  const begin = (d) => { hold(); const p = spot(d); assert.ok(until5(p, 120)); return p; };
  // a walker standing at the floor edge (ring 20.5, north / south of the floor centre): the giant is blocked by the edge, comes to < 4 m and the hand target is pulled in by the floor clamp
  const edge = (s) => { g.setGround(g.arenaGround); g.reset(); const q = [108, s * 15.94]; for (let k = 0; k < 60 * 120 && ST[1] != 5; k++) g.step(DT, q[0], FA, q[1]); assert.equal(ST[1], 5, 'the edge walker reaches the ending'); return q; };
  // the giant comes to a walker who waits (fixed, hall-local ring 18..23 off the arena centre): the ending begins by itself with almost no hold. 113.953 / 17.279 = the harness's recorded case (world 220.953 / 37.279, D = 107 / 20), seek 30 s
  const wait = (t1, x, z) => { g.setGround(g.arenaGround); g.seek(t1, x, FA, z); for (let k = 0; k < 60 * 120 && ST[1] != 5; k++) g.step(DT, x, FA, z); assert.equal(ST[1], 5, 'the waiting walker reaches the ending'); return [x, z]; };
  const starts = [() => begin(2.6), () => begin(3.2), () => begin(3.95), () => edge(1), () => edge(-1), () => wait(30, 113.953, 17.279)];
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
  await t('giant ending: no clamped limb the whole ending and the hand exact at its target, and from E = 5.5 the lowered arm\'s elbow is no higher than its shoulder (and never above the head top), for every start: walkers entering at 2.6, 3.2 and 3.95 m of a hold, two at the floor edge and one the giant comes to', () => {
    for (const [n, go] of starts.entries()) {
      const p = go(), a = ST[62];
      for (let k = 0; k < 60 * 10; k++) {
        g.step(DT, p[0], FA, p[1]); for (let i = 0; i < 4; i++) assert.equal(IKA[3 * i + 2], 0, 'limb ' + i + ' clamped at E ' + ST[56].toFixed(2) + ' start ' + n + ' (chosen arm ' + a + ')');
        const j = joints(5 + 3 * a, 6 + 3 * a); assert.ok(j.knee[1] < yr(4)[1], 'the elbow stays below the head top, start ' + n + ' E ' + ST[56].toFixed(2)); if (ST[56] >= 5.5) assert.ok(j.knee[1] <= j.hip[1] + 0.05, 'the lowered arm\'s elbow is not above its shoulder: ' + (j.knee[1] - j.hip[1]).toFixed(2) + ' m, start ' + n + ' E ' + ST[56].toFixed(2));
      }
      const m = 7 + 3 * a, w = [X[m * 7], X[m * 7 + 2]]; assert.ok(Math.hypot(w[0] - ST[20], w[1] - ST[21]) < 0.01, 'hand at its target, start ' + n);
    }
    g.reset();
  });
  await t('giant ending: the hand: at E = 2 it hangs >= 3.9 m above the floor (the lift is 4 m: more over-folds the arm against its shoulder when the giant comes to a waiting walker), at E = 5.5 its plinth rests on the floor (centre 1 m up, +-2 cm) at the target (+-1 cm), from then on it stays; the other hand never moves', () => {
    const p = begin(3.2), a = ST[62], o = 1 - a, H = [ST[20], ST[21]], s0 = hand(), other = [X[(7 + 3 * o) * 7], X[(7 + 3 * o) * 7 + 1], X[(7 + 3 * o) * 7 + 2]];
    to(2, p); assert.ok(hand().y - (FA + 1) >= 3.9, 'hand ' + (hand().y - (FA + 1)) + ' m above the floor at E 2');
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
  await t('giant ending: a real kneel from E = 3.5 on (held to the end): each shin lies back along the floor (its lowest corner within the standing feet\'s dip 1.7 m below and 0.3 m above the floor, the foot >= 0.8 shin lengths behind the knee), each thigh rises >= 50 deg to the hip with the interior knee angle <= 105 deg, the pelvis top is below both shoulder tops, the torso stays >= 35 deg up, the head is lower than at E = 0, the contacts stay planted, the plinths stay on the flat floor', () => {
    const p = begin(3.2), top0 = headTop(), L0 = [24, 25, 36, 37].map((k) => LIMB[k]), fw = [Math.cos(ST[6]), Math.sin(ST[6])];
    for (const E1 of [3.5, 5.5, 9]) {
      to(E1, p);
      for (const [up, lo] of [[11, 12], [14, 15]]) {
        const j = joints(up, lo), tg = Math.hypot(j.hip[0] - j.knee[0], j.hip[2] - j.knee[2]), thigh = Math.atan2(j.hip[1] - j.knee[1], tg) / DEG, u = sub3(j.hip, j.knee), s = sub3(j.ank, j.knee), inner = Math.acos(dot3(u, s) / (Math.hypot(...u) * Math.hypot(...s))) / DEG;
        const low = yr(lo)[0] - FA; assert.ok(low >= -1.7 && low <= 0.3, 'E ' + E1 + ': the shin of ' + lo + ' rests on the floor, lowest corner ' + low.toFixed(2));
        assert.ok(s[0] * fw[0] + s[2] * fw[1] <= -0.8 * LG, 'E ' + E1 + ': the foot of ' + lo + ' lies behind the knee by ' + -(s[0] * fw[0] + s[2] * fw[1]));
        assert.ok(thigh >= 50, 'E ' + E1 + ': thigh ' + up + ' rises ' + thigh.toFixed(1) + ' deg'); assert.ok(inner <= 105, 'E ' + E1 + ': interior knee angle ' + inner.toFixed(1) + ' deg');
      }
      const c0 = obb(0).c, c1 = obb(1).c; assert.ok(yr(0)[1] < Math.min(yr(2)[1], yr(3)[1]), 'E ' + E1 + ': the hips are not the highest point'); assert.ok(Math.atan2(c1[1] - c0[1], Math.hypot(c1[0] - c0[0], c1[2] - c0[2])) / DEG >= 35, 'E ' + E1 + ': the torso stays raised');
      assert.ok(top0 - headTop() >= 3, 'E ' + E1 + ': the head is lower by ' + (top0 - headTop()));
      for (const m of [13, 16]) { const ring = Math.hypot(X[m * 7] - 108, X[m * 7 + 2] * E), rcl = 24.2 + 3 * E - E * (3 + Math.hypot(SH[m * 8], SH[m * 8 + 2])); assert.ok(ring <= rcl + 1e-4, 'plinth ' + m + ' ring ' + ring + ' of ' + rcl + ' (the whole plinth stays on the flat floor)'); }
    }
    assert.deepEqual([24, 25, 36, 37].map((k) => LIMB[k]), L0, 'the contacts stay planted');
    g.reset();
  });
};
