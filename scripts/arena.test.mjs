// M2 spikes (no screens). (1) RISER: can the real walker (src/player.js: R 0.3, step-up 0.4, walkable normal.y 0.64) climb and descend arena seating sampled at 0.5 m voxels, and a 4 m ramp. (2) SEAM: hairline cracks and collision continuity where a 0.25 m sector meets a 0.5 m sector. Chain: CPU twin density (src/field.js) -> collide() (src/sdf.js) -> step() (src/player.js); meshes from src/mesh.js + the CPU twin of the GPU projection pass.
// ARENA_MATRIX=1 prints the full pass matrices (slow, wider phase sets); the default run asserts the chosen configuration (ARENA in src/quality.js) and the tripwires around it.
import assert from 'node:assert/strict';
import { evalGridCPU, evalDensityCPU, projectCPU } from '../src/field.js';
import { collide, sdf, sdfInit } from '../src/sdf.js';
import { surfaceNets } from '../src/mesh.js';
import { P, step, respawn } from '../src/player.js';
import { rng } from '../src/util.js';
import { ARENA, VOX, sec, SECTORS, OPEN_STEP } from '../src/quality.js';
import { collideAll, twoSectors } from './map.test.mjs';
const S1_ORIGIN_X = -30.13;
import { world, sectorPrims, area, RING, MAXP, STRIDE } from '../src/layout.js';
import { BOUNDS, MOON } from '../src/light.js';
import { spawn } from '../src/player.js';
import { DENS_WGSL } from '../src/shaders.js';
import { gridDens } from '../src/decor.js';
import { makeFlora } from '../src/flora.js';
import { bakeOpen } from '../src/light.js';
import { readFileSync } from 'node:fs';

const NOD = { draws: [] }, rec = (type, op, k, axis, c, aux, s, aux2 = 0) => [type, op, k, axis, ...c, aux, ...s, aux2];
const X0 = -20, rd = (a) => a * Math.PI / 180;
// straight run of n tiers rising +x. aisle: half width of a stair aisle cut through tall blocks (block riser = 2 * rise)
const flight = ({ vox, rise, tread, n = 10, px = 0, py = 0, aisle = 0, tdz = 7 }) => {
  const run = n * tread, top = rise * n, L = [];
  L.push(rec(0, 1, 0.05, 0, [X0 + (run + 14) / 2 - 3, 4, 0], 0, [(run + 14) / 2, 4, tdz]));
  L.push(rec(4, 0, 0.05, 0, [X0 + run / 2, 0, 0], rise, [run / 2, 0, tdz], n));
  if (aisle) for (const s of [-1, 1]) L.push(rec(4, 0, 0.05, 0, [X0 + run / 2, 0, s * (aisle + (tdz - aisle) / 2)], rise * 2, [run / 2, 0, (tdz - aisle) / 2], n));
  L.push(rec(0, 0, 0.05, 0, [X0 + run + 2.5, (aisle ? top * 2 : top) / 2, 0], 0, [2.5, (aisle ? top * 2 : top) / 2, tdz]));
  if (aisle) L.pop(), L.push(rec(0, 0, 0.05, 0, [X0 + run + 2.5, top / 2, 0], 0, [2.5, top / 2, tdz]), ...[-1, 1].map((s) => rec(0, 0, 0.05, 0, [X0 + run + 2.5, top, s * (aisle + (tdz - aisle) / 2)], 0, [2.5, top, (tdz - aisle) / 2])));
  const prims = new Float32Array(L.flat()), o = [X0 - 4 + px, -1.5 + py, -tdz - 1];
  const dims = [Math.ceil((run + 14) / vox), Math.ceil((2 * top + 11) / vox), Math.ceil((2 * tdz + 2) / vox)];
  collide({ dims, origin: o, vox }, evalGridCPU(prims, L.length, dims, o, vox), NOD);
  return { X0, run, top, tread, rise, n, goal: [X0 + run + 1, X0 - 0.8], len: run + 2.5 };
};
const walk = (G, { up, deg = 0, sprint = 0, dt = 1 / 60, z0 = deg ? -4.5 : 0 }) => {
  const a = rd(deg), yaw = up ? a : Math.PI - a, sp = sprint ? 4.5 : 1.6;
  respawn(); P[0] = up ? X0 - 1.5 : X0 + G.run + 2; P[1] = (up ? 0 : G.top) + 0.02; P[2] = z0;
  const dist = G.len / Math.cos(a), T = dist / sp * 2.5 + 2, gx = up ? G.goal[0] : G.goal[1], gy = up ? G.top : 0;
  let t = 0, imp = 0, ok = 0;
  while (t < T) {
    step(1, 0, yaw, 0, sprint, dt); t += dt;
    imp = Math.max(imp, P[8]);
    if (up ? P[0] > gx : P[0] < gx) { ok = Math.abs(P[1] - gy) < 0.12; break; }
  }
  return { ok, t, r: t / (dist / sp), imp };
};
// elliptical tiers: r = hypot(dx, dz * e): ring k covers r in [r0 + k * tread, +tread), riser rise. tread along x = tread, along z = tread / e.
const b2 = (r, y, r0, r1, y0, y1) => { const a = Math.abs(r - (r0 + r1) / 2) - (r1 - r0) / 2, b = Math.abs(y - (y0 + y1) / 2) - (y1 - y0) / 2; return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0); };
const ring = ({ vox, rise, tread, n = 10, e = 1.3, px = 0, py = 0, r0 = 24, cx = -20, cz = -8 }) => {
  const top = rise * n, rmax = r0 + n * tread + 6, o = [cx - rmax - 2 + px, -1.5 + py, cz - rmax / e - 2];
  const dims = [Math.ceil((2 * rmax + 4) / vox), Math.ceil((top + 8) / vox), Math.ceil((2 * rmax / e + 4) / vox)];
  const dens = (x, y, z) => {
    const dx = x - cx, dz = z - cz, r = Math.hypot(dx, dz * e), s = 1 / Math.max(Math.hypot(dx, dz * e * e) / Math.max(r, 1e-6), 1);
    let d = y;
    for (let k = 0; k < n; k++) d = Math.min(d, b2(r, y, r0 + k * tread, rmax + 20, 0, rise * (k + 1)));
    return -d * s;
  };
  const D = new Float32Array(dims[0] * dims[1] * dims[2]);
  for (let k = 0, i = 0; k < dims[2]; k++) for (let j = 0; j < dims[1]; j++) for (let h = 0; h < dims[0]; h++) D[i++] = dens(o[0] + h * vox, o[1] + j * vox, o[2] + k * vox);
  collide({ dims, origin: o, vox }, D, NOD);
  const rr = (x, z) => Math.hypot(x - cx, (z - cz) * e);
  return { cx, cz, e, r0, n, top, rr, len: n * tread + 2.5, tread };
};
const walkRing = (G, { up, psi = 0, deg = 0, sprint = 0, dt = 1 / 60 }) => {
  const p = rd(psi), e = G.e, nrm = Math.atan2(e * Math.sin(p), Math.cos(p)), r1 = up ? G.r0 - 1.5 : G.r0 + G.n * G.tread + 1.5, zs = G.cz + r1 * Math.sin(p) / e, sg = zs < 0 ? 1 : -1, yaw = up ? nrm + sg * rd(deg) : nrm + Math.PI - sg * rd(deg);

  const sp = sprint ? 4.5 : 1.6;
  respawn(); P[0] = G.cx + r1 * Math.cos(p); P[2] = G.cz + r1 * Math.sin(p) / e; P[1] = (up ? 0 : G.top) + 0.02;
  const T = G.len / Math.cos(rd(deg)) / sp * 2.5 + 2, gr = up ? G.r0 + G.n * G.tread + 1 : G.r0 - 0.5, gy = up ? G.top : 0;
  let t = 0, ok = 0;
  while (t < T) {
    step(1, 0, yaw, 0, sprint, dt); t += dt;
    const r = G.rr(P[0], P[2]);
    if ((up ? r > gr : r < gr) && Math.abs(P[1] - gy) < 0.12 && P[6]) { ok = 1; break; }
  }
  return { ok, t };
};
// ramp rising 4 m. kind 'prim': one STAIR record of 0.1 m risers (the only slope the layout can make today); 'plane': an analytic sloped plane (what a future sloped record would sample).
const ramp = ({ vox, deg, kind = 'prim', px = 0, py = 0, W = 2 }) => {
  const m = Math.tan(rd(deg)), c = Math.hypot(1, m), run = 4 / m, xs = X0 + 3, H = 4, o = [X0 - 1 + px, -1.5 + py, -W - 1.5];
  const dims = [Math.ceil((run + 14) / vox), Math.ceil((H + 6) / vox), Math.ceil((2 * W + 3) / vox)];
  let D;
  if (kind == 'plane') {
    D = new Float32Array(dims[0] * dims[1] * dims[2]);
    for (let k = 0, i = 0; k < dims[2]; k++) for (let j = 0; j < dims[1]; j++) for (let h = 0; h < dims[0]; h++) {
      const x = o[0] + h * vox, y = o[1] + j * vox, z = o[2] + k * vox;
      D[i++] = -Math.min(y, Math.max((y - m * (x - xs)) / c, y - H), W - Math.abs(z));
    }
  } else {
    const n = Math.round(H / 0.1), L = [rec(0, 1, 0.05, 0, [xs + (run + 6) / 2 - 3, 4, 0], 0, [(run + 6) / 2 + 3, 4, W]), rec(4, 0, 0.05, 0, [xs + run / 2, 0, 0], H / n, [run / 2, 0, W + 1], n), rec(0, 0, 0.05, 0, [xs + run + 3, H / 2, 0], 0, [3, H / 2, W + 1])];
    D = evalGridCPU(new Float32Array(L.flat()), L.length, dims, o, vox);
  }
  collide({ dims, origin: o, vox }, D, NOD);
  return { xs, run, H, m, floor: (x) => Math.min(H, Math.max(0, m * (x - xs))) };
};
const walkRamp = (G, { up, sprint = 0, dt = 1 / 60 }) => {
  const sp = sprint ? 4.5 : 1.6, yaw = up ? 0 : Math.PI;
  respawn(); P[0] = up ? G.xs - 2 : G.xs + G.run + 3; P[1] = (up ? 0 : G.H) + 0.02; P[2] = 0;
  const T = (G.run + 5) / sp * 2.5 + 2, gx = up ? G.xs + G.run + 2.5 : G.xs - 1.5;
  let t = 0, ok = 0, air = 0, imp = 0, minv = 9, n = 0;
  while (t < T) {
    step(1, 0, yaw, 0, sprint, dt); t += dt; n++;
    if (t > 0.5) { if (!P[6]) air++; imp = Math.max(imp, P[8]); if (Math.abs(P[0] - (G.xs + G.run)) < 1.5 || Math.abs(P[0] - G.xs) < 1.5) minv = Math.min(minv, P[10]); }
    if (up ? P[0] > gx : P[0] < gx) { ok = Math.abs(P[1] - (up ? G.H : 0)) < 0.12 && P[6]; break; }
  }
  return { ok, t, air, imp, minv: minv / sp };
};
const holdRamp = (G) => { respawn(); P[0] = G.xs + G.run / 2; P[1] = G.floor(P[0]) + 0.02; P[2] = 0; const x = P[0]; for (let i = 0; i < 180; i++) step(0, 0, 0, 0, 0, 1 / 60); return { dx: Math.hypot(P[0] - x, P[2]), dy: P[1] - G.floor(P[0]) }; };

