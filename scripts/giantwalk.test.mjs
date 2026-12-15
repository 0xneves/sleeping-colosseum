// The stone giant walking against the REAL v2 arena collision field (undercroft.test.mjs world(m, 2): hall window + U + A as the page registers them) and the real player (src/player.js), through the frame wrapper (src/giantw.js), in WORLD coordinates.
// Port of 97kb-giant/scripts/giantwalk.test.mjs (4 tests; its `sim` loop, invariants and walker scripts are kept; positions are world, the giant's own numbers hall-local = world - D). Run for two mazes with different END floor heights (D.y 0 and .25).
// Cost bound: v1's grid selection (369 places x 180 s per maze) is sampled 1 in 4 here (the full selection is enumerated and counted); the routes, the unreachable and the dormant cases run in full on both mazes. About 1 min in total (the sims are cheap, the field scans are not).
import assert from 'node:assert/strict';
import { gate } from '../src/stream.js';
import { sdf, sdfLid, sdfCap, sdfPlugs } from '../src/sdf.js';
import * as g from '../src/giant.js';
import * as gw from '../src/giantw.js';
import { P, settle, rc, step as pstep, setWorld } from '../src/player.js';
import { world, picks } from './undercroft.test.mjs';

const { SH, ST, LIMB, EV, I } = g, X = gw.XW, DT = 1 / 60, FA = 5.8, E = 45 / 35, TAU = 2 * Math.PI, hy = Math.hypot, LX = 108; // X: the giant's masses in WORLD coordinates (Float32), refreshed by masses() after every step
let D = [0, 0, 0], FAw = FA, CX = LX, CZ = 0, MOUTH = [84.4, FA, -6.3], ao, ad, av, FL, RC, M0;
const REGL = gw.REG;
// ring radius of a WORLD point (v1's er in hall-local numbers); erl: of a LOCAL point (the giant's own body origin / contacts)
const er = (x, z) => hy(x - CX, (z - CZ) * E), erl = (x, z) => hy(x - LX, z * E);
// the top walkable surface (world y) at a world (x, z): the highest rock top with 1.9 m of free air above it (the ramp / rim roofs are skipped)
export const surf = (x, z) => {
  let up = sdf(x, D[1] + 19, z) < 0;
  for (let y = D[1] + 19; y > D[1]; y -= 0.1) {
    const s = sdf(x, y, z) < 0;
    if (s && !up && sdf(x, y + 1.9, z) > 0.3) { let lo = y, hi = y + 0.1; for (let i = 0; i < 10; i++) { const m = (lo + hi) / 2; if (sdf(x, m, z) < 0) lo = m; else hi = m; } return lo; }
    up = s;
  }
  return D[1];
};
// the flat floor from the field: 0.5 m cells whose surface is FA (+ D.y) +- 6 cm and connected to the arena centre (v2's grid is 0.5 m voxels: the surface sits within 4 mm of FA)
export const floor = () => {
  if (FL) return FL;
  const x0 = Math.floor(CX - 50), z0 = Math.floor(CZ - 40), nx = 200, nz = 160, flat = new Uint8Array(nx * nz);
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) { const x = x0 + (i + 0.5) / 2, z = z0 + (k + 0.5) / 2; flat[k * nx + i] = sdf(x, FAw - 0.06, z) < 0 && sdf(x, FAw + 0.06, z) > 0 && sdf(x, FAw + 1.9, z) > 0.3 ? 1 : 0; }
  const com = new Uint8Array(nx * nz), q = [Math.floor((CZ - z0) * 2) * nx + Math.floor((CX - x0) * 2)];
  for (com[q[0]] = 1; q.length;) { const c = q.pop(), i = c % nx, k = (c - i) / nx; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const j = i + a, l = k + b; if (j >= 0 && j < nx && l >= 0 && l < nz && flat[l * nx + j] && !com[l * nx + j]) { com[l * nx + j] = 1; q.push(l * nx + j); } } }
  return FL = { x0, z0, nx, nz, flat: com, at: (x, z) => { const i = Math.floor((x - x0) * 2), k = Math.floor((z - z0) * 2); return i >= 0 && i < nx && k >= 0 && k < nz && com[k * nx + i] === 1; } };
};
// box i of the giant from the exported world transform
const quat = (i) => { const [x, y, z, w] = [X[i * 7 + 3], X[i * 7 + 4], X[i * 7 + 5], X[i * 7 + 6]]; return [[1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)], [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)], [2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)]]; };
const LAT = []; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) LAT.push([a, b, c]);
// per-box sample points (3 x 3 x 3 lattice: corners, edge and face midpoints, centre) -> callback(i, x, y, z), world
const boxPts = (f) => {
  for (let i = 0; i < 17; i++) {
    const R = quat(i), h = [SH[i * 8], SH[i * 8 + 1], SH[i * 8 + 2]];
    for (const [a, b, c] of LAT) { const u = [a * h[0], b * h[1], c * h[2]]; f(i, X[i * 7] + R[0][0] * u[0] + R[1][0] * u[1] + R[2][0] * u[2], X[i * 7 + 1] + R[0][1] * u[0] + R[1][1] * u[1] + R[2][1] * u[2], X[i * 7 + 2] + R[0][2] * u[0] + R[1][2] * u[1] + R[2][2] * u[2]); }
  }
};
const inGrid = (x, y, z) => x > ao[0] + 1 && x < ao[0] + ad[0] * av - 1 && y > ao[1] + 1 && y < ao[1] + ad[1] * av - 1 && z > ao[2] + 1 && z < ao[2] + ad[2] * av - 1;
// distance from point q to giant box i (exact, no collider margin)
const bdist = (i, q) => { const R = quat(i); let s = 0; for (let k = 0; k < 3; k++) { const u = R[k][0] * (q[0] - X[i * 7]) + R[k][1] * (q[1] - X[i * 7 + 1]) + R[k][2] * (q[2] - X[i * 7 + 2]), e = Math.max(0, Math.abs(u) - SH[i * 8 + k]); s += e * e; } return Math.sqrt(s); };
// smallest clearance between the walker capsule (3 spheres R 0.3) at world feet and any mass: < 0 = the capsule is inside a collider
export const clear = (x, y, z) => { let m = 1e9; for (let i = 0; i < 17; i++) for (const h of [0.3, 0.9, 1.5]) m = Math.min(m, bdist(i, [x, y + h, z]) - 0.3); return m; };
// can the walker get away: some of 24 straight rays reaches 8 m of free walking (steps <= 0.45 m, capsule free of rock and of every mass)
export const escape = (x, z) => {
  let best = null, bs = -1;
  for (let a = 0; a < 24; a++) {
    const c = Math.cos(a * Math.PI / 12), s = Math.sin(a * Math.PI / 12); let ok = 1, py = surf(x, z);
    for (let d = 0.4; d <= 8 && ok; d += 0.4) { const px = x + c * d, pz = z + s * d, y = surf(px, pz); if (Math.abs(y - py) > 0.45 || clear(px, y, pz) < 0 || sdf(px, y + 0.9, pz) < 0.22 || sdf(px, y + 1.5, pz) < 0.22) ok = 0; py = y; }
    const e = gw.near(x + c * 8, z + s * 8); if (ok && e > bs) { bs = e; best = [x + c * 8, surf(x + c * 8, z + s * 8), z + s * 8]; }
  }
  if (best) return best;
  const seen = new Set([0]), q = [[x, surf(x, z), z]]; // no straight way out: breadth-first over 0.5 m steps to the nearest spot 4 m clear of every mass
  for (let h = 0; h < q.length && h < 4000; h++) {
    const [cx, cy, cz] = q[h]; if (gw.near(cx, cz) >= 4) return [cx, cy, cz];
    for (let a = 0; a < 8; a++) { const px = cx + 0.5 * Math.cos(a * Math.PI / 4), pz = cz + 0.5 * Math.sin(a * Math.PI / 4), key = Math.round(px * 2) * 10000 + Math.round(pz * 2); if (seen.has(key)) continue; seen.add(key); const y = surf(px, pz); if (Math.abs(y - cy) <= 0.45 && clear(px, y, pz) >= 0 && sdf(px, y + 0.9, pz) > 0.22 && sdf(px, y + 1.5, pz) > 0.22) q.push([px, y, pz]); }
  }
  return null;
};
// walker feet on a floor / tier / rubble point (resolved against the dormant masses like the game does); world in, world out
export const stand = (x, z) => { gw.reset(); gw.masses(); const p = new Float64Array([x, surf(x, z), z]); gw.collide(p); P.fill(0); P[0] = p[0]; P[1] = surf(p[0], p[2]); P[2] = p[2]; P[11] = P[1] + 1.7; for (let i = 0; i < 12; i++) pstep(0, 0, 0, 0, 0, 0.05); return Float64Array.from(P.slice(0, 3)); };

