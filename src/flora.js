// Pure plant life: procedural meshes (grass tuft, fern, flower, vine, root) and light/structure-driven placement, deterministic per seed.
// vertex = 8 f32 (pos, u = 0 base..1 tip | normal, material 0 leaf 1 petal 2 flower centre, blended in at the petal bases); instance = 12 f32 (pos, hash | scale, length, kind + tint, 0 | quat).
import { rng, norm, cross, add, sub, scale, len } from './util.js';
import { DX, DZ } from './gen.js';
import { SECTORS, OPEN_STEP, F32 } from './quality.js';
import { floorY, inDoor } from './decor.js';
import { POOL, RUBBLE, AISLE } from './light.js';

export const LIT = 0.45; // flowers only where the baked moon-cone openness is at least this
export const CAP = [2900, 850, 260, 110, 420]; // grass, fern, flower, vine, fungi (the last 300 / 100 grass / ferns are reserved for the aisle patch)
export const FUNGI = { clusters: 34, glow: 0.27 }; // cluster target; glow = baked light amount per cluster (x member count / 12)
// [zenith, moon] openness (0..1) from the bakeOpen data (nearest cell).
const M = Math, C = M.cos, S = M.sin;
export const litAt = (O, { origin, dims, vox, os = OPEN_STEP } = SECTORS[0]) => {
  const n = dims.map((d) => M.round(d * vox / os));
  return (x, y, z) => {
    const c = [x, y, z].map((v, i) => M.floor((v - origin[i]) / os)), q = 4 * (c[0] + n[0] * (c[1] + n[1] * c[2])); // callers stay inside the sector's grid
    return [O[q] / 255, O[q + 1] / 255];
  };
};

export function plantMeshes(r, rt) {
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
  const out = [], kind = (f) => { V = []; f(); out.push(new F32(V)); };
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
    const ro = (k, d) => add(scale(e, C(k * 0.628) * d), scale(f, S(k * 0.628) * d)), cup = [[0.006, 0, 2], [0.028, 0.008, 1], [0.046, 0.026, 1], [0.052, 0.04, 1]]; // soft 10-segment blossom bowl with a scalloped rim
    for (let k = 0; k < 10; k++) for (let i = 0; i < 3; i++) {
      const v = (kk, j) => { const [d, h, m] = cup[j]; return vt(add(add(top, ro(kk, d * (j > 1 ? 1 + 0.14 * (kk % 2 - 0.5) * 2 : 1))), scale(T, h)), 1, add(T, scale(ro(kk, 1), j * 0.4)), m); };
      tri(v(k, i), v(k + 1, i), v(k, i + 1)); tri(v(k + 1, i), v(k + 1, i + 1), v(k, i + 1));
    }
    for (const a of [1, 4]) strip(arch([0, 0.03, 0], a, 0.17, 0.8, 1.4, 3, (t) => 0.03 * S(M.PI * t ** 0.7)), 0);
  });
  // hanging strand: local y runs 0 (root) to -1 (tip) and is stretched by the instance length; leaves keep their size (their drop is divided by a nominal 5 m)
  const strand = (w, k = 0) => {
    const c = (t) => [(rt ? 0.04 : 0.13) * S(t * 8.8 + 1), -t, (rt ? 0.03 : 0.1) * S(t * 6.7 + 1)];
    for (const a of k ? [0, 1.05, 2.1] : [0, 1.57]) strip(Array.from({ length: 17 }, (_, i) => { const t = i / 16; return [c(t), [C(a) * w * (1 - t * 0.5) * (1 + k * S(t * 21)), 0, S(a) * w * (1 - t * 0.5) * (1 + k * S(t * 21))], t, [-S(a), 0, C(a)]]; }), 0, 2);
    return c;
  };
  kind(() => { // leafy vine: thick crossed-ribbon strand, small round leaves rooted on its centre line (leaf drop divided by the nominal 5 m)
    const c = strand(rt ? 0.04 : 0.026, rt ? 0.12 : 0);
    for (let i = 2; i < 16; i++) for (const q of rt ? [] : [0, 1]) {
      const t = i / 16, l = (0.17 - 0.07 * t) * (1 - 0.3 * q), b = c(t);
      strip(arch(b, i * 2.4 + q * 3.1, l, 1.3, 2.1, 4, (u) => l * 0.42 * S(M.PI * u ** 0.7) ** 0.6).map(([p, d, u, n]) => [[p[0], b[1] + (p[1] - b[1]) / 5, p[2]], d, 0.55 + 0.4 * t, n]), 0);
    }
  });
  kind(() => { // glowing mushroom (unit: 0.09 m stem, 0.058 m cap radius); material 0 stem, 1 cap top, 2 gills
    const lathe = (P, m) => { for (let i = 0; i < P.length - 1; i++) for (let k = 0; k < 7; k++) {
      const v = (a, [rr, y, u, nr, ny]) => vt([C(a) * rr, y, S(a) * rr], u, [C(a) * nr, ny, S(a) * nr], m), a0 = k * 0.8976, a1 = a0 + 0.8976;
      tri(v(a0, P[i]), v(a0, P[i + 1]), v(a1, P[i])); tri(v(a1, P[i]), v(a0, P[i + 1]), v(a1, P[i + 1]));
    } };
    lathe([[0.009, 0, 0, 1, 0], [0.0065, 0.045, 0.3, 1, 0], [0.006, 0.09, 0.5, 1, 0]], 0);
    lathe([[0.052, 0.088, 0.5, 1, 0.2], [0.046, 0.108, 0.65, 0.8, 0.6], [0.033, 0.126, 0.82, 0.5, 0.9], [0.016, 0.138, 0.95, 0.2, 1], [0.0005, 0.142, 1, 0, 1]], 1);
    lathe([[0.052, 0.088, 0.5, 0, -1], [0.02, 0.083, 0.5, 0, -1], [0.007, 0.09, 0.5, 0, -1]], 2);
  });
  return out;
}

