// Pure, deterministic rubble: block shapes (convex, flat faces, chipped corners), the CPU density sampler and the per-room rubble builder (rubbleG).
import { rng, norm, dot, sub } from './util.js';
import { mabs, mfloor, mhypot, mmin, mround, mcos, msin, F32 } from './quality.js';
import { DX, DZ, LH } from './gen.js';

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

// Density sampler over the CPU field grid (D from the density grid): trilinear (nearest in x/z left floors up to 14 cm off the true surface at fillets and steps: pieces hovered or sank); outside the grid = rock. > 0 is rock, like evalDensityCPU.
export const gridDens = (D, [nx, ny, nz], o, v) => (x, y, z) => {
  const u = (x - o[0]) / v, w = (z - o[2]) / v, f = (y - o[1]) / v, i = mfloor(u), k = mfloor(w), j = mfloor(f);
  if (i < 0 || k < 0 || j < 0 || i >= nx - 1 || k >= nz - 1 || j >= ny - 1) return 1;
  const a = u - i, c = w - k, e = f - j, T = (j) => { const n = i + nx * (j + ny * k), p = D[n] + (D[n + 1] - D[n]) * a, q = D[n + nx * ny] + (D[n + 1 + nx * ny] - D[n + nx * ny]) * a; return p + (q - p) * c; }, p = T(j);
  return p + (T(j + 1) - p) * e;
};
// v1's sampler (97kb-giant decor.js gridDens): nearest in x/z, linear in y. Only the great hall's growth decisions read it, so its accept/reject tests and draws land where v1's do (the trilinear sampler above shifts a floor by a few cm and the stream drifts).
export const gridDensN = (D, [nx, ny, nz], o, v) => (x, y, z) => {
  const i = mround((x - o[0]) / v), k = mround((z - o[2]) / v), f = (y - o[1]) / v, j = mfloor(f);
  if (i < 0 || k < 0 || j < 0 || i >= nx || k >= nz || j >= ny - 1) return 1;
  const a = D[i + nx * (j + ny * k)];
  return a + (D[i + nx * (j + 1 + ny * k)] - a) * (f - j);
};
// Floor height under (x,z): scan down from y 3.6 to the first rock, bisected (stays on the rock side); NaN where rock already fills y 3.6.
export const floorY = (dens, x, z, y = 3.6, b) => {
  if (dens(x, y, z) > 0) return NaN;
  for (const lo = b ?? (y > 0 ? -1 : y - 4.6); y > lo && dens(x, y, z) <= 0;) y -= 0.2; // lower bound: y -1 for a start above the ground plane (as ever), 4.6 m below the start for a lower room (floor at -8); b: an explicit lower bound (the stair hall: its aisle floor is LH, 8 m under its info fy 0)
  for (let i = 0, d = 0.1; i < 4; i++, d /= 2) y += dens(x, y + d, z) > 0 ? d : 0;
  return y;
};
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
export const HPOSE = [[-19, -3, 0.1], [-9.5, 1, 0.75], [-3, -3.6, 0.42], [-21, 9.6, -0.07], [21.5, -4.2, Math.PI - 0.22]]; // v1's five camera poses (x, z, yaw) in the great hall's local frame: the hall is dressed around them
// v1's sector rows (quality.js SECTORS) for the three parts, hall-local: c / d / ds = decor centre / reject / scree half extents, f / fs = flora reject / scatter, P = camera poses [x, z, yaw] (clearings), B = rubble cone centre (3rd ZONE record), H = hall (megaliths, fungi), s = share of the plant cap, z = piece scale, w = wild (lit tiers planted), l = lift (v1 K.lift), y = floor scan start, e = seed (flora; decor = e - 4), fy = decor scan start less 1.7
export const PK = [{ c: [0, 0], d: [22.5, 11.3], ds: [22, 11], f: [22.3, 10.8], fs: [22, 10.5], P: HPOSE, B: [-5.5, -0.4], H: 1, s: 1, z: 1, y: 3.6, e: 11, fy: 1.9 },
  { c: [45, 0], d: [18, 8], ds: [17, 7.5], f: [19, 8], fs: [18.5, 7.5], P: [[31.6, -1.1, 0.5]], B: [16.1017, 0.1022], H: 0, s: 0.1, z: 0.55, y: 3.2, e: 14, fy: 1.5 },
  { c: [108, 0], d: [44, 34], ds: [40, 31], f: [43, 33], fs: [42, 32], P: [[69.3, -6.3, 0.15], [100, -2, 0.115], [66.4, 5.7, 0.06]], B: [151, 4.5], H: 0, s: 0.3, z: 0.42, w: 1, y: 16.5, e: 13, fy: 14.8 }];