// One run. w(t, P) moves the walker (null = stays; returns [x, y, z] to place it, or sets P itself via the player when o.drive). Returns the worst-case figures of every invariant.
export const sim = (w, secs, o = {}) => {
  const F = floor(); gw.reset(); P.fill(0); const p0 = o.start || w(0); P[0] = p0[0]; P[1] = p0[1]; P[2] = p0[2]; P[11] = P[1] + 1.7; P[6] = 1;
  const GP = gw.GP; GP[0] = P[0]; GP[1] = P[1]; GP[2] = P[2]; const air = [0, 0, 0, 0], r = { air: 0, airRise: 0, foot: 0, org: 0, below: 0, belowR: 0, above: 0, whoA: -1, noFoot: 0, bad: 0, frz: 0, left: 0, world: 0, minNear: 1e9, maxY: 0, jump: 0, mouth: 1e9, ov: 0, still: 0, minD: 1e9, out: 0, steps: 0, push: 0, pushDy: 0, pushUp: 0, pushDn: 0 };
  let lv = 0, fzt = 0, pl = [0, 0, 0, 0], gok = 1, evn = 0, tEv = 0, tHold = 0, pmode = 0;
  for (let k = 0, n = Math.round(secs / DT); k < n; k++) {
    const t = k * DT; let q = w(t, k);
    if (!q && o.leave !== false && fzt > 8) { q = escape(P[0], P[2]); r.left++; fzt = 0; lv = 1; } // a walker the safety rule has held still for 8 s steps out to the clearest spot within 8 m (a real player would)
    if (q) { const tele = hy(q[0] - P[0], q[2] - P[2]) > 1; P[0] = q[0]; P[1] = q[1]; P[2] = q[2]; P[3] = P[4] = P[5] = 0; if (lv) for (let i = 0; i < 6; i++) pstep(0, 0, 0, 0, 0, 0.05); lv = 0; if (tele) { GP[0] = P[0]; GP[1] = P[1]; GP[2] = P[2]; } }
    else if (o.drive) { const c = o.drive(t, P), px = P[0], pz = P[2]; pstep(c[0], c[1], c[2], 0, c[3], DT); if (hy(P[0] - px, P[2] - pz) > 0.5) r.jump++; if (P[0] < ao[0] || P[0] > ao[0] + ad[0] * av || P[1] < ao[1] || P[2] < ao[2] || P[2] > ao[2] + ad[2] * av) r.world++; }
    const q0 = [P[0], P[1], P[2]];
    gok = gw.frame(DT, P, settle, 1, rc); gw.masses(); // THE PAGE'S OWN per-frame block (giantw.frame: step, collide, settle, freeze / hold on failure)
    const bad = 1 - gok; if (bad) r.bad++, r.frz++;
    if (!bad && (P[0] != q0[0] || P[1] != q0[1] || P[2] != q0[2])) { r.push++; r.pushDy = Math.max(r.pushDy, Math.abs(P[1] - q0[1])); r.pushAt ??= [P[0], P[1], P[2], t]; const e = P[1] - surf(P[0], P[2]); r.pushUp = Math.max(r.pushUp, e); r.pushDn = Math.max(r.pushDn, -e); } // the giant shoved the walker this frame
    fzt = bad || ST[I.FRZ] ? fzt + DT : 0;
    const mode = ST[I.MODE], rise = mode == 1;
    if (o.log && (o.every ? k % o.every == 0 : k % 300 == 0) && t >= (o.from || 0)) o.log(t, P);
    for (let i = 0; i < 4; i++) {
      if (LIMB[i * 12 + 7]) { if (!ST[I.FRZ]) air[i] += DT; if (rise) r.airRise = Math.max(r.airRise, air[i]); else r.air = Math.max(r.air, air[i]); } else air[i] = 0;
    }
    if (ST[I.EVN] != evn) { // a footfall: the whole footprint of every plinth on the flat floor of the field (0.5 m sampling)
      evn = ST[I.EVN]; tEv = t; const e = ((evn - 1) % 8) * 5; let pi = 0;
      for (let i = 1; i < 4; i++) if (hy(LIMB[i * 12] - EV[e], LIMB[i * 12 + 1] - EV[e + 2]) < hy(LIMB[pi * 12] - EV[e], LIMB[pi * 12 + 1] - EV[e + 2])) pi = i;
      pl[pi] = 1; // (a plinth still lying where the dormant ruin put it is not checked: that pose is authored)
      for (let i = 0; i < 4; i++) if (pl[i]) { const b = 7 + 3 * i, R = quat(b); for (let a = -SH[b * 8]; a <= SH[b * 8] + 1e-9; a += 0.5) for (let c = -SH[b * 8 + 2]; c <= SH[b * 8 + 2] + 1e-9; c += 0.5) if (!F.at(X[b * 7] + R[0][0] * a + R[2][0] * c, X[b * 7 + 2] + R[0][2] * a + R[2][2] * c)) { r.foot++; r.footAt ??= [i, evn, (k * DT).toFixed(0)]; } }
      for (let i = 0; i < 4; i++) r.mouth = Math.min(r.mouth, hy(X[(7 + 3 * i) * 7] - MOUTH[0], X[(7 + 3 * i) * 7 + 2] - MOUTH[2]) - hy(SH[(7 + 3 * i) * 8], SH[(7 + 3 * i) * 8 + 2]));
    }
    if (mode == 3 && !ST[I.FRZ]) r.noFoot = Math.max(r.noFoot, t - tEv); else tEv = t;
    if (mode == 4 && pmode != 4) tHold = t;
    if (mode == 5 && pmode != 5) { const e5 = Math.atan2(P[2] - D[2] - ST[I.OZ], P[0] - D[0] - ST[I.OX]) - ST[I.H]; r.err5 = Math.abs(e5 - TAU * Math.round(e5 / TAU)); r.pm5 = pmode; } // the ending (mode 5) is one way: how well it faced the walker, and from which mode, at the moment it began
    pmode = mode;
    if (k % 10 == 0 && mode >= 2) { // the giant's body (pelvis origin, local) and every plinth footprint corner inside the flat floor of the field; penetration of the sampled masses into the field
      r.org = Math.max(r.org, erl(ST[I.OX], ST[I.OZ]));
      for (let i = 0; i < 4; i++) { const b = 7 + 3 * i, R = quat(b); for (const [a, c] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]]) { const x = X[b * 7] + R[0][0] * a * SH[b * 8] + R[2][0] * c * SH[b * 8 + 2], z = X[b * 7 + 2] + R[0][2] * a * SH[b * 8] + R[2][2] * c * SH[b * 8 + 2]; if (!(F.at(x + 0.25, z + 0.25) || F.at(x - 0.25, z + 0.25) || F.at(x + 0.25, z - 0.25) || F.at(x - 0.25, z - 0.25))) { r.foot++; r.footAt ??= [x.toFixed(1), z.toFixed(1), er(x, z).toFixed(2), mode, (k * DT).toFixed(0)]; } r.out = Math.max(r.out, er(x, z)); } }
    }
    if (k % 30 == 0) boxPts((i, x, y, z) => { if (!inGrid(x, y, z)) return; const d = sdf(x, y, z); if (mode >= 1 && d < r.minD) r.minD = d; if (d < -0.05) { if (y > FAw + 0.15) { if (mode >= 1 && -d > r.above) { r.above = -d; r.whoA = i; } } else if (mode > 1) r.below = Math.max(r.below, -d); else r.belowR = Math.max(r.belowR, -d); } }); // below: the dip into the floor once it walks or holds; belowR: while dormant or rising (the half-buried ruin is pulled out of the floor)
    if (k % 10 == 0 && mode >= 2) { r.minNear = Math.min(r.minNear, gw.near(P[0], P[2])); r.maxY = Math.max(r.maxY, P[1] - D[1]); }
    if (k % 4 == 0 && (clear(P[0], P[1], P[2]) < -0.01 || sdf(P[0], P[1] + 0.3, P[2]) < 0.3 - 0.08 || sdf(P[0], P[1] + 1.5, P[2]) < 0.3 - 0.08)) r.ov++;
  }
  const m = ST[I.MODE]; let e = Math.atan2(P[2] - D[2] - ST[I.OZ], P[0] - D[0] - ST[I.OX]) - ST[I.H]; e -= TAU * Math.round(e / TAU);
  Object.assign(r, { mode: m, err: Math.abs(e), end: [P[0], P[1], P[2]], esc: escape(P[0], P[2]), holdFor: m == 4 ? secs - tHold : 0, T: ST[I.T] });
  return r;
};
// walker scripts: stay at p; or wait at the arena mouth for T seconds (the giant wakes and rises), then stand at p
export const at = (p) => (t) => t == 0 ? p : null;
export const after = (p0, T, p) => (t) => t == 0 ? p0 : Math.abs(t - T) < DT / 2 ? p : null;

