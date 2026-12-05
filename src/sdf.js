// Collision field: a SEPARATE copy of the density grid (> 0 rock, ~metric: |grad| ~ 1 off the weathering zones); the renderer's array is never written.
import { lerp, add, scale, cross } from './util.js';
let D, nx, ny, nz, ox, oy, oz, V;
export const sdfInit = (d, [a, b, c], [x, y, z], v) => { D = d; nx = a; ny = b; nz = c; ox = x; oy = y; oz = z; V = v; };
const cl = (u, n) => Math.min(Math.max(u, 0), n - 1);
// Clearance in metres (> 0 free, < 0 inside rock), trilinear; outside the grid it is solid and falls with distance.
const T = (n, f, g) => lerp(lerp(D[n], D[n + 1], f), lerp(D[n + nx], D[n + nx + 1], f), g);
export const sdf = (x, y, z) => {
  const u = (x - ox) / V, w = (y - oy) / V, s = (z - oz) / V, a = cl(u, nx), b = cl(w, ny), c = cl(s, nz),
    i = Math.min(a | 0, nx - 2), j = Math.min(b | 0, ny - 2), k = Math.min(c | 0, nz - 2), n = i + nx * (j + ny * k), m = n + nx * ny, f = a - i, g = b - j,
    d = -lerp(T(n, f, g), T(m, f, g), c - k), o = Math.hypot(u - a, w - b, s - c) * V;
  return o ? Math.min(d, 0) - o : d;
};
// Unit normal of the clearance (points into free space), central differences. Returns a shared array: read it before the next call.
const G = [0, 0, 0];
export const grad = (x, y, z, e = 0.12) => {
  const a = sdf(x + e, y, z) - sdf(x - e, y, z), b = sdf(x, y + e, z) - sdf(x, y - e, z), c = sdf(x, y, z + e) - sdf(x, y, z - e), l = 1 / (Math.hypot(a, b, c) || 1);
  return G[0] = a * l, G[1] = b * l, G[2] = c * l, G;
};
// Unit-quaternion rotation of v (the maths of the `qr` WGSL the instanced blocks are drawn with).
const qr = (q, v) => { const t = scale(cross(q, v), 2); return add(add(v, scale(t, q[3])), cross(q, t)); };
// Make a rounded box solid (union into D): centre c, half extents h (all 0 = sphere), rounding radius r, optional orientation quaternion q. Call after the mesh/light bakes read D.
export const stamp = (cx, cy, cz, hx, hy, hz, r, q) => {
  const m = 0.6, c = [cx, cy, cz], h = [hx, hy, hz], o = [ox, oy, oz], N = [nx, ny, nz], lo = [], hi = [], b = q ? Math.hypot(...h) : 0;
  for (let a = 0; a < 3; a++) { const e = (q ? b : h[a]) + r + m; lo[a] = Math.max(0, Math.floor((c[a] - e - o[a]) / V)); hi[a] = Math.min(N[a] - 1, Math.ceil((c[a] + e - o[a]) / V)); }
  for (let k = lo[2]; k <= hi[2]; k++) for (let j = lo[1]; j <= hi[1]; j++) for (let i = lo[0]; i <= hi[0]; i++) {
    const d = [ox + i * V - cx, oy + j * V - cy, oz + k * V - cz], z = (q ? qr([-q[0], -q[1], -q[2], q[3]], d) : d).map((p, a) => Math.abs(p) - h[a]), n = i + nx * (j + ny * k);
    D[n] = Math.max(D[n], r - Math.hypot(...z.map((v) => Math.max(v, 0))) - Math.min(Math.max(...z), 0));
  }
};
// The layout's abutting carve boxes leave seams where D reads ~0.1 m of clearance in open air: a wall to a 0.3 m capsule. Re-solve the clearance of air cells by fast sweeping the eikonal equation from the true surface cells; only a value more than 0.15 m too small is raised.
const eik = (c, [nx, ny, nz], V) => {
  const m = nx * ny, N = c.length, u = new Float32Array(N).fill(1e9), g = (o, a, n) => (o ? n - 2 - a : 1 + a);
  for (let n = m; n < N - m; n++) if (c[n] <= 0 && [1, nx, m].some((d) => c[n - d] > 0 || c[n + d] > 0)) u[n] = -c[n];
  for (let o = 0; o < 8; o++) for (let a = 0; a < nz - 2; a++) for (let b = 0; b < ny - 2; b++) for (let e = 0; e < nx - 2; e++) {
    const n = g(o & 1, e, nx) + nx * (g(o & 2, b, ny) + ny * g(o & 4, a, nz));
    if (c[n] > 0) continue;
    const p = Math.min(u[n - 1], u[n + 1]), q = Math.min(u[n - nx], u[n + nx]), w = Math.min(u[n - m], u[n + m]), l = Math.min(p, q, w), h = Math.max(p, q, w), x = p + q + w - l - h;
    let r = l + V;
    if (r > x) { r = (l + x + Math.sqrt(Math.max(2 * V * V - (l - x) ** 2, 0))) / 2; if (r > h) { const s = l + x + h; r = (s + Math.sqrt(Math.max(s * s - 3 * (l * l + x * x + h * h - V * V), 0))) / 3; } }
    u[n] = Math.min(u[n], r);
  }
  for (let n = 0; n < N; n++) if (c[n] <= 0 && u[n] < 1e8 && u[n] + c[n] > 0.15) c[n] = -u[n];
};
// The walker's field from the renderer's density grid d (left untouched): a copy with the seams repaired, plus the larger rubble blocks (dec = makeDecor result) as boxes oriented and sized from each piece's own mesh (its extent along its own axes). Scree, pebbles and plants stay walk-through; no block on the dais approach or in the doorway.
export const collide = (d, dims, org, vox, dec) => {
  const c = new Float32Array(d);
  eik(c, dims, vox);
  sdfInit(c, dims, org, vox);
  dec.draws.forEach(([vc, f, n, i0]) => {
    const g = dec.geo.subarray(f * 4, (f + vc) * 4);
    for (let i = i0; i < i0 + n; i++) {
      const b = dec.inst.subarray(i * 12, i * 12 + 12), h = [0, 1, 2].map((a) => Math.max(...g.filter((_, t) => t % 4 == a).map(Math.abs)) * b[4 + a] - 0.08);
      if (Math.max(...h) >= 0.2 && !(b[0] > 11.5 && Math.abs(b[2]) < 5.5 || b[0] < -20 && Math.abs(b[2]) < 3)) stamp(b[0], b[1], b[2], ...h, 0.08, b.subarray(8));
    }
  });
  return c;
};