// point-triangle distance (Ericson)
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const ptri = (p, a, b, c) => {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return Math.hypot(...ap);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return Math.hypot(...bp);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return Math.hypot(...sub(p, [a[0] + v * ab[0], a[1] + v * ab[1], a[2] + v * ab[2]])); }
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return Math.hypot(...cp);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return Math.hypot(...sub(p, [a[0] + w * ac[0], a[1] + w * ac[1], a[2] + w * ac[2]])); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); const bc = sub(c, b); return Math.hypot(...sub(p, [b[0] + w * bc[0], b[1] + w * bc[1], b[2] + w * bc[2]])); }
  const dn = 1 / (va + vb + vc), v = vb * dn, w = vc * dn;
  return Math.hypot(...sub(p, [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w]));
};
const tunnel = ({ arch = 0 }) => {
  const L = [];
  // two segments with different width and a 0.12 m wall step, like the real entry corridor; seam lies in segment 2 (x 0.3 .. 8)
  for (const [x0, x1, w, ys, zc] of [[-20, 0.3, 1.3, 1.9, 0.0], [0.3, 20, 1.42, 2.0, 0.1]]) {
    const c = (x0 + x1) / 2, h = (x1 - x0) / 2 + 0.3;
    L.push(rec(0, 1, 0.05, 0, [c, ys / 2, zc], 0, [h, ys / 2, w]), rec(1, 1, 0.05, 0, [c, ys, zc], 0, [w + 0.02, 0, h]));
  }
  if (arch) L.push(rec(2, 0, 0.05, 0, [2.0, 2.0, 0.1], 1, [1.42 + 0.5, 1.42, 0.5], 0.25)); // voussoir ring at the seam, along x: ARCH axis 0 (size outer R, inner r, half length)
  return { prims: new Float32Array(L.flat()), count: L.length };
};
const grid = (G, vox, o, dims) => evalGridCPU(G.prims, G.count, dims, o, vox);
// xb: seam x (on both lattices). extra: coarse cells the 0.25 mesh runs on past the seam (the overlap fix)
const seamMeshes = ({ arch = 0, xb = 2.0, extra = 0, vc = 0.5, vf = 0.25, off = [0, 0, 0], back = 0 }) => {
  const G = tunnel({ arch }), oA = [xb - 6 + off[0], -1 + off[1], -3 + off[2]], dA = [Math.round(8 / vf) + 1, Math.round(6 / vf), Math.round(6 / vf)];
  const ia = Math.round((xb - oA[0]) / vf), ob = [xb - 4 + off[0], -1 + off[1], -3 + off[2]], dB = [Math.round(12 / vc) + 1, Math.round(6 / vc), Math.round(6 / vc)], ib = Math.round((xb - ob[0]) / vc);
  const DA = grid(G, vf, oA, dA), DB = grid(G, vc, ob, dB);
  const mk = (D, d, o, v, core) => {
    const m = surfaceNets(D, d, o, v, 8, core), V = new Float32Array(m.vbuf), pos = [];
    for (let i = 0; i < m.vcount; i++) { const p = [V[i * 4], V[i * 4 + 1], V[i * 4 + 2]]; pos.push(Math.abs(p[0] - xb) < 3 ? projectCPU(G.prims, G.count, p).p : p); }
    const tri = []; for (let i = 0; i < m.idx.length; i += 3) tri.push([pos[m.idx[i]], pos[m.idx[i + 1]], pos[m.idx[i + 2]], [m.idx[i], m.idx[i + 1], m.idx[i + 2]]]);
    return { tri, pos };
  };
  const fine = mk(DA, dA, oA, vf, [[0, 0, 0], [ia + Math.round(extra * vc / vf), dA[1], dA[2]]]);
  const coarse = mk(DB, dB, ob, vc, [[ib - back, 0, 0], dB]);
  return { fine, coarse, G, xb };
};
const boundary = (T) => { const c = new Map(); for (const [, , , ix] of T) for (let e = 0; e < 3; e++) { const a = ix[e], b = ix[(e + 1) % 3], k = Math.min(a, b) + ',' + Math.max(a, b); c.set(k, (c.get(k) || 0) + 1); } return [...c].filter(([, n]) => n == 1).map(([k]) => k.split(',').map(Number)); };
const gaps = ({ fine, coarse, xb }, win = 1.5) => {
  const res = {};
  for (const [name, M, O] of [['fine->coarse', fine, coarse], ['coarse->fine', coarse, fine]]) {
    let worst = 0, n = 0;
    for (const [a, b] of boundary(M.tri)) {
      const p = M.pos[a], q = M.pos[b];
      if (Math.abs(p[0] - xb) > win || Math.abs(q[0] - xb) > win) continue;
      for (let t = 0; t <= 4; t++) {
        const s = t / 4, pt = [p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s, p[2] + (q[2] - p[2]) * s];
        let d = 1e9; for (const [A, B, C] of O.tri) { if (Math.abs(A[0] - xb) > 4) continue; d = Math.min(d, ptri(pt, A, B, C)); }
        worst = Math.max(worst, d); n++;
      }
    }
    res[name] = +worst.toFixed(4);
  }
  return res;
};
const rt = (o, d, a, b, c) => { // Moller-Trumbore, returns t or 1e9
  const e1 = sub(b, a), e2 = sub(c, a), p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]], det = dot(e1, p);
  if (Math.abs(det) < 1e-12) return 1e9;
  const s = sub(o, a), u = dot(s, p) / det; if (u < -1e-6 || u > 1 + 1e-6) return 1e9;
  const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]], v = dot(d, q) / det; if (v < -1e-6 || u + v > 1 + 1e-6) return 1e9;
  const t = dot(e2, q) / det; return t > 1e-6 ? t : 1e9;
};
// Coverage: surface points of the true field in the window [xb - w, xb + w]; worst distance to the union mesh, and the ray leak test from a camera 2 m away.
const coverage = (M, w = 1.2, N = 1500, cx = M.xb) => {
  const r = rng(5), all = [...M.fine.tri, ...M.coarse.tri].filter(([A]) => Math.abs(A[0] - cx) < 3);
  const ld = []; let worst = 0, leaks = 0, rays = 0, leakMax = 0;
  const cam = [cx - 2, 1.1, 0.0];
  for (let i = 0; i < N; i++) {
    let p = [cx - w + r() * 2 * w, -0.2 + r() * 3, -1.9 + r() * 3.8];
    if (Math.abs(evalDensityCPU(M.G.prims, M.G.count, ...p)) > 0.6) continue;
    const s = projectCPU(M.G.prims, M.G.count, p, false).p;
    if (Math.abs(evalDensityCPU(M.G.prims, M.G.count, ...s)) > 0.01 || Math.abs(s[0] - cx) > w) continue;
    let d = 1e9; for (const [A, B, C] of all) d = Math.min(d, ptri(s, A, B, C)); worst = Math.max(worst, d);
    const dir = sub(s, cam), L = Math.hypot(...dir), u = dir.map((v) => v / L); let t = 1e9;
    for (const [A, B, C] of all) t = Math.min(t, rt(cam, u, A, B, C));
    rays++; const over = t - L; if (over > 0.03) { ld.push(d); leaks++; leakMax = Math.max(leakMax, over); }
  }
  ld.sort((a, b) => a - b); return { worst: +worst.toFixed(4), ldMed: ld.length ? +ld[ld.length >> 1].toFixed(3) : 0, ldMax: ld.length ? +ld.at(-1).toFixed(3) : 0, rays, leaks, leakMax: +leakMax.toFixed(3) };
};


