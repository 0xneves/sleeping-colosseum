// The stone giant (src/giant.js): pure animation core. Every case is deterministic (fixed 1/60 s steps, seeded rng); geometry checks are independent of the module's own boxes (rebuilt from the exported transforms + shape table).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PerformanceObserver } from 'node:perf_hooks';
import * as g from '../src/giant.js';
import { rng } from '../src/util.js';

const { X, SH, ST, LIMB, IKA, EV, I } = g, DT = 1 / 60, NM = 17, FA = 5.8, E = 45 / 35, DEG = Math.PI / 180;
const REG = new Float64Array([108, 0, 25, 25 / E]); // the flat floor ellipse (r < 25 in layout.js' r = hypot(x - 108, z * 45/35))
const MOUTH = [84.4, FA, -6.3]; // arena respawn point rs
const hold = (x, z) => () => [x, FA, z];
// the long scenario: vomitory (dormant), step onto the floor, stand still (wake, rise, turn, walk, hold), walk away sideways (follow again), stand
const SCEN = (t) => t < 6 ? [80 + t * 0.7, FA, -6.3] : t < 8 ? [84.2 + (t - 6) * 2.1, FA, -6.3] : t < 80 ? [88.4, FA, -6.3] : t < 90 ? [88.4 - (t - 80) * 0.6, FA, -6.3 + (t - 80) * 1.9] : [82.4, FA, 12.7];
const TEND = 190;
const run = (w, secs, f, ground) => {
  g.setGround(ground || g.arenaGround); g.reset();
  for (let k = 0, n = Math.round(secs / DT); k < n; k++) { const t = k * DT, p = w(t); g.step(DT, p[0], p[1], p[2]); f && f(t, k); }
  g.setGround(g.arenaGround);
};
// oriented box i from the exported transform: centre, 3 unit axes (columns of the rotation), half extents
const obb = (i) => {
  const [x, y, z, w] = [X[i * 7 + 3], X[i * 7 + 4], X[i * 7 + 5], X[i * 7 + 6]];
  return { c: [X[i * 7], X[i * 7 + 1], X[i * 7 + 2]], a: [[1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)], [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)], [2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)]], h: [SH[i * 8], SH[i * 8 + 1], SH[i * 8 + 2]] };
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const corners = (b) => { const o = []; for (let k = 0; k < 8; k++) { const s = [k & 1 ? 1 : -1, k & 2 ? 1 : -1, k & 4 ? 1 : -1]; o.push([0, 1, 2].map((d) => b.c[d] + b.a[0][d] * s[0] * b.h[0] + b.a[1][d] * s[1] * b.h[1] + b.a[2][d] * s[2] * b.h[2])); } return o; };
// SAT penetration depth between two boxes (0 when separated): min overlap over the 15 axes
const pen = (A, B) => {
  const d = [B.c[0] - A.c[0], B.c[1] - A.c[1], B.c[2] - A.c[2]]; let m = 1e9;
  const ax = [...A.a, ...B.a]; for (const p of A.a) for (const q of B.a) { const c = crs(p, q), l = Math.hypot(...c); if (l > 1e-6) ax.push([c[0] / l, c[1] / l, c[2] / l]); }
  for (const u of ax) {
    const ra = A.h[0] * Math.abs(dot(u, A.a[0])) + A.h[1] * Math.abs(dot(u, A.a[1])) + A.h[2] * Math.abs(dot(u, A.a[2])), rb = B.h[0] * Math.abs(dot(u, B.a[0])) + B.h[1] * Math.abs(dot(u, B.a[1])) + B.h[2] * Math.abs(dot(u, B.a[2]));
    m = Math.min(m, ra + rb - Math.abs(dot(u, d)));
    if (m <= 0) return 0;
  }
  return m;
};
const pdist = (b, p) => { // exact point-to-box distance (0 inside)
  const d = [p[0] - b.c[0], p[1] - b.c[1], p[2] - b.c[2]]; let s = 0;
  for (let k = 0; k < 3; k++) { const e = Math.max(0, Math.abs(dot(d, b.a[k])) - b.h[k]); s += e * e; }
  return Math.sqrt(s);
};
const lattice = (b, n) => { const o = []; for (let i = 0; i <= n[0]; i++) for (let j = 0; j <= n[1]; j++) for (let k = 0; k <= n[2]; k++) { const s = [i / n[0] * 2 - 1, j / n[1] * 2 - 1, k / n[2] * 2 - 1]; o.push([0, 1, 2].map((d) => b.c[d] + b.a[0][d] * s[0] * b.h[0] + b.a[1][d] * s[1] * b.h[1] + b.a[2][d] * s[2] * b.h[2])); } return o; };
const lowest = (i) => Math.min(...corners(obb(i)).map((c) => c[1]));
// nearest horizontal distance walker -> giant, by a fine lattice over every box (independent of g.near)
const nearest = (wx, wz) => { let m = 1e9; for (let i = 0; i < NM; i++) for (const p of lattice(obb(i), [8, 16, 8])) m = Math.min(m, Math.hypot(p[0] - wx, p[2] - wz)); return m; };
const depth = (i, j) => { let a = i, b = j, n = 0; const P = (k) => SH[k * 8 + 7]; const path = (k) => { const o = []; for (; k >= 0; k = P(k)) o.push(k); return o; }; const A = path(i), B = path(j); for (let x = 0; x < A.length; x++) { const y = B.indexOf(A[x]); if (y >= 0) return x + y; } return 9; };
const SPH = [0.3, 0.9, 1.5];
const clear = (p) => { let m = 1e9; for (let i = 0; i < NM; i++) { const b = obb(i); for (const h of SPH) m = Math.min(m, pdist(b, [p[0], p[1] + h, p[2]]) - 0.3); } return m; };
const finite = () => { for (const a of [X, IKA, ST, LIMB]) for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false; return true; };

