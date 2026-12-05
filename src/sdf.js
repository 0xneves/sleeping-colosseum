// Collision field over the density grid D (> 0 rock, ~metric: |grad| ~ 1 off the weathering zones). Reuses the readback array in place (no copy).
import { lerp, norm } from './util.js';
let D, nx, ny, nz, ox, oy, oz, V;
export const sdfInit = (d, [a, b, c], [x, y, z], v) => { D = d; nx = a; ny = b; nz = c; ox = x; oy = y; oz = z; V = v; };
const cl = (u, n) => Math.min(Math.max(u, 0), n - 1);
// Clearance in metres (> 0 free, < 0 inside rock), trilinear; outside the grid it is solid and falls with distance.
export const sdf = (x, y, z) => {
  const u = (x - ox) / V, w = (y - oy) / V, s = (z - oz) / V, a = cl(u, nx), b = cl(w, ny), c = cl(s, nz),
    i = Math.min(a | 0, nx - 2), j = Math.min(b | 0, ny - 2), k = Math.min(c | 0, nz - 2), n = i + nx * (j + ny * k),
    X = (o) => lerp(D[n + o], D[n + o + 1], a - i), Y = (o) => lerp(X(o), X(o + nx), b - j),
    d = -lerp(Y(0), Y(nx * ny), c - k), o = Math.hypot(u - a, w - b, s - c) * V;
  return o ? Math.min(d, 0) - o : d;
};
// Unit normal of the clearance (points into free space), central differences.
export const grad = (x, y, z, e = 0.12) => norm([sdf(x + e, y, z) - sdf(x - e, y, z), sdf(x, y + e, z) - sdf(x, y - e, z), sdf(x, y, z + e) - sdf(x, y, z - e)]);
// Make a rounded box solid (union into D): centre c, half extents h (all 0 = sphere), rounding radius r. Call after the mesh/light bakes read D.
export const stamp = (cx, cy, cz, hx, hy, hz, r) => {
  const m = 0.6, c = [cx, cy, cz], h = [hx, hy, hz], o = [ox, oy, oz], N = [nx, ny, nz], lo = [], hi = [];
  for (let a = 0; a < 3; a++) { lo[a] = Math.max(0, Math.floor((c[a] - h[a] - r - m - o[a]) / V)); hi[a] = Math.min(N[a] - 1, Math.ceil((c[a] + h[a] + r + m - o[a]) / V)); }
  for (let k = lo[2]; k <= hi[2]; k++) for (let j = lo[1]; j <= hi[1]; j++) for (let i = lo[0]; i <= hi[0]; i++) {
    const q = [ox + i * V, oy + j * V, oz + k * V].map((p, a) => Math.abs(p - c[a]) - h[a]), n = i + nx * (j + ny * k);
    D[n] = Math.max(D[n], r - Math.hypot(...q.map((v) => Math.max(v, 0))) - Math.min(Math.max(...q), 0));
  }
};