const quat = (h) => [0, S(h / 2), 0, C(h / 2)]; // yaw about +y

// dens: density sampler (> 0 rock); O: bakeOpen data; rub: rubble instances (decor inst, 12 f32 each). Returns { geo, inst, draws:[[vertexCount, firstVertex, instanceCount, firstInstance]] x 5 kinds, fg: fungi cluster rows [x, y, z, nx, ny, nz, species, glow], anch: 64 firefly anchors (vec4) }.
export function makeFlora(dens, O, rubInst, seed = 11, qf = 1, K = SECTORS[0]) { // qf: quality tier cap factor (1 = full); K: the sector scattered into, taking share of the global CAP
  const { c: [Cx, Cz], f: [Fx, Fz], fs: [Sx, Sz], poses: PS, share, h: H, y: [Y, Y2] = [3.6, 2.5], rv: [Rx0, Rx1, Rz0, Rz1, Ry, Rn, Rv, Rs, Rm, Rr] = [3, 25, -6, 6, 10, 12, 7, 1, 21, 1.4] } = K, cap = CAP.map((c) => Math.round(c * qf * share));
  const sc = () => [Cx + U(-Sx, Sx), Cz + U(-Sz, Sz)]; // a random point of the sector's scatter box
  let r = rng(seed); const U = (a, b) => a + (b - a) * r(), lit = litAt(O, K), out = CAP.map(() => []), lim = cap.map((c, k) => c - (H ? [300, 100, 0, 0, 0][k] : 0)), geos = plantMeshes(r, K.lift);
  const rub = [];
  for (let i = 0; i < rubInst.length; i += 12) rub.push([rubInst[i], rubInst[i + 2], 0.85 * M.max(rubInst[i + 4], rubInst[i + 6]) + 0.05]);
  const pose = (x, z, d) => PS.some((p) => M.hypot(x - p.position[0], z - p.position[2]) < d);
  const put = (k, x, z, s, tint) => {
    if (out[k].length >= lim[k] || M.abs(x - Cx) > Fx || M.abs(z - Cz) > Fz) return 0;
    if (pose(x, z, 2.5 + s * 0.4 + 3 * (K.wild | 0)) || (M.abs(z) < 1 && x < 18.5 && (k || s > 0.8)) || M.hypot(x - POOL[0], z - POOL[2]) < 2.2 || rub.some((b) => M.hypot(x - b[0], z - b[1]) < b[2])) return 0; // the moon pool stays bare stone
    const g = floorY(dens, x, z, Y), l = g === g ? lit(x, g + 0.35, z)[1] : 0;
    if (!(g === g) || dens(x, g + 0.2 + 0.4 * s, z) > 0 || (k == 2 && (l < LIT || l > 0.58)) || (k < 2 && l > 0.58 && !K.wild && r() < 0.85)) return 0; // the fully lit floor stays bare stone; plants and flowers frame its edge
    out[k].push([x, g, z, r(), s *= K.sz || 1, s, k + M.min(M.max(tint, 0), 1) * 0.999, 0, ...quat(U(0, 6.3))]);
    return 1;
  };
  const hv = (i, j) => { const t = S(i * 127.1 + j * 311.7) * 43758.5; return t - M.floor(t); }, sm = (t) => t * t * (3 - 2 * t);
  const vn = (x, z) => { const i = M.floor(x), j = M.floor(z), a = sm(x - i), b = sm(z - j); return (hv(i, j) * (1 - a) + hv(i + 1, j) * a) * (1 - b) + (hv(i, j + 1) * (1 - a) + hv(i + 1, j + 1) * a) * b; };
  const patch = (x, z) => { const f = 0.62 * vn(x / 4.5 + 3, z / 4.5) + 0.38 * vn(x / 1.9, z / 1.9 + 5); return M.min(1, M.max(0, (f - 0.45) / 0.25)); }; // low-frequency growth patches 0..1
  const near = (x, z) => [0, 1, 2, 3, 4, 5].some((i) => dens(x + C(i * 1.05) * 0.9, 0.5, z + S(i * 1.05) * 0.9) > 0);
  const drift = (x, z) => { const f = r(), a = U(0.7, 1.3); for (let i = U(3, 9); i-- > 0;) { const q = U(0, 6.28), d = M.sqrt(r()) * a; put(2, x + C(q) * d, z + S(q) * d, U(0.9, 1.4), f + r() * 0.12); } }; // flowers: a small drift of one colour
  const cluster = (x, z) => { // one drift: lush in the moonlight, thin and low in the shade
    const g = floorY(dens, x, z, Y);
    if (!(g === g)) return 0;
    const l = lit(x, g + 0.35, z)[1], t = r(), at = (d) => { const a = U(0, 6.28), q = M.sqrt(r()) * d; return [x + C(a) * q, z + S(a) * q]; }, tn = () => t + (r() - 0.5) * 0.25;
    const lush = l >= LIT - 0.05;
    for (let i = lush ? U(4, 9) : r() < 0.5 ? U(1, 3) : 0; i-- > 0;) put(1, ...at(1.3), lush ? U(0.9, 1.6) : U(0.6, 1.1), tn());
    for (let i = lush ? U(12, 22) : patch(x, z) > 0.4 ? U(5, 11) : 0; i-- > 0;) put(0, ...at(1.6), lush ? U(0.8, 1.5) : U(0.7, 1.2), tn());
    if (lush) drift(...at(0.6));
    return 1;
  };
  PS.forEach((p) => { for (let j = 0; j < 9 * (K.sz || 1); j++) { const d = U(2.8, 8), a = p.yaw + U(-0.6, 0.6); cluster(p.position[0] + C(a) * d, p.position[2] + S(a) * d); } }); // foreground for every view
  for (let i = 0; i < 16000 && (out[0].length < lim[0] || out[1].length < lim[1]); i++) {
    const [x, z] = sc(), g = floorY(dens, x, z, Y);
    if (g === g && r() < 0.9 * (0.03 + patch(x, z) * (0.1 + lit(x, g + 0.35, z)[1] ** 2 * 2.6) + (near(x, z) ? 0.2 * (0.3 + patch(x, z)) : 0))) cluster(x, z);
  }
  for (let i = 0; i < 26; i++) { const a = U(0, 6.28), d = U(0.6, 3.4); cluster(RUBBLE[0] + C(a) * d, RUBBLE[1] + S(a) * d); } // dress the rubble cone
  for (let i = 0; i < 12; i++) { const a = U(0, 6.28), d = U(2.4, 4.4); cluster(POOL[0] + C(a) * d, POOL[2] + S(a) * d); } // and the pool rim
  lim[0] += 300; lim[1] += 100;
  { const r0 = r; r = rng(seed + 5); for (let i = 0; i < 16; i++) { const a = i * 0.39 + U(0, 0.3), d = U(1.6, 4.2); cluster(AISLE[0] + C(a) * d * 1.5, AISLE[1] + S(a) * d * 0.7); } r = r0; } // frame the aisle patch (own stream: nothing after it moves)
  // hanging growth: ceiling underside (first rock above air, bisected) near the breach rim and under the arcade arches
  const ceil = (x, z) => {
    for (let y = Y2, a = 0; y < Rm; y += 0.2) {
      if (dens(x, y, z) <= 0) a = 1;
      else if (a) { let lo = y - 0.2, hi = y; for (let i = 0; i < 5; i++) { const m = (lo + hi) / 2; dens(x, m, z) > 0 ? (hi = m) : (lo = m); } return hi; }
    }
    return NaN;
  };
  const rim = [];
  for (let x = Rx0; x < Rx1; x += 0.5) for (let z = Rz0; z <= Rz1; z += 0.5) { const y = ceil(x, z); if (y > Ry && [0, 1, 2, 3, 4, 5].some((i) => isNaN(ceil(x + C(i * 1.05) * Rr, z + S(i * 1.05) * Rr)))) rim.push([x, z, y]); }
  const arch = [];
  for (let i = 0; i < 400; i++) { const x = U(-12, 0), z = (r() < 0.5 ? -1 : 1) * U(4.8, 7.2), y = ceil(x, z); if (y > 3.5 && y < 10.5) arch.push([x, z, y]); }
  const hang = (k, [x, z, y], L) => {
    if (out[k].length >= (K.lift ? 44 : cap[k]) || pose(x, z, K.lift ? 1 : 2.5) || (K.sg && M.hypot(x - K.sg[0], z - K.sg[1]) < 0.9)) return; // K.sg: the sigil's wall spot (xz), no root hangs across it
    let e = y - 0.3;
    while (e > (K.lift ? -0.7 : 0.3) && dens(x, e, z) <= 0) e -= 0.2;
    L = M.min(L, y - e - 0.3);
    if (L >= (K.lift ? 0.6 : 1.2)) out[k].push([x, y + (K.lift ? 0.12 : 0), z, r(), (K.lift ? U(0.3, 1.3) ** 2 : U(0.8, 1.3)) * Rs, L, k + r() * 0.999, 0, ...quat(U(0, 6.3))]);
  };
  const sites = (pts, n, d) => { const s = []; for (let i = 0; i < 400 && s.length < n && pts.length; i++) { const p = pts[r() * pts.length | 0]; if (s.every((q) => M.hypot(p[0] - q[0], p[1] - q[1]) > d)) s.push(p); } return s; };
  for (const [pts, n, nv] of [[rim, Rn, Rv], [arch, 6, 2]]) for (const s of sites(pts, n, K.lift ? 1.3 : 2.8)) {
    const near2 = pts.filter((p) => M.hypot(p[0] - s[0], p[1] - s[1]) < 1.6);
    for (let i = 0; i < nv; i++) hang(3, near2[r() * near2.length | 0], U(2.5, 9) * (K.lift ? r() ** 2 : 1));
  }
  // glowing fungi: tight clusters on any surface (floor, column bases, rubble, walls), mostly where the moon does not reach. Each row of fg = [x, y, z, normal xyz, species, glow amount].
  const gr = (x, y, z) => norm([dens(x - 0.1, y, z) - dens(x + 0.1, y, z), dens(x, y - 0.1, z) - dens(x, y + 0.1, z), dens(x, y, z - 0.1) - dens(x, y, z + 0.1)]);
  const hit = (p, d, mx) => { // first rock along d from air point p, bisected; null if none within mx
    for (let t = 0.06; t < mx; t += 0.06) if (dens(p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t) > 0) {
      let lo = t - 0.06, hi = t;
      for (let i = 0; i < 6; i++) { const m = (lo + hi) / 2; dens(p[0] + d[0] * m, p[1] + d[1] * m, p[2] + d[2] * m) > 0 ? (hi = m) : (lo = m); }
      const q = add(p, scale(d, hi)); return [q, gr(...q)];
    }
    return null;
  };
  const fg = [], qa = (o) => { const w = 1 + o[1], l = M.hypot(o[2], o[0], w); return [o[2] / l, 0, -o[0] / l, w / l]; }; // y axis -> o
  const mush = (cx, sp) => { // one cluster at hit cx = [point, normal]
    const [c0, n0] = cx, br = n0[1] < 0.35, N = br ? U(3, 7) | 0 : U(6, 20) | 0, tt = [norm(cross(n0, [0.3, 1, 0.2])), 0], hs = r(), cl = [];
    tt[1] = cross(n0, tt[0]);
    for (let i = 0; i < N; i++) {
      const a = U(0, 6.28), d = M.sqrt(r()) * (0.1 + 0.035 * N), c = add(add(c0, scale(n0, 0.35)), add(scale(tt[0], C(a) * d), scale(tt[1], S(a) * d))), h = hit(c, scale(n0, -1), 0.7);
      if (!h || h[1].reduce((s, v, k) => s + v * n0[k], 0) < 0.6 || pose(h[0][0], h[0][2], 2.5)) continue;
      const o = norm([h[1][0], h[1][1] + (br ? 0.5 : 0.25), h[1][2]]), s = (i ? U(0.8, 2) : U(1.7, 2.6)) * (br ? 1.4 : 1);
      cl.push([...add(h[0], scale(h[1], -0.01)), hs, s * (br ? 1.8 : 1), s * (br ? 0.5 : U(0.8, 1.3)), 4 + M.min(M.max(sp * 0.6 + 0.12 + (r() - 0.5) * 0.2, 0), 1) * 0.999, 0, ...qa(o)]);
    }
    if (cl.length < 3) return 0;
    cl.forEach((q) => out[4].push(q));
    fg.push([...c0, ...n0, sp, FUNGI.glow * cl.length / 12]);
    return 1;
  };
  const fgTry = (x, z, relax) => {
    const y = U(0.2, 2.6), p = [x, y, z], dir = r() < 0.75 ? [0, -1, 0] : norm([C(U(0, 6.28)), U(-0.3, 0.2), S(U(0, 6.28))]);
    if (dens(...p) > 0 || out[4].length > cap[4] - 20) return 0;
    const h = hit(p, dir, 3.5);
    if (!h || h[0][1] > 3.4 || M.abs(h[0][0] - Cx) > Sx || M.abs(h[0][2] - Cz) > Sz || pose(h[0][0], h[0][2], 2.8) || fg.some((f) => M.hypot(f[0] - h[0][0], f[2] - h[0][2]) < 2.2)) return 0;
    if (lit(...add(h[0], scale(h[1], 0.4)))[1] > (relax ? 0.45 : 0.28) && r() > 0.1) return 0;
    return mush(h, fg.length & 1 ? 0 : 1);
  };
  K.h && PS.forEach((p) => { for (let j = 0, k = 0; j < 80 && k < 3; j++) { const d = U(3, 9), a = p.yaw + U(-0.6, 0.6); k += fgTry(p.position[0] + C(a) * d, p.position[2] + S(a) * d, 1); } }); // a focal glow in every view
  for (let i = 0; i < 4000 * !!K.h && fg.length < FUNGI.clusters * share; i++) fgTry(...sc(), 0);
  // firefly anchors (a 64-entry table the vertex shader reads): spaced ground-plant sites plus a ring at the pool edge
  const gp = [];
  for (let k = 0; k < 3; k++) out[k].forEach((o) => gp.push([o[0], o[2], o[1]]));
  const an = sites(gp, 54, 2.2).map(([x, z, y]) => [x, y, z]);
  for (let i = 0; i < 10; i++) { const x = POOL[0] + C(i * 0.63) * 2.6, z = POOL[2] + S(i * 0.63) * 2.6, y = floorY(dens, x, z); if (y === y) an.push([x, y, z]); }
  const anch = new F32(256);
  for (let i = 0; i < 64 && an.length; i++) anch.set([...an[i % an.length], 0], i * 4);
  const geo = new F32(geos.reduce((a, g) => a + g.length, 0)), draws = [], inst = [];
  let v = 0;
  geos.forEach((g, k) => { geo.set(g, v); draws.push([g.length / 8, v / 8, out[k].length, inst.length / 12]); v += g.length; out[k].forEach((o) => inst.push(...o)); });
  return { geo, inst: new F32(inst), draws, fg, anch };
}

