// Pure, deterministic rubble for the test hall: block shapes (convex, flat faces, chipped corners) + instances resting on the field's own floor.
import { rng, norm, dot, sub } from './util.js';
import { SECTORS, mabs, mfloor, mhypot, mmin, mround, mcos, msin, F32 } from './quality.js';

const SPEC = [[0.5, 0.42, 0.5], [0.55, 0.17, 0.45], [0.55, 0.28, 0.22], [0.35, 0.3, 0.7], [0.62, 0.34, 0.36]]; // block, slab, shard, long chunk, wedge: half extents
const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// Faceted chunk: jittered box corners, every face split into 4 triangles around a pushed/pulled centre = flat chipped facets with crisp edges. 4 f32 per vertex (xyz, pad); winding fixed outward.
export function shapeGeo(r, h) {
  const C = [...Array(8)].map((_, i) => [0, 1, 2].map((a) => ((i >> a) & 1 ? 1 : -1) * h[a] * (0.3 + 0.85 * r()))), v = [];
  for (let a = 0; a < 3; a++) for (let s = 0; s < 2; s++) {
    const q = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => ((i >> a) & 1) === s), f = [q[0], q[1], q[3], q[2]].map((i) => C[i]), k = (0.55 + 0.9 * r()) / 2;
    const m = f[0].map((c, e) => (c + f[2][e]) * k); // centre = diagonal midpoint, pushed/pulled
    for (let i = 0; i < 4; i++) {
      let [p, q2, w] = [f[i], f[(i + 1) % 4], m];
      if (dot(cr(sub(q2, p), sub(w, p)), p) < 0) [p, q2] = [q2, p];
      v.push(...p, 0, ...q2, 0, ...w, 0);
    }
  }
  return new F32(v);
}

// Density sampler over the CPU field grid (D from computeField): nearest in x/z, linear in y (the floor height is what matters); outside the grid = rock. > 0 is rock, like evalDensityCPU.
export const gridDens = (D, [nx, ny, nz], o, v) => (x, y, z) => {
  const i = mround((x - o[0]) / v), k = mround((z - o[2]) / v), f = (y - o[1]) / v, j = mfloor(f);
  if (i < 0 || k < 0 || j < 0 || i >= nx || k >= nz || j >= ny - 1) return 1;
  const a = D[i + nx * (j + ny * k)];
  return a + (D[i + nx * (j + 1 + ny * k)] - a) * (f - j);
};
// Floor height under (x,z): scan down from y 3.6 to the first rock, bisected (stays on the rock side); NaN where rock already fills y 3.6.
export const floorY = (dens, x, z, y = 3.6) => {
  if (dens(x, y, z) > 0) return NaN;
  while (y > -1 && dens(x, y, z) <= 0) y -= 0.2;
  for (let i = 0, d = 0.1; i < 4; i++, d /= 2) y += dens(x, y + d, z) > 0 ? d : 0;
  return y;
};
// Returns { geo, inst, draws:[[vertexCount, firstVertex, instanceCount, firstInstance]] }. inst = 12 f32 each: pos, hash | scale, floorY | quat.
export function makeDecor(P, count, dens, seed = 7, S = SECTORS[0]) { // S: the sector whose box, poses and scree extents bound the scatter; its m scales every piece (default 1), y[0] is the floor scan start
  let z0 = 0;
  while (P[z0 * 12] !== 5) z0++; // third ZONE record = rubble cone centre (a sector with fewer: its last one)
  const { c: [Cx, Cz], d: [Dx, Dz], ds: [Sx, Sz], poses: PS, h: H, m: M = 1, y: [Y] = [3.6] } = S, r = rng(seed), U = (a, b) => a + (b - a) * r(), B = P.subarray((count - z0 > 2 ? z0 + 2 : count - 1) * 12 + 4);
  const sh = SPEC.map((s) => shapeGeo(r, s)), out = sh.map(() => []);
  const ground = (x, z) => floorY(dens, x, z, Y);
  const add = (x, z, s, o = {}) => {
    s *= M;
    if (mabs(x - Cx) > Dx || mabs(z - Cz) > Dz || (s > 0.3 && mabs(z) < 1.1 && x < 18.5) || PS.some((p) => mhypot(x - p.position[0], z - p.position[2]) < 2.5 + s)) return 0; // pose clearings; nave lane = pebbles only
    const g = ground(x, z);
    if (!(g === g)) return 0;
    const k = r() * SPEC.length | 0, sc = [s * U(0.8, 1.3), s * U(0.55, 1), s * U(0.7, 1.2)], t = o.t ?? (s > 1 ? 0.3 : 0.15), h = U(0, 3.14), a = norm([U(-t, t), 1, U(-t, t)]);
    const q = [...a.map((c) => c * msin(h)), mcos(h)]; // yaw about a slightly tilted axis
    const [x1, y1, z1, w1] = q, row = [2 * (x1 * y1 + w1 * z1), 1 - 2 * (x1 * x1 + z1 * z1), 2 * (y1 * z1 - w1 * x1)]; // y row of the rotation matrix
    let low = 9;
    for (let i = 0; i < sh[k].length; i += 4) low = mmin(low, dot(row, [0, 1, 2].map((c) => sh[k][i + c] * sc[c])));
    out[k].push([x, g - low - (r() < 0.2 ? sc[1] * 0.3 : s * U(0, 0.1)), z, r(), ...sc, g, ...q]);
    return 1;
  };
  const ring = (d0, d1) => { const a = U(0, 6.28), d = U(d0, d1); return [B[0] + mcos(a) * d, B[2] + msin(a) * d * 0.8]; };
  const tries = (n, f) => { for (let i = 0; n && i < 900; i++) n -= f(); };
  tries(H ? 160 : 28, () => add(...ring(0, H ? 4.6 : 2.4), 0.15 + 1.5 * r() ** 3)); // collapse cone: many small, few large (the entry corridor: a short one)
  H && tries(9, () => { // fallen megaliths (about half in the cone, the rest beside the nave lane and in the aisles), every other one with a leaner
    const s = U(1.1, 2.6), c = r() < 0.45 ? ring(2.5, 5) : [U(-17, 17), (r() < 0.5 ? -1 : 1) * (r() < 0.6 ? U(2, 4.8) : U(7.5, 10.5))];
    return add(...c, s) && (r() < 0.5 && add(c[0] + s * 0.65, c[1] + s * 0.4, s * 0.7, { t: 0.5 }), 1);
  });
  tries(H ? 200 : 36, () => { // scree where rock meets the floor, plus a few strays
    const x = Cx + U(-Sx, Sx), z = Cz + U(-Sz, Sz), s = 0.15 + 0.75 * r() ** 2;
    return (r() < 0.25 || [0, 1, 2, 3, 4].some((i) => dens(x + mcos(i * 1.26) * 0.8, 0.5, z + msin(i * 1.26) * 0.8) > 0)) && add(x, z, s);
  });
  const geo = new F32(sh.reduce((a, g) => a + g.length, 0)), draws = [], inst = [];
  let v = 0;
  sh.forEach((g, k) => { geo.set(g, v); draws.push([g.length / 4, v / 4, out[k].length, inst.length / 12]); v += g.length; out[k].forEach((o) => inst.push(...o)); });
  return { geo, inst: new F32(inst), draws };
}