const PH = [[0, 0], [0.13, 0.11], [0.25, 0.23], [0.37, 0.05]], PH2 = PH.slice(0, 2), WIDE = process.env.ARENA_MATRIX;
// pass = reached the far end on the right level, in under 2x the ideal time (failures seen were all >= 2.7x: stalled at a riser)
const matrix = (vox, rise, tread, phases, dts = [1 / 60]) => {
  let f = 0, n = 0, rm = 0;
  for (const [px, py] of phases) {
    const G = flight({ vox, rise, tread, px, py });
    for (const up of [1, 0]) for (const deg of [0, 30]) for (const sprint of [0, 1]) for (const dt of dts) { const r = walk(G, { up, deg, sprint, dt }); n++; rm = Math.max(rm, r.r); if (!r.ok || r.r > 2) f++; }
  }
  return { f, n, rm };
};
const SEAMP = [[0, 0, 0], [0.07, 0.05, 0.03], [0.13, 0.11, 0.09], [0.21, 0.17, 0.19]];
const leaks = (o) => { let l = 0, n = 0, mx = 0; for (const off of SEAMP) for (const xb of [2, 2.5]) { const c = coverage(seamMeshes({ xb, off, ...o }), 1.2, 700); l += c.leaks; n += c.rays; mx = Math.max(mx, c.ldMax); } return { l, n, mx }; };
// Collision of a tunnel across a 0.25 m / 0.5 m seam: both grids through collide() (eik repair + seam copy), as main.js assembles the sectors.
const mixed = ({ xb = 2, vf = 0.25, vc = 0.5, off = [0, 0, 0], fineFirst = 1 } = {}) => {
  const G = tunnel({}), oA = [xb - 6 + off[0], -1 + off[1], -3 + off[2]], dA = [Math.round(8 / vf) + 1, Math.round(6 / vf), Math.round(6 / vf)], ob = [xb - 4 + off[0], -1 + off[1], -3 + off[2]], dB = [Math.round(12 / vc) + 1, Math.round(6 / vc), Math.round(6 / vc)];
  const sA = { dims: dA, origin: oA, vox: vf }, sB = { dims: dB, origin: ob, vox: vc }, DA = evalGridCPU(G.prims, G.count, dA, oA, vf), DB = evalGridCPU(G.prims, G.count, dB, ob, vc);
  const pair = fineFirst ? [[sA, DA], [sB, DB]] : [[sB, DB], [sA, DA]], cs = [];
  cs.push(collide(...pair[0], NOD)); cs.push(collide(...pair[1], NOD, 1));
  const [fa, fb] = fineFirst ? cs : cs.reverse();
  let minAir = 9, jump = 0, shared = 0, bad = 0;
  for (let x = xb - 3.5; x < xb + 2.9; x += 0.01) { minAir = Math.min(minAir, sdf(x, 1, 0)); }
  for (const [y, z] of [[1.0, 0.0], [0.5, 1.2], [1.8, 0.9], [0.3, -1.0]]) for (let x = oA[0] + 0.05; x < ob[0] + (dB[0] - 1) * vc - 0.05; x += 0.01) jump = Math.max(jump, Math.abs(sdf(x + 0.01, y, z) - sdf(x, y, z)) - 0.0105);
  const nx = dA[0], ny = dA[1]; // every coarse sample that sits on the fine lattice and inside it reads the same in both grids
  for (let k = 0; k < dB[2]; k++) for (let j = 0; j < dB[1]; j++) for (let i = 0; i < dB[0]; i++) {
    const p = [(ob[0] + i * vc - oA[0]) / vf, (ob[1] + j * vc - oA[1]) / vf, (ob[2] + k * vc - oA[2]) / vf].map(Math.round);
    if (p[0] < 0 || p[1] < 0 || p[2] < 0 || p[0] >= dA[0] || p[1] >= dA[1] || p[2] >= dA[2]) continue;
    shared++; if (fa[p[0] + nx * (p[1] + ny * p[2])] !== fb[i + dB[0] * (j + dB[1] * k)]) bad++;
  }
  return { minAir, jump, shared, bad };
};