// ---- Per-room growth (streamed rooms). Pure and deterministic per (room descriptor, kind): same instances after an eviction and a rebuild.
// GCAP = instance caps of the whole live set per kind (grass, fern, flower, vine, fungi) at quality factor 1; a room gets 1/14 of it (the END court 2/14: 11 rooms + END = 13 shares <= 14), so any 12 live rooms stay under it.
export const GCAP = [4200, 1400, 700, 280, 360];
export const roomCap = (qf, end) => GCAP.map((c) => M.floor(c * qf / 14) * (end ? 2 : 1));
// Planting weights per dominant kind [grass, fern, flower, vine, fungi]; kind 4 only grows fungi in dead ends.
const PW = [[0.5, 1.7, 0.5, 0.8, 0], [1.5, 0.5, 2, 0.4, 0], [0.8, 0.6, 0.3, 2.3, 0], [1.2, 0.3, 0.25, 0.4, 0], [0.7, 1.2, 0.2, 0.8, 1]];
// The descriptor's kind, bumped so that no room shares its kind with a lower-id door neighbour (<= 4 neighbours, 5 kinds: always solvable).
export const growKinds = (I) => { const k = []; for (const o of I) { let v = o.growth.kind; while (o.doors.some((d) => d.to < o.id && k[d.to] === v)) v = (v + 1) % 5; k[o.id] = v; } return k; };
// Generator (yield = slice boundary). dens > 0 is rock. Returns { inst: F32 (12 f32 per instance, kinds in order), draws: [[vertexCount, firstVertex, instanceCount, firstInstance] x 5 with the shared-geometry vertex ranges `V`], fg (fungi glow rows for bakeGlow) }.
export function* growG(o, kind, dens, qf = 1, V = []) {
  const [X0, Z0, X1, Z1] = o.cell, fy = o.fy, end = !!o.sigil.ring, [lx0, lz0, lx1, lz1] = o.litBox, r = rng(o.growth.seed), U = (a, b) => a + (b - a) * r(), out = [[], [], [], [], []];
  const cap = roomCap(qf, end), w = PW[kind], dn = o.growth.density, tg = cap.map((c, k) => k > 3 ? c : M.round(c * M.min(1, dn * w[k] * (end ? 1.1 : 1)))), lc = [(lx0 + lx1) / 2, (lz0 + lz1) / 2], dead = o.doors.length == 1;
  const ground = (x, z) => floorY(dens, x, z, fy + 1.7), ss = (a, b, x) => { const t = M.min(1, M.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const lw = (x, z) => 1 - ss(0, 2.2, M.hypot(M.max(lx0 - x, 0, x - lx1), M.max(lz0 - z, 0, z - lz1))); // 1 on the moonlit patch, fading over 2.2 m
  const near = (x, z) => [0, 1, 2, 3, 4, 5].some((i) => dens(x + C(i * 1.05) * 0.8, fy + 0.5, z + S(i * 1.05) * 0.8) > 0);
  const put = (k, x, z, s, tint) => {
    if (out[k].length >= tg[k] || x < X0 + 0.15 || x > X1 - 0.15 || z < Z0 + 0.15 || z > Z1 - 0.15 || inDoor(o, x, z)) return 0;
    const g = ground(x, z);
    if (!(g === g) || dens(x, g + 0.2 + 0.4 * s, z) > 0) return 0;
    out[k].push([x, g - 0.01, z, r(), s, s, k + M.min(M.max(tint, 0), 1) * 0.999, 0, ...quat(U(0, 6.3))]);
    return 1;
  };
  const at = (x, z, d) => { const a = U(0, 6.28), q = M.sqrt(r()) * d; return [x + C(a) * q, z + S(a) * q]; };
  const pt = () => { const q = r(); if (q < 0.45) return at(lc[0], lc[1], M.hypot(lx1 - lx0, lz1 - lz0) / 2 + 1.8); if (q < 0.55 && end) return at((X0 + X1) / 2, (Z0 + Z1) / 2, 5.4); return [U(X0, X1), U(Z0, Z1)]; };
  for (let i = 0, n = 0; i < 2600 && n < 3; i++) {
    if (i % 40 == 39) yield;
    const [x, z] = pt(), l = lw(x, z), wl = near(x, z), t = r();
    if (r() > 0.05 + 0.95 * M.max(l, wl * 0.6, 0.12 * dn)) continue; // thick on and around the patch, along wall bases, thin elsewhere
    for (let j = U(7, 16) * (0.5 + l); j-- > 0;) put(0, ...at(x, z, 1.4), U(0.7, 1.5) * (0.6 + 0.4 * l + 0.4 * wl), t + (r() - 0.5) * 0.25);
    for (let j = (l > 0.2 || wl ? U(2, 5) : r() < 0.3 ? 1 : 0) * w[1] ** 0.5; j-- > 0;) put(1, ...at(x, z, 1.2), U(0.8, 1.6) * (0.6 + 0.4 * l), t + (r() - 0.5) * 0.25);
    if (l > 0.3 && r() < 0.8) { const f = r(), [fx, fz] = at(x, z, 0.8); for (let j = U(3, 8); j-- > 0;) put(2, ...at(fx, fz, 0.7), U(0.9, 1.4), f + r() * 0.12); }
    n = out.reduce((a, c, k) => a + (k < 3 && c.length >= tg[k]), 0);
  }
  // hanging growth: vines from the ceiling underside around the roof-opening rim (the well, projected onto the ceiling) and along walls
  const ceil = (x, z) => {
    for (let y = fy + 1.9, a = 0; y < 6; y += 0.2) {
      if (dens(x, y, z) <= 0) a = 1;
      else if (a) { let lo = y - 0.2, hi = y; for (let i = 0; i < 5; i++) { const m = (lo + hi) / 2; dens(x, m, z) > 0 ? (hi = m) : (lo = m); } return hi; }
    }
    return NaN;
  };
  const tc = (o.ch - o.lit[1]) / (o.open[1] - o.lit[1]), cc = [o.lit[0] + (o.open[0] - o.lit[0]) * tc, o.lit[2] + (o.open[2] - o.lit[2]) * tc], sites = [];
  for (let i = 0; i < 320 && out[3].length + sites.length < tg[3]; i++) {
    if (i % 60 == 59) yield;
    const rim = r() < 0.7, [x, z] = rim ? at(cc[0], cc[1], 2.2) : [U(X0, X1), U(Z0, Z1)], y = ceil(x, z);
    if (!(y === y) || y > 4.2 || x < X0 + 0.15 || x > X1 - 0.15 || z < Z0 + 0.15 || z > Z1 - 0.15 || inDoor(o, x, z, 0.3) || sites.some((q) => M.hypot(q[0] - x, q[1] - z) < 0.7) || ![0, 1, 2, 3, 4, 5].some((j) => !(ceil(x + C(j * 1.05) * 0.9, z + S(j * 1.05) * 0.9) < 4.2) || (!rim && dens(x + C(j * 1.05) * 0.5, fy + 0.5, z + S(j * 1.05) * 0.5) > 0))) continue; // rim: a neighbour with no ceiling (the well; the grid's top reads as rock above y 5.1, so >= 4.2 counts as open); else: next to a wall
    let e = y - 0.3;
    while (e > fy - 0.1 && dens(x, e, z) <= 0) e -= 0.2;
    const L = M.min(U(1.3, 3.4), y - e - 0.3);
    if (L >= 0.7) { sites.push([x, z]); out[3].push([x, y + 0.1, z, r(), U(0.8, 1.3), L, 3 + r() * 0.999, 0, ...quat(U(0, 6.3))]); }
  }
  // glowing fungi: a few dead ends only, in the dark, in tight clusters on the floor and at wall bases (never near a door or on the patch)
  const fg = [], gr = (x, y, z) => norm([dens(x - 0.1, y, z) - dens(x + 0.1, y, z), dens(x, y - 0.1, z) - dens(x, y + 0.1, z), dens(x, y, z - 0.1) - dens(x, y, z + 0.1)]);
  const hit = (p, mx) => { // first rock straight down from air point p, bisected
    if (dens(...p) > 0) return 0;
    for (let t = 0.06; t < mx; t += 0.06) if (dens(p[0], p[1] - t, p[2]) > 0) { let lo = t - 0.06, hi = t; for (let i = 0; i < 6; i++) { const m = (lo + hi) / 2; dens(p[0], p[1] - m, p[2]) > 0 ? (hi = m) : (lo = m); } const q = [p[0], p[1] - hi, p[2]]; return [q, gr(...q)]; }
    return 0;
  };
  if (dead && (w[4] || (o.growth.seed >>> 7) % 3 == 0) || end) for (let i = 0, k = 0, want = end ? 3 : 2 + (o.growth.seed >>> 7) % 3; i < 120 && k < want; i++) {
    if (i % 30 == 29) yield;
    const x = U(X0 + 0.5, X1 - 0.5), z = U(Z0 + 0.5, Z1 - 0.5), h = lw(x, z) < 0.1 && !inDoor(o, x, z, 2) && ground(x, z) === ground(x, z) && hit([x, fy + 1.4, z], 3);
    if (!h || h[1][1] < 0.6 || fg.some((f) => M.hypot(f[0] - x, f[2] - z) < 2.4) || (!end && !near(x, z))) continue;
    const [c0, n0] = h, N = U(6, 16) | 0, tt = norm(cross(n0, [0.3, 1, 0.2])), t2 = cross(n0, tt), sp = k & 1, hs = r(), cl = [];
    for (let j = 0; j < N; j++) {
      const a = U(0, 6.28), d = M.sqrt(r()) * (0.1 + 0.035 * N), q = hit(add(add(c0, scale(n0, 0.35)), add(scale(tt, C(a) * d), scale(t2, S(a) * d))), 0.7);
      if (!q || q[1][1] < 0.6 || q[0][0] < X0 + 0.1 || q[0][0] > X1 - 0.1 || q[0][2] < Z0 + 0.1 || q[0][2] > Z1 - 0.1 || out[4].length + cl.length >= tg[4] || inDoor(o, q[0][0], q[0][2], 1)) continue;
      const s = j ? U(0.8, 2) : U(1.7, 2.6), nn = norm([q[1][0], q[1][1] + 0.25, q[1][2]]), wq = 1 + nn[1], l = M.hypot(nn[2], nn[0], wq);
      cl.push([...add(q[0], scale(q[1], -0.01)), hs, s, s * U(0.8, 1.3), 4 + M.min(M.max(sp * 0.6 + 0.12 + (r() - 0.5) * 0.2, 0), 1) * 0.999, 0, nn[2] / l, 0, -nn[0] / l, wq / l]);
    }
    if (cl.length < 3) continue;
    cl.forEach((q) => out[4].push(q)); fg.push([...c0, ...n0, sp, FUNGI.glow * cl.length / 12]); k++;
  }
  const draws = [], inst = [];
  out.forEach((a, k) => { draws.push([V[k]?.[0] ?? 0, V[k]?.[1] ?? 0, a.length, inst.length / 12]); a.forEach((q) => inst.push(...q)); });
  return { inst: new F32(inst), draws, fg };
}
// Shared plant geometry for every room: [{ geo: F32, v: [[vertexCount, firstVertex] x 5] }].
export const plantGeo = () => { const g = plantMeshes(rng(11), 0), geo = new F32(g.reduce((a, q) => a + q.length, 0)), v = []; let o = 0; g.forEach((q) => { geo.set(q, o); v.push([q.length / 8, o / 8]); o += q.length; }); return { geo, v }; };
