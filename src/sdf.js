// Collision field: a SEPARATE copy of the density grid (> 0 rock, ~metric: |grad| ~ 1 off the weathering zones); the renderer's array is never written.
import { lerp, add, scale, cross } from './util.js';
import { mabs, mceil, mfloor, mhypot, mmax, mmin, mround, F32 } from './quality.js';
// The field is a list of grids {D, n: dims, o: origin, V}, one per sector. A point is read from the first grid whose box contains it (ties go to the earlier grid: the lookup is deterministic), the nearest grid otherwise; outside all of them it is solid.
let GR = [], E;
export const sdfInit = (D, n, o, V, add) => { GR = [...add ? GR : [], { D, n, o, V }]; }; // replaces the list with this grid, or (add) appends it
const cl = (u, n) => mmin(mmax(u, 0), n - 1);
// Clearance in metres (> 0 free, < 0 inside rock), trilinear; outside the grid it is solid and falls with distance (E = that distance).
const at = ({ D, n: [nx, ny, nz], o: [ox, oy, oz], V }, x, y, z) => {
  const T = (n, f, g) => lerp(lerp(D[n], D[n + 1], f), lerp(D[n + nx], D[n + nx + 1], f), g),
    u = (x - ox) / V, w = (y - oy) / V, s = (z - oz) / V, a = cl(u, nx), b = cl(w, ny), c = cl(s, nz),
    i = mmin(a | 0, nx - 2), j = mmin(b | 0, ny - 2), k = mmin(c | 0, nz - 2), n = i + nx * (j + ny * k), m = n + nx * ny, f = a - i, g = b - j,
    d = -lerp(T(n, f, g), T(m, f, g), c - k);
  E = mhypot(u - a, w - b, s - c) * V;
  return E ? mmin(d, 0) - E : d;
};
export const sdf = (x, y, z) => {
  let r, b = 1e9;
  for (const g of GR) { const d = at(g, x, y, z); if (E < b && (b = E, r = d, !b)) break; }
  return r;
};
// Unit normal of the clearance (points into free space), central differences. Returns a shared array: read it before the next call.
const G = [0, 0, 0];
export const grad = (x, y, z, e = 0.12) => {
  const a = sdf(x + e, y, z) - sdf(x - e, y, z), b = sdf(x, y + e, z) - sdf(x, y - e, z), c = sdf(x, y, z + e) - sdf(x, y, z - e), l = 1 / (mhypot(a, b, c) || 1);
  return G[0] = a * l, G[1] = b * l, G[2] = c * l, G;
};
// Unit-quaternion rotation of v (the maths of the `qr` WGSL the instanced blocks are drawn with).
const qr = (q, v) => { const t = scale(cross(q, v), 2); return add(add(v, scale(t, q[3])), cross(q, t)); };
// Make a rounded box solid (union into D): centre c, half extents h (all 0 = sphere), rounding radius r, optional orientation quaternion q. Call after the mesh/light bakes read D.
export const stamp = (cx, cy, cz, hx, hy, hz, r, q) => GR.forEach(({ D, n: N, o, V }) => {
  const m = 0.6, c = [cx, cy, cz], h = [hx, hy, hz], lo = [], hi = [], b = q ? mhypot(...h) : 0;
  for (let a = 0; a < 3; a++) { const e = (q ? b : h[a]) + r + m; lo[a] = mmax(0, mfloor((c[a] - e - o[a]) / V)); hi[a] = mmin(N[a] - 1, mceil((c[a] + e - o[a]) / V)); }
  for (let k = lo[2]; k <= hi[2]; k++) for (let j = lo[1]; j <= hi[1]; j++) for (let i = lo[0]; i <= hi[0]; i++) {
    const d = [o[0] + i * V - cx, o[1] + j * V - cy, o[2] + k * V - cz], z = (q ? qr([-q[0], -q[1], -q[2], q[3]], d) : d).map((p, a) => mabs(p) - h[a]), n = i + N[0] * (j + N[1] * k);
    D[n] = mmax(D[n], r - mhypot(...z.map((v) => mmax(v, 0))) - mmin(mmax(...z), 0));
  }
});
// The layout's abutting carve boxes leave seams where D reads ~0.1 m of clearance in open air: a wall to a 0.3 m capsule. Re-solve the clearance of air cells by fast sweeping the eikonal equation from the true surface cells; only a value more than 0.15 m too small is raised.
const eik = (c, [nx, ny, nz], V) => {
  const m = nx * ny, N = c.length, u = new F32(N).fill(1e9), g = (o, a, n) => (o ? n - 2 - a : 1 + a);
  for (let n = m; n < N - m; n++) if (c[n] <= 0 && [1, nx, m].some((d) => c[n - d] > 0 || c[n + d] > 0)) u[n] = -c[n];
  for (let o = 0; o < 8; o++) for (let a = 0; a < nz - 2; a++) for (let b = 0; b < ny - 2; b++) for (let e = 0; e < nx - 2; e++) {
    const n = g(o & 1, e, nx) + nx * (g(o & 2, b, ny) + ny * g(o & 4, a, nz));
    if (c[n] > 0) continue;
    const p = mmin(u[n - 1], u[n + 1]), q = mmin(u[n - nx], u[n + nx]), w = mmin(u[n - m], u[n + m]), l = mmin(p, q, w), h = mmax(p, q, w), x = p + q + w - l - h;
    let r = l + V;
    if (r > x) { r = (l + x + Math.sqrt(mmax(2 * V * V - (l - x) ** 2, 0))) / 2; if (r > h) { const s = l + x + h; r = (s + Math.sqrt(mmax(s * s - 3 * (l * l + x * x + h * h - V * V), 0))) / 3; } }
    u[n] = mmin(u[n], r);
  }
  for (let n = 0; n < N; n++) if (c[n] <= 0 && u[n] < 1e8 && u[n] + c[n] > 0.15) c[n] = -u[n];
};
// Grids a and b (b the newer) share the samples where they overlap on the lattice (a coarse grid's samples are every r-th sample of a fine one; a sample of b that falls between a's is not shared). Each repair sweep skips its grid's outermost layer, so a shared sample takes the value of the grid it is interior to (a's when both are) and is written to both: the lookup then reads one field on either side of the seam.
const seam = (a, b) => {
  const [nx, ny, nz] = b.n, [mx, my, mz] = a.n, r = b.V / a.V, [p0, q0, s0] = [0, 1, 2].map((q) => (b.o[q] - a.o[q]) / a.V), w = (v) => mabs(v - mround(v)) < 1e-6;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const p = i * r + p0, q = j * r + q0, s = k * r + s0, n = i + nx * (j + ny * k);
    if (!(w(p) && w(q) && w(s))) continue;
    const u = mround(p), v = mround(q), t = mround(s), m = u + mx * (v + my * t);
    if (u >= 0 && v >= 0 && t >= 0 && u < mx && v < my && t < mz) a.D[m] = b.D[n] = u && v && t && u < mx - 1 && v < my - 1 && t < mz - 1 ? a.D[m] : b.D[n];
  }
};
// The sector s's walker field from the renderer's density grid d (left untouched): a copy with the seams repaired, plus the larger rubble blocks (dec = makeDecor result) as boxes oriented and sized from each piece's own mesh (its extent along its own axes). Scree, pebbles and plants stay walk-through; no block inside a s.clear box (doorway, dais approach, portal overlaps). add: append the grid to the list instead of replacing it; a block is stamped into every grid present at that moment.
export const collide = ({ dims, origin, vox, clear = [] }, d, dec, add) => {
  const c = new F32(d);
  eik(c, dims, vox);
  sdfInit(c, dims, origin, vox, add);
  add && GR.slice(0, -1).forEach((g) => seam(g, GR.at(-1)));
  dec.draws.forEach(([vc, f, n, i0]) => {
    const g = dec.geo.subarray(f * 4, (f + vc) * 4);
    for (let i = i0; i < i0 + n; i++) {
      const b = dec.inst.subarray(i * 12, i * 12 + 12), h = [0, 1, 2].map((a) => mmax(...g.filter((_, t) => t % 4 == a).map(Math.abs)) * b[4 + a] - 0.08);
      if (mmax(...h) >= 0.2 && !clear.some(([a, e, f, l]) => b[0] > a && b[0] < e && b[2] > f && b[2] < l)) stamp(b[0], b[1], b[2], ...h, 0.08, b.subarray(8));
    }
  });
  return c;
};