// every 1 m cell of the arena a walker can reach on foot from the arena mouth with the giant dormant (steps <= 0.45 m between neighbours, capsule free of rock and of the ruin): [x, y, z] list (world).
export const reach = () => {
  if (RC) return RC;
  floor(); gw.reset(); gw.masses();
  const x0 = Math.floor(CX - 46), z0 = Math.floor(CZ - 36), nx = 92, nz = 72, y = new Float32Array(nx * nz).fill(-1), seen = new Uint8Array(nx * nz), out = [];
  const ok = (i, k) => { if (i < 0 || k < 0 || i >= nx || k >= nz) return 0; const c = k * nx + i; if (y[c] < 0) { const x = x0 + i + 0.5, z = z0 + k + 0.5; y[c] = er(x, z) > 46 ? D[1] : surf(x, z); } return y[c] > D[1] + 1 ? y[c] : 0; };
  const free = (i, k) => { const x = x0 + i + 0.5, z = z0 + k + 0.5, h = y[k * nx + i]; return sdf(x, h + 0.5, z) > 0.1 && sdf(x, h + 0.9, z) > 0.29 && sdf(x, h + 1.5, z) > 0.29 && clear(x, h, z) > 0.05; };
  const s0 = [Math.floor(MOUTH[0] - x0), Math.floor(MOUTH[2] - z0)], q = [s0[1] * nx + s0[0]];
  ok(s0[0], s0[1]); seen[q[0]] = 1;
  while (q.length) {
    const c = q.pop(), i = c % nx, k = (c - i) / nx; out.push([x0 + i + 0.5, y[c], z0 + k + 0.5]);
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const j = i + a, l = k + b; if (ok(j, l) && !seen[l * nx + j] && Math.abs(y[l * nx + j] - y[c]) <= 0.45 && free(j, l)) { seen[l * nx + j] = 1; q.push(l * nx + j); } }
  }
  return RC = out;
};

