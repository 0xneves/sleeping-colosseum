// Pure plant life: procedural meshes (grass tuft, fern, flower, vine, root) and light/structure-driven placement, deterministic per seed.
// vertex = 8 f32 (pos, u = 0 base..1 tip | normal, material 0 leaf 1 petal 2 flower centre, blended in at the petal bases); instance = 12 f32 (pos, hash | scale, length, kind + tint, 0 | quat).
import { rng, norm, cross, add, sub, scale, len } from './util.js';
import { POSES } from './poses.js';
import { S1_DIMS, S1_ORIGIN, VOX, OPEN_STEP } from './quality.js';
import { floorY } from './decor.js';

export const LIT = 0.45; // flowers only where the baked moon-cone openness is at least this
export const CAP = [2600, 750, 260, 110]; // grass, fern, flower, vine
// [zenith, moon] openness (0..1) from the bakeOpen data (nearest cell).
const M = Math, C = M.cos, S = M.sin;
const ON = S1_DIMS.map((d) => M.round(d * VOX / OPEN_STEP));
export const litAt = (O) => (x, y, z) => {
  const c = [x, y, z].map((v, i) => M.floor((v - S1_ORIGIN[i]) / OPEN_STEP)), n = ON; // callers stay inside the hall grid
  const q = 2 * (c[0] + n[0] * (c[1] + n[1] * c[2]));
  return [O[q] / 255, O[q + 1] / 255];
};

export function plantMeshes(r) {
  let V = [];
  const vt = (p, u, n, m) => [...p, u, ...norm(n), m], tri = (...v) => { if (len(cross(sub(v[1], v[0]), sub(v[2], v[0]))) > 1e-9) v.forEach((q) => V.push(...q)); };
  // ribbon through rows [centre, half-width vector, u, normal]; k = 3 columns (folded) or 2
  const strip = (R, m, k = 3) => {
    const W = R.map(([c, d, u, n]) => (k > 2 ? [-1, 0, 1] : [-1, 1]).map((s) => vt(add(c, scale(d, s)).map((x, i) => x + (s ? 0 : n[i] * len(d) * 0.3)), u, add(n, scale(norm(d), s * 0.5)), m)));
    for (let i = 0; i < R.length - 1; i++) for (let j = 0; j < k - 1; j++) { const [a, b, c, d] = [W[i][j], W[i][j + 1], W[i + 1][j], W[i + 1][j + 1]]; tri(a, b, c); tri(b, d, c); }
  };
  // curved path from b: heading a, length L, angle from vertical t0 -> t1 over n segments, half-width wf(t); rows for strip()
  const arch = (b, a, L, t0, t1, n, wf) => {
    const pr = [-S(a), 0, C(a)];
    let c = b;
    return Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n, th = t0 + (t1 - t0) * t, T = [C(a) * S(th), C(th), S(a) * S(th)], row = [c, scale(pr, wf(t)), t, cross(pr, T)];
      c = add(c, scale(T, L / n));
      return row;
    });
  };
  const out = [], kind = (f) => { V = []; f(); out.push(new Float32Array(V)); };
  kind(() => { // grass tuft: 11 curved tapered blades
    for (let i = 0; i < 11; i++) { const a = r() * 6.28; strip(arch([C(a) * r() * 0.05, 0, S(a) * r() * 0.05], a + r() - 0.5, 0.22 + 0.3 * r(), 0.1 + 0.25 * r(), 0.5 + r(), 4, (t) => 0.015 * (1 - t ** 0.7)), 0); }
  });
  kind(() => { // fern: 8 arching fronds, rachis + 12 leaflet pairs each, lanceolate outline
    for (let i = 0; i < 8; i++) {
      const a = i * 2.4 + r(), L = (0.42 + 0.25 * r()) * (i < 3 ? 1.15 : 0.85), n = 12, pr = [-S(a), 0, C(a)], R = arch([C(a) * 0.03, 0, S(a) * 0.03], a, L, 0.25 + 0.4 * r(), 1.5 + 0.7 * r(), n, (t) => 0.006 * (1 - t));
      strip(R, 0, 2);
      for (let k = 1; k <= n; k++) {
        const t = k / n, c = R[k][0], T = norm(sub(c, R[k - 1][0])), dl = scale(T, L / n * 0.6), l = 0.3 * L * S(M.PI * M.min(1, t * 0.95 + 0.05)) ** 0.7 + 0.012, u = 0.25 + 0.75 * t;
        for (const s of [-1, 1]) {
          const tip = add(add(c, scale(pr, s * l)), add(scale(T, l * 0.5), [0, -l * 0.35, 0])), nn = R[k][3];
          tri(vt(sub(c, dl), u, nn, 0), vt(add(c, dl), u, nn, 0), vt(tip, u, add(nn, scale(pr, s * 0.5)), 0));
        }
      }
    }
  });
  kind(() => { // flower: bent stem, 6-petal head, centre, two leaves
    const R = arch([0, 0, 0], 0, 0.38, 0.05, 0.9, 4, () => 0.006), top = R[4][0], T = norm(sub(top, R[3][0])), e = norm(cross(T, [0, 0, 1])), f = cross(T, e);
    strip(R, 0, 2);
    const ro = (k, d) => add(scale(e, C(k * 1.047) * d), scale(f, S(k * 1.047) * d));
    for (let k = 0; k < 6; k++) {
      const p = (d, h, s = 0) => add(add(top, ro(k, d)), add(scale(T, h), scale(cross(T, ro(k, 1)), s))), n = add(T, scale(ro(k, 1), 0.5)), b = vt(p(0.01, 0), 1, n, 2), tip = vt(p(0.095, 0.025), 1, n, 1);
      tri(b, vt(p(0.05, 0.012, 0.03), 1, n, 1), tip); tri(b, tip, vt(p(0.05, 0.012, -0.03), 1, n, 1));
    }
    for (const a of [1, 4]) strip(arch([0, 0.03, 0], a, 0.17, 0.8, 1.4, 3, (t) => 0.03 * S(M.PI * t ** 0.7)), 0);
  });
  // hanging strand: local y runs 0 (root) to -1 (tip) and is stretched by the instance length; leaves keep their size (their drop is divided by a nominal 5 m)
  const strand = (w) => {
    const c = (t) => [0.13 * S(t * 8.8 + 1), -t, 0.1 * S(t * 6.7 + 1)];
    for (const a of [0, 1.57]) strip(Array.from({ length: 17 }, (_, i) => { const t = i / 16; return [c(t), [C(a) * w * (1 - t * 0.7), 0, S(a) * w * (1 - t * 0.7)], t, [-S(a), 0, C(a)]]; }), 0, 2);
    return c;
  };
  kind(() => { // leafy vine
    const c = strand(0.016);
    for (let i = 2; i < 16; i++) for (const q of [0, 1]) {
      const t = i / 16, a = i * 2.4 + q * 3.1, rx = C(a), rz = S(a), l = (0.28 - 0.12 * t) * (1 - 0.3 * q), w = l * 0.45, b = c(t), n = [rx * 0.5, 0.8, rz * 0.5], s = [-rz * w, 0, rx * w];
      tri(vt(add(b, s), t, n, 0), vt(add(b, [rx * l, -l * 0.07, rz * l]), t, n, 0), vt(sub(b, s), t, n, 0));
    }
  });
  return out;
}