export default async (t) => {
  await t('arena: the chosen configuration is the quality.js ARENA constant: 0.5 m voxels, 0.40 m risers, 1.00 m treads, 1.2 m aisles, 20 deg ramp', () => {
    assert.deepEqual(ARENA, { vox: 0.5, rise: 0.4, tread: 1, aisle: 1.2, ramp: 20 });
    assert.ok(ARENA.rise <= 0.4 + 1e-9 && ARENA.tread >= 0.75 && ARENA.aisle >= 1);
  });
  await t('arena: sec() takes a per-sector voxel size: the box is dims * vox, the origin stays on the shared 0.25 m lattice', () => {
    const s = sec([8, 0, 4], [40, 20, 30], { vox: 0.5 }), h = sec([8, 0, 4], [40, 20, 30], {});
    assert.equal(s.vox, 0.5); assert.equal(h.vox, VOX);
    assert.deepEqual(s.origin, h.origin);
    s.box[1].forEach((v, a) => assert.ok(Math.abs(v - (s.origin[a] + [20, 10, 15][a])) < 1e-9));
    assert.ok(Math.abs(h.box[1][0] - (h.origin[0] + 10)) < 1e-9);
  });
  await t('arena: seating at the chosen 0.5 m voxels: 10 tiers up and down, straight and 30 deg, walk and sprint, 60 and 20 fps (dt clamp), 4 lattice phases: no failures', () => {
    const m = matrix(ARENA.vox, ARENA.rise, ARENA.tread, PH, [1 / 60, 1 / 20]);
    assert.equal(m.f, 0, m.f + ' of ' + m.n + ' failed'); assert.ok(m.rm < 1.6, 'slowest run ' + m.rm + 'x ideal');
  });
  await t('arena: stair aisle cut through tall seat blocks (block riser 0.8, aisle 1.2 m wide, aisle risers 0.40) passes the same test; a 1.0 m aisle too', () => {
    for (const aisle of [ARENA.aisle / 2, 0.5]) for (const [px, py] of PH2) {
      const G = flight({ vox: ARENA.vox, rise: ARENA.rise, tread: ARENA.tread, px, py, aisle });
      for (const up of [1, 0]) for (const sprint of [0, 1]) for (const dt of [1 / 60, 1 / 20]) { const r = walk(G, { up, sprint, dt }); assert.ok(r.ok && r.r < 1.6, [aisle, px, up, sprint, dt, r.t].join()); }
    }
  });
  await t('arena: elliptical tiers (e 1.3: tread 1.0 on the long axis, 0.77 on the short one), radial and 20 deg off, up and down, 3 phases: no failures', () => {
    for (const [px, py] of [[0, 0], [0.19, 0.11], [0.37, 0.23]]) {
      const G = ring({ vox: ARENA.vox, rise: ARENA.rise, tread: ARENA.tread, px, py });
      for (const up of [1, 0]) for (const psi of [0, 20]) for (const deg of [0, 20]) for (const sprint of [0, 1]) { const r = walkRing(G, { up, psi, deg, sprint, dt: sprint ? 1 / 20 : 1 / 60 }); assert.ok(r.ok, [px, up, psi, deg, sprint, r.t.toFixed(1)].join()); }
    }
  });
  await t('arena: riser x tread matrix at 0.5 m: risers 0.30-0.45 pass for every tread; 0.50 with 0.75 treads stalls; the 0.25 m control stalls from riser 0.40 (tripwire: do not change the riser or the resolution)', () => {
    const R = [0.3, 0.35, 0.4, 0.45, 0.5], T = [0.75, 1, 1.25], out = [];
    for (const vox of [0.5, 0.25]) for (const rise of R) for (const tread of T) {
      const m = matrix(vox, rise, tread, WIDE ? [[0, 0], [0.07, 0.17], [0.13, 0.11], [0.19, 0.23], [0.25, 0], [0.31, 0.11], [0.37, 0.17], [0.43, 0.23]] : PH2);
      out.push(vox + ' m riser ' + rise + ' tread ' + tread + ': ' + (m.f ? 'FAIL ' + m.f + '/' + m.n : 'pass ' + m.n));
      if (vox == 0.5 && rise <= 0.45) assert.equal(m.f, 0, out.at(-1));
      if (vox == 0.5 && rise == 0.5 && tread == 0.75) assert.ok(m.f > 0, 'riser 0.5 / tread 0.75 must stall');
      if (vox == 0.25 && rise >= 0.4) assert.ok(m.f > 0, out.at(-1) + ' must stall at the finer grid');
      if (vox == 0.25 && rise == 0.3) assert.equal(m.f, 0, out.at(-1));
    }
    WIDE && console.log(out.map((l) => '     ' + l).join('\n'));
  });
  await t('arena: ramp rising 4 m at 15, 20, 25 deg, 0.25 m and 0.5 m voxels, from one STAIR record and as a plane: up and down, walk / sprint, 60 / 20 fps: reaches the top and the foot, no sliding back (3 s idle drift < 3 cm), no snag at either lip (speed stays > 45 % of target)', () => {
    for (const kind of ['prim', 'plane']) for (const vox of [0.5, 0.25]) for (const deg of [15, 20, 25]) for (const px of [0, 0.19]) {
      const G = ramp({ vox, deg, kind, px, py: px ? 0.11 : 0 }), h = holdRamp(G);
      assert.ok(h.dx < 0.03, kind + vox + deg + ' slid ' + h.dx);
      for (const up of [1, 0]) for (const sprint of [0, 1]) for (const dt of [1 / 60, 1 / 20]) {
        const r = walkRamp(G, { up, sprint, dt }), id = [kind, vox, deg, up, sprint, dt].join();
        assert.ok(r.ok, 'ramp ' + id); assert.ok(r.minv > 0.45, 'snag ' + id + ' ' + r.minv); assert.ok(r.imp < 1, 'landing ' + id);
      }
    }
  });
  await t('seam: collision across a 0.25 <-> 0.5 m tunnel portal: shared samples identical in both grids, the centre line stays air, |dD| jumps at the fine box edge < 0.12 m (either grid order, 4 lattice phases)', () => {
    for (const fineFirst of [1, 0]) for (const off of SEAMP) {
      const m = mixed({ off, fineFirst });
      assert.ok(m.shared > 1000 && m.bad === 0, 'shared ' + m.shared + ' differing ' + m.bad);
      assert.ok(m.minAir > 0.7, 'centre line clearance ' + m.minAir);
      assert.ok(m.jump < 0.12, 'jump ' + m.jump + ' at ' + off);
    }
  });
  await t('seam: surface nets 0.25 m | 0.5 m across a tunnel: complementary cores crack (rays leak, worst uncovered point ~0.1 m from any triangle); the fine mesh running one coarse cell past the cut leaves no leak in 8 lattice phases', () => {
    const now = leaks({}), gap = leaks({ back: -1 }), fix = leaks({ extra: 1 });
    assert.ok(now.l > 0 && now.mx > 0.03, 'cores as they are now: ' + JSON.stringify(now));
    assert.ok(gap.l > now.l, 'a late coarse core is worse: ' + JSON.stringify(gap));
    assert.equal(fix.l, 0, 'overlap by one coarse cell: ' + JSON.stringify(fix));
    if (WIDE) console.log('     seam leaks: now ' + JSON.stringify(now) + ' late ' + JSON.stringify(gap) + ' overlap ' + JSON.stringify(fix));
  });
  // ---- M2 B1b: undercroft U (sector 3) and arena A (sector 2) on the real sector table
  const AR = area(1), W = world(1);
  AR.L = AR.L.map((r) => Array.from(new Float32Array(r)));
  const HS = (x, y, z) => { let h = (Math.imul(x, 0x9E3779B1) ^ Math.imul(y, 0x85EBCA77) ^ Math.imul(z, 0xC2B2AE3D)) >>> 0; h = (h ^ (h >>> 15)) >>> 0; h = Math.imul(h, 0x2C1B3C6D) >>> 0; h = (h ^ (h >>> 12)) >>> 0; h = Math.imul(h, 0x297A2D39) >>> 0; return ((h ^ (h >>> 15)) >>> 8) / 16777216; }; // the field.js hash
  const SS = twoSectors(), F = Math.fround, E = 45 / 35, CX = 108, FA = 5.8, FU = 1.5;
  const ZS = AR.L.find((r) => r[0] === 0 && r[1] === 1 && r[8] === F(0.3) && r[10] === F(1.3))[6]; // the ramp's centre line
  const G = (L) => ({ prims: new Float32Array(L.flat()), count: L.length });
  const drop = (G0, f) => { const L = []; for (let i = 0; i < G0.count; i++) { const r = Array.from(G0.prims.subarray(i * STRIDE, i * STRIDE + STRIDE)); if (!f(r)) L.push(r); } return G(L); };
  const mkRock = (G0) => { const S = SECTORS.map((s) => ({ s, p: sectorPrims(G0, s) })); return (x, y, z) => S.some(({ s, p }) => x >= s.box[0][0] && x <= s.box[1][0] && y >= s.box[0][1] && y <= s.box[1][1] && z >= s.box[0][2] && z <= s.box[1][2] && evalDensityCPU(p.prims, p.count, x, y, z) > 0); };
  const mkLit = (rock) => (x, y, z) => { for (let u = 0.3; ; u += 0.2) { const q = [x + MOON[0] * u, y + MOON[1] * u, z + MOON[2] * u]; if (q[0] > BOUNDS[1][0] || q[1] > BOUNDS[1][1] || q[2] > BOUNDS[1][2] || q[2] < BOUNDS[0][2]) return true; if (rock(...q)) return false; } };
  const rock = mkRock(W), lit = mkLit(rock);
  const gr = AR.L.filter((r) => r[0] === 0 && r[1] === 1 && r[8] === F(2.5)), XS = 41; // the grate: 3 slots x 2 boxes
  const Pw = (x, z) => ((x - CX) ** 2 + (z * E) ** 2) ** 0.5;
  await t('area: sector table: A (0.5 m, 190x40x162) before U (0.25 m, 146x34x96); both on the lattice; U shares 3 sample columns with the hall; prim lists <= 255 for all four; zones trail', () => {
    assert.equal(SECTORS.length, 4);
    assert.deepEqual([SECTORS[2].vox, SECTORS[2].dims, SECTORS[3].vox, SECTORS[3].dims], [0.5, [190, 40, 162], 0.25, [146, 34, 96]]);
    assert.ok(Math.abs(SECTORS[3].origin[0] - (S1_ORIGIN_X + 229 * VOX)) < 1e-9 && SECTORS[3].origin[0] + 3 * VOX >= 27.87 - 1e-9, 'U starts on the hall\'s last 3 columns');
    const n = SS.map((q) => q.pr.count);
    console.log('     prims per sector: hall ' + n[0] + ', E ' + n[1] + ', A ' + n[2] + ', U ' + n[3]);
    n.forEach((c) => assert.ok(c <= MAXP));
    assert.deepEqual(SECTORS[2].core, [[1, 0, 0], [190, 40, 162]]); assert.deepEqual(SECTORS[3].core, [[2, 0, 0], [143, 34, 96]]);
    for (const { pr } of SS) { let z = 0; while (z < pr.count && pr.prims[z * STRIDE] !== 5) z++; for (let i = z; i < pr.count; i++) assert.equal(pr.prims[i * STRIDE], 5); }
  });
  await t('area: sector memory sum (density f32 + collision copy + r16f per sample, light bake at OPEN_STEP) <= 60 MB', () => {
    let b = 0;
    for (const s of SECTORS) { const n = s.dims[0] * s.dims[1] * s.dims[2]; b += n * 10 + s.dims.map((d) => d * s.vox / OPEN_STEP).reduce((a, c) => a * c, 1) * 4; }
    console.log('     sector memory ' + (b / 1e6).toFixed(1) + ' MB');
    assert.ok(b <= 60e6 && b > 20e6, 'memory ' + b);
  });
  await t('area: RING twin: the WGSL ring block and the CPU twin use the same constants; STAIR (t 4) is bit-identical to the old code path', () => {
    const num = (x) => new Set((x.replace(/[A-Za-z_]\w*/g, ' ').match(/\d*\.\d+|\d+\.?/g) || []).map(parseFloat).filter((v) => !Number.isInteger(v) || v >= 6));
    const w = DENS_WGSL.slice(DENS_WGSL.indexOf('if t==6u{'), DENS_WGSL.indexOf('let m0')) + DENS_WGSL.slice(DENS_WGSL.indexOf('fn pr'), DENS_WGSL.indexOf('fn sd'));
    const src = readFileSync(new URL('../src/field.js', import.meta.url), 'utf8'), a = src.indexOf('if (t === 6) { const w'), c = src.indexOf('m0 = Math.min'), j = src.indexOf('const jt'), twin = src.slice(a, src.indexOf('\n', a)) + src.slice(j, c);
    const A = [...num(w)].sort(), B = [...num(twin)].sort();
    assert.deepEqual(A, B, 'WGSL ' + A + ' twin ' + B);
    assert.ok(A.length >= 6);
    assert.doesNotMatch(DENS_WGSL, /P\[b\]>4\.5/, 'a ZONE is exactly type 5: a test `> 4.5` also swallows the ring (6): the first GPU run drew no tiers and no wall');
  });
  // walkable columns on a 1 m grid (capsule free, standing on rock): floors[i * nz + k] = heights, shared by the route planner and the flood fill
  const X0 = -64, Z0 = -41, nx = 222, nz = 83, H3 = [0.3, 0.9, 1.5], free = (x, y, z) => H3.every((h) => sdf(x, y + h, z) - 0.3 >= 0);
  const floorsAt = (x, z) => {
    const out = []; let prev = false;
    for (let y = 22; y >= -2.2; y -= 0.25) { const f = free(x, y, z); if (prev && !f) { let lo = y, hi = y + 0.25; for (let i = 0; i < 8; i++) { const m = (lo + hi) / 2; if (free(x, m, z)) hi = m; else lo = m; } if (sdf(x, hi - 0.15, z) < 0.3) out.push(hi); } prev = f; }
    return out;
  };
  let COL; const cols = () => { collideAll(); if (!COL) { COL = []; for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) COL.push(floorsAt(X0 + i, Z0 + k)); } return COL; };
  const NB = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  const node = (x, y, z) => { const i = Math.round(x - X0), k = Math.round(z - Z0), f = COL[i * nz + k].findIndex((h) => Math.abs(h - y) < 0.6); return f < 0 ? null : [i, k, f]; };
  const bfs = (a, b) => { // node a -> node b (or the whole component when b is null): [reached nodes, waypoints]
    const key = (n) => (n[0] * nz + n[1]) * 16 + n[2], prev = new Map([[key(a), null]]), q = [a];
    for (let h = 0; h < q.length; h++) {
      const [i, k, f] = q[h]; if (b && i === b[0] && k === b[1] && f === b[2]) break;
      const y = COL[i * nz + k][f];
      for (const [di, dk] of NB) { const A = i + di, B = k + dk; if (A < 0 || B < 0 || A >= nx || B >= nz) continue; COL[A * nz + B].forEach((y2, f2) => { const n = [A, B, f2]; if (!prev.has(key(n)) && Math.abs(y2 - y) <= 0.75) { prev.set(key(n), [i, k, f]); q.push(n); } }); }
    }
    const out = []; let c = b && prev.has(key(b)) ? b : null; while (c) { out.push([X0 + c[0], Z0 + c[1]]); c = prev.get(key(c)); }
    return [q, out.reverse()];
  };
  await t('area: walker route spawn -> corridor -> hall -> undercroft -> ramp -> vomitorium -> arena floor -> up the tiers to the top -> down, and the whole way back; path >= 1.6 m wide and ceiling >= 2.2 m everywhere', () => {
    cols(); respawn();
    let mc = 1e9, mw = 1e9, steps = 0, where;
    const span = (yaw) => { let s = 0; for (const d of [1, -1]) { let u = 0; while (u < 3 && sdf(P[0] - Math.sin(yaw) * d * u, P[1] + 0.9, P[2] + Math.cos(yaw) * d * u) > 0.02) u += 0.05; s += u; } return s; };
    const ceil = () => { let u = 0.5; while (u < 6 && sdf(P[0], P[1] + u, P[2]) > 0.02) u += 0.05; return u; };
    const go = (x, z, secs = 30) => {
      for (let i = 0; i < secs * 60; i++) {
        const yaw = Math.atan2(z - P[2], x - P[0]); step(1, 0, yaw, 0, 0, 1 / 60);
        if (++steps % 6 == 0) { const c = ceil(); if (c < mc) { mc = c; where = [P[0], P[1], P[2]].map((v) => v.toFixed(2)); } mw = Math.min(mw, span(yaw)); }
        assert.ok(P[1] > -2.2, 'respawn / fell at ' + [P[0], P[1], P[2]].map((v) => v.toFixed(1)));
        if (Math.hypot(x - P[0], z - P[2]) < 0.3) return;
      }
      assert.fail('stuck going to ' + [x, z] + ' at ' + [P[0], P[1], P[2]].map((v) => v.toFixed(2)));
    };
    const via = (x, y, z) => { const a = node(P[0], P[1], P[2]), b = node(x, y, z); assert.ok(a && b, 'columns at ' + [x, y, z]); const w = bfs(a, b)[1]; assert.ok(w.length > 1, 'a path to ' + [x, y, z]); w.forEach(([wx, wz], i) => (i % 2 || i == w.length - 1) && go(wx, wz)); };
    const th = 135 * Math.PI / 180, rad = (r) => [CX + r * Math.cos(th), r * Math.sin(th) / E], zr = Math.round(ZS);
    const key = [[26, 2.1, 0], [34, FU, 0], [40, FU, 0], [40, FU, zr], [52, FU, zr], [60, 3.1, zr], [66, 5.3, zr], [96, FA, zr]], f0 = rad(23.5); // along the vaults' centre lines
    for (const k of key) via(...k);
    via(Math.round(f0[0]), FA, Math.round(f0[1]));
    assert.ok(Math.abs(P[1] - FA) < 0.1, 'on the arena floor ' + P[1]);
    for (let r = 24; r <= 42.2; r += 1) go(...rad(r), 12);
    const top = P[1]; assert.ok(top > 11 && Pw(P[0], P[2]) > 41, 'top tier ' + top);
    for (let r = 41; r >= 24; r -= 1) go(...rad(r), 12);
    assert.ok(Math.abs(P[1] - FA) < 0.15, 'back on the floor ' + P[1]);
    for (const k of [...key].reverse()) via(...k);
    via(...[Math.round(spawn[0]), spawn[1], Math.round(spawn[2])]); go(spawn[0], spawn[2], 20);
    console.log(`     route: ${steps} frames, top tier y ${top.toFixed(2)}, min ceiling ${mc.toFixed(2)} m at ${where}, min path width ${mw.toFixed(2)} m`);
    assert.ok(mc >= 2.2, 'ceiling clearance ' + mc); assert.ok(mw >= 1.6, 'path width ' + mw);
  });
  await t('area: flood fill over 1 m walkable columns (capsule free, step <= 0.75: 2 risers of the 1 m grid) from the spawn reaches the corridor, hall, undercroft, ramp, arena floor, every tier and the top; the light court above the undercroft is sealed off', () => {
    cols();
    const [q] = bfs(node(spawn[0], spawn[1], spawn[2]), null), reach = q.map(([i, k, f]) => [X0 + i, COL[i * nz + k][f], Z0 + k]), n = reach.length, top = Math.max(...reach.map((p) => p[1]));
    const inBox = (s, p) => [0, 1, 2].every((a) => p[a] >= s.box[0][a] && p[a] <= s.box[1][a]), cnt = SECTORS.map((s) => reach.filter((p) => inBox(s, p)).length);
    console.log(`     reachable columns ${n}, per sector (hall, E, A, U) ${cnt}, highest floor ${top.toFixed(2)}`);
    assert.ok(cnt[0] > 600 && cnt[1] > 20 && cnt[2] > 2000 && cnt[3] > 80, 'every sector is reached: ' + cnt);
    assert.ok(top > 11, 'the top tier is reached');
    const has = (x, y, z, d = 1.01) => reach.some((p) => Math.abs(p[0] - x) < d && Math.abs(p[1] - y) < 0.3 && Math.abs(p[2] - z) < d);
    assert.ok(reach.some((p) => p[0] === -50), 'corridor'); assert.ok(has(0, 0, 0), 'hall'); assert.ok(has(26, 2.1, 0), 'apse'); assert.ok(has(36, FU, 0), 'undercroft'); assert.ok(has(60, 3.1, Math.round(ZS), 1.5), 'ramp'); assert.ok(has(100, FA, 0), 'arena floor');
    assert.ok(!reach.some((p) => p[0] > 34 && p[0] < 60 && Math.abs(p[2]) < 9 && Math.abs(p[1] - FA) < 0.3), 'the light court is not walkable from the map');
    for (let m = 0; m < 18; m++) assert.ok(reach.some((p) => Math.abs(Pw(p[0], p[2]) - (25.5 + m * 1.011)) < 0.55 && p[1] > FA + 0.33 * m * 0.8 && p[1] < FA + 0.33 * (m + 1) * 1.2 + 0.1), 'tier ' + m + ' is reached');
  });
  await t('area: tier climbing: seats are 2-step tiers (0.7 m high, 2 m deep) except in the aisle wedges (fine 0.33 m risers): the real walker climbs every aisle wedge from the floor to the top tier and back; from the middle of every other wedge at three tiers it walks along the tread to an aisle; the biggest riser in an aisle (swell + jitter, no sunk seat) is <= 0.42 m', () => {
    collideAll();
    const aisle = [...Array(36).keys()].map((k) => k - 18).filter((i) => !(HS(i, 36, 7) < 0.78)), AW = (i) => aisle.includes(((i + 18) % 36 + 36) % 36 - 18);
    assert.ok(aisle.length >= 5 && aisle.includes(-16) && aisle.includes(-18), 'aisles flank the vomitory wedge -17: ' + aisle);
    const q4 = [0, 0, 0, 0]; aisle.forEach((i) => q4[i < -9 ? 0 : i < 0 ? 1 : i < 9 ? 2 : 3]++); assert.ok(q4.every((n) => n >= 1), 'an aisle in every quadrant ' + q4);
    const at = (a, r, o = 0) => [CX + r * Math.cos(a) - o * Math.sin(a), (r * Math.sin(a) + o * Math.cos(a)) / E], wa = (i) => (i + 0.5) * Math.PI / 18;
    const to = (x, z) => { for (let i = 0; i < 240; i++) { step(1, 0, Math.atan2(z - P[2], x - P[0]), 0, 0, 1 / 60); if (Math.hypot(x - P[0], z - P[2]) < 0.3) return 1; } return 0; };
    const leg = (a, r) => to(...at(a, r)) || [1, -1, 2, -2].some((o) => to(...at(a, r, o)) && to(...at(a, r)));
    const fail = []; let up = 0;
    for (const i of aisle) {
      const a = wa(i), [x, z] = at(a, 23.2); respawn(); [P[0], P[1], P[2]] = [x, FA + 0.02, z]; P[11] = FA + 1.7; step(0, 0, 0, 0, 0, 0.05);
      let ok = 1, st = 0;
      for (let r = 24; r <= 42.2 && ok; r += 1) (ok = leg(a, r)) || (st = r);
      ok = ok && P[1] > FA + 4.5;
      for (let r = 41; r >= 23.5 && ok; r -= 1) (ok = leg(a, r)) || (st = -r);
      ok = ok && Math.abs(P[1] - FA) < 0.2;
      if (ok) up++; else fail.push(i + '@' + st + ' y' + P[1].toFixed(2));
    }
    // every other wedge: three tiers, walk along the tread (the arc at constant ellipse radius) to the nearest aisle wedge, either way round
    const sideFail = []; let side = 0, tot = 0;
    for (let i = -18; i < 18; i++) if (!AW(i) && i !== -17) for (const m of [4, 9, 14]) {
      tot++; const r = 25 + (m + 0.5) * (18.2 / 18); let done = 0;
      const dn = (w) => { let n = 0; while (!AW(i + w * n)) n++; return n; }, dirs = [1, -1].sort((p, q) => dn(p) - dn(q));
      for (const w of dirs) {
        if (done) break;
        const [x, z] = at(wa(i), r); respawn(); [P[0], P[1], P[2]] = [x, FA + 14, z]; P[11] = P[1] + 1.7; for (let k = 0; k < 90; k++) step(0, 0, 0, 0, 0, 1 / 30);
        if (Math.abs(P[1] - FA) < 0.5) continue; // landed on the floor: not on this tier
        let ok = 1; const n = dn(w);
        for (let k = 1; k <= n * 4 && ok; k++) { const c = wa(i) + w * k * Math.PI / 72; ok = to(...at(c, r)) || (to(...at(c, r, 1.5)) && to(...at(c, r))); }
        done = ok;
      }
      if (done) side++; else sideFail.push(i + '/' + m);
    }
    // the riser itself: every step of every wedge, from the CPU twin
    let mr = 0;
    {
      const tier = AR.L.find((r) => r[0] === RING && r[11] === 18), Gr = G([[0, 1, 0.05, 0, CX, FA + 10, 0, 0, 60, 30, 60, 0], tier]);
      for (const i of aisle) for (let sub = 0; sub < 3; sub++) {
        const a = (i + 0.2 + sub * 0.3) * Math.PI / 18, h = (m) => { const rm = 25 + (m + 0.5) * (18.2 / 18), x = CX + rm * Math.cos(a), z = rm * Math.sin(a) / E; let lo = FA, hi = FA + 9; for (let q = 0; q < 30; q++) { const mid = (lo + hi) / 2; evalDensityCPU(Gr.prims, 2, x, mid, z) > 0 ? (lo = mid) : (hi = mid); } return lo; };
        const hs = [...Array(18).keys()].map(h), d = hs.map((v, m) => v - (m ? hs[m - 1] : FA)), g = [...d].sort((p, q) => p - q)[9], sunk = hs.map((v, m) => v - FA - g * (m + 1) < -0.1); // g = this wedge's own riser (median); jitter moves a seat by 0.017 m, a sunk seat by 0.2
        d.forEach((v, m) => { if (!sunk[m] && !(m && sunk[m - 1])) mr = Math.max(mr, v); });
      }
    }
    console.log(`     aisle wedges ${aisle} (${up} of ${aisle.length} climb up and down); tread walks to an aisle: ${side} of ${tot} (35 seat wedges less the vomitory tunnel wedge -17, x tiers 4, 9, 14); biggest aisle riser ${mr.toFixed(3)} m`);
    assert.deepEqual(fail, [], 'aisle wedges that cannot be climbed: ' + fail);
    assert.deepEqual(sideFail, [], 'wedge/tier from which no aisle is reachable along the tread: ' + sideFail);
    assert.ok(mr <= 0.42, 'riser ' + mr);
  });
  await t('area: seam continuity at the new portals: hall <-> U (apse doorway, 0.25 m both) and U <-> A (ramp, 0.25 m <-> 0.5 m): the walker field jumps < 0.12 m across 0.01 m (interior < 0.02) in 1500 random points of each portal window, and across the grid planes', () => {
    collideAll();
    const r = rng(77), fl = (x) => FU + 0.358 * Math.max(0, x - 55.5), jump = (p, dx) => Math.abs(sdf(p[0] + dx, p[1], p[2]) - sdf(...p));
    const doorway = [], ramp = [];
    for (let i = 0; i < 1500; i++) doorway.push([26.9 + r() * 1.1, 2.3 + r() * 4.2, -3.5 + r() * 7]);
    for (let i = 0; i < 1500; i++) { const x = 61.5 + r() * 2.2; ramp.push([x, fl(x) + 0.4 + r() * 1.4, ZS - 0.9 + r() * 1.8]); }
    let md = 0, mr = 0, b0 = 0, b1 = 0;
    for (let i = 0; i < 1500; i++) { b0 = Math.max(b0, jump([30.5 + r() * 1.1, 2.0 + r() * 3.5, -3.5 + r() * 7], 0.01)); const x = 57 + r() * 2.5; b1 = Math.max(b1, jump([x, fl(x) + 0.4 + r() * 1.4, ZS - 0.9 + r() * 1.8], 0.01)); }
    let pd, pr; for (const p of doorway) { const j = jump(p, 0.01); if (j > md) md = j, pd = p; } for (const p of ramp) { const j = jump(p, 0.01); if (j > mr) mr = j, pr = p; }
    if (globalThis.__dbg) console.log('argmax', pd, pr);
    console.log(`     max jump across 0.01 m: doorway ${md.toFixed(4)} (interior of the same room ${b0.toFixed(4)}), ramp ${mr.toFixed(4)} (interior of the ramp ${b1.toFixed(4)})`);
    assert.ok(md < 0.12 && mr < 0.12 && b0 < 0.02 && b1 < 0.02, 'doorway ' + md + ' ramp ' + mr); // a repaired field is a ~metric distance (jump 0.01 per 0.01 m, measured in the room / ramp interior); at a portal the two grids' independently repaired samples meet in one cell (the hall's eikonal repair cannot see the wall beyond its edge): up to ~10 cm per cm (the spike's 0.12 m bound)
    const plane = (x, pts) => pts.reduce((m, p) => Math.max(m, Math.abs(sdf(x - 1e-6, p[1], p[2]) - sdf(x + 1e-6, p[1], p[2]))), 0), p0 = plane(SECTORS[3].origin[0] + 2 * VOX, doorway.map((p) => [0, p[1], p[2]])), p1 = Math.max(...[61.87, 62.37, 62.87, 63.37].map((x) => plane(x, ramp.slice(0, 300))));
    console.log(`     across the grid planes: hall|U ${p0.toFixed(4)} (same resolution), A|U ${p1.toFixed(4)} (0.5 m | 0.25 m: the coarse cell interpolates, the fine one does not)`);
    assert.ok(p0 < 0.01 && p1 < 0.15, 'across the grid planes ' + [p0, p1]);
  });
  await t('area: seam mesh: U (0.25 m, core one coarse cell past the cut) + A (0.5 m): no ray from inside the ramp tunnel leaks through the cut strip (6 positions x 300 directions); the complementary-cores control is printed (it does not leak at this phase)', () => {
    const r = rng(5), [, , A, U] = SS, zr = ZS, lo = [59, 2, zr - 3], hi = [66, 9, zr + 3];
    const tris = (m) => { const f = new Float32Array(m.vbuf), out = []; for (let n = 0; n < m.idx.length; n += 3) { const v = [0, 1, 2].map((e) => [f[m.idx[n + e] * 4], f[m.idx[n + e] * 4 + 1], f[m.idx[n + e] * 4 + 2]]); if (v.some((p) => p.every((c, a) => c > lo[a] && c < hi[a]))) out.push(v); } return out; };
    const dirs = []; while (dirs.length < 300) { const d = [r() * 2 - 1, r() * 2 - 1, r() * 2 - 1], l = Math.hypot(...d); if (l > 0.2 && l < 1 && Math.abs(d[0] / l) < 0.8) dirs.push(d.map((v) => v / l)); }
    const leaks = (T) => { let n = 0, seen = 0; for (const x of [61.9, 62.2, 62.5, 62.8, 63.1, 63.4]) for (const d of dirs) { const o = [x, FU + 0.358 * (x - 55.5) + 1.1, zr]; let tt = 0.05; while (tt < 6 && !rock(o[0] + d[0] * tt, o[1] + d[1] * tt, o[2] + d[2] * tt)) tt += 0.05; const hx = o[0] + d[0] * tt; if (tt >= 6 || hx < 61.9 || hx > 63.3) continue; seen++; let h = 1e9; for (const [a, b, c] of T) h = Math.min(h, rt(o, d, a, b, c)); n += h > tt + 0.4; } return [n, seen]; }; // a leak: the ray reaches the true wall inside the seam strip x 61.9 .. 63.3 and no triangle stops it within 0.4 m of it
    const mA = surfaceNets(A.D, A.sec.dims, A.sec.origin, A.sec.vox, 8, A.sec.core), mU = surfaceNets(U.D, U.sec.dims, U.sec.origin, U.sec.vox, 8, U.sec.core), mC = surfaceNets(U.D, U.sec.dims, U.sec.origin, U.sec.vox, 8, [[2, 0, 0], [141, 34, 96]]);
    const ok = leaks([...tris(mA), ...tris(mU)]), cut = leaks([...tris(mA), ...tris(mC)]);
    console.log(`     ramp seam leaks (rays that reach the true wall inside the strip): overlapping cores ${ok}, complementary cores ${cut}`);
    assert.ok(ok[1] > 300 && ok[0] === 0); // the complementary control happens not to leak at this lattice phase (the spike measured 3% of rays leaking at other phases: that is why the overlap stays)
  });
  await t('area: decor and flora on the new sectors: every piece finite (no NaN), inside the sector box, each sector has its own growth from its own share (hall and corridor untouched); the flora call needs no hall anchors', () => {
    for (const i of [2, 3]) {
      const { sec, D, dec } = SS[i], dn = gridDens(D, sec.dims, sec.origin, sec.vox), op = bakeOpen(dn, sec.origin, sec.dims.map((d) => d * sec.vox), sec.os);
      assert.equal(op.length, sec.dims.map((d) => Math.round(d * sec.vox / sec.os)).reduce((a, c) => a * c, 1) * 4, 'light bake sized from the sector\'s own voxel and step');
      const fl = makeFlora(dn, op, dec.inst, 11 + i, 1, sec), at = (a) => { for (let k = 0; k < a.length; k += 12) { for (let c = 0; c < 12; c++) assert.ok(Number.isFinite(a[k + c]), 'NaN in sector ' + i); for (let c = 0; c < 3; c++) assert.ok(a[k + c] > sec.box[0][c] - 1 && a[k + c] < sec.box[1][c] + 1, 'inside the box'); } };
      at(dec.inst); at(fl.inst);
      const n = fl.inst.length / 12; console.log(`     sector ${i}: ${dec.inst.length / 12} rubble, ${n} plants (share ${sec.share}, lift ${sec.lift || 0}, bake ${sec.os} m)`);
      assert.ok(n > 40 && n <= 4500 * sec.share + 60, 'plants of its own share: ' + n);
      assert.ok(fl.draws.some((d) => d[2] > 0) && fl.anch.length === 256);
    }
  });
  await t('area: the grate is too narrow to fall through (0.56 m slots < the 0.6 m capsule): a walker crossing the light court over the slots stays on the slab', () => {
    collideAll(); respawn(); P[0] = 36; P[1] = FA + 0.05; P[2] = 5; P[11] = P[1] + 1.7;
    for (const [x, z] of [[36, 3.4], [47, 0.6], [47, -0.3], [47, 1.5], [36, -3]]) for (let i = 0; i < 600 && Math.hypot(x - P[0], z - P[2]) > 0.3; i++) { step(1, 0, Math.atan2(z - P[2], x - P[0]), 0, 0, 1 / 60); assert.ok(P[1] > FA - 0.2, 'fell through at ' + [P[0], P[1], P[2]]); }
    assert.ok(Math.abs(P[1] - FA) < 0.1);
    respawn();
  });
  await t('area: respawn: standing anywhere in the arena (floor, every tier, top tier, wall top, the walkable rim) is inside BOUNDS and never respawns; falling out (below, east, above) respawns at the vomitorium mouth, a free standing spot', () => {
    collideAll();
    const inb = (p) => [0, 1, 2].every((a) => p[a] >= BOUNDS[0][a] && p[a] <= BOUNDS[1][a]);
    const pts = [];
    for (let a = 0; a < 360; a += 15) for (let r = 5; r <= 44.5; r += 3.5) { const x = CX + r * Math.cos(a * Math.PI / 180), z = r * Math.sin(a * Math.PI / 180) / E; for (let y = 19; y > 5; y -= 0.1) if (sdf(x, y - 0.05, z) < 0.1 && sdf(x, y + 0.9, z) > 0.4) { pts.push([x, y, z]); break; } }
    assert.ok(pts.length > 100 && pts.some((p) => p[1] > 11) && pts.some((p) => p[1] < FA + 0.1) && pts.some((p) => Pw(p[0], p[2]) > 43.2 && p[1] > 15), 'floor, top tier and wall top sampled: ' + pts.length);
    for (const p of pts) { respawn(); [P[0], P[1], P[2]] = p; P[11] = p[1] + 1.7; assert.ok(inb(p)); step(0, 0, 0, 0, 0, 0.05); assert.ok(inb([P[0], P[1], P[2]]) && Math.hypot(P[0] - p[0], P[2] - p[2]) < 0.5, 'respawned at ' + p); }
    const rs = SECTORS[2].rs, air = new Float32Array(240 * 70 * 200).fill(-1);
    for (const out of [[CX, BOUNDS[0][1] - 0.5, 0], [BOUNDS[1][0] + 0.5, 8, 0], [CX, BOUNDS[1][1] + 0.5, 0], [90, 7, BOUNDS[0][2] - 0.5]]) { sdfInit(air, [240, 70, 200], [50, -6, -50], 0.5); respawn(); [P[0], P[1], P[2]] = out; P[11] = out[1] + 1.7; step(0, 0, 0, 0, 0, 0.02); assert.deepEqual([P[0], P[1], P[2]], rs, 'falling out of free space at ' + out); }
    collideAll();
    respawn(); [P[0], P[1], P[2]] = rs; assert.ok(sdf(P[0], P[1] + 0.9, P[2]) > 0.6 && sdf(P[0], P[1] - 0.2, P[2]) < 0.6 && inb(rs));
    sdfInit(air, [240, 70, 200], [-10, -6, -50], 0.5); respawn(); [P[0], P[1], P[2]] = [10, -3.5, 0]; step(0, 0, 0, 0, 0, 0.02); assert.deepEqual([P[0], P[1], P[2]], spawn.slice(0, 3), 'the hall still respawns at the corridor spawn');
    collideAll(); respawn();
  });
  await t('area: no two instances identical in any repeated run: 648 tier heights (18 x 36), 36 wall heights, windows, barrels, piers', () => {
    const ring = AR.L.filter((r) => r[0] === RING), tier = ring.find((r) => r[11] === 18), wall = ring.find((r) => r[11] === 1);
    assert.ok(tier && wall);
    const top = (rec, rm, i, hi) => { const Gr = G([[0, 1, 0.05, 0, CX, FA + 10, 0, 0, 60, 30, 60, 0], rec]), a = (i + 0.5) * Math.PI / 18, x = CX + rm * Math.cos(a), z = rm * Math.sin(a) / E; let lo = FA + 0.02; assert.ok(evalDensityCPU(Gr.prims, 2, x, lo, z) > 0 && evalDensityCPU(Gr.prims, 2, x, hi, z) < 0, 'bracket ' + [rm, i, evalDensityCPU(Gr.prims, 2, x, lo, z), evalDensityCPU(Gr.prims, 2, x, hi, z)]); for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (evalDensityCPU(Gr.prims, 2, x, m, z) > 0) lo = m; else hi = m; } return lo; };
    const H = new Set(), sunk = []; let dup = '';
    for (let m = 0; m < 18; m++) for (let i = -18; i < 18; i++) { const h = top(tier, 25 + (m + 0.5) * (18.2 / 18), i, FA + 0.33 * (m + 2) * 1.15 + 0.1); if (H.has(h.toFixed(6))) dup += [m, i, h]; H.add(h.toFixed(6)); if (h < FA + 0.33 * (1 + 0.14 * Math.sin((i + 0.5) * Math.PI / 18 + 1.3)) * (m + 1 + (HS(i, 36, 7) < 0.78 && m % 2 === 0 ? 1 : 0)) - 0.15) sunk.push([m, i]); }
    assert.equal(H.size, 648, 'tier instances differ: ' + H.size + ' ' + dup);
    const Wh = new Set(); let wsunk = 0;
    for (let i = -18; i < 18; i++) { const h = top(wall, 44.1, i, FA + 12 * 1.15 + 1); Wh.add(h.toFixed(6)); wsunk += h < FA + 12 * 0.5; }
    assert.equal(Wh.size, 36); assert.ok(wsunk >= 1 && wsunk <= 5, 'sunk wall bays ' + wsunk); assert.ok(sunk.length >= 15 && sunk.length <= 70, 'sunk tiers ' + sunk.length);
    const lo = Math.min(...Wh), hi = Math.max(...Wh); assert.ok(Math.max(...[...Wh].filter((v) => v > FA + 9 )) - Math.min(...[...Wh].filter((v) => v > FA + 9)) > 1.5, 'rim heights vary around the ring: ' + lo + ' ' + hi);
    const key = (r, idx) => idx.map((k) => r[k].toFixed(4)).join();
    const win = AR.L.filter((r) => r[0] === 3 && r[1] === 1 && r[2] === F(0.3) && r[4] > 60 && r[5] > FA + 6), bar = AR.L.filter((r) => r[0] === 1 && r[1] === 1 && r[3] !== 1 && r[4] > 25 && r[5] < 4.5);
    assert.ok(win.length >= 25 && win.length <= 36, 'windows ' + win.length); assert.equal(new Set(win.map((r) => key(r, [4, 5, 6, 8, 9]))).size, win.length);
    assert.equal(bar.length, 7); assert.equal(new Set(bar.map((r) => key(r, [4, 5, 6, 8, 10]))).size, 7, 'barrels differ');
    const xb = bar.filter((r) => r[3] === 0).map((r) => [r[6], r[8]]).sort((a, b) => a[0] - b[0]), zb = bar.filter((r) => r[3] === 2).map((r) => [r[4], r[8]]).sort((a, b) => a[0] - b[0]);
    const gx = zb.slice(1).map((b, i) => b[0] - zb[i][0] - b[1] - zb[i][1]), gz = xb.slice(1).map((b, i) => b[0] - xb[i][0] - b[1] - xb[i][1]);
    const cells = new Set(gx.flatMap((a) => gz.map((b) => a.toFixed(3) + '/' + b.toFixed(3))));
    assert.ok(new Set(gx.map((v) => v.toFixed(3))).size === gx.length && new Set(gz.map((v) => v.toFixed(3))).size === gz.length && cells.size === gx.length * gz.length, 'pier cells: ' + gx + ' | ' + gz);
    assert.ok(Math.min(...gx, ...gz) > 1.8 && Math.max(...gx, ...gz) < 3.2, 'fat piers ' + gx + ' ' + gz);
    console.log(`     ${H.size} tiers, ${sunk.length} sunk; wall ${Wh.size} wedges (${wsunk} sunk, tops ${lo.toFixed(2)} .. ${hi.toFixed(2)}); ${win.length} windows; 7 barrels; ${cells.size} pier cells`);
  });
  await t('area: honest moon, undercroft: the grate lights floor blades the moon really reaches (segment free in every sector until it leaves BOUNDS); without the grate nothing in U is lit; the blades land west of the slots on the puddles', () => {
    const floor = [], U = (x, z) => !rock(x, FU + 0.1, z) && !rock(x, FU + 0.9, z) && !rock(x, FU + 1.8, z);
    let nl = 0, nt = 0, x0 = 1e9, x1 = -1e9;
    for (let x = 29; x < 62; x += 0.25) for (let z = -9; z < 9; z += 0.25) if (U(x, z)) { nt++; if (lit(x, FU + 0.1, z)) { nl++; floor.push([x, z]); x0 = Math.min(x0, x); x1 = Math.max(x1, x); } }
    const area0 = nl / 16;
    console.log(`     undercroft floor lit ${area0.toFixed(2)} m2 of ${(nt / 16).toFixed(0)} (x ${x0} .. ${x1})`);
    assert.ok(area0 >= 2.5 && area0 <= 12, 'lit ' + area0); assert.ok(x0 >= 32 && x1 <= XS - 3, 'the blades land west of the slots');
    const dark = mkLit(mkRock(drop(W, (r) => gr.some((g) => g.every((v, k) => Object.is(v, r[k])))))); let nd = 0;
    for (let x = 29; x < 62; x += 0.25) for (let z = -9; z < 9; z += 0.25) if (U(x, z) && dark(x, FU + 0.1, z)) nd++;
    assert.equal(drop(W, (r) => gr.some((g) => g.every((v, k) => Object.is(v, r[k])))).count, W.count - 6);
    assert.ok(nd / 16 < 0.3, 'without the grate the undercroft stays dark: ' + nd / 16);
    assert.ok(lit(XS, FA + 0.05, 0.9) && lit(XS - 2.2, FA + 0.05, 0.9), 'the slots are open to the moon at the slab top');
    const pud = AR.L.filter((r) => r[0] === 3 && r[1] === 1 && r[2] === F(0.3) && Math.abs(r[5] - FU) < 1e-6 && r[9] < 0.4);
    assert.equal(pud.length, 2); assert.ok(pud.some((r) => floor.some(([x, z]) => Math.hypot((x - r[4]) / r[8], (z - r[6]) / r[10]) < 1)), 'a puddle lies in a blade');
    const hallLit = mkLit(mkRock(W)), hallOnly = mkLit(mkRock(drop(W, (r) => r[4] > 28 && r[0] !== 5))); let diff = 0;
    for (let x = -22; x <= 22; x += 2) for (let z = -5; z <= 5; z += 1) if (!rock(x, 0.1, z)) diff += hallLit(x, 0.1, z) !== hallOnly(x, 0.1, z);
    assert.equal(diff, 0, 'the new sectors change no hall light');
  });
  await t('area: honest moon, arena: the floor is lit (the east wall shades only the east tiers), the west bank faces the moon; the great collapse pours light onto the east bank (ablation: without it that bank is in shadow); the vomitorium mouth is lit', () => {
    const surf = (R, x, z) => { for (let y = 21; y > FA - 0.5; y -= 0.1) if (R(x, y, z)) return y; return null; };
    const share = (L, R, box) => { let n = 0, tot = 0; for (let x = box[0]; x < box[1]; x += 0.5) for (let z = box[2]; z < box[3]; z += 0.5) { const y = surf(R, x, z); if (y === null) continue; tot++; n += L(x, y + 0.08, z); } return [n / 4, tot / 4]; };
    let nf = 0, tf = 0, sh = [1e9, -1e9];
    for (let x = 84; x < 133; x += 1) for (let z = -19; z < 19; z += 1) if (Pw(x, z) < 24.5 && !rock(x, FA + 0.1, z)) { tf++; if (lit(x, FA + 0.1, z)) nf++; else { sh[0] = Math.min(sh[0], x); sh[1] = Math.max(sh[1], x); } }
    const west = share(lit, rock, [66, 84, -14, 14]), east = share(lit, rock, [140, 151, 0.5, 9]);
    const noCol = mkRock(drop(W, (r) => r[0] === 3 && r[1] === 1 && r[2] === F(1) && r[4] > 140)), eastNo = share(mkLit(noCol), noCol, [140, 151, 0.5, 9]);
    console.log(`     arena floor lit ${(nf / tf * 100).toFixed(1)}% (shadow x ${sh[0]} .. ${sh[1]}); west bank ${west[0].toFixed(0)}/${west[1].toFixed(0)} m2 lit; east bank behind the collapse ${east[0].toFixed(0)}/${east[1].toFixed(0)} m2 lit, without the collapse ${eastNo[0].toFixed(0)}`);
    assert.ok(nf / tf > 0.9); assert.ok(west[0] / west[1] > 0.7, 'west bank lit ' + west);
    assert.ok(east[0] >= 12 && east[0] > 3 * Math.max(eastNo[0], 1), 'the collapse lights the east bank: ' + east + ' vs ' + eastNo);
    assert.ok(lit(80, FA + 0.1, ZS) || lit(82, FA + 0.1, ZS) || lit(84, FA + 0.1, ZS), 'the moon spills into the vomitorium mouth');
  });
  collideAll(); // leave the walker field as the other suites expect it
};