const REF = { mesh: '262878/139896/f98cb62f', seek: ['811726e5', '459811aa', '9c88fb14', '0aa03cf7', '265210e4', '4ffec81b', '8d6a4e9f', 'b8639d53', '7ba6d5f2'], walk: ['03f2c538', '73368478'] }; // re-recorded for the round-3 polish (higher swing arc, deeper footfall dip, merged leg slabs, flora on stone only, lit face, shard debris)
export default async (t) => {
  await t('giant: layout, 17 masses with parent chains, asymmetry data and the unit rotation/quaternion layout', () => {
    g.reset();
    assert.equal(X.length, NM * 7); assert.equal(SH.length, NM * 8);
    for (let i = 0; i < NM; i++) {
      const q = Math.hypot(X[i * 7 + 3], X[i * 7 + 4], X[i * 7 + 5], X[i * 7 + 6]); assert.ok(Math.abs(q - 1) < 1e-6, 'unit quaternion ' + i);
      const p = SH[i * 8 + 7]; assert.ok(i == 0 ? p == -1 : p >= 0 && p < i, 'parent ' + i); assert.ok(SH[i * 8] > 0 && SH[i * 8 + 1] > 0 && SH[i * 8 + 2] > 0);
    }
    assert.ok(SH[8 * 8] > SH[5 * 8] + 0.4, 'right arm heavier'); assert.ok([...Array(NM).keys()].some((i) => SH[i * 8 + 6]), 'a broken corner');
    assert.equal(new Set([...Array(NM).keys()].map((i) => SH[i * 8 + 5])).size, NM, 'distinct seeds');
  });

  await t('giant: wake trigger = on the flat floor (r < 24 of 25); the vomitory and the mouth point rs stay dormant; rise 12..16 s; dormant is a low broken ruin (<= 7.2 m, boxes sunk <= 1.1 m), lying against the east tiers', () => {
    const r = (p) => Math.hypot(p[0] - 108, p[2] * E);
    assert.ok(r(MOUTH) > 24 && r(MOUTH) < 25, 'rs is just before the wake zone: r ' + r(MOUTH));
    for (const w of [[70, FA, -6.3], [78, FA, -6.3], MOUTH, [83.9, FA, -6.3]]) {
      g.reset(); for (let k = 0; k < 600; k++) g.step(DT, ...w);
      assert.equal(ST[I.MODE], 0, 'dormant for ' + w); assert.equal(ST[I.P], 0);
    }
    g.reset(); let top = 0; for (let i = 0; i < NM; i++) top = Math.max(top, ...corners(obb(i)).map((c) => c[1] - FA)); assert.ok(top <= 7.2, 'dormant top ' + top.toFixed(2));
    const lo = Math.min(...[...Array(NM).keys()].map((i) => lowest(i))); assert.ok(lo > FA - 4 && lo < FA - 2, 'dormant half-buried: the deepest corner 2..4 m into the floor ' + (lo - FA));
    g.reset(); g.step(DT, 83.9, FA, -6.3); assert.equal(ST[I.MODE], 0); g.step(DT, 87, FA, -6.3); assert.equal(ST[I.MODE], 1, 'wakes on the frame the walker is on the floor');
    let t1 = -1; for (let k = 2; k < 60 * 20; k++) { g.step(DT, 87, FA, -6.3); if (t1 < 0 && ST[I.MODE] >= 2) t1 = k * DT; } const t0 = 2 * DT;
    assert.ok(t1 - t0 >= 12 && t1 - t0 <= 16, 'rise ' + (t1 - t0).toFixed(2) + ' s');
  });

  // the rise is a HEAVE: shudder, columns plant one by one, press, a catch and sink halfway, feet draw in, final lift, lintels settle, head last
  const HEAVE = (() => { // one recording of the rise with a far walker
    g.reset(); const o = { P: [], pel: [], sh: [], hd: [], mode: [], air: 0, sp: 0, lastC: null, pen: 0, pw: '', cnt: 0 }, W = [88, FA, -6.3];
    for (let k = 0; k < 60 * 17; k++) {
      g.step(DT, ...W); const tm = (k + 1) * DT;
      o.P.push(ST[I.P]); o.pel.push(ST[I.PY] - FA); o.sh.push(X[1 * 7 + 1] - FA); o.hd.push((() => { const b = obb(1), c = obb(4); return [0, 1, 2].reduce((s2, d) => s2 + (c.c[d] - b.c[d]) * b.a[2][d], 0); })()); o.mode.push(ST[I.MODE]);
      let air = 0; for (let i = 0; i < 4; i++) air += LIMB[i * 12 + 7]; o.air = Math.max(o.air, air);
      const c = [7, 10, 13, 16].map((m) => [X[m * 7], X[m * 7 + 1], X[m * 7 + 2]]); if (o.lastC) for (let i = 0; i < 4; i++) o.sp = Math.max(o.sp, Math.hypot(c[i][0] - o.lastC[i][0], c[i][1] - o.lastC[i][1], c[i][2] - o.lastC[i][2]) / DT); o.lastC = c;
      if (k % 6 == 0) for (let i = 0; i < NM; i++) for (let j = i + 1; j < NM; j++) if (depth(i, j) > 2) { const d = pen(obb(i), obb(j)); if (d > o.pen) { o.pen = d; o.pw = i + '-' + j + '@' + tm.toFixed(1); } }
    }
    g.reset(); return o;
  })();
  await t('giant rise: monotone progress 0 -> 1 in 12..16 s, one limb airborne at a time, pelvis and shoulders lift, the head lifts last', () => {
    const H = HEAVE; for (let k = 1; k < H.P.length; k++) assert.ok(H.P[k] >= H.P[k - 1]); assert.equal(H.P[H.P.length - 1], 1); assert.ok(H.air <= 1, 'airborne ' + H.air);
    const n = H.P.length, last = (a) => a[n - 1], first = (a) => a[0], at = (a, f) => { const t = first(a) + (last(a) - first(a)) * f; for (let k = 0; k < n; k++) if ((last(a) > first(a) ? a[k] >= t : a[k] <= t)) return k * DT; return 99; };
    const tp = at(H.pel, 0.9), ts = at(H.sh, 0.9), th = at(H.hd, 0.5); console.log(`     giant rise: pelvis 90% at ${tp.toFixed(1)} s, shoulders 90% at ${ts.toFixed(1)} s, head 50% at ${th.toFixed(1)} s`);
    assert.ok(tp < th && ts < th, 'the head lifts last'); assert.ok(last(H.pel) - first(H.pel) > 5.5 && last(H.sh) - first(H.sh) > 12, 'pelvis and shoulders rise');
  });
  await t('giant rise: a catch halfway (shoulder height falls by >= 0.25 m after a local peak around P 0.5-0.6, then climbs on), a first shudder, no sudden jumps', () => {
    const H = HEAVE; let k0 = H.P.findIndex((p) => p >= 0.5), k1 = H.P.findIndex((p) => p >= 0.62), pk = -1e9, dip = 0;
    for (let k = k0; k < k1; k++) { pk = Math.max(pk, H.sh[k]); dip = Math.max(dip, pk - H.sh[k]); } assert.ok(dip >= 0.25, 'sink ' + dip.toFixed(2)); assert.ok(H.sh[H.sh.length - 1] > pk + 4, 'climbs on');
    const ks = H.P.findIndex((p) => p >= 0.05), kd = H.P.findIndex((p) => p >= 0.12); let lo = 1e9, hi = -1e9; for (let k = ks; k < kd; k++) { lo = Math.min(lo, H.pel[k]); hi = Math.max(hi, H.pel[k]); } assert.ok(hi - lo >= 0.05, 'shudder ' + (hi - lo)); assert.ok(hi - lo < 0.5);
    for (let k = 1; k < H.pel.length; k++) assert.ok(Math.abs(H.pel[k] - H.pel[k - 1]) < 0.12, 'pelvis step ' + (H.pel[k] - H.pel[k - 1]));
  });
  await t('giant rise: nothing passes through anything (non-adjacent masses penetrate <= 0.5 m, sampled every 0.1 s), hands and feet move <= 5.5 m/s, dormant max height 7.2 m', () => {
    console.log(`     giant rise: max non-adjacent interpenetration ${HEAVE.pen.toFixed(2)} m (${HEAVE.pw}), max contact speed ${HEAVE.sp.toFixed(2)} m/s`);
    assert.ok(HEAVE.pen <= 0.5, 'rise interpenetration ' + HEAVE.pen + ' ' + HEAVE.pw); assert.ok(HEAVE.sp <= 5.5, 'speed ' + HEAVE.sp);
    g.reset(); let top = 0; for (let i = 0; i < NM; i++) top = Math.max(top, ...corners(obb(i)).map((c) => c[1] - FA)); assert.ok(top <= 7.2, 'dormant max height ' + top);
  });

  // one recording of a walk: the walker stands 22 s, then backs away slowly (the giant follows until its contacts reach the floor margin)
  const WALK = (() => {
    const o = { n: 0, lean: 1e9, fa: 1e9, drop: 1e9, up: [1e9, 0], tpk: 1e9, sp: 0, st: 0, pl: [], hs: null, he: null, bow: 0, hp: 0, torso: [] }, W = (t) => (t < 22 ? [88, FA, -6.3] : t < 100 ? [Math.max(60, 88 - (t - 22) * 0.5), FA, -6.3] : [76, FA, -6.3]);
    let prev = -1, t0 = 0, pk = 0, tk = 0, last = null, seen = 0;
    run(W, 190, (tm) => {
      const a = ST[I.SWL], m = ST[I.MODE], c = [7, 10, 13, 16].map((q) => [X[q * 7], X[q * 7 + 1], X[q * 7 + 2]]);
      if (m >= 2 && last) for (let i = 0; i < 4; i++) o.sp = Math.max(o.sp, Math.hypot(c[i][0] - last[i][0], c[i][1] - last[i][1], c[i][2] - last[i][2]) / DT);
      last = c;
      if (m < 2) { prev = -1; return; }
      if (a >= 0 && prev < 0) { t0 = tm; pk = 0; tk = 0; o.n++; o.lean = Math.min(o.lean, -ST[16] * (a & 1 ? -1 : 1)); o.fa = Math.min(o.fa, a < 2 ? -ST[17] : ST[17]); o.drop = Math.min(o.drop, ST[46]); o.st = Math.max(o.st, ST[45]); }
      if (a >= 0) { const y = X[(7 + 3 * a) * 7 + 1] - 1 - LIMB[a * 12 + 11]; if (y > pk) { pk = y; tk = tm - t0; } }
      if (a < 0 && prev >= 0) { o.up = [Math.min(o.up[0], pk), Math.max(o.up[1], pk)]; o.tpk = Math.min(o.tpk, tk / (tm - t0)); }
      prev = a; for (; seen < ST[I.EVN]; seen++) o.pl.push([tm, ST[I.OX], ST[I.OZ]]);
      if (m == 4) { o.hs = Math.max(o.hs || 0, ST[I.HTOP] - FA); o.he = ST[I.HTOP] - FA; o.bow = ST[49]; o.hp = ST[I.HP]; }
    });
    return o;
  })();
  await t('giant walk: before every lift the body leans (>= 1.5 m sideways onto the support side, >= 0.8 m fore-aft) and DROPS (>= 1.2 m); the shift and drop together are >= 2 m', () => {
    const o = WALK; console.log(`     giant walk: ${o.n} lifts, min lateral lean ${o.lean.toFixed(2)} m, min fore-aft lean ${o.fa.toFixed(2)} m, min body drop ${o.drop.toFixed(2)} m, longest stride ${o.st.toFixed(2)} m`);
    assert.ok(o.n >= 12); assert.ok(o.lean >= 1.5, 'lean ' + o.lean); assert.ok(o.fa >= 0.8, 'fore-aft lean ' + o.fa); assert.ok(o.drop >= 1.2, 'drop ' + o.drop); assert.ok(Math.hypot(o.lean, o.drop) >= 2, 'shift and drop ' + Math.hypot(o.lean, o.drop)); assert.ok(o.st <= 5.2, 'stride ' + o.st);
  });
  await t('giant walk: the lifted hand/foot rises 2..3.4 m and hangs, the lift is slow and the plant quick (peak after >= 55% of the swing), contact speed <= 6.5 m/s (a fast final drop)', () => {
    const o = WALK; console.log(`     giant walk: lift height ${o.up.map((v) => v.toFixed(2))} m, earliest peak at ${(o.tpk * 100).toFixed(0)}% of the swing, peak contact speed ${o.sp.toFixed(2)} m/s`);
    assert.ok(o.up[0] >= 2 && o.up[1] <= 3.4, 'lift ' + o.up); assert.ok(o.tpk >= 0.55, 'peak at ' + o.tpk); assert.ok(o.sp <= 6.5, 'speed ' + o.sp);
  });
  await t('giant walk: the body really travels (0.45..0.9 m/s over a run of 8 consecutive footfalls)', () => {
    const p = WALK.pl; let best = 0;
    for (let i = 0; i < p.length; i++) for (let j = i + 8; j < p.length; j++) { if (p[j][0] - p[j - 1][0] > 4) break; best = Math.max(best, Math.hypot(p[j][1] - p[i][1], p[j][2] - p[i][2]) / (p[j][0] - p[i][0])); }
    console.log(`     giant walk: best average body speed over 8 footfalls ${best.toFixed(2)} m/s`); assert.ok(best >= 0.45 && best <= 0.9, 'speed ' + best);
  });
  await t('giant hold: it settles and bows its head and chest toward the walker (head top lowers >= 2.5 m, head pitch <= -29 deg, bow complete, head still within limits)', () => {
    const o = WALK; console.log(`     giant hold: head top ${o.hs.toFixed(2)} -> ${o.he.toFixed(2)} m above the floor, bow ${o.bow.toFixed(2)}, head pitch ${(o.hp / DEG).toFixed(1)} deg`);
    assert.ok(o.hs - o.he >= 2.5, 'head top lowered by ' + (o.hs - o.he)); assert.ok(o.hp <= -29 * DEG && o.hp >= -35 * DEG - 1e-9, 'pitch ' + o.hp / DEG); assert.ok(o.bow >= 0.9, 'bow ' + o.bow);
  });
  // one recording of the long scenario shared by the cases below
  const R = { n: 0, drift: 0, swings: [], air: 0, under: 1e9, below: 1e9, ground: 0, headTop: [], pel: [], hy: 0, hp: 0, hv: 0, tr: 0, bad: 0, maxd: 0, mind: 1e9, ang: [1e9, 0], clamped: 0, nan: 1, cont: 1e9 };
  const record = (ground) => {
    const O = { rise: 1e9, drift: 0, swings: [], air: 0, below: 1e9, pel: [1e9, -1e9], head: [1e9, -1e9], hy: 0, hp: 0, hv: 0, tr: 0, fin: 1, ik: [1e9, 0, 1e9, 0, 0], tf: [], frames: 0, mode: new Set(), contacts: 0 };
    const ref = [null, null, null, null], st = [-1, -1, -1, -1], prev = { hy: 0, h: Math.PI };
    const gf = ground || g.arenaGround;
    run(SCEN, TEND, (tm, k) => {
      O.frames++; O.mode.add(ST[I.MODE]); if (ST[I.MODE] >= 2 && O.rise > tm) O.rise = tm; if (!finite()) O.fin = 0;
      let air = 0;
      for (let i = 0; i < 4; i++) {
        const sw = LIMB[i * 12 + 7], m = 7 + 3 * i, c = [X[m * 7], X[m * 7 + 1], X[m * 7 + 2]];
        air += sw;
        if (sw) { if (st[i] < 0) st[i] = tm; ref[i] = null; } else {
          if (st[i] >= 0) { O.swings.push([i, st[i], tm]); st[i] = -1; }
          if (!ref[i]) ref[i] = c; O.drift = Math.max(O.drift, Math.hypot(c[0] - ref[i][0], c[1] - ref[i][1], c[2] - ref[i][2]));
        }
        if (ST[1] >= 2) O.below = Math.min(O.below, lowest(m) - gf(c[0], c[2])); // (the buried dormant and rising contacts are below the floor on purpose)
        O.ik[0] = Math.min(O.ik[0], IKA[i * 3 + 1]); O.ik[1] = Math.max(O.ik[1], IKA[i * 3 + 1]); O.clamped = (O.clamped || 0) + IKA[i * 3 + 2];
        O.ik[4] = Math.max(O.ik[4], IKA[i * 3] / (i < 2 ? 16 : 8.8)); O.ik[2] = Math.min(O.ik[2], IKA[i * 3] / (i < 2 ? 16 : 8.8));
        O.contacts = Math.max(O.contacts, Math.hypot(LIMB[i * 12] - 108, LIMB[i * 12 + 1] * E));
      }
      O.air = Math.max(O.air, air);
      if (ST[I.P] >= 1) { O.pel[0] = Math.min(O.pel[0], ST[I.PY] - FA); O.pel[1] = Math.max(O.pel[1], ST[I.PY] - FA); O.head[0] = Math.min(O.head[0], ST[I.HTOP] - FA); O.head[1] = Math.max(O.head[1], ST[I.HTOP] - FA); }
      if (ST[I.MODE] >= 2) { O.hy = Math.max(O.hy, Math.abs(ST[I.HY])); O.hv = Math.max(O.hv, Math.abs(ST[I.HY] - prev.hy) / DT); O.tr = Math.max(O.tr, Math.abs(((ST[I.H] - prev.h + Math.PI * 3) % (2 * Math.PI)) - Math.PI) / DT); }
      prev.hy = ST[I.HY]; prev.h = ST[I.H];
    }, ground);
    return O;
  };
  let base; const getBase = () => base || (base = record());

  await t('giant a: planted hands and feet never drift (<= 5 cm world space, plant to lift, rise included) over dormant -> rise -> turn -> walk -> hold -> walk again', () => {
    const O = getBase(); assert.ok(O.swings.length > 12, 'steps taken ' + O.swings.length); assert.ok(O.drift <= 0.05, 'drift ' + O.drift);
    assert.ok(O.fin, 'finite');
    assert.ok(O.mode.has(0) && O.mode.has(1) && O.mode.has(2) && O.mode.has(3) && O.mode.has(4), 'all modes visited ' + [...O.mode]);
  });

  await t('giant b: no hand or foot (lowest corner) ever below the ground it samples (2 cm), flat arena and a bumpy test ground', () => {
    assert.ok(getBase().below >= -0.02, 'flat ' + getBase().below);
    const bump = (x, z) => 5.8 + 0.7 * Math.sin(x * 0.35) * Math.cos(z * 0.3) + 0.002 * x;
    const B = record(bump); assert.ok(B.below >= -0.02, 'bumpy ' + B.below); assert.ok(B.drift <= 0.05, 'bumpy drift ' + B.drift);
    g.reset();
  });

  await t('giant c: IK always within reach and joint limits (raw distance <= chain length, never clamped, knee/elbow 30..160 deg, no NaN)', () => {
    const O = getBase(); assert.ok(O.ik[4] <= 0.985, 'reach ratio ' + O.ik[4].toFixed(3)); assert.ok(O.ik[2] >= 0.2588 * 0.99, 'fold ratio ' + O.ik[2].toFixed(3));
    assert.ok(O.ik[0] >= g.JLIM[0] - 1e-3 && O.ik[1] <= g.JLIM[1] + 1e-3, 'angles ' + O.ik.slice(0, 2)); assert.equal(O.clamped, 0, 'IK never had to clamp (would slide)'); assert.ok(O.fin);
  });

  await t('giant d: gait timing (cycle 7.6..9 s ~0.12 Hz, swing 1.9..2.1 s, one limb airborne at most) and body/head height bounds', () => {
    const O = getBase(); console.log(`     giant gait: ${O.swings.length} swings, pelvis ${O.pel.map((v) => v.toFixed(2))}, head top ${O.head.map((v) => v.toFixed(2))} m above the floor, turn max ${(O.tr / DEG).toFixed(2)} deg/s, head max ${(O.hv / DEG).toFixed(1)} deg/s`);
    assert.equal(O.air, 1, 'max airborne ' + O.air);
    for (const [, a, b] of O.swings) if (a > O.rise) assert.ok(b - a >= 1.9 && b - a <= 2.1, 'swing ' + (b - a).toFixed(2)); // the rise's own limb swings (2-4 s each) are tested separately
    const per = []; for (let i = 0; i < 4; i++) { const s = O.swings.filter((x) => x[0] == i); for (let k = 1; k < s.length; k++) if (s[k][1] - s[k - 1][1] < 12) per.push(s[k][1] - s[k - 1][1]); } // consecutive steps of a walk (a limb idle for longer was resting in a hold)
    per.sort((a, b) => a - b); assert.ok(per[0] >= 7.6, 'min period ' + per[0]); const med = per[per.length >> 1]; assert.ok(med >= 7.6 && med <= 9, 'median period ' + med);
    assert.ok(O.pel[0] >= 5.2 && O.pel[1] <= 9.9, 'pelvis height ' + O.pel); assert.ok(O.head[0] >= 18.5 && O.head[1] <= 28, 'head top (hunched walking .. standing) ' + O.head);
    // the sag: a footfall dents the body by a visible but modest amount and it recovers
    assert.ok(O.pel[1] - O.pel[0] >= 0.15 && O.pel[1] - O.pel[0] <= 4.8, 'sag + hunch + drop range ' + (O.pel[1] - O.pel[0]));
  });

  await t('giant e: footfall events: world position, time and strength in a small ring; strength 0..1; one per plant', () => {
    g.reset(); let seen = 0, last = -1; const ev = [];
    run(SCEN, 70, () => { const n = ST[I.EVN]; if (n > seen) { for (let k = seen; k < n; k++) { const s = (k % 8) * 5; ev.push([EV[s], EV[s + 1], EV[s + 2], EV[s + 3], EV[s + 4]]); } seen = n; } });
    assert.equal(EV.length, 40); assert.ok(ev.length >= 8, 'events ' + ev.length);
    for (const e of ev) { assert.ok(e[4] > 0.4 && e[4] <= 1); assert.ok(Math.hypot(e[0] - 108, e[2] * E) <= 22.001, 'inside the floor'); assert.ok(Math.abs(e[1] - FA) < 1e-6); assert.ok(e[3] > last); last = e[3]; }
  });

  await t('giant f: head limits (yaw +-75, pitch -35..+15 deg, <= 22 deg/s) and body turn rate <= 6 deg/s', () => {
    const O = getBase(); assert.ok(O.hy <= 75 * DEG + 1e-6, 'yaw ' + O.hy / DEG); assert.ok(O.hv <= 22 * DEG + 1e-6, 'head rate ' + O.hv / DEG); assert.ok(O.tr <= 6 * DEG * 1.001, 'turn rate ' + O.tr / DEG);
    g.reset(); let hp = [1e9, -1e9]; run(hold(92, 10), 60, () => { if (ST[I.MODE] >= 2) hp = [Math.min(hp[0], ST[I.HP]), Math.max(hp[1], ST[I.HP])]; });
    assert.ok(hp[0] >= -35 * DEG - 1e-9 && hp[1] <= 15 * DEG + 1e-9, 'pitch ' + hp);
    // the head leads: it has turned before the body has moved noticeably
    g.reset(); let headFirst = 0; run(hold(92, 10), 30, () => { if (ST[I.MODE] == 2 && Math.abs(ST[I.HY]) > 5 * DEG && Math.abs(ST[I.H] - Math.PI) < 1 * DEG) headFirst = 1; }); assert.ok(headFirst, 'head turns first');
  });

  await t('giant g: stops 10 m +- 1.5 from a stationary walker (never < 8 by its own motion), no limb plants within 3 m of the walker', () => {
    for (const w of [[88.4, -6.3], [93, 10], [96, -12]]) {
      let min = 1e9; const ev = []; let seen = 0;
      run(hold(w[0], w[1]), 150, (tm, k) => {
        if (k % 20 == 0 && ST[I.P] >= 1) min = Math.min(min, nearest(w[0], w[1]));
        const n = ST[I.EVN]; for (; seen < n; seen++) ev.push([EV[(seen % 8) * 5], EV[(seen % 8) * 5 + 2]]);
      });
      const fin = nearest(w[0], w[1]); console.log(`     giant hold at walker ${w}: nearest ${fin.toFixed(2)} m, min over run ${min.toFixed(2)} m, giant at ${ST[I.OX].toFixed(1)}, ${ST[I.OZ].toFixed(1)} heading ${(ST[I.H] / DEG).toFixed(0)} deg`);
      assert.ok(Math.abs(fin - 10) <= 1.5, w + ' final ' + fin.toFixed(2)); assert.ok(min >= 8, w + ' min ' + min.toFixed(2));
      for (const e of ev) assert.ok(Math.hypot(e[0] - w[0], e[1] - w[1]) >= 3, 'plant too close');
      assert.equal(ST[I.MODE], 4, 'holds');
    }
    // the walker closes in: the giant neither retreats nor attacks; a limb that would land within 3.7 m hovers instead of planting
    const w = [88.4, -6.3], wk = [...w]; let bad = 0, seen = 0, frz = 0;
    g.reset();
    for (let k = 0; k < 60 * 220; k++) {
      const tm = k * DT; if (tm > 100 && tm < 150) { const o = [ST[I.OX], ST[I.OZ]], d = Math.hypot(o[0] - wk[0], o[1] - wk[1]); if (d > 7) { wk[0] += (o[0] - wk[0]) / d * 0.9 * DT; wk[1] += (o[1] - wk[1]) / d * 0.9 * DT; } }
      g.step(DT, wk[0], FA, wk[1]); frz += ST[I.FRZ]; const n = ST[I.EVN]; for (; seen < n; seen++) { const s = (seen % 8) * 5; if (Math.hypot(EV[s] - wk[0], EV[s + 2] - wk[1]) < 3) bad++; }
    }
    assert.ok(seen > 6 && Math.hypot(ST[I.OX] - 119.5, ST[I.OZ]) > 3, 'it advanced');
    assert.equal(bad, 0, 'plants within 3 m of a walker who walks up to it');
    g.reset();
  });

  await t('giant h: colliders push the capsule out of every mass (static poses + moving giant, 1000+ seeded steps), never below ground, never out of the floor region, unresolved is reported', () => {
    const rd = rng(7); let n = 0, unres = 0;
    const probe = (p, inReg) => {
      const r = g.collide(p, REG); n++;
      assert.ok(p[1] >= g.arenaGround(p[0], p[2]) - 1e-9, 'not below ground');
      if (inReg) assert.ok(Math.hypot((p[0] - 108) / 25, (p[2]) / (25 / E)) <= 1 + 1e-9, 'inside the floor region');
      if (r) unres++; else assert.ok(clear(p) >= -0.003, 'capsule outside every mass, clearance ' + clear(p));
    };
    for (const T of [0, 6, 12, 21, 25.5, 30]) {
      g.seek(T, 88.4, FA, -6.3); // dormant, mid rise, rising, standing, strides
      for (let k = 0; k < 250; k++) { const c = [108 + (rd() - 0.5) * 36, 0, (rd() - 0.5) * 30]; if (Math.hypot((c[0] - 108) / 24, c[2] / (24 / E)) > 1) continue; probe(new Float64Array([c[0], FA + (rd() < 0.2 ? rd() * 2 : 0), c[2]]), 1); }
    }
    const nStatic = n; g.reset(); let mv = 0, tgt = 0; const p = new Float64Array([95, FA, -4]);
    for (let k = 0; k < 60 * 70; k++) { // the walker wanders, steering at a random contact / mass of the (moving) giant, so the collider really works
      if (k % 150 == 0) tgt = Math.floor(rd() * 4);
      const m = ST[I.P] >= 1 || k % 2 ? 7 + 3 * tgt : 1, mx = X[m * 7], mz = X[m * 7 + 2], d = Math.hypot(mx - p[0], mz - p[2]) || 1;
      p[0] += (mx - p[0]) / d * 0.1 + (rd() - 0.5) * 0.1; p[2] += (mz - p[2]) / d * 0.1 + (rd() - 0.5) * 0.1;
      if (Math.hypot((p[0] - 108) / 24, p[2] / (24 / E)) > 1) { p[0] = 100; p[2] = 0; }
      const x0 = p[0], z0 = p[2]; probe(p, 1); mv += Math.hypot(p[0] - x0, p[2] - z0) > 0.01 ? 1 : 0;
      g.step(DT, p[0], p[1], p[2]);
    }
    assert.ok(n - nStatic >= 1000 && nStatic >= 1000); assert.ok(unres <= n * 0.02, 'unresolved ' + unres + ' of ' + n); assert.ok(mv > 20, 'the collider actually moved the walker ' + mv + ' times');
    // a walker boxed against the floor edge by a mass: must say so (unresolved) instead of leaving the capsule inside
    g.seek(30, 88.4, FA, -6.3); const q = new Float64Array([ST[I.OX] + 1, FA, 0]);
    const rr = g.collide(q, new Float64Array([q[0], 0, 1e-4, 1e-4])); assert.ok(rr == 1 || clear(q) >= -0.003, 'tiny region: unresolved is reported');
    g.reset();
  });

  await t('giant i: parts bear on each other: parent/child boxes touch (gap <= 0.2 m), non-adjacent masses penetrate <= 0.5 m (adjacent = within 2 tree hops)', () => {
    let gap = 0, pdp = 0, worst = '';
    run(SCEN, 90, (tm, k) => {
      if (k % 40) return;
      for (let i = 1; i < NM; i++) { const par = SH[i * 8 + 7], A = obb(par), B = obb(i); let m = 1e9; for (const p of lattice(B, [2, 8, 2])) m = Math.min(m, pdist(A, p)); for (const p of lattice(A, [2, 8, 2])) m = Math.min(m, pdist(B, p)); if (m > gap) gap = m; }
      for (let i = 0; i < NM; i++) for (let j = i + 1; j < NM; j++) if (depth(i, j) > 2) { const d = pen(obb(i), obb(j)); if (d > pdp) { pdp = d; worst = i + '-' + j + '@' + tm.toFixed(1); } }
    });
    console.log(`     giant masses: max parent gap ${gap.toFixed(2)} m, max non-adjacent interpenetration ${pdp.toFixed(2)} m (${worst})`);
    assert.ok(gap <= 0.2, 'gap ' + gap.toFixed(3)); assert.ok(pdp <= 0.5, 'interpenetration ' + pdp.toFixed(3) + ' ' + worst);
  });

  await t('giant j: all four contacts stay inside the floor ellipse margin (r <= 22 of 25) for walkers all around the floor', () => {
    let worst = 0;
    for (let a = 0; a < 12; a++) {
      const th = a * Math.PI / 6, w = [108 + 20.5 * Math.cos(th), 20.5 * Math.sin(th) / E];
      g.reset(); for (let k = 0; k < 60 * 100; k++) { g.step(DT, w[0], FA, w[1]); for (let i = 0; i < 4; i++) worst = Math.max(worst, Math.hypot(LIMB[i * 12] - 108, LIMB[i * 12 + 1] * E)); }
      assert.ok(finite());
    }
    assert.ok(worst <= 22 + 1e-6, 'contact r ' + worst);
    g.reset();
  });

  await t('giant k: deterministic (two runs bit-identical) and seek(T) equals stepping to T from a dirty state', () => {
    const snap = () => Buffer.concat([Buffer.from(X.buffer.slice(0)), Buffer.from(ST.buffer.slice(0)), Buffer.from(LIMB.buffer.slice(0)), Buffer.from(EV.buffer.slice(0))]);
    const go = () => { const o = []; run(SCEN, 120, (tm, k) => { if (k % 97 == 0) o.push(snap()); }); o.push(snap()); return o; };
    const A = go(), B = go(); assert.equal(A.length, B.length); for (let i = 0; i < A.length; i++) assert.ok(A[i].equals(B[i]), 'frame snapshot ' + i);
    for (const T of [0, 3.3, 20, 47.123]) {
      const w = SCEN(8); g.reset(); const n = Math.floor(T / DT + 1e-9); for (let k = 0; k < n; k++) g.step(DT, w[0], w[1], w[2]); if (T - n * DT > 1e-9) g.step(T - n * DT, w[0], w[1], w[2]); const a = snap();
      g.seek(100, 80, FA, 0); g.seek(T, w[0], w[1], w[2]); assert.ok(snap().equals(a), 'seek ' + T); assert.ok(Math.abs(ST[I.T] - T) < 1e-9);
    }
    g.reset();
  });

  await t('giant m: never crushes: a walker who chases the moving limbs is never overlapped by a mass after the giant moves; the safety rule freezes it (SAFE 1.5 m clearance)', () => {
    g.reset(); const p = new Float64Array([88.4, FA, -6.3]), rd = rng(11); let minClr = 1e9, frozen = 0, moved = 0, tgt = 0;
    for (let k = 0; k < 60 * 120; k++) {
      if (ST[I.P] >= 1 && k % 90 == 0) tgt = Math.floor(rd() * 4);
      if (ST[I.P] >= 1) { const m = ST[I.SWL] >= 0 ? 7 + 3 * ST[I.SWL] : 7 + 3 * tgt, dx = X[m * 7] - p[0], dz = X[m * 7 + 2] - p[2], d = Math.hypot(dx, dz) || 1; if (d > 0.5) { p[0] += dx / d * 0.05; p[2] += dz / d * 0.05; } }
      const r = g.collide(p, REG); assert.ok(r == 0 || ST[I.FRZ] >= 0);
      g.step(DT, p[0], p[1], p[2]); frozen += ST[I.FRZ]; if (ST[I.P] >= 1) minClr = Math.min(minClr, clear(p));
      moved += ST[I.SWL] >= 0 ? 1 : 0;
    }
    assert.ok(moved > 600 && frozen > 30, 'the giant moved ' + moved + ' frames and froze ' + frozen); assert.ok(minClr >= -0.005, 'walker overlapped by ' + minClr);
    g.reset();
  });

  await t('giant l: allocation guard: the hot code text has no allocating constructs, and 400k step + collide calls trigger no garbage collection', async () => {
    const src = readFileSync(new URL('../src/giant.js', import.meta.url), 'utf8'), a = src.indexOf('// HOT:'), b = src.indexOf('// END HOT');
    assert.ok(a > 0 && b > a); const hot = src.slice(a, b) + src.slice(src.indexOf('export function collide'), src.indexOf('export function reset'));
    const code = hot.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n').replace(/\/\/.*$/gm, '');
    for (const [re, what] of [[/\bnew\s/, 'new'], [/=>/, 'closure'], [/`/, 'template'], [/\.\.\./, 'spread'], [/[=(,:?&|+\-*/<>!]\s*\[/, 'array literal'], [/\breturn\s*\[/, 'return array'], [/[=(,:?&|]\s*\{/, 'object literal'], [/\.(map|filter|slice|concat|forEach|reduce|push|from|of|fill)\(/, 'allocating call'], [/\bfunction\s*\(/, 'function expression'], [/\bString\(|\.toString\(|\.join\(/, 'string']]) assert.ok(!re.test(code), 'hot code contains ' + what + ': ' + (code.match(re) || [''])[0]);
    let gcs = 0; const ob = new PerformanceObserver((l) => { gcs += l.getEntries().length; }); ob.observe({ entryTypes: ['gc'] });
    const wait = () => new Promise((r) => setTimeout(r, 250)), p = new Float64Array([100, FA, 0]), N = 400000;
    const burn = (n) => { for (let k = 0; k < n; k++) { g.step(DT, 88.4, FA, -6.3); if (k % 4 == 0) { p[0] = 100 + (k % 7); g.collide(p, REG); } } };
    g.seek(30, 88.4, FA, -6.3); burn(150000); await wait(); gcs = 0; // warm-up (JIT compilation allocates), drain, then measure
    burn(N); await wait(); const clean = gcs; gcs = 0;
    // control: the same observer must see a loop that does allocate (so the guard can fail)
    const keep = []; for (let k = 0; k < 6 * N; k++) keep[k & 255] = [k, k + 1, k + 2, k + 3, k + 4, k + 5]; await wait(); ob.disconnect();
    assert.ok(gcs >= 5, 'control loop saw GC: ' + gcs); assert.ok(clean <= 2, 'garbage collections during 400k giant frames: ' + clean); g.reset();
    // it proves: no source-level allocation in the hot text and at most 2 scavenges in 400k frames after warm-up (the allocating control loop causes many more, so the guard can fail). It cannot prove: allocation inside V8 builtins that gets optimised away, one-off warm-up allocation, or that code outside the scanned region (reset, seek, tests) is clean.
  });
  // ---- shape claims: one mass (not a frame), asymmetric, a ruin when dormant. All measured from the exported masses (boxes), the standing pose after the rise.
  const FRONT = (cell = 0.25) => { // silhouette seen from the front (along the heading): 'lateral' = along the body's left axis, occupancy of every box on a grid; returns the widest empty run between occupied cells for rows 11..21 m above the floor, and the total width above 1.5 m
    const h = ST[I.H], lx = Math.sin(h), lz = -Math.cos(h), N = 240, rows = Array.from({ length: 40 }, () => new Uint8Array(N)); let lo = 1e9, hi = -1e9;
    for (let i = 0; i < NM; i++) {
      const b = obb(i), n = b.h.map((v) => Math.ceil(v / 0.3));
      for (let p = -n[0]; p <= n[0]; p++) for (let q = -n[1]; q <= n[1]; q++) for (let r = -n[2]; r <= n[2]; r++) {
        const s = [p / n[0] * b.h[0], q / n[1] * b.h[1], r / n[2] * b.h[2]], P = [0, 1, 2].map((d) => b.c[d] + b.a[0][d] * s[0] + b.a[1][d] * s[1] + b.a[2][d] * s[2]), lat = (P[0] - ST[I.OX]) * lx + (P[2] - ST[I.OZ]) * lz, y = P[1] - FA, col = Math.round(lat / cell) + N / 2;
        if (y >= 0 && y < 40 && col >= 0 && col < N) rows[Math.floor(y)][col] = 1; if (y > 1.5) { lo = Math.min(lo, lat); hi = Math.max(hi, lat); }
      }
    }
    let gap = 0; for (let r = 11; r <= 21; r++) { const a = rows[r].indexOf(1), b = rows[r].lastIndexOf(1); let run = 0; for (let c = a; c <= b; c++) { if (rows[r][c]) run = 0; else { run++; gap = Math.max(gap, run * cell); } } }
    return { gap, width: hi - lo };
  };
  await t('giant shape: standing it is ONE mass: no see-through void wider than 1.75 m between arms and torso at 11..21 m, total width <= 22.5 m, torso >= 52% of it, head top 24..28 m', () => {
    g.seek(17.8, 86.5, FA, -6.3); assert.equal(ST[I.MODE], 2); const f = FRONT(), torso = SH[1 * 8] * 2;
    console.log(`     giant shape: standing frontal void ${f.gap.toFixed(2)} m, width ${f.width.toFixed(1)} m, torso ${torso.toFixed(1)} m (${(torso / f.width * 100).toFixed(0)}%), head top ${(ST[I.HTOP] - FA).toFixed(1)} m`);
    assert.ok(f.gap <= 1.75, 'void ' + f.gap); assert.ok(f.width <= 22.5, 'width ' + f.width); assert.ok(torso / f.width >= 0.52, 'torso share ' + torso / f.width); assert.ok(ST[I.HTOP] - FA >= 24 && ST[I.HTOP] - FA <= 28, 'head top'); g.reset();
  });
  await t('giant shape: really asymmetric when standing (shoulders >= 1 m apart in height, the dropped R shoulder tilted >= 25 deg, arms of different mass, stones of very different size)', () => {
    g.seek(17.8, 86.5, FA, -6.3); const L = obb(2), R = obb(3), vol = [...Array(NM).keys()].map((i) => SH[i * 8] * SH[i * 8 + 1] * SH[i * 8 + 2]);
    assert.ok(Math.abs(L.c[1] - R.c[1]) >= 1, 'shoulder heights ' + (L.c[1] - R.c[1])); assert.ok(Math.asin(Math.abs(R.a[0][1])) >= 25 * DEG, 'R shoulder tilt ' + Math.asin(Math.abs(R.a[0][1])) / DEG);
    assert.ok(SH[8 * 8] >= SH[5 * 8] + 0.4 && SH[9 * 8] > SH[6 * 8], 'the R arm is the heavier'); assert.ok(Math.max(...vol) / Math.min(...vol) >= 15, 'big versus small ' + Math.max(...vol) / Math.min(...vol));
    assert.ok(SH[10 * 8] > SH[7 * 8] + 0.5, 'the L hand is the smaller, broken one'); g.reset();
  });
  await t('giant shape: dormant is a broken ruin against the east end of the floor: not mirror-symmetric (>= 5 of 7 limb/shoulder pairs differ by >= 0.8 m), reaches within 3 m of the east tiers, planted contacts on the flat floor', () => {
    g.reset(); const h = ST[I.H], fx = Math.cos(h), fz = Math.sin(h), ctr = (i) => [(X[i * 7] - ST[I.OX]) * fx + (X[i * 7 + 2] - ST[I.OZ]) * fz, (X[i * 7] - ST[I.OX]) * fz - (X[i * 7 + 2] - ST[I.OZ]) * fx, X[i * 7 + 1] - FA]; // forward, left, height
    let diff = 0; for (const [a, b] of [[5, 8], [6, 9], [7, 10], [11, 14], [12, 15], [13, 16], [2, 3]]) { const p = ctr(a), q = ctr(b); if (Math.abs(p[0] - q[0]) >= 0.8 || Math.abs(Math.abs(p[1]) - Math.abs(q[1])) >= 0.8 || Math.abs(p[2] - q[2]) >= 0.8) diff++; }
    assert.ok(diff >= 5, 'asymmetric pairs ' + diff); let east = 0; for (let i = 0; i < NM; i++) for (const c of corners(obb(i))) east = Math.max(east, c[0]); assert.ok(east >= 130, 'east extent ' + east);
    for (let i = 0; i < 4; i++) assert.ok(Math.hypot(LIMB[i * 12] - 108, LIMB[i * 12 + 1] * E) <= 22 && Math.abs(X[(7 + 3 * i) * 7 + 1] - 1 - FA) < 2, 'planted on (or sunk into) the floor ' + i);
  });
  await t('giant walk: it hunches while walking (head top >= 4 m below the standing height) and rises to its full height to stand and to hold', () => {
    const O = getBase(); console.log(`     giant hunch: head top over the run ${O.head.map((v) => v.toFixed(2))} m`); assert.ok(O.head[1] - O.head[0] >= 4, 'range ' + (O.head[1] - O.head[0]));
    g.seek(17.8, 86.5, FA, -6.3); const stand = ST[I.HTOP] - FA; assert.ok(stand >= 24 && stand <= 28, 'standing ' + stand); assert.ok(WALK.hs >= 24 && WALK.hs <= 28, 'holding (hunch released) ' + WALK.hs); g.reset();
  });
  // ---- GPU side (src/giantgfx.js, pure parts): mesh generator, shadow fit, tremor, spawn
  const gx = await import('../src/giantgfx.js'), { SECTORS } = await import('../src/quality.js');
  await t('giantgfx.genMesh: deterministic, 8k..40k vertices, no NaN, indices in range, unit normals, closed outward winding', () => {
    const a = gx.genMesh(), b = gx.genMesh();
    assert.deepEqual(Buffer.from(a.vb.buffer), Buffer.from(b.vb.buffer)); assert.deepEqual(Buffer.from(a.ib.buffer), Buffer.from(b.ib.buffer));
    assert.ok(a.nv > 8000 && a.nv < 40000, 'vertices ' + a.nv); assert.equal(a.vb.length, a.nv * 11);
    for (const v of a.vb) assert.ok(Number.isFinite(v));
    for (const i of a.ib) assert.ok(i < a.nv); assert.equal(a.ib.length % 3, 0);
    for (let i = 0; i < a.nv; i++) assert.ok(Math.abs(Math.hypot(a.vb[i * 11 + 3], a.vb[i * 11 + 4], a.vb[i * 11 + 5]) - 1) < 1e-3 || Math.hypot(a.vb[i * 11 + 3], a.vb[i * 11 + 4], a.vb[i * 11 + 5]) == 0);
    const vol = new Float64Array(NM); // signed volume per mass (each is a union of closed pieces: all positive = every triangle winds outward)
    for (let t = 0; t < a.ib.length; t += 3) { const [p, q, r] = [a.ib[t] * 11, a.ib[t + 1] * 11, a.ib[t + 2] * 11], m = Math.floor(a.vb[p + 6] / 64), A = a.vb.subarray(p, p + 3), B = a.vb.subarray(q, q + 3), C = a.vb.subarray(r, r + 3); vol[m] += dot(A, crs(B, C)) / 6; }
    for (let m = 0; m < NM; m++) assert.ok(vol[m] > 1, 'mass ' + m + ' volume ' + vol[m]);
  });
  await t('giantgfx.genMesh: every mass stays inside its collider box + 0.45 m, and uses its mass index; the big flank chunk of the stele is really missing', () => {
    const a = gx.genMesh(), seen = new Set(), best = (m, s) => { let d = 1e9; for (let i = 0; i < a.nv; i++) if (Math.floor(a.vb[i * 11 + 6] / 64) == m) { const h = SH.subarray(m * 8, m * 8 + 3); d = Math.min(d, Math.hypot(a.vb[i * 11] - s[0] * h[0], a.vb[i * 11 + 1] - s[1] * h[1], a.vb[i * 11 + 2] - s[2] * h[2])); } return d; };
    for (let i = 0; i < a.nv; i++) {
      const m = Math.floor(a.vb[i * 11 + 6] / 64); seen.add(m); const h = SH.subarray(m * 8, m * 8 + 3);
      if (a.vb[i * 11 + 9] == 3) continue; // kind 3 = flora (fronds and vines): it grows past the box on purpose
      for (let k = 0; k < 3; k++) assert.ok(Math.abs(a.vb[i * 11 + k]) <= h[k] + 0.45, `mass ${m} axis ${k}: ${a.vb[i * 11 + k]} vs ${h[k]}`);
    }
    assert.equal(seen.size, NM);
    const cnt = (s2) => { const h = SH.subarray(8, 11); let n = 0; for (let i = 0; i < a.nv; i++) if (Math.floor(a.vb[i * 11 + 6] / 64) == 1 && Math.hypot(a.vb[i * 11] - s2[0] * h[0], a.vb[i * 11 + 1] - s2[1] * h[1], a.vb[i * 11 + 2] - s2[2] * h[2]) < 2.5) n++; return n; }, others = []; // vertices within 2.5 m of each corner of the upper stele
    for (let b = 0; b < 8; b++) if (b != 5) others.push(cnt([b & 1 ? 1 : -1, b & 2 ? 1 : -1, b & 4 ? 1 : -1])); others.sort((p, q) => p - q);
    assert.ok(cnt([1, -1, 1]) < 0.5 * others[3], 'the big flank chunk (+x -y +z) of the upper stele is missing: ' + cnt([1, -1, 1]) + ' vertices near it vs median ' + others[3]);
  });
  await t('giantgfx.fitShadow: contains every mass sphere at sampled times, depth range holds the arena box, origin snapped to whole texels', () => {
    const m = new Float32Array(16), P = (x, y, z) => [0, 1, 2].map((a) => m[a] * x + m[4 + a] * y + m[8 + a] * z + m[12 + a]);
    for (const T of [0, 3, 6, 9, 12.5, 15.22, 20, 30, 60, 100]) {
      g.seek(T, 86.5, FA, -6.3); const tex = gx.fitShadow(m);
      assert.ok(tex > 0.005 && tex < 0.05, 'texel ' + tex);
      // exact containment: the sphere extents along the two light axes, from the matrix scale (2 / size)
      const sz = 2 / Math.hypot(m[0], m[4], m[8]), ax = [m[0], m[4], m[8]].map((v) => v / Math.hypot(m[0], m[4], m[8]));
      for (let i = 0; i < NM; i++) { const r = Math.hypot(SH[i * 8], SH[i * 8 + 1], SH[i * 8 + 2]), c = P(X[i * 7], X[i * 7 + 1], X[i * 7 + 2]); for (const s of [0, 1]) assert.ok(Math.abs(c[s]) * sz / 2 + r <= sz / 2 + 1e-3, `T ${T} mass ${i} axis ${s}`); assert.ok(c[2] > 0 && c[2] < 1, 'mass depth ' + c[2]); }
      for (const q of [[83, 5.8, 0], [133, 5.8, 0], [108, 5.8, 19.4], [108, 5.8, -19.4], [108, 0, 0], [108, 22, 0]]) assert.ok(P(...q)[2] > 0 && P(...q)[2] < 1, 'arena receiver inside depth ' + q);
      const lo = (-m[12] * sz / 2 - sz / 2) / 1, k = lo / tex; // x axis: lo = (-t * s - s) / 2 with s = size
      assert.ok(Math.abs(k - Math.round(k)) < 0.02, `T ${T} origin ${lo} is ${k} texels`);
    }
    g.reset();
  });
  await t('giantgfx.fitShadow: a still giant gives the identical matrix (re-render only when it moves), and a step of the walk shifts it by whole texels', () => {
    const a = new Float32Array(16), b = new Float32Array(16); g.seek(40, 86.5, FA, -6.3); gx.fitShadow(a); gx.fitShadow(b); assert.deepEqual(a, b);
    g.step(DT, 86.5, FA, -6.3); const t0 = gx.fitShadow(b), sz = 2 / Math.hypot(a[0], a[4], a[8]), k = (a[12] - b[12]) * sz / 2 / t0; assert.equal(a[0], b[0]); assert.ok(Math.abs(k - Math.round(k)) < 0.02, 'the origin moved by ' + k + ' texels'); g.reset();
  });
  const rd = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  await t('giantsh: WGSL balanced after the build minifier, no comment survives, every entry the pipelines name exists, dust reads only the giant clock', async () => {
    const { minifyWGSL } = await import('../build.mjs'), sh = rd('../src/giantsh.js'), body = sh.slice(sh.indexOf('`') + 1, sh.lastIndexOf('`')), m = minifyWGSL(body);
    assert.ok(!m.includes('//') && !m.includes('/*'), 'a comment survived the minifier');
    for (const [a, b] of ['{}', '()', '[]']) assert.equal(m.split(a).length, m.split(b).length, 'unbalanced ' + a + b);
    const all = rd('../src/shaders.js') + body;
    for (const e of ['vg', 'fg', 'vd', 'fd']) assert.ok(new RegExp(`fn ${e}\\(`).test(all), 'entry ' + e);
    const vd = body.slice(body.indexOf('@vertex fn vd')); assert.ok(vd.includes('GU.on.y') && !vd.includes('u.amb.w'), 'the dust is a function of the giant clock (GU.on.y), never of the wall clock');
    assert.ok(/ag>=0\.&&ag<6\./.test(vd), 'a footfall puff is zero before its footfall and after 6 s');
  });
  await t('giantgfx: GX layout shared by JS and WGSL (masses, footfall ring, SH), dust instance counts, giant clock slots', () => {
    const js = rd('../src/giantgfx.js'), sh = rd('../src/giantsh.js'), nx = X.length, ne = EV.length;
    assert.equal(nx, 119); assert.equal(ne, 40); assert.equal(SH.length, 136);
    assert.ok(sh.includes(`let e=${nx}u+f*5u`) && sh.includes(`m*8u+${nx + ne}u`) && sh.includes('[119..]') && sh.includes('[159..]'), 'WGSL offsets');
    assert.ok(js.includes(`writeBuffer(xb, ${nx * 4}, EV)`) && js.includes(`writeBuffer(xb, ${(nx + ne) * 4}, SH)`) && js.includes(`mkBuf(device, ${(nx + ne + SH.length) * 4}, U.STORAGE`), 'JS offsets');
    assert.ok(js.includes('pass.draw(6, 212)') && sh.includes('j<48u') && sh.includes('(j-48u)/20u') && 48 + 8 * 20 + 4 == 212, 'instances: 48 debris + 8 footfalls x 20 shards and puffs + 4 contact shadows');
    assert.ok(js.includes('GU[17] = ST[0]') && js.includes('GU[18] = t0') && js.includes('15.8') && js.includes('ST[3]') && sh.includes('GU.on.z'), 'clock + wake time reach the shader');
    g.reset(); assert.ok(EV.every((v) => v == 0), 'no footfall events: every strength 0, so no puff'); g.seek(24, 86.5, FA, -6.3);
    let n = 0; for (let k = 0; k < 8; k++) if (EV[k * 5 + 4] > 0) { n++; assert.ok(EV[k * 5 + 3] <= ST[0] && EV[k * 5 + 4] <= 1 && EV[k * 5 + 1] >= 5.8 - 1e-3, 'event inside the past, strength <= 1, on the ground'); } assert.ok(n > 0, 'the stride has footfalls'); g.reset();
  });
  await t('giantgfx.fitShadow: contains every mass sphere at the capture times (TL: rise, stand, stride, hold) and the strip frames', async () => {
    const { TL } = await import('../tools/giant-preview.mjs'), m = new Float32Array(16), T = [TL.rise, TL.stand, TL.stride, TL.hold];
    for (let k = 0; k < 6; k++) T.push(TL.rise0 + (TL.rise1 - TL.rise0) * k / 5, TL.gait0 + TL.gaitLen * k / 6);
    for (const tt of T) {
      g.seek(tt, 86.5, FA, -6.3); gx.fitShadow(m);
      for (let i = 0; i < NM; i++) { const r = Math.hypot(SH[i * 8], SH[i * 8 + 1], SH[i * 8 + 2]); const c = (a) => m[a] * X[i * 7] + m[4 + a] * X[i * 7 + 1] + m[8 + a] * X[i * 7 + 2] + m[12 + a]; const sx = Math.hypot(m[0], m[4], m[8]) * r; assert.ok(Math.abs(c(0)) + sx <= 1.0001 && Math.abs(c(1)) + sx <= 1.0001 && c(2) > -1e-4 && c(2) < 1.0001, `mass ${i} at T=${tt}`); }
    } g.reset();
  });
  await t('giantgfx.tremor: exactly zero without footfalls, bounded, decays inside 1.5 s, falls with distance, deterministic, tiny (< 4 cm, < 0.5 deg)', () => {
    const o = new Float64Array(3); g.reset(); gx.tremor(o, 5, 100, 0); assert.deepEqual([...o], [0, 0, 0]);
    g.seek(40, 86.5, FA, -6.3); assert.ok(ST[I.EVN] >= 4, 'footfalls ' + ST[I.EVN]);
    let mx = 0, mxp = 0, near = 0, far = 0;
    for (let k = 0; k < 8; k++) { const e = EV.subarray(k * 5, k * 5 + 5); if (!e[4]) continue;
      for (let age = -0.2; age < 2; age += 0.01) for (const d of [0, 4, 12, 40]) { gx.tremor(o, e[3] + age, e[0] + d, e[2]); mx = Math.max(mx, Math.abs(o[0])); mxp = Math.max(mxp, Math.abs(o[1])); if (age > 1.5 || age < 0) assert.ok(Math.abs(o[0]) < 0.04 * 0.5); }
      gx.tremor(o, e[3] + 0.1, e[0] + 3, e[2]); near = Math.max(near, Math.abs(o[0])); gx.tremor(o, e[3] + 0.1, e[0] + 60, e[2]); far = Math.max(far, Math.abs(o[0])); }
    assert.ok(mx > 0.002 && mx <= 0.04 && mxp <= 0.008, 'peak ' + mx + ' ' + mxp); assert.ok(far < near * 0.2, 'distance falloff ' + near + ' ' + far);
    const e0 = EV.subarray(0, 5); gx.tremor(o, e0[3] + 0.2, e0[0] + 5, e0[2]); const c = [...o]; gx.tremor(o, e0[3] + 0.2, e0[0] + 5, e0[2]); assert.deepEqual(c, [...o]);
    gx.tremor(o, 1e4, 100, 0); assert.deepEqual([...o], [0, 0, 0]); g.reset();
  });
  await t('?giant=1 spawn: the arena mouth rs on the flat floor outside the wake zone, facing the sleeping giant', () => {
    const s = gx.giantSpawn(), rs = SECTORS[2].rs; assert.deepEqual(s.slice(0, 3), rs);
    assert.equal(g.arenaGround(s[0], s[2]), FA); assert.ok(Math.hypot(s[0] - 108, s[2] * E) < 25 && Math.hypot(s[0] - 108, s[2] * E) >= 24, 'on the floor, outside the wake r < 24');
    const want = Math.atan2(0 - s[2], 119.5 - s[0]); assert.ok(Math.abs(s[3] - want) < 1e-9 && Math.abs(s[3]) < 0.5, 'yaw ' + s[3]);
    g.reset(); g.step(DT, s[0], s[1], s[2]); assert.equal(ST[I.MODE], 0, 'standing at the spawn does not wake it');
    const near = g.near(s[0], s[2]); assert.ok(near > 15 && near < 30, 'the nearest mass is ' + near + ' m away'); g.reset();
  });

  // ---- frozen reference hashes (FNV-1a over the raw bytes): pin today's mesh, poses, events, state slots and collision results, so a byte squeeze can prove it changed nothing
  const fnv = (h, a) => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); for (let i = 0; i < u.length; i++) { h ^= u[i]; h = Math.imul(h, 16777619) >>> 0; } return h; };
  const SLOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 26, 27, 28, 29, 30, 34, 35, 36, 37, 38, 39, 43]; // every ST slot the exported I names (and the page reads: T, MODE, OX, OZ, HTOP)
  const hx8 = (h) => h.toString(16).padStart(8, '0'), slots = () => Float64Array.from(SLOTS, (k) => ST[k]);
  const pose = (h) => { h = fnv(h, X); h = fnv(h, EV); return fnv(h, slots()); };
  // ---- motion polish: weight, contact, seating, burial, dust
  await t('giant stride: a planted limb never slips (no horizontal motion in contact), a lifted limb never waits in the air (its plinth is on the ground whenever the swing is paused or has come down)', () => {
    const pr = new Float64Array(8), ps = new Float64Array(4), pp = new Float64Array(4); let slip = 0, hov = 0, wait = 0, n = 0, down = 0;
    run(SCEN, 140, (tm, k) => {
      for (let i = 0; i < 4; i++) {
        const o = i * 12, sw = LIMB[o + 7], p = LIMB[o + 6], h = X[(7 + 3 * i) * 7 + 1] - 1 - FA;
        if (k && !sw && !ps[i]) slip = Math.max(slip, Math.hypot(LIMB[o] - pr[i * 2], LIMB[o + 1] - pr[i * 2 + 1]));
        if (k && sw && ps[i] && p == pp[i] && p > 0.3 && ST[I.FRZ] == 0) { hov++; wait = Math.max(wait, h); } // a swing held at one progress (the hover above a landing spot near the walker)
        if (sw && p >= 0.985) { n++; down = Math.max(down, h); }
        pr[i * 2] = LIMB[o]; pr[i * 2 + 1] = LIMB[o + 1]; ps[i] = sw; pp[i] = p;
      }
    });
    console.log(`     giant stride: planted slip ${slip.toExponential(1)} m, ${hov} frames of a held swing (highest ${wait.toFixed(3)} m above the floor), ${n} frames at touchdown (highest ${down.toFixed(3)} m)`);
    assert.ok(slip < 1e-9, 'slip ' + slip); assert.ok(wait <= 0.15 && down <= 0.2, 'a lifted limb waits in the air ' + wait + ' ' + down);
  });
  await t('giant stride weight: every footfall is a beat (the body dips by >= 0.1 m under it and rises again, >= 0.5 m peak to peak over the next 1.5 s), the lifted limb comes down faster than it goes up', () => {
    const ev = []; let en = 0, up = 0, dn = 0, pk = 0; const pel = [];
    run(SCEN, 140, (tm) => { pel.push(ST[I.PY]); if (ST[I.EVN] != en) { en = ST[I.EVN]; ev.push(pel.length - 1); } const a = ST[I.SWL]; if (a >= 0) { const h = X[(7 + 3 * a) * 7 + 1] - 1 - FA, p = LIMB[a * 12 + 6]; if (p < 0.5) up = Math.max(up, h); } });
    let dip = 1e9, bob = 1e9; for (const k of ev) { if (k < 1300) continue; let lo = 1e9, hi = -1e9; for (let j = k; j < Math.min(pel.length, k + 90); j++) { lo = Math.min(lo, pel[j]); hi = Math.max(hi, pel[j]); } dip = Math.min(dip, pel[k] - lo); bob = Math.min(bob, hi - lo); }
    console.log(`     giant stride weight: ${ev.length} footfalls, smallest dip after a plant ${dip.toFixed(2)} m, smallest bob over the next 1.5 s ${bob.toFixed(2)} m`);
    assert.ok(ev.length >= 12 && dip >= 0.1 && bob >= 0.5, 'weight ' + dip + ' ' + bob);
  });
  await t('giant seating: the shoulder slabs stay seated on the torso through the whole rise, the walk and the hold (gap between a slab box and the two stele boxes <= 0.35 m in every sampled frame)', () => {
    let worst = 0, at = 0; run(SCEN, 120, (tm, k) => { if (k % 10) return; for (const s of [2, 3]) { let m = 1e9; for (const p of lattice(obb(s), [2, 2, 2])) m = Math.min(m, pdist(obb(0), p), pdist(obb(1), p)); if (m > worst) { worst = m; at = tm; } } });
    console.log(`     giant seating: widest slab-to-torso gap ${worst.toFixed(2)} m (at ${at.toFixed(1)} s)`); assert.ok(worst <= 0.35, 'slab gap ' + worst + ' at ' + at);
  });
  await t('giant dormant: half-buried at different depths (spread >= 1.5 m between the deepest and the shallowest mass), the debris-shedding rise pulls everything out (every mass above -1.7 m once it has risen)', () => {
    g.reset(); const lo = [...Array(NM).keys()].map((i) => lowest(i) - FA), mn = Math.min(...lo), mx = Math.max(...lo);
    assert.ok(mn < -2 && mn > -4 && mx - mn >= 1.5, 'burial ' + mn + ' ' + mx); g.seek(18, 86.5, FA, -6.3); const up = Math.min(...[...Array(NM).keys()].map((i) => lowest(i) - FA)); g.reset();
    console.log(`     giant dormant: deepest corner ${mn.toFixed(2)} m, shallowest ${mx.toFixed(2)} m; after the rise the lowest corner is ${up.toFixed(2)} m`); assert.ok(up > -1.7, 'after the rise ' + up);
  });
  await t('giantgfx dust: one fixed pool (48 debris + 8 x 20 + 4 shadows) drawn in ONE call, alpha blended (never additive), the per-frame JS allocates nothing', () => {
    const js = rd('../src/giantgfx.js'), pd = js.slice(js.indexOf("const pd = rp('vd'"), js.indexOf('\n', js.indexOf("const pd = rp('vd'")));
    assert.equal((js.match(/\.draw\(6,/g) || []).length, 1); assert.ok(js.includes('0x30301 >> c[0] & 1'), 'the dust bind group carries the shadow bindings its vertex shader samples (0, 8, 9, 16, 17 + GX 19)'); assert.ok(js.includes('pass.draw(6, 212)') && pd.includes("color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }"), 'blend ' + pd);
    const pre = js.slice(js.indexOf('    pre(enc, camX) {'), js.indexOf('    draw(pass)')) + js.slice(js.indexOf('    dust(pass)'));
    assert.ok(!/\bnew\b|=>|\.map\(|\.slice\(|\.filter\(|\[\.\.\./.test(pre), 'allocation in the frame code');
  });
  await t('giantgfx.genMesh: the head has a brow overhang over a recessed face plane (front z of the brow exceeds the face, no crown spike)', () => {
    g.reset(); const m = gx.genMesh(); const hy = SH[4 * 8 + 1], hx = SH[4 * 8]; let brow = -9, face = -9, top = -9;
    for (let i = 0; i < m.nv; i++) { const o = i * 11; if (Math.floor(m.vb[o + 6] / 64) != 4 || m.vb[o + 6] % 64 != 0 || m.vb[o + 5] < 0.5) continue; const y = m.vb[o + 1], z = m.vb[o + 2]; if (Math.abs(m.vb[o]) < hx * 0.3) { if (y > hy * 0.22 + 0.5 * hy && y < hy * 0.22 + 0.7 * hy) brow = Math.max(brow, z); if (y < hy * 0.22 - 0.1 * hy && y > hy * 0.22 - 0.4 * hy) face = Math.max(face, z); } top = Math.max(top, y); }
    assert.ok(brow - face > 0.5, 'brow ' + brow + ' face ' + face); g.reset();
  });
  await t('giantgfx.genMesh: flora is only fern and grass tufts (3 blades of 5 rungs each, none hanging off an edge), none on the arm and leg stones beyond the skirt; the shards are angular, never round', () => {
    g.reset(); const m = gx.genMesh(), c = new Array(NM).fill(0); for (let i = 0; i < m.nv; i++) if (m.vb[i * 11 + 9] == 3) c[Math.floor(m.vb[i * 11 + 6] / 64)]++;
    const FS = [5, 5, 2, 2, 0, 3, 1, 2, 3, 1, 3, 2, 2, 3, 2, 2, 3], FN = [2, 5, 6, 6]; for (let k = 0; k < NM; k++) assert.equal(c[k], 30 * ((FN[k] || 0) + FS[k]), 'flora of mass ' + k);
    const sh = rd('../src/giantsh.js'), fd = sh.slice(sh.indexOf('@fragment fn fd')); assert.ok(fd.includes('.87*s.x') && fd.includes('.55{discard') && !fd.includes('abs(i.c.x)*.87'), 'angular shard test'); assert.ok(sh.includes('ss(0.,1.5,ag)'), 'a puff fades within 1.5 s'); g.reset();
  });
  await t('reference: genMesh output (vertices + indices) is bit-identical to the recorded hash', () => {
    g.reset(); const m = gx.genMesh(); const h = fnv(fnv(2166136261, m.vb), m.ib);
    assert.equal(m.vb.length + '/' + m.ib.length + '/' + hx8(h), REF.mesh); g.reset();
  });
  await t('reference: X, EV and the page-read ST slots after seek(T, 86.5, 5.8, -6.3) are bit-identical to the recorded hashes', () => {
    const out = [];
    for (const T of [0, 2, 5, 8, 11.5, 14.5, 18, 24, 40]) { g.seek(T, 86.5, FA, -6.3); out.push(hx8(pose(2166136261))); }
    g.reset(); assert.deepEqual(out, REF.seek);
  });
  await t('reference: a run with a moving walker (X, EV, slots every 30th frame, then collide results on a grid) is bit-identical to the recorded hash', () => {
    let h = 2166136261; run(SCEN, 100, (tt, k) => { if (k % 30 == 0) h = pose(h); });
    const hb = hx8(h); h = pose(2166136261); const p = new Float64Array(3);
    for (let x = 80; x < 124; x += 2.7) for (let z = -14; z < 14; z += 2.3) { p[0] = x; p[1] = FA; p[2] = z; const r = g.collide(p, REG); h = fnv(h, p); h = fnv(h, new Float64Array([r])); }
    g.reset(); assert.deepEqual([hb, hx8(h)], REF.walk);
  });
};
