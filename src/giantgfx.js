/* global DEV */
// GIANT> THE STONE GIANT, GPU side. Pure part (Node-importable): genMesh (weathered megalithic masonry from SH), fitShadow, tremor, giantSpawn. GPU part: makeGiantGfx (own pipelines, shadow map, per-frame upload).
// The mesh is built ONCE at load in mass-LOCAL space (a mass = one box of SH, local y along the bones / the stele axis, local +z forward when standing); every frame only X (position + quaternion per mass) is uploaded.
// Vertex = 11 floats: local position (3), local normal (3), key (mass * 64 + piece), joint distance ey (m to the piece's end ring, 9 = none), dormant-up weight mu, kind (2 stele, 1 drum, 0 other), cavity occlusion ao.
import { X, SH, EV, RM, ST, reset, seek } from './giant.js'; // local (hall) frame: the mesh generator and tremor (local camera) read these
import { masses, events, D } from './giantw.js'; // world frame (+ D): the shadow fit and the GPU uploads
import { MOON } from './light.js';
import { mkBuf } from './gpu.js';
import { rng, clamp } from './util.js';

const { abs, min, max, floor, ceil, sqrt, sin, cos, exp, hypot, PI } = Math, NM = 17, NV = 11, SZ = 2048; // the geometry stays within its collider box + 0.45 m
const hh = (a, b, c, s) => { let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 1103515245) ^ Math.imul(s, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const sm = (t) => t * t * (3 - 2 * t);
const vn = (x, y, z, s) => { const i = floor(x), j = floor(y), k = floor(z), u = sm(x - i), v = sm(y - j), w = sm(z - k); let r = 0; for (let c = 0; c < 8; c++) { const a = c & 1, b = c >> 1 & 1, d = c >> 2; r += hh(i + a, j + b, k + d, s) * (a ? u : 1 - u) * (b ? v : 1 - v) * (d ? w : 1 - w); } return r; };
const fb = (x, y, z, s) => { let r = 0; for (const [a, f, o] of [[0.45, 0.14, 3], [0.35, 0.3, 0], [0.2, 0.9, 1]]) r += a * vn(x * f, y * f, z * f, s + o); return r; }; // large-scale erosion first: it shapes the silhouette
const cl = (t) => (t < 0 ? -1 : 1) * (1 - (1 - abs(t)) ** 1.7); // lattice spacing: finer toward the edges (chamfers, broken arrises)
const ss = (a, b, x) => sm(clamp((x - a) / (b - a), 0, 1));

// Stones. One stone of mass M = a welded lattice cube, then: size taper (sa near .. sb far end), planar chamfer / drum rim, planar fracture bites at the broken corners (bl = bite size), noise erosion mostly inward, irregular edge pull, tilt.
// Normals are the stones' own design normals (flat faces, 45 degree chamfers, the bite planes, radial drums), so every facet is crisp; the erosion moves the surface but not the shading. State set by genMesh: M mass, KD kind, SEED, DU world up per mass (moss),
// DD the standing world up per mass (overhangs); V, F outputs. piece(pc index, h half extents, [sa, sb] size at the near / far end, r chamfer, f flags 1 drum 2 joint distance 4 hood hollow, A erosion, N lattice, c centre, tl tilt (x, z rad), b broken corners, bl bite).
let V, F, DU, M, KD, SEED, DD;
function piece(pc, [hx, hy, hz], [sa, sb], r = 0.3, f = 0, A = 1, N = [6, 6, 6], c, tl, b = 0, bl = 1.5) {
  c = c || [0, 0, 0];
  const [nx, ny, nz] = N, cy = f & 1, seed = SEED, id = new Int32Array((nx + 1) * (ny + 1) * (nz + 1)).fill(-1), p = [];
  const L = N.map((n) => Array.from({ length: n + 1 }, (_, i) => cl(2 * i / n - 1))); // lattice coordinates per axis, finer toward the edges (chamfers, broken arrises)
  const vt = (a, j, e) => {
    const k = (a * (ny + 1) + j) * (nz + 1) + e;
    if (id[k] >= 0) return id[k];
    const t = [L[0][a], L[1][j], L[2][e]], sc = sa + (sb - sa) * (t[1] + 1) / 2, ax = hx * sc, az = hz * sc, h = [ax, hy, az], u = t.map((v, i) => v * h[i]), sg = (v, w) => (v < 0 ? -1 : 1) * w;
    let g, rl = 0, bt = 0, P;
    if (!cy) {
      const rr = r * (0.45 + 1.1 * vn(u[0] * 0.5 + 9, u[1] * 0.5, u[2] * 0.5, seed)), e3 = u.map((v, i) => clamp((abs(v) - h[i] + rr) / rr, 0, 1)), k2 = 1 / max(1, e3[0] + e3[1] + e3[2]);
      P = u.map((v, i) => e3[i] ? sg(v, h[i] - rr + rr * e3[i] * k2) : v); g = u.map((v, i) => sg(v, e3[i]));
    } else {
      const ux = t[0] * sqrt(1 - t[2] * t[2] / 2), uz = t[2] * sqrt(1 - t[0] * t[0] / 2), fa = abs(t[1]), s = fa ** 5; rl = hypot(ux, uz) || 1;
      P = [ux * ax * (1 - r * s), t[1] * hy, uz * az * (1 - r * s)]; g = fa == 1 ? [0, t[1], 0] : [ux / rl * (1 - s), (t[1] < 0 ? -1 : 1) * s, uz / rl * (1 - s)];
    }
        for (let q = 0; q < 8; q++) if (b >> q & 1) { // bite a planar chunk off corner q (a noisy plane: a fracture, not a cut); everything beyond it is flattened onto the plane
      const s = [q & 1 ? 1 : -1, q & 2 ? 1 : -1, q & 4 ? 1 : -1], n = s.map((v, i) => v / h[i]), w = n[0] * P[0] + n[1] * P[1] + n[2] * P[2], lim = (cy ? 2.41 : 3) - bl;
      if (w > lim) { const m = (w - lim) / (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]); P = P.map((v, i) => v - n[i] * m); bt = 1; g = n; }
    }
    let ao = 1, ey = 9;
    if (f & 4 && P[2] > 0) { const yn = P[1] / h[1], q = (1 - ss(0.45, 0.68, abs(P[0]) / h[0])) * ss(-0.62, -0.42, yn) * (1 - ss(0.12, 0.22, yn)); P[2] -= q * 1.7; ao -= 0.3 * q * ss(-0.3, 0.1, yn); } // the hood: a brow overhang (above yn 0.17) over a shallow face plane; the dark is only the brow's shade
    let d = fb(P[0] + c[0] + seed * 3.1, P[1] + c[1], P[2] + c[2] - seed, seed) - 0.55;
    d *= A * (d > 0 ? 0.35 : 1) * (bt ? 0.3 : 1); // mostly inward: the arrises and faces wear away, little grows outward (the collider box + 0.45 m holds)
    ao -= min(0.5, max(0, -d) * 1.2); P = P.map((v, i) => v + g[i] * d); const gl = hypot(...g) || 1;
    if (f & 2) ey = abs(t[1]) == 1 ? (cy ? (1 - rl) * hx : min((1 - abs(t[0])) * hx, (1 - abs(t[2])) * hz)) : (1 - abs(t[1])) * hy; // metres to the piece's end ring (the joint line)
    P = P.map((v, i) => v + c[i]);
    id[k] = p.length / 8; p.push(...P, ey, ao, ...g.map((v) => v / gl));
    return id[k];
  };
  const q = [];
  for (let k = 0; k < 3; k++) for (let sd = 0; sd < 2; sd++) {
    const u = (k + 1) % 3, v = (k + 2) % 3;
    for (let i = 0; i < N[u]; i++) for (let j = 0; j < N[v]; j++) {
      const g = (a, b2) => { const t = [0, 0, 0]; t[k] = sd ? N[k] : 0; t[u] = i + a; t[v] = j + b2; return vt(...t); }, p00 = g(0, 0), p10 = g(1, 0), p11 = g(1, 1), p01 = g(0, 1);
      if (sd) q.push(p00, p10, p11, p00, p11, p01); else q.push(p00, p11, p10, p00, p01, p11);
    }
  }
  const base = V.length / NV;
  for (let v = 0; v < p.length; v += 8) { const n = p.slice(v + 5, v + 8), dm = DU[M], dd = DD[M]; V.push(p[v], p[v + 1], p[v + 2], ...n, M * 64 + pc, p[v + 3], max(0, n[0] * dm[0] + n[1] * dm[1] + n[2] * dm[2]), KD, max(0.25, p[v + 4] * (1 - 0.45 * max(0, -n[0] * dd[0] - n[1] * dd[1] - n[2] * dd[2])))); }
  for (const i of q) F.push(base + i);
}
// Flora riding the masses (kind 3, mass-local, so it moves with its part): fern tufts on the faces that look up (torso, shoulder slabs, head) and grass tufts on the faces that lay on the floor while dormant (the skirt, every mass). Roots sit on the middle of a face, away from the bitten corners. Double-sided tapered strips, 4 segments.
const FN = [2, 5, 6, 6, 0], FS = [5, 5, 2, 2, 0, 3, 1, 2, 3, 1, 3, 2, 2, 3, 2, 2, 3], nrm = (a) => { const l = hypot(...a) || 1; return a.map((v) => v / l); };
function flora() {
  const r = rng(77);
  for (let m = 0; m < NM; m++) {
    const h = SH.subarray(m * 8, m * 8 + 3), up = DU[m].map((v, i) => v + DD[m][i]), dn = nrm(DD[m].map((v) => -v));
    const du = DU[m], sup = abs(du[0]) * h[0] + abs(du[1]) * h[1] + abs(du[2]) * h[2];
    for (let f = 0; f < (FN[m] || 0) + FS[m]; f++) { // tops, then the skirt: tufts on the faces that touch the floor while it lies (its contact lines)
      const sk = f >= (FN[m] || 0); let k, sg, n, B;
      for (let a = 0; a < 60; a++) { k = floor(r() * 3); sg = r() < 0.5 ? -1 : 1; n = [0, 0, 0]; n[k] = sg; B = [0, 0, 0].map((_, i) => i == k ? sg * (h[i] - 0.3) : (r() * 2 - 1) * h[i] * 0.45); const nu = n[0] * du[0] + n[1] * du[1] + n[2] * du[2]; if (sk ? nu < 0.5 && B[0] * du[0] + B[1] * du[1] + B[2] * du[2] + sup < 1.3 : nu + n[0] * DD[m][0] + n[1] * DD[m][1] + n[2] * DD[m][2] > 0.9) break; }
      { const tp = SH[m * 8 + 3], y = (B[1] + h[1]) / (2 * h[1]), sc = min(1, tp < 1 ? 1 + (tp - 1) * y : 1 + (1 / tp - 1) * (1 - y)), cy = m > 4 && (m - 5) % 3 < 2 && SH[m * 8 + 4] == 1, rr = cy ? max(1, hypot(B[0] / h[0], B[2] / h[2]) / 0.6) : 1; B[0] *= sc / rr; B[2] *= sc / rr; } // roots stay inside the tapered / round stone: a tip never hangs in the air
      for (let b = 0; b < 3; b++) {
        const L = (0.7 + 0.6 * r()) * (sk ? 0.9 : 1), d = nrm(n.map((v, i) => v * 0.7 + (sk ? du[i] : up[i]) * 0.3 + (r() - 0.5) * 0.8)), wv = nrm([d[1] * n[2] - d[2] * n[1] + 1e-3, d[2] * n[0] - d[0] * n[2], d[0] * n[1] - d[1] * n[0]]), g = dn.map((v) => v * 0.45), base = V.length / NV;
        for (let i = 0; i <= 4; i++) {
          const t = i / 4, w = 0.4 * (1 - t ** 1.5), tg = nrm(d.map((v, j) => v + 2 * g[j] * t)), nv = nrm([wv[1] * tg[2] - wv[2] * tg[1], wv[2] * tg[0] - wv[0] * tg[2], wv[0] * tg[1] - wv[1] * tg[0]]);
          for (const sd of [-1, 1]) V.push(...B.map((v, j) => v + d[j] * L * t + g[j] * L * t * t + wv[j] * w * sd), ...nv, m * 64 + 40 + (b + f * 3) % 20, 9, 0, 3, 1);
          if (i) for (const [x, y, z] of [[0, 1, 2], [1, 3, 2]]) { const q = base + 2 * i - 2; F.push(q + x, q + y, q + z, q + x, q + z, q + y); }
        }
      }
    }
  }
}
const res = (h) => clamp(ceil(4 * h), 4, 26);
// all masses -> {vb Float32Array, ib Uint32Array}. Uses the DORMANT pose (reset) for the moss that grew while the giant lay down: du = world up in each mass's local frame.
// G5: split in two so the page can build the mesh late and in slices. prep() is the only part that touches the giant's simulation (reset, a 17 s seek, reset: the dormant and the standing pose -> DU, DD): the page runs it at load, before anything seeks the giant; mesh() is pure of the simulation
// and yields after every mass (the page pumps one mass per frame when the arena part is built); genMesh() = both, run to the end (the same bytes as before).
function prep() {
  reset(); DU = [];
  for (let m = 0; m < NM; m++) DU.push([RM[m * 9 + 1], RM[m * 9 + 4], RM[m * 9 + 7]]);
  seek(17, 84.5, 5.8, 0); DD = DU.map((_, m) => [RM[m * 9 + 1], RM[m * 9 + 4], RM[m * 9 + 7]]); reset(); // faces that look down in the standing pose (under overhangs) get darker
}
export function genMesh() { prep(); const it = mesh(); let r; while (!(r = it.next()).done); return r.value; }
function* mesh() {
  V = []; F = [];
  for (M = 0; M < NM; M++) {
    const m = M, [hx, hy, hz, tp, kd, sd, br] = SH.subarray(m * 8, m * 8 + 7), r = rng(sd + 1), ta = (y) => tp < 1 ? 1 + (tp - 1) * (y + hy) / (2 * hy) : 1 + (1 / tp - 1) * (hy - y) / (2 * hy), bone = m > 4 && (m - 5) % 3 < 2;
    KD = m < 2 ? 2 : kd == 1 && bone ? 1 : 0; SEED = sd;
    if (m < 2 || bone) { // a stack of separate stones: courses (stele, legs) or drums (arms), different widths, offsets and tilts, open joints between them
      const N = m < 2 ? 3 : kd == 1 ? 4 - (m == 6) : 1, cy = KD == 1, gp = [], hs = [], limb = m > 4; // gp: the gap under each stone (the core shows there: a bearing)
      let sum = 0; for (let j = 0; j < N; j++) { sum += hs[j] = (limb ? 0.6 + 0.9 * r() : 0.75 + 0.5 * r()) + (m == 1 && !j ? 0.8 : 0) + (limb && j == (kd == 1 ? 1 + (m & 1) : m & 1) ? 1.7 : 0); gp[j] = m < 2 ? 0.22 : limb ? 0.08 + 0.3 * r() : 0.14; }
      const hmax = 2 * hy - gp.reduce((a, b) => a + b, 0) + gp[N - 1]; let y = -hy;
      piece(0, [hx * 0.7, hy, hz * 0.7], [ta(-hy), ta(hy)], 0.1, cy, 0.5, [3, 8, 3]);
      for (let j = 0; j < N; j++) {
        const hj = hs[j] / sum * hmax, y1 = y + hj, t0 = ta(y), t1 = ta(y1), mm = (t0 + t1) / 2, wf = cy ? 0.74 + 0.26 * r() : (limb ? 0.74 : 0.8) + 0.2 * r(), ox = (1 - wf) * hx * mm * (r() * 2 - 1), oz = (1 - wf) * hz * mm * (r() * 2 - 1), nxz = cy ? clamp(ceil(PI * hx * mm / 0.8), 6, 11) : res(hx * wf * mm), c = [ox, (y + y1) / 2, oz], ck = (limb || !m) && r() < 0.7 ? 1 << floor(r() * 8) | (N < 2 ? 1 << floor(r() * 8) : 0) : 0, blk = cy && j == 1 + (m & 1) && m != 6; // blk: one square stone in a drum column
        KD = blk ? 0 : m < 2 ? 2 : kd == 1 && bone ? 1 : 0;
        if (m == 6 && j == 2) piece(j + 1, [hx * 0.5, hj / 2, hz * 0.5], [t0, t1], 0.1, 1, 1, [6, 4, 6], c); // the missing drum: a narrow core
        else piece(j + 1, [hx * wf, hj / 2, hz * wf], [t0, t1], cy && !blk ? (j && j < N - 1 ? 0.1 + 0.2 * r() : 0.26) : 0.3 + 0.12 * r(), (cy && !blk) | 2, cy ? 1.5 : m < 2 ? 0.9 : 1.5, [blk ? res(hx * wf * mm) : nxz, clamp(ceil(hj / 0.5), 3, 9), blk ? res(hz * wf * mm) : cy ? nxz : res(hz * wf * mm)], c, 0, (br & (j ? j == N - 1 ? 0xcc : 0 : N < 2 ? 255 : 0x33)) | ck, m == 1 && !j ? 1.8 : m < 2 ? 1.4 : 1.2);
        y = y1 + gp[j];
      }
    } else if (m > 4) piece(1, [hx, hy, hz], [1, 1], 0.4, 0, 1.3, [res(hx), 5, res(hz)], 0, 0, br & 0xcc, 1.3); // hand / foot: one broad plinth slab where the column bears
    else if (kd == 3) { // the head: a neck stone socketed into the chest, the hooded block on it (its overhang is the brow over the face hollow)
      piece(0, [hx, hy * 0.78, hz], [1, ta(hy)], 0.4 * min(hx, hz), 4, 1, [14, 14, 14], [0, hy * 0.22, 0], 0, br | 0xc, 1.3); // chipped corners, a sloped top and back
      piece(1, [hx * 0.66, hy * 0.3, hz * 0.6], [1, 0.9], 0.35, 0, 1, [5, 4, 5], [0, -0.7 * hy, -0.1 * hz]);
    }
    else piece(0, [hx, hy, hz], [1, 1], 0.45, 0, 1.5, [res(hx), 5, res(hz)], 0, 0, br); // lintel: a huge slab, one end broken off (the R one slips lower and tilts: giant.js)
    if (m == 2 || m == 3) { // two bearing stones under each shoulder slab (on the face that looks down when standing), pressed into the chest and arm top: the slab rests on something
      const h = [hx, hy, hz], dd = DD[m].map(abs), k = dd.indexOf(max(...dd)), o = (k + 1) % 3, sg = DD[m][k] > 0 ? -1 : 1;
      for (const e of [-1, 1]) { const w = h.map((v) => v * 0.35), c = [0, 0, 0]; w[k] = 0.42; c[k] = sg * h[k]; c[o] = e * h[o] * 0.5; piece(1 + (e > 0), w, [1, 1], 0.3, 0, 1, [4, 3, 4], c, 0, e > 0 ? 0x3 : 0, 0.8); }
    }
    if (m != 4) { // rubble: broken lumps on the face that lies on the floor while it is dormant (a heap at the contact line), chipped masonry still clinging when it stands
      const h = [hx, hy, hz], du = DU[m].map(abs), k = du.indexOf(max(...du)), sg = DU[m][k] > 0 ? -1 : 1, o = (k + 1) % 3, o2 = (k + 2) % 3; KD = 0;
      for (let i = 0; i < 4; i++) { const w = [0, 0, 0].map(() => (0.5 + 0.6 * r()) * (m < 5 ? 1.2 : 1.1)), c = [0, 0, 0]; c[k] = sg * (h[k] + 0.3 - w[k]); c[o] = (r() * 2 - 1) * max(0, h[o] - w[o]) * 0.9; c[o2] = (r() * 2 - 1) * max(0, h[o2] - w[o2]) * 0.9; piece(8 + i, w, [1, 1], 0.25, 0, 1, [3, 3, 3], c, 0, 0x81 << (i & 1), 0.7); }
    }
    yield;
  }
  flora();
  return { vb: new Float32Array(V), ib: new Uint32Array(F), nv: V.length / NV };
}
// ---- the giant's own moon shadow map: ortho along the moon, fitted to the bounding spheres of the masses plus the arena box in depth (receivers must lie inside 0..1), square, size quantized to 4 m and its origin snapped to whole texels (no shimmer while it moves)
const AXA = (() => { const l = hypot(MOON[2], MOON[0]); return [MOON[2] / l, 0, -MOON[0] / l]; })(), AXC = [MOON[1] * AXA[2] - MOON[2] * AXA[1], MOON[2] * AXA[0] - MOON[0] * AXA[2], MOON[0] * AXA[1] - MOON[1] * AXA[0]], AX = [AXA, AXC, MOON], LO = new Float64Array(3), HI = new Float64Array(3);
export const SHADOW_SIZE = SZ;
// out: Float32Array >= 16 (column-major world -> x,y in [-1,1], z in [0,1], 0 nearest the moon). Allocation-free. Returns the texel size in metres.
const Z3 = [0, 0, 0]; // P = the 17 masses (default: the local X), o = the frame offset D of P and of the arena sphere (default: local)
export function fitShadow(out, P = X, o = Z3) {
  LO.fill(1e9); HI.fill(-1e9);
  for (let m = 0; m < NM; m++) {
    const r = hypot(SH[m * 8], SH[m * 8 + 1], SH[m * 8 + 2]) + 0.6;
    for (let a = 0; a < 3; a++) { const d = P[m * 7] * AX[a][0] + P[m * 7 + 1] * AX[a][1] + P[m * 7 + 2] * AX[a][2]; LO[a] = min(LO[a], d - r); HI[a] = max(HI[a], d + r); }
  }
  { const d = (108 + o[0]) * MOON[0] + (12 + o[1]) * MOON[1] + o[2] * MOON[2]; LO[2] = min(LO[2], d - 46); HI[2] = max(HI[2], d + 46); } // the arena (floor ellipse 25 m + tiers up to ~12 m) as a sphere around (108, 12, 0)
  const s = ceil(max(HI[0] - LO[0], HI[1] - LO[1]) / 4) * 4, t = s / SZ;
  for (let a = 0; a < 2; a++) { const lo = floor(((LO[a] + HI[a]) / 2 - s / 2) / t) * t; LO[a] = lo; HI[a] = lo + s; }
  for (let a = 0; a < 3; a++) {
    const lo = LO[a], hi = HI[a], k = (a < 2 ? 2 : -1) / (hi - lo);
    for (let j = 0; j < 3; j++) out[j * 4 + a] = AX[a][j] * k;
    out[12 + a] = a < 2 ? -(hi + lo) / (hi - lo) : hi / (hi - lo);
  }
  out[3] = out[7] = out[11] = 0; out[15] = 1;
  return t;
}
// ---- footfall camera tremor: out = [vertical m, pitch rad, yaw rad]; each footfall of EV rings for ~1.2 s (6.5 Hz, decaying), strength falls off with the horizontal distance; T = the giant's clock. Allocation-free, deterministic.
const TG = [0.022, 0.0045, 0.0025]; // gain per channel (the clamp is 1.75 x)
export function tremor(out, T, x, z) {
  out[0] = out[1] = out[2] = 0;
  for (let k = 0; k < 8; k++) {
    const s = EV[k * 5 + 4], age = T - EV[k * 5 + 3];
    if (!s || age < 0 || age > 1.5) continue;
    const d = hypot(x - EV[k * 5], z - EV[k * 5 + 2]), a = s / (1 + d * d / 225) * exp(-age * 3.2) * (1 - exp(-age * 30)) * sin(age * 2 * PI * 6.5);
    for (let j = 0; j < 3; j++) out[j] += TG[j] * a;
  }
  for (let j = 0; j < 3; j++) out[j] = min(1.75 * TG[j], max(-1.75 * TG[j], out[j]));
}

