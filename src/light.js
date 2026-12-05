// Pure light set-up shared by the renderer and the tests: the fixed raking moon, the breach it enters by, and the baked shadow frustum.
import { cross, norm, dot } from './util.js';
export const EL = 38 * Math.PI / 180, AZ = 12 * Math.PI / 180; // moon elevation / azimuth (from +x toward +z)
export const MOON = [Math.cos(AZ) * Math.cos(EL), Math.sin(EL), Math.sin(AZ) * Math.cos(EL)]; // unit vector toward the moon
export const BREACH = [16, 0.5]; // roof breach centre (x, z); the beam crosses ~22 m of nave before it lands
export const RUBBLE = [-6, -1]; // where the collapse landed: inside the moon pool
export const POOL = [-6.3, 0, -3.6]; // approximate pool centre (fake-bounce anchor)
export const BOUNDS = [[-30.2, -2.2, -14.2], [27.9, 21.9, 13.9]]; // every casting surface lives inside the field grid
// Orthographic moon view of a box. m: column-major 4x4, world -> (x,y in [-1,1], z in [0,1] with 0 nearest the moon).
export function lightMatrix(L = MOON, b = BOUNDS) {
  const a = norm([L[2], 0, -L[0]]), c = cross(L, a), ax = [a, c, L];
  const r = ax.map((v) => { let lo = 1e9, hi = -1e9; for (let i = 0; i < 8; i++) { const d = dot(v, [b[i & 1][0], b[i >> 1 & 1][1], b[i >> 2][2]]); lo = Math.min(lo, d); hi = Math.max(hi, d); } return [lo, hi]; });
  const m = new Float32Array(16);
  ax.forEach((v, i) => {
    const [lo, hi] = r[i], s = (i < 2 ? 2 : -1) / (hi - lo), t = i < 2 ? -(hi + lo) / (hi - lo) : hi / (hi - lo);
    for (let k = 0; k < 3; k++) m[k * 4 + i] = v[k] * s;
    m[12 + i] = t;
  });
  m[15] = 1;
  return m;
}
// CPU twin of the shader's occ() (tests and tools only; tree-shaken from the page): [contact occlusion factor, sky openness], from a density sampler dens(x,y,z) (negative = air).
export function occ(dens, p, n) {
  const at = (v, t) => -dens(p[0] + v[0] * t, p[1] + v[1] * t, p[2] + v[2] * t), cl = (x) => Math.min(1, Math.max(0, x));
  let a = 0, h = 0.18;
  for (let i = 0; i < 4; i++, h *= 2.2) a += (1 - cl(at(n, h) / h)) * (0.4 - 0.1 * i);
  const z = norm([n[0] * 0.4, n[1] * 0.4 + 1, n[2] * 0.4]), q = [p[0] + n[0] * 0.15, p[1] + n[1] * 0.15, p[2] + n[2] * 0.15];
  let v = 1, w = 1, t = 0.6;
  for (let i = 0; i < 5; i++, t *= 2.1) {
    const f = (d) => -dens(q[0] + d[0] * t, q[1] + d[1] * t, q[2] + d[2] * t) / (t * 0.5);
    w = Math.min(w, f(z)); v = Math.min(v, f(MOON));
  }
  return [1 - 0.85 * a, cl(Math.max(v, w))];
}