export const RCAP = 56; // rubble pieces per room at quality 1 (twice that in the END court)
// Generator (yield = slice boundary: one per placement attempt, each attempt is bounded work, the exact seating is the costly part). Rubble rests on the room's floor (dens > 0 is rock): a fan under the light well and the moonlit patch, small heaps at the descriptor's rubble anchors, scree along the wall bases, a fallen drum or broken column. Low (<~0.55 m), not collidable, kept off the door corridors and the door-to-door lanes.
// Returns { inst: F32 (12 f32 each: pos, hash | scale, floorY | quat), draws: [[vertexCount, firstVertex, instanceCount, firstInstance] x 6] }.
export function* rubbleG(o, dens, G, qf = 1, ex = dens) { // ex: the exact density (the CPU twin) that seats pieces; dens (the coarse grid) places them
  const [X0, Z0, X1, Z1] = o.cell, fy = o.fy, end = !!o.sigil.ring, r = rng(o.hall ? o.growth.seed : o.growth.seed ^ 0x9e3779b9), U = (a, b) => a + (b - a) * r(), cap = mround(RCAP * (0.5 + 0.5 * qf)) * (end ? 2 : 1), out = G.sh.map(() => []), [lx0, lz0, lx1, lz1] = o.litBox;
  const tc = (o.ch - o.lit[1]) / (o.open[1] - o.lit[1]), cc = [o.lit[0] + (o.open[0] - o.lit[0]) * tc, o.lit[2] + (o.open[2] - o.lit[2]) * tc], lc = [(lx0 + lx1) / 2, (lz0 + lz1) / 2];
  const ep = o.doors.map((d) => [d.p[0] - DX[d.side], d.p[2] - DZ[d.side]]), ctr = o.spawn ? [o.spawn.pos[0], o.spawn.pos[2]] : [(X0 + X1) / 2, (Z0 + Z1) / 2], seg = ep.length > 1 ? ep.flatMap((a, i) => ep.slice(i + 1).map((b) => [a, b])) : ep.map((a) => [a, ctr]);
  const lane = (x, z, m) => seg.some(([a, b]) => { const dx = b[0] - a[0], dz = b[1] - a[1], t = mmin(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); return mhypot(x - a[0] - dx * t, z - a[1] - dz * t) < 0.7 + m; });
  const sb = o.arch == 'stair' ? LH - 1 : undefined; // the stair hall keeps info fy 0 over its flights: its scans reach the real floor (tread, landing, the aisle at LH), every other room keeps the default bound
  const n = () => out.reduce((a, c) => a + c.length, 0), sh = G.sh;
  const add = (x, z, s, k = r() * 5 | 0, t = 0.15, h = U(0, 3.14)) => {
    if (n() >= cap || (end && (mhypot(x - lc[0], z - lc[1]) < 3.05 || (x > ctr[0] + 3 && Math.abs(z - ctr[1]) < 3))) || x < X0 + 0.3 + s * 0.5 || x > X1 - 0.3 - s * 0.5 || z < Z0 + 0.3 + s * 0.5 || z > Z1 - 0.3 - s * 0.5 || inDoor(o, x, z, sb ? 1.1 : 0.6) || lane(x, z, s * 0.5)) return 0;
    const g = floorY(dens, x, z, fy + 1.7, sb);
    if (!(g === g) || dens(x, g + s * 0.6 + 0.12, z) > 0) return 0;
    const sc = k == 5 ? [U(0.9, 1.5), s, s] : [s * U(0.8, 1.3), s * U(0.55, 1), s * U(0.7, 1.2)], a = norm([U(-t, t), 1, U(-t, t)]), q = [...a.map((c) => c * msin(h)), mcos(h)], [x1, y1, z1, w1] = q, row = [2 * (x1 * y1 + w1 * z1), 1 - 2 * (x1 * x1 + z1 * z1), 2 * (y1 * z1 - w1 * x1)];
    const R0 = [1 - 2 * (y1 * y1 + z1 * z1), 2 * (x1 * y1 - w1 * z1), 2 * (x1 * z1 + w1 * y1)], R2 = [2 * (x1 * z1 - w1 * y1), 2 * (y1 * z1 + w1 * x1), 1 - 2 * (x1 * x1 + y1 * y1)], W = [];
    let low = 9, hi = -9;
    for (let i = 0; i < sh[k].length; i += 4) { const v = [0, 1, 2].map((c) => sh[k][i + c] * sc[c]), wy = dot(row, v); W.push([wy, x + dot(R0, v), z + dot(R2, v)]); low = mmin(low, wy); hi = Math.max(hi, wy); }
    if (k == 5) for (const u of [-0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75]) { const v = [u * sc[0], -sc[1], 0]; W.push([dot(row, v), x + dot(R0, v), z + dot(R2, v)]); } // a drum rests on its whole bottom edge: sample it between the end corners too
    const fs = [];
    let y0 = -9, fl = 0; // seat the piece on the floor under ITS OWN bottom corners (not the one under its centre: on a ledge, a step or a wall-base fillet that left corners hovering): the highest of (floor - corner height) lets no bottom corner sink, and a lowest corner left > 2 cm above its floor (rocking on a ledge) refuses the spot; corners inside a wall are ignored
    const seen = new Set(); // every corner appears in several facet triangles: seat each distinct low point once
    for (const [wy, wx, wz] of W) if (wy < low + 0.12 && !seen.has(wy + ',' + wx + ',' + wz) && seen.add(wy + ',' + wx + ',' + wz)) { const f = floorY(ex, wx, wz, g + 0.5, sb); if (f === f) { wy < low + 0.01 && fs.push([wy, f]); if (f - wy > y0) y0 = f - wy; if (wy == low) fl = f; } }
    if (y0 == -9) y0 = g - low; else if (fl && y0 + low - fl > 0.02) return 0;
    if (k == 5 && fs.some(([wy, f]) => y0 + wy - f > 0.07)) return 0; // a log over a dip or a step hovered at one end: refuse the spot
    const yp = y0 - Math.max(0.03, mmin(r() < 0.2 ? sc[1] * 0.3 : s * U(0, 0.1), 0.2 * (hi - low)));
    out[k].push([x, yp, z, r(), ...sc, g, ...q]);
    return 1;
  };
  const at = (c, d) => { const a = U(0, 6.28), q = Math.sqrt(r()) * d; return [c[0] + mcos(a) * q, c[1] + msin(a) * q]; }, sz = (big) => big ? 0.15 + 0.4 * r() ** 1.5 : 0.1 + 0.25 * r() ** 2.2;
  const K = PK[o.pt | 0]; // the part's v1 sector parameters
  if (o.hall) { // the great hall (v1 makeDecor): a collapse cone of many small and few large pieces around the third ZONE record, fallen megaliths (each with a leaner now and then), scree where rock meets the floor
    SPEC.forEach((s) => shapeGeo(r, s)); // v1 draws its five shapes from this stream (seed 7) first: the placements below continue it
    const ha = (x, z, s, t = s > 1 ? 0.3 : 0.15) => { // v1 makeDecor add: hall-local, rejects only the box, the nave lane and the poses, then draws kind, scale, yaw, tilt axis, seating
      if (mabs(x - K.c[0]) > K.d[0] || mabs(z - K.c[1]) > K.d[1] || (s > 0.3 && mabs(z) < 1.1 && x < 18.5) || K.P.some(([a, b]) => mhypot(x - a, z - b) < 2.5 + s)) return 0;
      const g = floorY(dens, x, z, fy + 1.7);
      if (!(g === g)) return 0;
      const k = r() * 5 | 0, sc = [s * U(0.8, 1.3), s * U(0.55, 1), s * U(0.7, 1.2)], h = U(0, 3.14), a = norm([U(-t, t), 1, U(-t, t)]), q = [...a.map((c) => c * msin(h)), mcos(h)], [x1, y1, z1, w1] = q, row = [2 * (x1 * y1 + w1 * z1), 1 - 2 * (x1 * x1 + z1 * z1), 2 * (y1 * z1 - w1 * x1)];
      let low = 9;
      for (let i = 0; i < sh[k].length; i += 4) low = mmin(low, dot(row, [0, 1, 2].map((c) => sh[k][i + c] * sc[c])));
      out[k].push([x, g - low - (r() < 0.2 ? sc[1] * 0.3 : s * U(0, 0.1)), z, r(), ...sc, g, ...q]);
      return 1;
    };
    const ring = (a, b) => { const t = U(0, 6.28), d = U(a, b); return [K.B[0] + mcos(t) * d, K.B[1] + msin(t) * d * 0.8]; };
    for (let i = 0, m = K.H ? 160 : 28; i < 900 && m > 0; i++) { yield; m -= ha(...ring(0, K.H ? 4.6 : 2.4), 0.15 + 1.5 * r() ** 3); }
    for (let i = 0, m = 9 * K.H;i < 900 && m > 0; i++) { yield; const s = U(1.1, 2.6), c = r() < 0.45 ? ring(2.5, 5) : [U(-17, 17), (r() < 0.5 ? -1 : 1) * (r() < 0.6 ? U(2, 4.8) : U(7.5, 10.5))]; ha(...c, s) && (m--, r() < 0.5 && ha(c[0] + s * 0.65, c[1] + s * 0.4, s * 0.7, 0.5)); }
    for (let i = 0, m = K.H ? 200 : 36; i < 900 && m > 0; i++) { yield; const x = K.c[0] + U(-K.ds[0], K.ds[0]), z = K.c[1] + U(-K.ds[1], K.ds[1]), s = 0.15 + 0.75 * r() ** 2; m -= (r() < 0.25 || [0, 1, 2, 3, 4].some((j) => dens(x + mcos(j * 1.26) * 0.8, 0.5, z + msin(j * 1.26) * 0.8) > 0)) && ha(x, z, s); }
  } else {
  for (let i = 0, m = mround(U(7, 12)); i < 90 && m > 0; i++) { yield; m -= add(...at(r() < 0.6 ? cc : lc, U(0.8, 1.9)), sz(r() < 0.25)); } // the debris fan under the well and its patch
  if (end) for (let i = 0; i < 8; i++) for (let j = 0, m = 1 + (r() < 0.6); j < 6 && m > 0; j++, yield) m -= add(...at([lc[0] + 3.9 * mcos(i * 0.7854), lc[1] + 3.9 * msin(i * 0.7854)], 0.4), sz(0) * 0.8); // low scree at the stone bases
  if (!end) for (const d of o.doors) for (let i = 0, m = 2; i < 24 && m > 0; i++, yield) m -= add(...at([d.p[0] - DX[d.side] * 3, d.p[2] - DZ[d.side] * 3], 2.4), sz(0)); // rubble beside each doorway's near field
  for (const [x, , z, rr] of o.rubble) for (let i = 0, m = mround(U(3, 6)); i < 20 && m > 0; i++, yield) m -= add(...at([x, z], rr + 0.9), sz(0)); // heaps at the anchors
  for (let i = 0, m = mround(U(6, 12)) * (end ? 2 : 1); i < 160 && m > 0; i++) { // scree along the wall bases
    yield;
    const x = U(X0, X1), z = U(Z0, Z1);
    if ([0, 1, 2, 3, 4, 5].some((j) => dens(x + mcos(j * 1.05) * 0.7, fy + 0.4, z + msin(j * 1.05) * 0.7) > 0)) m -= add(x, z, sz(0) * 0.8);
  }
  for (let i = 0, m = 1 + end * 2 + (r() < 0.4); i < 50 && m > 0; i++) { // fallen drums; now and then a broken column (two drums end to end)
    yield;
    const x = U(X0 + 1, X1 - 1), z = U(Z0 + 1, Z1 - 1), s = U(0.28, 0.36), h = U(0, 3.14);
    if ([0, 1, 2, 3].some((j) => dens(x + mcos(j * 1.57) * 0.9, fy + 0.4, z + msin(j * 1.57) * 0.9) > 0) || !add(x, z, s, 5, 0, h)) continue;
    m--;
    const L = out[5].at(-1)[4], d = [mcos(2 * h), -msin(2 * h)];
    r() < 0.5 && add(x + d[0] * (L + 1.2) + d[1] * 0.15, z + d[1] * (L + 1.2) - d[0] * 0.15, s * 0.9, 5, 0, h + U(-0.2, 0.2));
  }
  }
  for (let i = 4; !n() && i--;) add(X0 + 1 + i % 2 * 6, Z0 + 1 + (i >> 1) * 6, sz(0)); // a cross (door lanes over its whole floor) still gets a piece in a corner
  const draws = [], inst = [];
  out.forEach((a, k) => { draws.push([G.v[k][0], G.v[k][1], a.length, inst.length / 12]); a.forEach((q) => inst.push(...q)); });
  return { inst: new F32(inst), draws };
}
