import { DENS_WGSL } from './shaders.js';
import { STRIDE } from './layout.js';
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
  if (t === 0) return bx(x, y, z, sx, sy, sz, g);
  if (t === 3) {
    const k0 = Math.hypot(x / sx, y / sy, z / sz), k1 = Math.hypot(x / (sx * sx), y / (sy * sy), z / (sz * sz));
    return k0 * (k0 - 1) / Math.max(k1, 1e-6);
  }
  if (t === 4) {
    const n = P[o + 11], tr = 2 * sx / n, m0 = Math.min(Math.max(Math.floor((x + sx) / tr), 0), n - 1), m1 = Math.min(m0 + 1, n - 1);
    const h0 = g * (m0 + 1) * 0.5, h1 = g * (m1 + 1) * 0.5;
    return Math.min(bx(x - (tr * (m0 + 0.5) - sx), y - h0, z, tr * 0.5, h0, sz, 0), bx(x - (tr * (m1 + 0.5) - sx), y - h1, z, tr * 0.5, h1, sz, 0));
  }
  const u = a === 0 ? y : x, v = a === 2 ? y : z, w = a === 0 ? x : a === 1 ? y : z, l = Math.hypot(u, v);
  const e0 = t === 2 ? Math.abs(l - (sx + sy) * 0.5) - (sx - sy) * 0.5 : l - sx, e1 = Math.abs(w) - sz;
  const d = Math.min(Math.max(e0, e1), 0) + Math.hypot(Math.max(e0, 0), Math.max(e1, 0));
  return g > 0.5 ? Math.max(d, -y) : d;
};
export function evalDensityCPU(P, count, x, y, z) {
  x = f(x); y = f(y); z = f(z);
  let d = 64;
  for (let i = 0; i < count; i++) {
    const o = i * STRIDE, v = f(sd(P, o, x, y, z)), k = P[o + 2];
    d = f(P[o + 1] < 0.5 ? -sm(-d, v, k) : sm(d, v, k));
  }
  if (Math.abs(d) < 1) { const n = fb(x, y, z); d = f(d + 0.07 * n + 0.012 * Math.sin(y * 9 + n * 4)); }
  return d;
}
// Whole grid: index = i + nx * (j + ny * k), sample at origin + (i,j,k) * vox.
export function evalGridCPU(P, count, [nx, ny, nz], [ox, oy, oz], vox) {
  const D = new Float32Array(nx * ny * nz);
  let n = 0;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++)
    D[n++] = evalDensityCPU(P, count, ox + i * vox, oy + j * vox, oz + k * vox);
  return D;
}
// GPU path (browser only). One dispatch; 320x64x320 f32 = 26 MB fits default buffer limits.
export async function computeField(device, P, count, dims, origin, vox) {
  const mod = device.createShaderModule({ code: DENS_WGSL });
  const info = await mod.getCompilationInfo();
  const errs = info.messages.filter((m) => m.type === 'error');
  if (errs.length) throw new Error('density WGSL: ' + errs.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('; '));
  const pipe = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: mod, entryPoint: 'main' } });
  const bytes = dims[0] * dims[1] * dims[2] * 4;
  const mk = (size, usage, data) => {
    const b = device.createBuffer({ size, usage });
    if (data) device.queue.writeBuffer(b, 0, data);
    return b;
  };
  const ub = mk(32, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  const ud = new ArrayBuffer(32);
  new Uint32Array(ud, 0, 4).set([...dims, count]);
  new Float32Array(ud, 16, 4).set([...origin, vox]);
  device.queue.writeBuffer(ub, 0, ud);
  const pb = mk(Math.max(P.byteLength, 16), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, P);
  const db = mk(bytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
  const rb = mk(bytes, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
  const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [ub, pb, db].map((buffer, binding) => ({ binding, resource: { buffer } })) });
  const e = device.createCommandEncoder(), p = e.beginComputePass();
  p.setPipeline(pipe); p.setBindGroup(0, bg);
  p.dispatchWorkgroups(Math.ceil(dims[0] / 4), Math.ceil(dims[1] / 4), Math.ceil(dims[2] / 4));
  p.end();
  e.copyBufferToBuffer(db, 0, rb, 0, bytes);
  device.queue.submit([e.finish()]);
  await rb.mapAsync(GPUMapMode.READ);
  const out = new Float32Array(rb.getMappedRange().slice(0));
  rb.unmap(); [ub, pb, db, rb].forEach((b) => b.destroy());
  return out;
}
