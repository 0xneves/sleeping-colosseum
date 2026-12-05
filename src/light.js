// Pure light set-up shared by the renderer and the tests: the fixed raking moon, the breach it enters by, and the baked shadow frustum.
import { cross, norm, dot } from './util.js';
import { SECTORS, mceil, mfloor, mhypot, mmax, mmin, mround, mcos, msin, F32 } from './quality.js';
export const EL = 38 * Math.PI / 180, AZ = 12 * Math.PI / 180; // moon elevation / azimuth (from +x toward +z)
export const MOON = [mcos(AZ) * mcos(EL), msin(EL), msin(AZ) * mcos(EL)]; // unit vector toward the moon
export const BREACH = [16, 0.5]; // roof breach centre (x, z); the beam crosses ~22 m of nave before it lands
export const RUBBLE = [-6, -1]; // where the collapse landed: inside the moon pool
export const AISLE = [-17.3, 7.2]; // where the aisle crack lands its patch (low in the left of the arcade view)
export const POOL = [-6.3, 0, -3.6]; // approximate pool centre (fake-bounce anchor)
export const BOUNDS = [mfloor, mceil].map((f, h) => [0, 1, 2].map((a) => Math[h ? 'max' : 'min'](...SECTORS.map((s) => f(s.box[h][a] * 10) / 10)))); // union of the sector boxes rounded outward to 0.1 m: every casting surface lives inside a field grid
// Orthographic moon view of a box. m: column-major 4x4, world -> (x,y in [-1,1], z in [0,1] with 0 nearest the moon).
export function lightMatrix(L = MOON, b = BOUNDS) {
  const a = norm([L[2], 0, -L[0]]), c = cross(L, a), ax = [a, c, L];
  const r = ax.map((v) => { let lo = 1e9, hi = -1e9; for (let i = 0; i < 8; i++) { const d = dot(v, [b[i & 1][0], b[i >> 1 & 1][1], b[i >> 2][2]]); lo = mmin(lo, d); hi = mmax(hi, d); } return [lo, hi]; });
  const m = new F32(16);
  ax.forEach((v, i) => {
    const [lo, hi] = r[i], s = (i < 2 ? 2 : -1) / (hi - lo), t = i < 2 ? -(hi + lo) / (hi - lo) : hi / (hi - lo);
    for (let k = 0; k < 3; k++) m[k * 4 + i] = v[k] * s;
    m[12 + i] = t;
  });
  m[15] = 1;
  return m;
}
// Room-params block of a rooms.js descriptor (32 floats = 8 vec4, uploaded to RP by render.js; the layout is documented in shaders.js SOLID_WGSL). main = the room is on the main path. Seeds are folded below 65521 (exact in f32).
export const roomBlock = (i, main) => {
  const h = (v) => (v >>> 0) % 65521, e = !!i.sigil.ring, fl = i.flies, lb = i.litBox, fm = [0, 1, 2].map((a) => fl.reduce((t, f) => t + f[a], 0) / (fl.length || 1));
  return [...i.lit, (lb[2] - lb[0]) / 2, ...i.open, (lb[3] - lb[1]) / 2, i.fy, i.ch, h(i.hash), 1 + 2 * e + 4 * !!main, ...i.sigil.pos, h(i.sigil.seed), ...i.sigil.n, e ? 0.8 : i.sigil.size ?? 0.5, ...fm,
    fl.length ? 1.3 + mmax(0, ...fl.map((f) => mhypot(f[0] - fm[0], f[2] - fm[2]))) : 0, ...i.cell, h(i.growth.seed), i.growth.kind, i.growth.density, 0];
};
// CPU twin of the shader's occ() (tests and tools only; tree-shaken from the page): [contact occlusion factor, sky openness], from a density sampler dens(x,y,z) (negative = air).
export function occ(dens, p, n) {
  const at = (v, t) => -dens(p[0] + v[0] * t, p[1] + v[1] * t, p[2] + v[2] * t), cl = (x) => mmin(1, mmax(0, x));
  let a = 0, h = 0.18;
  for (let i = 0; i < 4; i++, h *= 2.2) a += (1 - cl(at(n, h) / h)) * (0.4 - 0.1 * i);
  const z = norm([n[0] * 0.4, n[1] * 0.4 + 1, n[2] * 0.4]), q = [p[0] + n[0] * 0.15, p[1] + n[1] * 0.15, p[2] + n[2] * 0.15];
  let v = 1, w = 1, t = 0.6;
  for (let i = 0; i < 5; i++, t *= 2.1) {
    const f = (d) => -dens(q[0] + d[0] * t, q[1] + d[1] * t, q[2] + d[2] * t) / (t * 0.5);
    w = mmin(w, f(z)); v = mmin(v, f(MOON));
  }
  return [1 - 0.85 * a, cl(mmax(v, w))];
}
// Sky / moon openness baked once at load (replaces 10 per-pixel field taps): for each cell centre of a step-metre grid over `size`, x = soft cone toward the zenith, y = soft cone toward the moon
// (the same 5-tap cone march occ() used to do per pixel). dens(x,y,z) < 0 is air. Returns Uint8Array rgba8 (0..255), x fastest: r, g as above, b / a = fungi glow (bakeGlow); rock cells are 0. The renderer samples it one trilinear tap at p + n * .6.
export function bakeOpen(dens, origin, size, step) {
  const n = size.map((s) => mround(s / step)), o = new Uint8Array(n[0] * n[1] * n[2] * 4), cl = (x) => mround(255 * mmin(1, mmax(0, x)));
  for (let k = 0, i = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let h = 0; h < n[0]; h++, i += 4) {
    const x = origin[0] + (h + 0.5) * step, y = origin[1] + (j + 0.5) * step, z = origin[2] + (k + 0.5) * step;
    if (dens(x, y, z) > 0) continue;
    let w = 1, v = 1, t = 0.6;
    for (let m = 0; m < 5; m++, t *= 2.1) {
      w = mmin(w, -dens(x, y + t, z) / (t * 0.5));
      v = mmin(v, -dens(x + MOON[0] * t, y + MOON[1] * t, z + MOON[2] * t) / (t * 0.5));
    }
    o[i] = cl(w); o[i + 1] = cl(v);
  }
  return o;
}
// Splat fungi light into channels b (teal) / a (violet) of the bakeOpen data: rows [x, y, z, nx, ny, nz, species 0|1, amount]; a cell within 5 m of a cluster
// gains amount / (1 + (d / .9)^2) * (1 - d / 5)^2 when the 6-tap segment to the source (just above the surface) is clear of rock.
export const GLOW_R = 5;
export function bakeGlow(O, dens, origin, size, step, cl) {
  const n = size.map((s) => mround(s / step)), R = mceil(GLOW_R / step);
  for (const [x, y, z, nx, ny, nz, sp, am] of cl) {
    const s = [x + nx * 0.2, y + ny * 0.2, z + nz * 0.2], c = [s[0], s[1], s[2]].map((v, i) => mfloor((v - origin[i]) / step));
    for (let k = mmax(0, c[2] - R); k <= mmin(n[2] - 1, c[2] + R); k++) for (let j = mmax(0, c[1] - R); j <= mmin(n[1] - 1, c[1] + R); j++) for (let h = mmax(0, c[0] - R); h <= mmin(n[0] - 1, c[0] + R); h++) {
      const q = [origin[0] + (h + 0.5) * step, origin[1] + (j + 0.5) * step, origin[2] + (k + 0.5) * step], d = mhypot(q[0] - s[0], q[1] - s[1], q[2] - s[2]);
      if (d >= GLOW_R || dens(q[0], q[1], q[2]) > 0) continue;
      let ok = 1;
      for (let m = 1; m < 6 && ok; m++) ok = dens(s[0] + (q[0] - s[0]) * m / 6, s[1] + (q[1] - s[1]) * m / 6, s[2] + (q[2] - s[2]) * m / 6) <= 0;
      if (!ok) continue;
      const i = 4 * (h + n[0] * (j + n[1] * k)) + 2 + sp;
      O[i] = mmin(255, O[i] + 255 * am * (1 - d / GLOW_R) ** 2 / (1 + (d / 0.9) ** 2));
    }
  }
  return O;
}