// ---- GPU. Own pipelines in the scene's WGSL module (entries vg / fg / vd, giantsh.js), own 2048^2 shadow map re-rendered only on frames where a mass moved, premade bind groups.
// v2 bindings (16 is the set-piece shadow map): 17 GU, 18 GSM, 19 GV, 20 GX. GX (storage, binding 20): [0, 119) the masses (WORLD: X + D), [119, 159) the footfall ring (world), [159, 295) SH (dust: the half extents), uploaded once.
// PMB / PDB = the shared scene bindings (render.js `ce` + 17, 18) the giant's colour pipelines read statically (auto layouts: a bind group holds exactly those): vg + fg reach the scene's shade (u, T, S, SM, CS, DT, SC, OP, RP, sg, SMH) and gsm (GU, GSM); vd + fd reach msb (u, SM, CS, SMH) and gsm.
export const PMB = [0, 2, 3, 8, 9, 10, 11, 12, 13, 15, 16, 17, 18], PDB = [0, 8, 9, 16, 17, 18];
export function makeGiantGfx(device, mod, HDR) {
  const U = GPUBufferUsage, GU = new Float32Array(20), XC = new Float32Array(X.length); // GU: giant light matrix + [on, clock T, wake time] (binding 17); sub: the shadow pass's own scene uniform (struct U is 352 B; only vp, the first 16 floats of GU, is read)
  prep(); // the only simulation touch (see genMesh): at load, so the dormant / standing poses are taken before anything seeks the giant
  const gub = mkBuf(device, 80, U.UNIFORM | U.COPY_DST), sub = mkBuf(device, 352, U.UNIFORM | U.COPY_DST), xb = mkBuf(device, 1180, U.STORAGE | U.COPY_DST);
  device.queue.writeBuffer(xb, 636, SH);
  // G5, lazy: the 2048^2 shadow map (8 MiB), the mesh (about 100 ms of CPU) and its buffers (1.6 MB) are made when the arena part is first built (make(), render.js add), the mesh one mass per frame; a visitor who never gets there pays none of it.
  // Until then binding 18 of every scene bind group is a 1x1 placeholder (only the arena part's fragments read the giant map, behind arn() and GU.on.x, and the arena part is bound to the real one).
  const dv = device.createTexture({ size: [1, 1], format: 'depth16unorm', usage: GPUTextureUsage.TEXTURE_BINDING }).createView();
  let tv, it, mh, vb, ib, bgs, dp, cx = 0, bgm, bgd, on = 0, t0 = 0; // tv: the real shadow view (after make); it: the mesh generator in flight; mh: the finished mesh; cx: the arena part's bindings (0 = none)
  const rp = (v, f, o) => device.createRenderPipeline({ layout: 'auto', vertex: { module: mod, entryPoint: v }, fragment: f ? { module: mod, entryPoint: f, targets: [{ format: HDR, blend: o.blend }] } : undefined, ...o.p }); // v / f = WGSL entries
  const pm = rp('vg', 'fg', { p: { primitive: { cullMode: 'back' }, multisample: { count: 4 }, depthStencil: { format: 'depth16unorm', depthWriteEnabled: true, depthCompare: 'less' } } });
  const ps = rp('vg', 0, { p: { depthStencil: { format: 'depth16unorm', depthWriteEnabled: true, depthCompare: 'less', depthBiasSlopeScale: 3 } } });
  const pd = rp('vd', 'fd', { blend: { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } }, p: { multisample: { count: 4 }, depthStencil: { format: 'depth16unorm', depthWriteEnabled: false, depthCompare: 'less-equal' } } }); // dust: lit matte chips + dust, alpha blended (fd)
  const e = (b, r) => ({ binding: b, resource: r.size ? { buffer: r } : r }), bg = (p, en) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: en });
  const mk = () => { // the colour / dust bind groups need both the arena's bindings and the finished mesh; whichever comes last builds them. No arena part (0) or no mesh yet: nothing is drawn
    const f = (l) => cx && cx.filter((c) => l.includes(c[0])).map((c) => e(c[0], c[1]));
    bgm = cx && mh ? bg(pm, [...f(PMB), e(19, vb), e(20, xb)]) : 0; bgd = cx && mh ? bg(pd, [...f(PDB), e(20, xb)]) : 0;
  };
  const fin = (r) => { // the mesh is complete: its buffers and the shadow pass's bind group
    mh = r; it = 0; vb = mkBuf(device, mh.vb.byteLength, U.STORAGE, mh.vb); ib = mkBuf(device, mh.ib.byteLength, U.INDEX, mh.ib); bgs = bg(ps, [e(0, sub), e(19, vb), e(20, xb)]); mk();
  };
  const pump = (all) => { let r; do r = it.next(); while (all && !r.done); r.done && fin(r.value); }; // one mass (or, all: the rest) of the mesh
  return {
    get res() { return [[17, gub], [18, tv || dv]]; }, // appended to every scene pipeline's shared bindings (the scene's moon visibility reads the giant shadow): the placeholder before the arena part is built (make), the real map for the arena part
    // the arena part is being built (render.js add, before its bindings are collected): create the shadow map, start the mesh. Once.
    make() {
      if (tv) return;
      tv = device.createTexture({ size: [SZ, SZ], format: 'depth16unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING }).createView();
      dp = { colorAttachments: [], depthStencilAttachment: { view: tv, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } };
      it = mesh();
    },
    bind(c) { cx = c; mk(); }, // c = the ARENA part's shared bindings (its own sg / density / openness: the giant is shaded with the arena's look); 0 = the arena is gone: nothing is drawn
    // before the scene pass: re-render the giant shadow when a mass moved (or the giant just came on); upload clock + footfalls for the dust. go = the arena is drawn and the camera is past hall-local x 60. Nothing at all otherwise (no pass, no upload).
    // Mesh in flight: one mass per frame; if the giant may already be seen (go) the rest is built now (a one-off hitch instead of an arena without its giant).
    pre(enc, go) {
      it && pump(go && cx);
      const o = +!!(go && bgm), mv = o != on; let mx = mv;
      if (ST[1] == 1) t0 = ST[0] - ST[3] * 15.8; else if (!ST[1]) t0 = 1e9; else if (t0 > 1e8) t0 = 0; // the wake time (the rise lasts 15.8 s); asleep: no grit; a giant first seen already awake (a harness seek: giant.js seek wakes it at t 0) woke at 0
      on = o; GU[16] = o; GU[17] = ST[0]; GU[18] = t0;
      if (o) {
        const P = masses();
        for (let i = 0; i < XC.length; i++) if (XC[i] != P[i]) { mx = 1; XC[i] = P[i]; }
        if (mx) {
          fitShadow(GU, P, D);
          device.queue.writeBuffer(xb, 0, P); device.queue.writeBuffer(sub, 0, GU, 0, 16);
          const p = enc.beginRenderPass(dp); p.setPipeline(ps); p.setBindGroup(0, bgs); p.setIndexBuffer(ib, 'uint32'); p.drawIndexed(mh.ib.length); p.end();
        }
        device.queue.writeBuffer(xb, 476, events());
      }
      (o || mv) && device.queue.writeBuffer(gub, 0, GU);
    },
    draw(pass) { if (on) { pass.setPipeline(pm); pass.setBindGroup(0, bgm); pass.setIndexBuffer(ib, 'uint32'); pass.drawIndexed(mh.ib.length); } },
    dust(pass) { if (on) { pass.setPipeline(pd); pass.setBindGroup(0, bgd); pass.draw(6, 212); } }, // after the sky: 48 debris + 8 x 20 shards and puffs + 4 contact shadows
  };
}
// <GIANT
