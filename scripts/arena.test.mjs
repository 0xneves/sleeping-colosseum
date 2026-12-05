// M2 spikes (no screens). (1) RISER: can the real walker (src/player.js: R 0.3, step-up 0.4, walkable normal.y 0.64) climb and descend arena seating sampled at 0.5 m voxels, and a 4 m ramp. (2) SEAM: hairline cracks and collision continuity where a 0.25 m sector meets a 0.5 m sector. Chain: CPU twin density (src/field.js) -> collide() (src/sdf.js) -> step() (src/player.js); meshes from src/mesh.js + the CPU twin of the GPU projection pass.
// ARENA_MATRIX=1 prints the full pass matrices (slow, wider phase sets); the default run asserts the chosen configuration (ARENA in src/quality.js) and the tripwires around it.
import assert from 'node:assert/strict';
import { evalGridCPU, evalDensityCPU, projectCPU } from '../src/field.js';
import { collide, sdf } from '../src/sdf.js';
import { surfaceNets } from '../src/mesh.js';
import { P, step, respawn } from '../src/player.js';
import { rng } from '../src/util.js';
import { ARENA, VOX, sec } from '../src/quality.js';
import { collideAll } from './map.test.mjs';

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
  collideAll(); // leave the walker field as the other suites expect it
};