const quat = (h) => [0, S(h / 2), 0, C(h / 2)]; // yaw about +y

// dens: density sampler (> 0 rock); O: bakeOpen data; rub: rubble instances (decor inst, 12 f32 each). Returns { geo, inst, draws:[[vertexCount, firstVertex, instanceCount, firstInstance]] x 5 kinds }.
export function makeFlora(dens, O, rubInst, seed = 11) {
  const r = rng(seed), U = (a, b) => a + (b - a) * r(), lit = litAt(O), out = CAP.map(() => []), geos = plantMeshes(r);
  const rub = [];
  for (let i = 0; i < rubInst.length; i += 12) rub.push([rubInst[i], rubInst[i + 2], 0.85 * M.max(rubInst[i + 4], rubInst[i + 6]) + 0.05]);
  const pose = (x, z, d) => POSES.some((p) => M.hypot(x - p.position[0], z - p.position[2]) < d);
  const put = (k, x, z, s, tint) => {
    if (out[k].length >= CAP[k] || M.abs(x) > 22.3 || M.abs(z) > 10.8) return 0;
    if (pose(x, z, 2.5 + s * 0.4) || (M.abs(z) < 1 && x < 18.5 && (k || s > 0.8)) || rub.some((b) => M.hypot(x - b[0], z - b[1]) < b[2])) return 0;
    const g = floorY(dens, x, z);
    if (!(g === g) || dens(x, g + 0.2 + 0.4 * s, z) > 0 || (k == 2 && lit(x, g + 0.35, z)[1] < LIT)) return 0;
    out[k].push([x, g, z, r(), s, s, k + M.min(M.max(tint, 0), 1) * 0.999, 0, ...quat(U(0, 6.3))]);
    return 1;
  };
  const near = (x, z) => [0, 1, 2, 3, 4, 5].some((i) => dens(x + C(i * 1.05) * 0.9, 0.5, z + S(i * 1.05) * 0.9) > 0);
  const drift = (x, z) => { const f = r(), a = U(0.7, 1.3); for (let i = U(3, 9); i-- > 0;) { const q = U(0, 6.28), d = M.sqrt(r()) * a; put(2, x + C(q) * d, z + S(q) * d, U(0.9, 1.4), f + r() * 0.12); } }; // flowers: a small drift of one colour
  const cluster = (x, z) => { // one drift: lush in the moonlight, thin and low in the shade
    const g = floorY(dens, x, z);
    if (!(g === g)) return 0;
    const l = lit(x, g + 0.35, z)[1], t = r(), at = (d) => { const a = U(0, 6.28), q = M.sqrt(r()) * d; return [x + C(a) * q, z + S(a) * q]; }, tn = () => t + (r() - 0.5) * 0.25;
    const lush = l >= LIT - 0.05;
    for (let i = lush ? U(4, 9) : r() < 0.8 ? U(1, 3.5) : 0; i-- > 0;) put(1, ...at(1.3), lush ? U(0.9, 1.6) : U(0.6, 1.1), tn());
    for (let i = lush ? U(12, 22) : U(5, 11); i-- > 0;) put(0, ...at(1.6), lush ? U(0.8, 1.5) : U(0.7, 1.2), tn());
    if (lush) drift(...at(0.6));
    return 1;
  };
  POSES.forEach((p) => { for (let j = 0; j < 9; j++) { const d = U(2.8, 8), a = p.yaw + U(-0.6, 0.6); cluster(p.position[0] + C(a) * d, p.position[2] + S(a) * d); } }); // foreground for every view
  for (let i = 0; i < 9000 && (out[0].length < CAP[0] || out[1].length < CAP[1]); i++) {
    const x = U(-22, 22), z = U(-10.5, 10.5), g = floorY(dens, x, z);
    if (g === g && r() < (lit(x, g + 0.35, z)[1] ** 2 * 1.1 + (near(x, z) ? 0.3 : 0) + 0.1) * 0.9) cluster(x, z);
  }
  // hanging growth: ceiling underside (first rock above air, bisected) near the breach rim and under the arcade arches
  const ceil = (x, z) => {
    for (let y = 2.5, a = 0; y < 21; y += 0.2) {
      if (dens(x, y, z) <= 0) a = 1;
      else if (a) { let lo = y - 0.2, hi = y; for (let i = 0; i < 5; i++) { const m = (lo + hi) / 2; dens(x, m, z) > 0 ? (hi = m) : (lo = m); } return hi; }
    }
    return NaN;
  };
  const rim = [];
  for (let x = 3; x < 25; x += 0.5) for (let z = -6; z <= 6; z += 0.5) { const y = ceil(x, z); if (y > 10 && [0, 1, 2, 3, 4, 5].some((i) => isNaN(ceil(x + C(i * 1.05) * 1.4, z + S(i * 1.05) * 1.4)))) rim.push([x, z, y]); }
  const arch = [];
  for (let i = 0; i < 400; i++) { const x = U(-12, 0), z = (r() < 0.5 ? -1 : 1) * U(4.8, 7.2), y = ceil(x, z); if (y > 3.5 && y < 10.5) arch.push([x, z, y]); }
  const hang = (k, [x, z, y], L) => {
    if (out[k].length >= CAP[k] || pose(x, z, 2.5)) return;
    let e = y - 0.3;
    while (e > 0.3 && dens(x, e, z) <= 0) e -= 0.2;
    L = M.min(L, y - e - 0.3);
    if (L >= 1.2) out[k].push([x, y, z, r(), U(0.8, 1.3), L, k + r() * 0.999, 0, ...quat(U(0, 6.3))]);
  };
  const sites = (pts, n, d) => { const s = []; for (let i = 0; i < 400 && s.length < n && pts.length; i++) { const p = pts[r() * pts.length | 0]; if (s.every((q) => M.hypot(p[0] - q[0], p[1] - q[1]) > d)) s.push(p); } return s; };
  for (const [pts, n, nv] of [[rim, 12, 7], [arch, 6, 2]]) for (const s of sites(pts, n, 2.8)) {
    const near2 = pts.filter((p) => M.hypot(p[0] - s[0], p[1] - s[1]) < 1.6);
    for (let i = 0; i < nv; i++) hang(3, near2[r() * near2.length | 0], U(2.5, 9));
  }
  const geo = new Float32Array(geos.reduce((a, g) => a + g.length, 0)), draws = [], inst = [];
  let v = 0;
  geos.forEach((g, k) => { geo.set(g, v); draws.push([g.length / 8, v / 8, out[k].length, inst.length / 12]); v += g.length; out[k].forEach((o) => inst.push(...o)); });
  return { geo, inst: new Float32Array(inst), draws };
}