// ---------------------------------------------------------------- the suite
const SECS = 180, LIM = { airStep: 3.6, airRise: 5.5, noFoot: 10, above: 0.15, below: 1.7, belowR: 3.0, err: 0.1, hold: 20, bad: 400 }; // airborne <= one swing (2 s) + the 1.5 s hover; below = the bone boxes' own dip into the floor beside a plinth (1.61 on the flat field too)
const bad = (r, o) => {
  const f = [];
  if (r.foot) f.push('plinth off the floor x' + r.foot + ' at ' + r.footAt); if (r.out > 25) f.push('contact ring ' + r.out.toFixed(2)); if (r.org > 24.2) f.push('body origin ring ' + r.org.toFixed(2));
  if (r.air > LIM.airStep) f.push('airborne ' + r.air.toFixed(1) + ' s'); if (r.airRise > LIM.airRise) f.push('airborne in the rise ' + r.airRise.toFixed(1) + ' s'); if (r.noFoot > LIM.noFoot) f.push('walking without a step for ' + r.noFoot.toFixed(1) + ' s');
  if (r.above > LIM.above) f.push('mass ' + r.whoA + ' in the field by ' + r.above.toFixed(2) + ' m'); if (r.below > LIM.below) f.push('below the floor by ' + r.below.toFixed(2)); if (r.belowR > LIM.belowR) f.push('buried (dormant / rise) by ' + r.belowR.toFixed(2));
  if (r.mouth < 2.9) f.push('plinth within ' + r.mouth.toFixed(1) + ' m of the respawn point'); if (r.ov) f.push('walker overlapped x' + r.ov); if (!r.esc) f.push('no escape path'); if (r.jump) f.push('walker thrown ' + r.jump + ' times'); if (r.world) f.push('walker out of the world x' + r.world); if (r.bad > LIM.bad) f.push('unresolved frames ' + r.bad);
  // the end state is the hold (mode 4: held >= 20 s, facing the walker) or, when the walker stood nearer than 4 m for 0.4 s, the ending (mode 5, one way: the giant kneels and no longer follows the walker, so it must have been facing it, from a hold, when it began)
  if (r.mode == 5) { if (r.pm5 != 4) f.push('the ending began from mode ' + r.pm5); if (r.err5 > LIM.err) f.push('the ending began ' + (r.err5 * 57.3).toFixed(1) + ' deg off the walker'); }
  else { if (r.mode != 4) f.push('ends in mode ' + r.mode); else if (r.holdFor < LIM.hold) f.push('holds only ' + r.holdFor.toFixed(1) + ' s'); if (r.err > LIM.err) f.push('faces ' + (r.err * 57.3).toFixed(1) + ' deg off'); }
  return f;
};
const worst = (A, k) => A.reduce((m, r) => Math.max(m, r[k]), 0);
// switch the whole module to one maze: its world registered in sdf.js / player.js, the wrapper's D, the world-frame constants
const use = ({ m }) => {
  const wd = world(m, 2); D = [wd.D[0], wd.D[1], wd.D[2]]; gw.setD(D); FAw = D[1] + FA; CX = D[0] + LX; CZ = D[2]; MOUTH = [D[0] + 84.4, FAw, D[2] - 6.3];
  ao = wd.as.origin; ad = wd.as.dims; av = wd.as.vox; FL = RC = M0 = undefined; gw.setGround(null);
  return wd;
};

