import { DENS_WGSL } from './shaders.js';
import { STRIDE } from './layout.js';
import { mkBuf } from './gpu.js';
// CPU mirror of DENS_WGSL (f32 sign: negative = air). Matches the GPU to ~1e-4 m; hash is bit-exact.
const f = Math.fround, mx = (a, b, t) => a * (1 - t) + b * t;
const hs = (x, y, z) => {
  let h = (Math.imul(x, 0x9E3779B1) ^ Math.imul(y, 0x85EBCA77) ^ Math.imul(z, 0xC2B2AE3D)) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0; h = Math.imul(h, 0x2C1B3C6D) >>> 0;
  h = (h ^ (h >>> 12)) >>> 0; h = Math.imul(h, 0x297A2D39) >>> 0;
  return ((h ^ (h >>> 15)) >>> 8) / 16777216;
};
const vn = (x, y, z) => {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), a = x - i, b = y - j, c = z - k;
  const u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b), w = c * c * (3 - 2 * c);
  const l = (dz) => mx(mx(hs(i, j, k + dz), hs(i + 1, j, k + dz), u), mx(hs(i, j + 1, k + dz), hs(i + 1, j + 1, k + dz), u), v);
  return f(mx(l(0), l(1), w));
};
const fb = (x, y, z) => {
  const s = 0.31, wx = vn(x * s + 11.5, y * s + 3.2, z * s + 7.7) - 0.5, wy = vn(x * s + 2.1, y * s + 19.4, z * s + 5.3) - 0.5,
    wz = vn(x * s + 8.8, y * s + 1.7, z * s + 13.9) - 0.5, qx = x + wx * 2.4, qy = y + wy * 2.4, qz = z + wz * 2.4;
  return f((vn(qx * 1.7, qy * 1.7, qz * 1.7) * 0.5 + vn(qx * 3.9 + 5, qy * 3.9 + 5, qz * 3.9 + 5) * 0.25 +
    vn(qx * 8.3 + 9, qy * 8.3 + 9, qz * 8.3 + 9) * 0.125) / 0.875 - 0.5);
};
const sm = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0); return Math.min(a, b) - h * h * 0.25 / Math.max(k, 1e-4); };
const bx = (x, y, z, hx, hy, hz, r) => {
  const a = Math.abs(x) - hx + r, b = Math.abs(y) - hy + r, c = Math.abs(z) - hz + r;
  return Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(c, 0)) + Math.min(Math.max(a, b, c), 0) - r;
};
const sd = (P, o, px, py, pz) => {
  const t = P[o], x = px - P[o + 4], y = py - P[o + 5], z = pz - P[o + 6], sx = P[o + 8], sy = P[o + 9], sz = P[o + 10], a = P[o + 3], g = P[o + 7];
  if (t === 0) { const r = bx(x, y, z, sx, sy, sz, g); return P[o + 11] < 0 ? Math.max(-r, -y) : r; } // aux2 < 0: OUTSIDE the box, from its centre height up (the hall's outer skin)
  if (t === 3) {
    const k0 = Math.hypot(x / sx, y / sy, z / sz), k1 = Math.hypot(x / (sx * sx), y / (sy * sy), z / (sz * sz));
    return k0 * (k0 - 1) / Math.max(k1, 1e-6);
  }
  if (t === 4 || t === 6) { // STAIR; t 6 = ring stair (twin of the WGSL `jt` + ring block: same constants)
    const n = P[o + 11], tr = 2 * sx / n; let gg = g, v = 0, i = 0, X = x, Z = z;
    if (t === 6) { const w = z * sy, h = Math.atan2(w, x) * 0.1592; i = Math.floor(h * 36); v = 1; gg = g * (1 + 0.14 * Math.sin(h * 6.28 + 1.3)); X = Math.hypot(x, w) - a; Z = 0; }
    const jt = (m) => { if (!v) return 0; const q = hs(m, i, a | 0); return g * (0.1 * (q - 0.5) - 0.6 * (q >= 0.94 ? 1 : 0)); }, pr = (m) => v && hs(i, 36, 7) < 0.78 && n > 2.5 ? 1 - (m % 2) : 0, m0 = Math.min(Math.max(Math.floor((X + sx) / tr), 0), n - 1), m1 = Math.min(m0 + 1, n - 1);
    const h0 = (gg * (m0 + 1 + pr(m0)) + jt(m0)) * 0.5, h1 = (gg * (m1 + 1 + pr(m1)) + jt(m1)) * 0.5;
    return Math.min(bx(X - (tr * (m0 + 0.5) - sx), y - h0, Z, tr * 0.5, h0, sz, 0), bx(X - (tr * (m1 + 0.5) - sx), y - h1, Z, tr * 0.5, h1, sz, 0));
  }
  const u = a === 0 ? y : x, v = a === 2 ? y : z, w = a === 0 ? x : a === 1 ? y : z, l = Math.hypot(u, v);
  const e0 = t === 2 ? Math.abs(l - (sx + sy) * 0.5) - (sx - sy) * 0.5 : l - sx, e1 = Math.abs(w) - sz;
  const rr = P[o + 11], a0 = e0 + rr, a1 = e1 + rr;
  const d = Math.min(Math.max(a0, a1), 0) + Math.hypot(Math.max(a0, 0), Math.max(a1, 0)) - rr;
  return g > 0.5 ? Math.max(d, -y) : d;
};
// AABB per record (ZONE: none) so the CPU test evaluator can skip prims that cannot change the result.
const BB = new WeakMap();
const bounds = (P, count) => {
  let B = BB.get(P);
  if (B) return B;
  B = [];
  for (let i = 0; i < count; i++) {
    const o = i * STRIDE, t = P[o], a = P[o + 3], c = [P[o + 4], P[o + 5], P[o + 6]], s = [P[o + 8], P[o + 9], P[o + 10]];
    let h = s;
    if (t === 1 || t === 2) h = [0, 1, 2].map((q) => (q === a ? s[2] : s[0]));
    if (t === 6) { const R = P[o + 3] + s[0], Y = P[o + 7] * P[o + 11] * 1.3; B.push([c[0] - R, c[1] - Y, c[2] - R / s[1], c[0] + R, c[1] + Y, c[2] + R / s[1], 1]); continue; }
    if (t === 4) { B.push([c[0] - s[0], c[1], c[2] - s[2], c[0] + s[0], c[1] + P[o + 7] * P[o + 11], c[2] + s[2], 1]); continue; }
    B.push(t === 5 || (t === 0 && P[o + 11] < 0) ? null : [c[0] - h[0], c[1] - h[1], c[2] - h[2], c[0] + h[0], c[1] + h[1], c[2] + h[2], t === 3 ? 0.5 : 1]);
  }
  BB.set(P, B);
  return B;
};
// Density with weathering: strongest in ZONEs (broken edges), faint everywhere. brute=true disables the AABB skip.
export function evalDensityCPU(P, count, x, y, z, brute = false, off = null) { // off: the noise frame's origin (the great hall: D, so its weathering is the hall's own, the same in every maze); null = world frame (every room), x - 0 is x exactly
  x = f(x); y = f(y); z = f(z);
  const [nx, ny, nz] = off ? [f(x - off[0]), f(y - off[1]), f(z - off[2])] : [x, y, z];
  const B = brute ? null : bounds(P, count);
  let d = 64, zn = 0;
  for (let i = 0; i < count; i++) {
    const o = i * STRIDE, k = P[o + 2];
    if (P[o] === 5) { zn = Math.max(zn, 1 - f(Math.hypot((x - P[o + 4]) / P[o + 8], (y - P[o + 5]) / P[o + 9], (z - P[o + 6]) / P[o + 10]))); continue; }
    const b = B && B[i];
    if (b) {
      const lb = Math.hypot(Math.max(b[0] - x, 0, x - b[3]), Math.max(b[1] - y, 0, y - b[4]), Math.max(b[2] - z, 0, z - b[5])) * b[6];
      if (lb > 0 && lb >= (P[o + 1] < 0.5 ? -d : d) + k + 0.02) continue;
    }
    const v = f(sd(P, o, x, y, z));
    d = f(P[o + 1] < 0.5 ? -sm(-d, v, k) : sm(d, v, k));
  }
  if (Math.abs(d) < 1.5) { const n = fb(nx, ny, nz); let q = Math.min(Math.max(zn, 0), 1); q = q * q * (3 - 2 * q); d = f(d + n * (0.012 + 1.2 * q) + q * 1.4 * (vn(nx * 0.6 + 7, ny * 0.6 + 7, nz * 0.6 + 7) - 0.5)); }
  return d;
}
// Material tag: HIGHEST index among the geometry records whose surface lies within 2 mm of the nearest one (ties = coincident faces, where the latest record owns the surface; a wider band let a carve box or an arch slab whose face crosses the inside of a column steal its tag). Twin of the id the GPU `proj` entry writes into the vertex's 4th normal byte.
export function primAt(P, count, x, y, z) {
  x = f(x); y = f(y); z = f(z);
  let bd = 1e9;
  const dd = [];
  for (let i = 0; i < count; i++) if (P[i * STRIDE] !== 5) { dd[i] = Math.abs(f(sd(P, i * STRIDE, x, y, z))); bd = Math.min(bd, dd[i]); }
  for (let i = count - 1; i >= 0; i--) if (dd[i] <= bd + 0.002) return i;
  return 0;
}
// Weathering-ZONE test shared by the feature pass: true when a ZONE ellipsoid covers the point by >= 2% (feature points are skipped there).
const zoneW = (P, count, p) => {
  let z = 0;
  for (let i = 0; i < count; i++) { const o = i * STRIDE; if (P[o] === 5) z = Math.max(z, 1 - Math.hypot((p[0] - P[o + 4]) / P[o + 8], (p[1] - P[o + 5]) / P[o + 9], (p[2] - P[o + 6]) / P[o + 10])); }
  return z >= 0.02;
};
// Dual-contouring feature point: QEF over 8 Newton-projected corner samples (+ 0.3 pull toward the vertex: noisy near-parallel planes otherwise slide it and fold drum walls), displacement capped at 0.2 m. Twin of the `proj` block.
const featureCPU = (ev, gr, p) => {
  const A = [0, 0, 0, 0, 0, 0, 0, 0, 0].map(() => 0), rb = [0, 0, 0];
  for (let k = 0; k < 8; k++) {
    let q = [p[0] + ((k & 1) * 2 - 1) * 0.14, p[1] + (((k >> 1) & 1) * 2 - 1) * 0.14, p[2] + ((k >> 2) * 2 - 1) * 0.14];
    for (let j = 0; j < 2; j++) { const g = gr(...q, 0.03), d = Math.min(Math.max(ev(...q), -0.3), 0.3); q = [q[0] - g[0] * d, q[1] - g[1] * d, q[2] - g[2] * d]; }
    const n = gr(...q, 0.03), nq = n[0] * q[0] + n[1] * q[1] + n[2] * q[2];
    for (let a = 0; a < 3; a++) { for (let b = 0; b < 3; b++) A[a * 3 + b] += n[a] * n[b]; rb[a] += n[a] * nq; }
  }
  for (let a = 0; a < 3; a++) A[a * 4] += 0.3;
  const r = [0, 1, 2].map((a) => rb[a] + p[a] * 0.3), [a, b, c, d, e, f, g, h, i] = A;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const x = [(r[0] * (e * i - f * h) - b * (r[1] * i - f * r[2]) + c * (r[1] * h - e * r[2])) / det,
    (a * (r[1] * i - f * r[2]) - r[0] * (d * i - f * g) + c * (d * r[2] - r[1] * g)) / det,
    (a * (e * r[2] - r[1] * h) - b * (d * r[2] - r[1] * g) + r[0] * (d * h - e * g)) / det];
  const dd = [x[0] - p[0], x[1] - p[1], x[2] - p[2]], k = Math.min(1, 0.2 / Math.max(Math.hypot(...dd), 1e-6));
  return [p[0] + dd[0] * k, p[1] + dd[1] * k, p[2] + dd[2] * k];
};
// CPU twin of the GPU `proj` entry: 3 Newton steps onto the zero set, then the unit normal toward air.
export function projectCPU(P, count, [x0, y0, z0], feat = true, vox = 99, off = null) {
  const ev = (x, y, z) => evalDensityCPU(P, count, x, y, z, false, off);
  const gr = (x, y, z, e) => {
    const a = ev(x + e, y + e, z + e), b = ev(x + e, y - e, z - e), c = ev(x - e, y - e, z + e), d = ev(x - e, y + e, z - e);
    const gx = a + b - c - d, gy = a - b - c + d, gz = a - b + c - d, l = Math.hypot(gx, gy, gz) || 1;
    return [gx / l, gy / l, gz / l];
  };
  let p = [x0, y0, z0];
  for (let i = 0; i < 3; i++) {
    const g = gr(...p, 0.05), d = Math.min(Math.max(ev(...p), -0.3), 0.3);
    p = [p[0] - g[0] * d, p[1] - g[1] * d, p[2] - g[2] * d];
  }
  const dv = [p[0] - x0, p[1] - y0, p[2] - z0], dl = Math.hypot(...dv);
  if (dl > 0.3) p = [x0 + dv[0] / dl * 0.3, y0 + dv[1] / dl * 0.3, z0 + dv[2] / dl * 0.3];
  if (feat && !zoneW(P, count, p)) p = featureCPU(ev, gr, p);
  const dc = [p[0] - x0, p[1] - y0, p[2] - z0], lc = Math.hypot(...dc), cap = vox * 0.65; // vertex travel <= 0.65 voxel (twin of the `proj` cap)
  if (lc > cap) p = [x0 + dc[0] / lc * cap, y0 + dc[1] / lc * cap, z0 + dc[2] / lc * cap];
  const g = gr(...p, 0.12);
  return { p, n: [-g[0], -g[1], -g[2]], id: primAt(P, count, ...p) };
}
// Whole grid: index = i + nx * (j + ny * k), sample at origin + (i,j,k) * vox.
export function* evalGridG(P, count, [nx, ny, nz], [ox, oy, oz], vox, off = null) { // sliced: one row (nx samples, about 1 ms at most) per step; the streamer's CPU fallback for a density readback that does not return (stream.js `rescue`)
  const D = new Float32Array(nx * ny * nz);
  let n = 0;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) { for (let i = 0; i < nx; i++) D[n++] = evalDensityCPU(P, count, ox + i * vox, oy + j * vox, oz + k * vox, false, off); yield; }
  return D;
}
export const evalGridCPU = (...a) => { const g = evalGridG(...a); let r; while (!(r = g.next()).done); return r.value; };
// GPU path (browser only). One dispatch per room. The shader module and both pipelines are built ONCE (fieldPipes) and shared by every sector; each call's buffers are destroyed on return, so peak GPU memory = the largest sector.
export async function fieldPipes(device) {
  const module = device.createShaderModule({ code: DENS_WGSL });
  const errs = (await module.getCompilationInfo()).messages.filter((m) => m.type === 'error');
  if (errs.length) throw new Error('density WGSL: ' + errs.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('; '));
  const [main, proj] = await Promise.all(['main', 'proj'].map((entryPoint) => device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } })));
  return { main, proj };
}
// Generators for the streamer (src/stream.js `pump`). Each submits its GPU work, yields a Promise (readback / queue drain) and returns the result: fieldG the density grid (Float32Array),
// projG the GPU vertex buffer. A room grid is small (42 x 30 x 42 samples, END 74 x 30 x 74: 0.2 - 0.7 MB), so the density is ONE dispatch (a grid over BIG samples, the great hall, goes by fieldSlabG: z slabs, each its own small grid, so no buffer offsets); the projection is chunked per 32k vertices.
// BIG GRID (the great hall: 232 x 96 x 112 = 2.5 M samples x 254 records): z slabs of about SLAB samples, one dispatch + one readback each (zSlabs = [z0, depth] list, one slab for every grid up to BIG samples = every room). A big grid NEVER takes the CPU path:
// 2.5 M samples x 254 records on the CPU would freeze the page for seconds, so fieldSlabG ignores ctl.cpu and just waits for its readbacks.
export const BIG = 600000, SLAB = 180000;
export const zSlabs = ([nx, ny, nz]) => { const t = nx * ny * nz <= BIG ? nz : Math.max(1, Math.floor(SLAB / (nx * ny))), r = []; for (let z = 0; z < nz; z += t) r.push([z, Math.min(t, nz - z)]); return r; };
function* fieldSlabG(device, pipe, P, count, [nx, ny, nz], [ox, oy, oz], vox, ctl, sl, off = [0, 0, 0]) { // each slab is its own grid [nx, ny, depth] at origin z + z0 * vox (the shader needs no offset); the slab buffers (density, readback) are reused: peak = one slab
  const per = nx * ny, bytes = per * 4 * Math.max(...sl.map((s) => s[1])), mk = (...a) => mkBuf(device, ...a), U = GPUBufferUsage, out = new Float32Array(per * nz);
  const ub = mk(48, U.UNIFORM | U.COPY_DST), pb = mk(Math.max(P.byteLength, 16), U.STORAGE | U.COPY_DST, P), db = mk(bytes, U.STORAGE | U.COPY_SRC), rb = mk(bytes, U.MAP_READ | U.COPY_DST);
  const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [ub, pb, db].map((buffer, binding) => ({ binding, resource: { buffer } })) });
  try {
    for (const [z0, zn] of sl) {
      const ud = new ArrayBuffer(48), e = device.createCommandEncoder(), p = e.beginComputePass();
      new Uint32Array(ud, 0, 4).set([nx, ny, zn, count]); new Float32Array(ud, 16, 4).set([ox, oy, oz + z0 * vox, vox]); new Float32Array(ud, 32, 4).set([...off, 0]);
      device.queue.writeBuffer(ub, 0, ud);
      p.setPipeline(pipe); p.setBindGroup(0, bg); p.dispatchWorkgroups(Math.ceil(nx / 4), Math.ceil(ny / 4), Math.ceil(zn / 4)); p.end();
      e.copyBufferToBuffer(db, 0, rb, 0, per * zn * 4);
      device.queue.submit([e.finish()]);
      ctl.rd = 1; yield rb.mapAsync(GPUMapMode.READ, 0, per * zn * 4); ctl.rd = 0; // the next slab is submitted only after this one is read: the GPU is free for the frame in between
      out.set(new Float32Array(rb.getMappedRange(0, per * zn * 4)), z0 * per); rb.unmap();
    }
    return out;
  } finally { ctl.rd = 0; [ub, pb, db, rb].forEach((b) => b.destroy()); }
}
export function* fieldG(device, { main: pipe }, P, count, dims, origin, vox, ctl = {}, off) { // off: the noise frame origin (hall: D), undefined for a room. ctl: ctl.rd = 1 while the readback is awaited; the streamer sets ctl.cpu = 1 to abandon it (stream.js `rescue`): the buffers are freed and the grid is computed on the CPU (never for a big grid: fieldSlabG ignores it)
  const sl = zSlabs(dims);
  if (sl.length > 1) return yield* fieldSlabG(device, pipe, P, count, dims, origin, vox, ctl, sl, off);
  const bytes = dims[0] * dims[1] * dims[2] * 4, mk = (...a) => mkBuf(device, ...a), U = GPUBufferUsage;
  const ub = mk(48, U.UNIFORM | U.COPY_DST), ud = new ArrayBuffer(48);
  new Uint32Array(ud, 0, 4).set([...dims, count]);
  new Float32Array(ud, 16, 4).set([...origin, vox]);
  new Float32Array(ud, 32, 4).set([...(off || [0, 0, 0]), 0]);
  device.queue.writeBuffer(ub, 0, ud);
  const pb = mk(Math.max(P.byteLength, 16), U.STORAGE | U.COPY_DST, P), db = mk(bytes, U.STORAGE | U.COPY_SRC), rb = mk(bytes, U.MAP_READ | U.COPY_DST);
  const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [ub, pb, db].map((buffer, binding) => ({ binding, resource: { buffer } })) });
  const e = device.createCommandEncoder(), p = e.beginComputePass();
  p.setPipeline(pipe); p.setBindGroup(0, bg); p.dispatchWorkgroups(Math.ceil(dims[0] / 4), Math.ceil(dims[1] / 4), Math.ceil(dims[2] / 4)); p.end();
  e.copyBufferToBuffer(db, 0, rb, 0, bytes);
  device.queue.submit([e.finish()]);
  try { // finally also runs when the streamer drops the job in this wait (stream.js `urgent`: generator.return): destroying rb rejects the pending mapAsync, pump's handler ignores it
    ctl.rd = 1; yield rb.mapAsync(GPUMapMode.READ); ctl.rd = 0;
    if (!ctl.cpu) { const out = new Float32Array(rb.getMappedRange().slice(0)); rb.unmap(); return out; }
  } finally { ctl.rd = 0; [ub, pb, db, rb].forEach((b) => b.destroy()); }
  return yield* evalGridG(P, count, dims, origin, vox, off); // abandoned readback: the destroy above rejects the pending map, pump ignores it
}
export function* projG(device, { proj: pipe }, P, count, vbuf, nv, off = [0, 0, 0]) {
  const mk = (...a) => mkBuf(device, ...a), U = GPUBufferUsage, tmp = [], CH = 32768; // 32768 vertices x 16 B = a 256-aligned offset step
  const pb = mk(Math.max(P.byteLength, 16), U.STORAGE | U.COPY_DST, P), vb = mk(vbuf.byteLength, U.VERTEX | U.STORAGE | U.COPY_DST | U.COPY_SRC, vbuf);
  let ok = 0;
  try { // finally also runs when the streamer drops the job at any yield (generator.return): main.js binds vb only when projG returns, so vb is destroyed here unless it is returned
    for (let v = 0; v < nv; v += CH) {
      const n = Math.min(CH, nv - v), ub = mk(48, U.UNIFORM | U.COPY_DST, ((a) => (new Uint32Array(a, 0, 4).set([n, 0, 0, count]), new Float32Array(a, 32, 4).set([...off, 0]), a))(new ArrayBuffer(48)));
      tmp.push(ub);
      const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: ub } }, { binding: 1, resource: { buffer: pb } }, { binding: 3, resource: { buffer: vb, offset: v * 16, size: n * 16 } }] });
      const e = device.createCommandEncoder(), p = e.beginComputePass();
      p.setPipeline(pipe); p.setBindGroup(0, bg); p.dispatchWorkgroups(Math.ceil(n / 64)); p.end();
      device.queue.submit([e.finish()]);
      yield;
    }
    yield Promise.race([device.queue.onSubmittedWorkDone(), new Promise((r) => setTimeout(r, 200))]); // pure pacing (the queue keeps the order; destroy waits for submitted work): bounded, so this wait can never hold the slot (main.js drops only waits >= 350 ms)
    ok = 1;
    return vb;
  } finally { [...tmp, pb, ...ok ? [] : [vb]].forEach((b) => b.destroy()); }
}
