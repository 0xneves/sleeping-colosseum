// Pure, deterministic rubble for the test hall: block shapes (convex, flat faces, chipped corners) + instances resting on the field's own floor.
import { rng, norm, dot, sub } from './util.js';
import { SECTORS, mabs, mfloor, mhypot, mmin, mround, mcos, msin, F32 } from './quality.js';
import { DX, DZ } from './gen.js';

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

// Door corridor in the room: from 0.5 m outside the door edge to 2.4 m inside, the door's width (+ m each side).
export const inDoor = (o, x, z, m = 0) => o.doors.some((d) => { const nx = -DX[d.side], nz = -DZ[d.side], u = (x - d.p[0]) * nx + (z - d.p[2]) * nz, v = (x - d.p[0]) * nz - (z - d.p[2]) * nx; return u > -0.5 && u < 2.4 + m && mabs(v) < d.w / 2 + 0.1 + m; });
// ---- Per-room rubble (streamed rooms). Shared geometry for every room: the five chipped shapes + an 8-sided drum (axis along local x, unit half-length and radius). { geo: F32 (4 f32 per vertex), v: [[vertexCount, firstVertex] x 6], sh: the raw shapes }
const drumGeo = () => {
  const v = [], P = (a, x) => [x, mcos(a * 0.7854), msin(a * 0.7854)];
  for (let i = 0; i < 8; i++) {
    const [A, B, C, D] = [P(i, -1), P(i + 1, -1), P(i, 1), P(i + 1, 1)];
    v.push(...A, 0, ...B, 0, ...C, 0, ...B, 0, ...D, 0, ...C, 0, 1, 0, 0, 0, ...C, 0, ...D, 0, -1, 0, 0, 0, ...B, 0, ...A, 0);
  }
  return new F32(v);
};
export const decorGeo = () => {
  const r = rng(7), sh = [...SPEC.map((s) => shapeGeo(r, s)), drumGeo()], geo = new F32(sh.reduce((a, g) => a + g.length, 0)), v = [];
  let o = 0;
  sh.forEach((g) => { geo.set(g, o); v.push([g.length / 4, o / 4]); o += g.length; });
  return { geo, v, sh };
};
export const RCAP = 56; // rubble pieces per room at quality 1 (twice that in the END court)
// Generator (yield = slice boundary). Rubble rests on the room's floor (dens > 0 is rock): a fan under the light well and the moonlit patch, small heaps at the descriptor's rubble anchors, scree along the wall bases, a fallen drum or broken column. Low (<~0.55 m), not collidable, kept off the door corridors and the door-to-door lanes.
// Returns { inst: F32 (12 f32 each: pos, hash | scale, floorY | quat), draws: [[vertexCount, firstVertex, instanceCount, firstInstance] x 6] }.
export function* rubbleG(o, dens, G, qf = 1) {
  const [X0, Z0, X1, Z1] = o.cell, fy = o.fy, end = !!o.sigil.ring, r = rng(o.growth.seed ^ 0x9e3779b9), U = (a, b) => a + (b - a) * r(), cap = mround(RCAP * (0.5 + 0.5 * qf)) * (end ? 2 : 1), out = G.sh.map(() => []), [lx0, lz0, lx1, lz1] = o.litBox;
  const tc = (o.ch - o.lit[1]) / (o.open[1] - o.lit[1]), cc = [o.lit[0] + (o.open[0] - o.lit[0]) * tc, o.lit[2] + (o.open[2] - o.lit[2]) * tc], lc = [(lx0 + lx1) / 2, (lz0 + lz1) / 2];
  const ep = o.doors.map((d) => [d.p[0] - DX[d.side], d.p[2] - DZ[d.side]]), ctr = [(X0 + X1) / 2, (Z0 + Z1) / 2], seg = ep.length > 1 ? ep.flatMap((a, i) => ep.slice(i + 1).map((b) => [a, b])) : ep.map((a) => [a, ctr]);
  const lane = (x, z, m) => seg.some(([a, b]) => { const dx = b[0] - a[0], dz = b[1] - a[1], t = mmin(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); return mhypot(x - a[0] - dx * t, z - a[1] - dz * t) < 0.7 + m; });
  const n = () => out.reduce((a, c) => a + c.length, 0), sh = G.sh;
  const add = (x, z, s, k = r() * 5 | 0, t = 0.15, h = U(0, 3.14)) => {
    if (n() >= cap || x < X0 + 0.3 + s * 0.5 || x > X1 - 0.3 - s * 0.5 || z < Z0 + 0.3 + s * 0.5 || z > Z1 - 0.3 - s * 0.5 || inDoor(o, x, z, 0.6) || lane(x, z, s * 0.5)) return 0;
    const g = floorY(dens, x, z, fy + 1.7);
    if (!(g === g) || dens(x, g + s * 0.6 + 0.12, z) > 0) return 0;
    const sc = k == 5 ? [U(0.9, 1.5), s, s] : [s * U(0.8, 1.3), s * U(0.55, 1), s * U(0.7, 1.2)], a = norm([U(-t, t), 1, U(-t, t)]), q = [...a.map((c) => c * msin(h)), mcos(h)], [x1, y1, z1, w1] = q, row = [2 * (x1 * y1 + w1 * z1), 1 - 2 * (x1 * x1 + z1 * z1), 2 * (y1 * z1 - w1 * x1)];
    let low = 9;
    for (let i = 0; i < sh[k].length; i += 4) low = mmin(low, dot(row, [0, 1, 2].map((c) => sh[k][i + c] * sc[c])));
    out[k].push([x, g - low - (r() < 0.2 ? sc[1] * 0.3 : s * U(0, 0.1)), z, r(), ...sc, g, ...q]);
    return 1;
  };
  const at = (c, d) => { const a = U(0, 6.28), q = Math.sqrt(r()) * d; return [c[0] + mcos(a) * q, c[1] + msin(a) * q]; }, sz = (big) => big ? 0.15 + 0.4 * r() ** 1.5 : 0.1 + 0.25 * r() ** 2.2;
  for (let i = 0, m = mround(U(7, 12)); i < 90 && m > 0; i++) { i % 15 == 14 && (yield); m -= add(...at(r() < 0.6 ? cc : lc, U(0.8, 1.9)), sz(r() < 0.25)); } // the debris fan under the well and its patch
  for (const [x, , z, rr] of o.rubble) for (let i = 0, m = mround(U(3, 6)); i < 20 && m > 0; i++) m -= add(...at([x, z], rr + 0.9), sz(0)); // heaps at the anchors
  for (let i = 0, m = mround(U(6, 12)) * (end ? 2 : 1); i < 160 && m > 0; i++) { // scree along the wall bases
    i % 40 == 39 && (yield);
    const x = U(X0, X1), z = U(Z0, Z1);
    if ([0, 1, 2, 3, 4, 5].some((j) => dens(x + mcos(j * 1.05) * 0.7, fy + 0.4, z + msin(j * 1.05) * 0.7) > 0)) m -= add(x, z, sz(0) * 0.8);
  }
  for (let i = 0, m = 1 + end * 2 + (r() < 0.4); i < 50 && m > 0; i++) { // fallen drums; now and then a broken column (two drums end to end)
    i % 10 == 9 && (yield);
    const x = U(X0 + 1, X1 - 1), z = U(Z0 + 1, Z1 - 1), s = U(0.28, 0.36), h = U(0, 3.14);
    if ([0, 1, 2, 3].some((j) => dens(x + mcos(j * 1.57) * 0.9, fy + 0.4, z + msin(j * 1.57) * 0.9) > 0) || !add(x, z, s, 5, 0.05, h)) continue;
    m--;
    const L = out[5].at(-1)[4], d = [mcos(2 * h), -msin(2 * h)];
    r() < 0.5 && add(x + d[0] * (L + 1.2) + d[1] * 0.15, z + d[1] * (L + 1.2) - d[0] * 0.15, s * 0.9, 5, 0.1, h + U(-0.2, 0.2));
  }
  const draws = [], inst = [];
  out.forEach((a, k) => { draws.push([G.v[k][0], G.v[k][1], a.length, inst.length / 12]); a.forEach((q) => inst.push(...q)); });
  return { inst: new F32(inst), draws };
}