export default async (t) => {
  const PK = picks(), A = PK[0], B = PK.find((p) => p.fy != A.fy) || PK[1]; // two mazes, different END floor heights
  let wdA;
  await t(`giantwalk floor: v2's arena floor = the giant's analytic floor (arenaGround): flat cells within 1 cm of FA over the whole ring r <= 24.2 (D.y 0 and .25), the flat floor read from the field covers it, and only the ramp mouth is flat beyond r 25.5; tiers, rim and rubble are real, higher surfaces`, () => {
    for (const pk of [A, B]) {
      use(pk); const F = floor(); let n = 0, miss = 0, extra = 0, near = 0, dmax = 0;
      for (let z = CZ - 30; z < CZ + 30; z += 0.5) for (let x = CX - 30; x < CX + 30; x += 0.5) {
        const r = er(x, z); if (r <= 24.2) { n++; const d = Math.abs(surf(x, z) - FAw); if (hy(x - MOUTH[0], z - MOUTH[2]) > 3) dmax = Math.max(dmax, d); if (!F.at(x, z)) { near++; if (hy(x - MOUTH[0], z - MOUTH[2]) > 2.5) miss++; } } else if (r > 25.5 && F.at(x, z) && x > D[0] + 86) extra++;
      }
      console.log(`     giantwalk floor D.y ${D[1]}: ${n} ring cells, max |surface - (D.y + 5.8)| ${(dmax * 1000).toFixed(1)} mm, ${near} non-flat cells near the respawn point`);
      assert.ok(dmax < 0.01, 'floor mismatch ' + dmax); assert.ok(n > 4000 && miss == 0, 'ring cells ' + n + ', not flat away from the respawn point: ' + miss); assert.equal(extra, 0, 'flat cells beyond the ring outside the ramp mouth');
      assert.ok(near < 12, 'stray stone beside the respawn point: ' + near + ' cells'); assert.ok(F.at(D[0] + 84.2, D[2] - 6.3), 'the ramp mouth is flat');
      for (const [x, z, y] of [[108, 21, 6.4], [140, 0, 7], [128, 22, 9], [150.3, 2.2, 7]]) assert.ok(surf(D[0] + x, D[2] + z) - D[1] > y, `surface at ${x},${z} = ${(surf(D[0] + x, D[2] + z) - D[1]).toFixed(2)} should be above ${y}`);
    }
  });
  const suiteFor = async (pk, long) => {
    wdA = use(pk); const R = reach(); M0 = stand(MOUTH[0] + 2.1, MOUTH[2]);
    // a scripted walker on the real player: route(f) with f(t, P) -> [x, z, sprint] (WORLD) to go to, or null to stand
    const route = (f) => (t, p) => { const w = f(t, p); if (!w) return [0, 0, 0, 0]; const yaw = Math.atan2(w[1] - p[2], w[0] - p[0]), d = Math.hypot(w[0] - p[0], w[1] - p[2]); return [d > 0.6 ? 1 : 0, 0, yaw, w[2] && d > 3]; };
    const tier = (a, lo, hi) => { const c = R.filter(([x, y, z]) => { const r = er(x, z), th = Math.atan2((z - CZ) * E, x - CX); return r > lo && r < hi && Math.abs(Math.atan2(Math.sin(th - a), Math.cos(th - a))) < 0.12; }); return c[Math.floor(c.length / 2)]; };
    const tag = `[D.y ${D[1]}] `;
    const moving = (name, f, secs, chk) => t(`giantwalk ${tag}moving walker: ${name}, then standing still: same invariants, never thrown, ends holding and facing`, () => {
      use(pk); M0 = stand(MOUTH[0] + 2.1, MOUTH[2]); const t0 = Date.now(); const r = sim(() => null, secs, { drive: route(f), start: M0 }), fl = bad(r);
      console.log(`     giantwalk ${name} ${tag.trim()}: ${secs} s in ${((Date.now() - t0) / 1000).toFixed(1)} s wall, airborne ${r.air.toFixed(2)} s, contact ring ${r.out.toFixed(2)}, mass in field ${r.above.toFixed(3)} m, walker steps out ${r.left}, unresolved frames ${r.bad}, facing error ${(r.err * 57.3).toFixed(1)} deg`);
      assert.equal(fl.length, 0, fl.join(', ')); if (chk) chk(r);
    });
    // the v1 routes in hall-local numbers, shifted by D at the walker
    const wp = (x, z) => [D[0] + x, D[2] + z];
    for (const rr of [24.6, 26, 30]) await moving(`walking the rim / tier ring at r ${rr} (190 s, sprinting)`, (tm, p) => { if (tm < 6) return [...wp(96, -4), 1]; if (tm > 190) return null; const th = Math.PI + (tm - 6) * 0.05; return [CX + rr * Math.cos(th), CZ + rr * Math.sin(th) / E, 1]; }, 230, (r) => assert.ok(r.pushDn < 0.02 && (rr < 26 || r.push == 0), `r ${rr}: ${r.push} pushes, ${r.pushDn.toFixed(3)} m inside the surface`)); // a walker on the tiers is never shoved; on the rim never pushed into rock
    await moving('circling the giant (two laps at ring 14, then 5 m inside it)', (tm, p) => { if (tm < 6) return [...wp(96, -4), 1]; if (tm > 150) return null; const th = Math.PI + (tm - 6) * 0.065, rr = tm < 90 ? 14 : 9; return [CX + rr * Math.cos(th), CZ + rr * Math.sin(th) / E, 1]; }, 230, (r) => assert.ok(r.minNear < 8, 'the circle came within 8 m of the giant: ' + r.minNear.toFixed(1)));
    if (long) {
      const W = [[98, 8], [tier(1.2, 29, 33), 0], [108, -8], [tier(-1.5, 29, 33), 0], [92, -2], [tier(3, 28, 33), 0], [112, 12], [tier(0.2, 28, 33), 0], [100, 0], [tier(-2.4, 29, 33), 0]].map(([a, b]) => Array.isArray(a) ? [a[0], a[2]] : wp(a, b)); // tier() already returns world cells (v1's `b === 0` test also caught its own [100, 0] floor point and made it a NaN waypoint: here it is a real one)
      await moving('darting between the floor and the tiers (10 legs, 5 s dwell)', (tm, p) => { const i = Math.floor((tm - 4) / 16); return tm < 4 ? [...wp(96, -5), 1] : i < W.length ? [W[i][0], W[i][1], 1] : null; }, 240, (r) => assert.ok(r.maxY > 7.5, 'the walker reached the tiers: ' + r.maxY.toFixed(1)));
      await moving('running through the giant\'s legs (6 runs from different sides)', (tm, p) => { if (tm < 45) return tm < 8 ? [...wp(96, -5), 1] : [...wp(90, 6), 1]; const i = Math.floor((tm - 45) / 14); if (i >= 6) return null; const a = i * 1.1 + 0.4, ox = ST[I.OX] + D[0], oz = ST[I.OZ] + D[2], s = ((tm - 45) % 14) < 7 ? 1 : -1; return [ox + s * 22 * Math.cos(a), oz + s * 22 * Math.sin(a) / E, 1]; }, 230, (r) => assert.ok(r.minNear < 1.5, 'the walker passed the giant closely: ' + r.minNear.toFixed(2)));
    }
    await t(`giantwalk ${tag}grid (sampled 1 in 4 of v1's selection): the walker at every kind of place (floor, beside the ruin, rim, tiers, ramp, rubble), 3 min each from the wake: the giant stays on the floor, never stalls, never overlaps the field or the walker, ends holding and facing the walker`, () => {
      use(pk); const R2 = reach(); M0 = stand(MOUTH[0] + 2.1, MOUTH[2]);
      const seen = new Set(), P0 = [];
      gw.reset(); gw.masses();
      for (const c of R2) {
        const i = Math.floor(c[0]), k = Math.floor(c[2]), r = er(c[0], c[2]), e2 = i % 2 == 0 && k % 2 == 0, key = i * 1000 + k, xl = c[0] - D[0];
        if (seen.has(key)) continue;
        if ((i % 5 == 0 && k % 5 == 0) || (i % 3 == 0 && k % 3 == 0 && (r > 22.5 && r < 27)) || (e2 && ((xl > 143 && c[1] - D[1] > 8) || (xl < 90 && r < 24.5) || (r < 24 && gw.near(c[0], c[2]) < 3)))) { seen.add(key); P0.push(c); }
      }
      assert.ok(P0.length >= 150, "v1's selection has " + P0.length + ' places');
      const S = P0.filter((_, j) => j % 4 == 0), res = [], fails = [], pushes = {}; let t0 = Date.now(), cats = { floor: 0, ruin: 0, rim: 0, tier: 0, ramp: 0, rubble: 0 };
      for (const c of S) {
        const p = stand(c[0], c[2]), r0 = er(p[0], p[2]), fl = r0 < 24, r = sim(fl ? at(p) : after(M0, 20, p), SECS), xl = p[0] - D[0];
        res.push(r); const f = bad(r); if (f.length) fails.push(`(${c[0]}, ${c[2]}) ${f.join(', ')}`);
        const cat = xl < 86 ? 'ramp' : xl > 143 && p[1] - D[1] > 8 ? 'rubble' : r0 > 22.5 && r0 < 27 ? 'rim' : fl ? (gw.near(p[0], p[2]) < 4 ? 'ruin' : 'floor') : 'tier'; cats[cat]++;
        const q = pushes[cat] ??= { n: 0, dy: 0, up: 0, dn: 0 }; q.n += r.push; q.dy = Math.max(q.dy, r.pushDy); q.up = Math.max(q.up, r.pushUp); q.dn = Math.max(q.dn, r.pushDn);
      }
      console.log(`     giantwalk grid pushes by place (frames the giant shoved the walker, worst |dy|, worst height above / below the real surface after the settle): ` + Object.entries(pushes).map(([k, q]) => `${k} ${q.n} / ${q.dy.toFixed(2)} / +${q.up.toFixed(2)} -${q.dn.toFixed(2)}`).join(', '));
      console.log(`     giantwalk grid ${tag.trim()}: ${S.length} of ${P0.length} walker positions x ${SECS} s (${JSON.stringify(cats)}), ${((Date.now() - t0) / 1000).toFixed(1)} s wall; worst: airborne ${worst(res, 'air').toFixed(2)} s (rise ${worst(res, 'airRise').toFixed(2)}), no-step ${worst(res, 'noFoot').toFixed(1)} s, contact ring ${worst(res, 'out').toFixed(2)} / 25, body ring ${worst(res, 'org').toFixed(1)}, mass in field ${worst(res, 'above').toFixed(3)} m (+ floor dip ${worst(res, 'below').toFixed(2)}, dormant / rise ${worst(res, 'belowR').toFixed(2)}), facing error ${(worst(res, 'err') * 57.3).toFixed(1)} deg, walker steps out ${worst(res, 'left')}, unresolved frames ${worst(res, 'bad')}`);
      // the tier question (giant.js collide clamps a pushed walker UP to its stepped ground model, which differs from v2's real tier surface by -1.66..+0.60 m between r 25 and 30): a walker is never shoved on the tiers, the ramp or the rubble (the giant keeps >= 1.5 m of horizontal clearance from a walker on the rim ring and holds on the floor), only on the floor, beside the ruin and on the rim (r <= ~25, where the model = the real floor); there a push never leaves the walker below the real surface (in rock) and lifts it at most onto a mass / a few cm: no setGround sampler is needed (it would also change the giant's own footing)
      for (const k of ['tier', 'ramp', 'rubble']) assert.equal(pushes[k]?.n ?? 0, 0, k + ' walker shoved');
      for (const [k, q] of Object.entries(pushes)) assert.ok(q.dn < 0.02 && q.dy < 0.2 && q.up < 0.4, `${k}: a push left the walker ${q.dn.toFixed(3)} m inside the surface / moved it ${q.dy.toFixed(2)} m in y / ${q.up.toFixed(2)} m above the surface`);
      assert.ok(S.length >= 60);
      assert.equal(fails.length, 0, fails.slice(0, 12).join('\n'));
    });
    await t(`giantwalk ${tag}unreachable: a walker up the tiers, on the rim, in the ramp or on the rubble is faced and the giant holds on the floor within the hold distance (13.8 m) of the floor point nearest the walker, taking no step in the last 20 s`, () => {
      use(pk); const R2 = reach(); M0 = stand(MOUTH[0] + 2.1, MOUTH[2]);
      let n = 0, worstGap = -1e9, all = 0;
      for (const c of R2) {
        const i = Math.floor(c[0]), k = Math.floor(c[2]); if (!(i % 6 == 0 && k % 6 == 0)) continue;
        const p = stand(c[0], c[2]), r0 = er(p[0], p[2]); if (r0 < 24) continue;
        all++;
        const r = sim(after(M0, 20, p), 150), f = bad(r), q = 24 / r0, gap = gw.near(p[0], p[2]) - hy(p[0] - CX - (p[0] - CX) * q, (p[2] - CZ) * (1 - q));
        assert.equal(f.length, 0, `(${c[0]}, ${c[2]}) ${f.join(', ')}`); assert.ok(gap <= 13.8, `(${c[0]}, ${c[2]}) holds ${gap.toFixed(1)} m beyond the hold distance`); worstGap = Math.max(worstGap, gap); n++;
      }
      console.log(`     giantwalk unreachable ${tag.trim()}: ${n} of ${all} walkers off the floor, worst distance beyond the nearest floor point ${worstGap.toFixed(1)} m (limit 13.8)`); assert.ok(n >= 60);
    });
    await t(`giantwalk ${tag}dormant: no walker off the floor (tiers, rim, ramp, rubble) ever wakes it in 3 s; the floor does (every second reachable cell)`, () => {
      use(pk); const R2 = reach(); let n = 0;
      for (const c of R2) { const i = Math.floor(c[0]), k = Math.floor(c[2]); if ((i + k) % 2) continue; const p = stand(c[0], c[2]), fl = er(p[0], p[2]) < 24; gw.reset(); for (let j = 0; j < 180; j++) gw.step(DT, p[0], p[1], p[2]); assert.equal(ST[I.MODE] > 0, fl, `(${c[0]}, ${c[2]}) r ${er(p[0], p[2]).toFixed(1)}`); n++; }
      assert.ok(n > 1000, 'cells ' + n);
    });
  };
  await suiteFor(A, true);
  await suiteFor(B, true);
  await t('giantwalk: the switches and the walker\'s world are put back for the suites that follow (sdf.js and player.js state is global)', () => { gate.a = 0; gate.u = 0; gate.hall = 0; sdfLid(0, 0); sdfCap(0); sdfPlugs([]); setWorld([[-1e9, -1e9, -1e9], [1e9, 1e9, 1e9]], [0, 0, 0]); gw.setD([0, 0, 0]); gw.setGround(null); gw.reset(); assert.equal(gate.u, 0); });
};
