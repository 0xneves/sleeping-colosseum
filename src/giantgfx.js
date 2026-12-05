// GIANT> THE STONE GIANT, GPU side. Pure part (Node-importable): genMesh (weathered megalithic masonry from SH), fitShadow, tremor, giantSpawn. GPU part: makeGiantGfx (own pipelines, shadow map, per-frame upload).
// The mesh is built ONCE at load in mass-LOCAL space (a mass = one box of SH, local y along the bones / the stele axis, local +z forward when standing); every frame only X (position + quaternion per mass) is uploaded.
// Vertex = 11 floats: local position (3), local normal (3), key (mass * 64 + piece), joint distance ey (m to the piece's end ring, 9 = none), dormant-up weight mu, kind (2 stele, 1 drum, 0 other), cavity occlusion ao.
import { X, SH, EV, reset } from './giant.js';
import { MOON } from './light.js';
import { SECTORS } from './quality.js';
import { mkBuf } from './gpu.js';
import { rng, clamp } from './util.js';

const { abs, min, max, floor, ceil, sqrt, sin, cos, exp, hypot, PI } = Math, NM = 17, NV = 11, SZ = 2048, REACH = 0.45; // REACH: the geometry stays within its collider box + this many metres
const hh = (a, b, c, s) => { let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 1103515245) ^ Math.imul(s, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const sm = (t) => t * t * (3 - 2 * t);
const vn = (x, y, z, s) => { const i = floor(x), j = floor(y), k = floor(z), u = sm(x - i), v = sm(y - j), w = sm(z - k); let r = 0; for (let c = 0; c < 8; c++) { const a = c & 1, b = c >> 1 & 1, d = c >> 2; r += hh(i + a, j + b, k + d, s) * (a ? u : 1 - u) * (b ? v : 1 - v) * (d ? w : 1 - w); } return r; };
const fb = (x, y, z, s) => { let r = 0; for (const [a, f, o] of [[0.4, 0.14, 3], [0.3, 0.3, 0], [0.2, 0.85, 1], [0.1, 2.4, 2]]) r += a * vn(x * f, y * f, z * f, s + o); return r; }; // large-scale erosion first: it shapes the silhouette
const cl = (t) => (t < 0 ? -1 : 1) * (1 - (1 - abs(t)) ** 1.7); // lattice spacing: finer toward the edges (chamfers, broken arrises)
const ss = (a, b, x) => sm(clamp((x - a) / (b - a), 0, 1));

// One roughly box- or drum-shaped stone of mass M (module state set by genMesh: M, KD kind, SEED, DU world up per mass; V, F output arrays). pc piece index, h half extents, tp top/bottom size ratio, rd chamfer radius (box) / rim dome fraction (drum), cyl, A erosion amplitude, n lattice, jn open-joint distance on, c centre, tl tilt (x, z rad), brk corner mask, rec hood recess. Absent optional args: 0.
let V, F, DU, M, KD, SEED;
// The surface is the lattice of a cube (welded: one vertex per lattice point), then: taper, chamfer / drum profile, planar bites at the broken corners, noise erosion along the normal (mostly inward), irregular edge pull, tilt.
function piece(pc, [hx, hy, hz], tp, rd, cyl, A, N, jn, c, tl, brk, rec) {
  const [nx, ny, nz] = N, seed = SEED, key = M * 64 + pc; c = c || [0, 0, 0]; tl = tl || [0, 0];
  const id = new Int32Array((nx + 1) * (ny + 1) * (nz + 1)).fill(-1), p = [], base = V.length / NV, at = (a, b, e) => (a * (ny + 1) + b) * (nz + 1) + e;
  const vt = (a, b, e) => {
    const k = at(a, b, e);
    if (id[k] >= 0) return id[k];
    const tx = cl(2 * a / nx - 1), ty = cl(2 * b / ny - 1), tz = cl(2 * e / nz - 1), sat = (abs(tx) == 1) + (abs(ty) == 1) + (abs(tz) == 1), sc = 1 + (tp - 1) * (ty + 1) / 2, ax = hx * sc, az = hz * sc;
    let x, y, z, gx, gy, gz, ed = sat > 1, rl = 0;
    if (!cyl) {
      const r = min(rd, ax * 0.98, hy * 0.98, az * 0.98), px = tx * ax, py = ty * hy, pz = tz * az, ix = max(r - ax, min(ax - r, px)), iy = max(r - hy, min(hy - r, py)), iz = max(r - az, min(az - r, pz)), dx = px - ix, dy = py - iy, dz = pz - iz, l = hypot(dx, dy, dz) || 1;
      gx = dx / l; gy = dy / l; gz = dz / l; x = ix + gx * r; y = iy + gy * r; z = iz + gz * r;
    } else {
      const ux = tx * sqrt(1 - tz * tz / 2), uz = tz * sqrt(1 - tx * tx / 2), f = abs(ty), s = f ** 5, k2 = 1 - rd * s; rl = hypot(ux, uz) || 1;
      x = ux * ax * k2; z = uz * az * k2; y = ty * hy;
      gx = ux / rl * (1 - s); gz = uz / rl * (1 - s); gy = (ty < 0 ? -1 : 1) * s; if (f == 1) { gx = gz = 0; gy = ty; }
      const gl = hypot(gx, gy, gz) || 1; gx /= gl; gy /= gl; gz /= gl; ed = f == 1 && rl > 0.8 || (f > 0.97 && rl > 0.97);
    }
    for (let b2 = 0; b2 < 8; b2++) if (brk >> b2 & 1) { // bite a planar chunk off the corner b2 (noisy plane: a fracture, not a cut)
      const s0 = b2 & 1 ? 1 : -1, s1 = b2 & 2 ? 1 : -1, s2 = b2 & 4 ? 1 : -1, w = s0 * x / ax + s1 * y / hy + s2 * z / az, lim = (cyl ? 2.41 : 3) - 1.5 - 0.35 * (fb(x + 9, y, z, seed + 9) - 0.5);
      if (w > lim) { const e = (w - lim) / 3; x -= s0 * e * ax; y -= s1 * e * hy; z -= s2 * e * az; ed = false; }
    }
    let ao = 1, ey = 9;
    if (rec) { const w = ss(0.15, 0.65, z / az) * (1 - ss(0.35, 0.8, abs(x / ax))) * (1 - ss(0.3, 0.75, abs(y / hy + 0.1))); z -= w * 0.75 * az; ao -= 0.75 * w; }
    let d = fb(x + c[0] + seed * 3.1, y + c[1], z + c[2] - seed, seed) - 0.55;
    d *= A * (d > 0 ? 0.35 : 1); // mostly inward: the arrises and faces wear away, little grows outward (the collider box + REACH holds)
    if (ed) d -= 0.5 * hh(a, b, e, seed) ** 2 * A;
    ao -= min(0.5, max(0, -d) * 1.2);
    x += gx * d; y += gy * d; z += gz * d;
    if (jn) ey = abs(ty) == 1 ? (cyl ? (1 - rl) * hx : min((1 - abs(tx)) * hx, (1 - abs(tz)) * hz)) : (1 - abs(ty)) * hy; // metres to the piece's end ring (the joint line)
    const cz = cos(tl[1]), sz = sin(tl[1]), cx = cos(tl[0]), sx = sin(tl[0]), x1 = x * cz - y * sz, y1 = x * sz + y * cz;
    id[k] = p.length / 5; p.push(x1 + c[0], y1 * cx - z * sx + c[1], y1 * sx + z * cx + c[2], ey, ao);
    return id[k];
  };
  const q = [];
  for (let k = 0; k < 3; k++) for (let sd = 0; sd < 2; sd++) {
    const u = (k + 1) % 3, v = (k + 2) % 3;
    for (let i = 0; i < N[u]; i++) for (let j = 0; j < N[v]; j++) {
      const g = (a, b) => { const t = [0, 0, 0]; t[k] = sd ? N[k] : 0; t[u] = i + a; t[v] = j + b; return vt(t[0], t[1], t[2]); }, p00 = g(0, 0), p10 = g(1, 0), p11 = g(1, 1), p01 = g(0, 1);
      if (sd) q.push(p00, p10, p11, p00, p11, p01); else q.push(p00, p11, p10, p00, p01, p11);
    }
  }
  const nn = new Float64Array(p.length / 5 * 3);
  for (let t = 0; t < q.length; t += 3) {
    const [i, j, k] = [q[t] * 5, q[t + 1] * 5, q[t + 2] * 5], ux = p[j] - p[i], uy = p[j + 1] - p[i + 1], uz = p[j + 2] - p[i + 2], vx = p[k] - p[i], vy = p[k + 1] - p[i + 1], vz = p[k + 2] - p[i + 2], cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    for (const w of [q[t], q[t + 1], q[t + 2]]) { nn[w * 3] += cx; nn[w * 3 + 1] += cy; nn[w * 3 + 2] += cz; }
  }
  for (let i = 0; i < p.length / 5; i++) {
    const l = hypot(nn[i * 3], nn[i * 3 + 1], nn[i * 3 + 2]) || 1, nx2 = nn[i * 3] / l, ny2 = nn[i * 3 + 1] / l, nz2 = nn[i * 3 + 2] / l, du = DU[M];
    V.push(p[i * 5], p[i * 5 + 1], p[i * 5 + 2], nx2, ny2, nz2, key, p[i * 5 + 3], max(0, nx2 * du[0] + ny2 * du[1] + nz2 * du[2]), KD, max(0.25, p[i * 5 + 4]));
  }
  for (const w of q) F.push(base + w);
}
const qrot = (x, y, z, w, v) => { const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]); return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx]; };
const res = (h, d) => clamp(ceil(2 * h / d), 4, 26);
// all masses -> {vb Float32Array, ib Uint32Array}. Uses the DORMANT pose (reset) for the moss that grew while the giant lay down: du = world up in each mass's local frame.
export function genMesh() {
  reset();
  DU = []; V = []; F = [];
  for (let m = 0; m < NM; m++) DU.push(qrot(-X[m * 7 + 3], -X[m * 7 + 4], -X[m * 7 + 5], X[m * 7 + 6], [0, 1, 0]));
  for (M = 0; M < NM; M++) {
    const m = M, [hx, hy, hz, tp, kd, sd, br] = SH.subarray(m * 8, m * 8 + 7), r = rng(sd + 1);
    const end = m > 4 && (m - 5) % 3 == 2, bone = m > 4 && !end, ta = (y) => 1 + (tp - 1) * (y + hy) / (2 * hy);
    KD = m < 2 ? 2 : kd == 1 && bone ? 1 : 0; SEED = sd;
    if (m < 2 || bone) { // a stack of separate stones: courses (stele, legs) or drums (arms), different widths, offsets and tilts, open joints between them
      const N = m < 2 ? 4 : 3, cyl = kd == 1 && bone, gap = 0.13, hs = [];
      let sum = 0; for (let j = 0; j < N; j++) sum += hs[j] = 0.75 + 0.5 * r();
      const hmax = 2 * hy - gap * (N - 1); let y = -hy;
      const mid = ta(0); piece(0, [hx * 0.7 * mid, hy, hz * 0.7 * mid], tp, 0.1, cyl, 0, [3, 8, 3]);
      for (let j = 0; j < N; j++) {
        const hj = hs[j] / sum * hmax, y0 = y, y1 = y + hj, t0 = ta(y0), t1 = ta(y1), mm = (t0 + t1) / 2, wf = 0.8 + 0.2 * r(), ox = (1 - wf) * hx * mm * (r() * 2 - 1), oz = (1 - wf) * hz * mm * (r() * 2 - 1), ends = j == 0 || j == N - 1;
        const nxz = cyl ? clamp(ceil(PI * hx * mm / 2 / 0.42), 4, 9) : res(hx * wf * mm, 0.42);
        piece(j + 1, [hx * wf * mm, hj / 2, hz * wf * mm], t1 / t0, cyl ? (ends ? 0.26 : 0.13) : 0.3 + 0.1 * r(), cyl, 1.7, [nxz, clamp(ceil(hj / 0.45), 4, 10), cyl ? nxz : res(hz * wf * mm, 0.42)], 1, [ox, (y0 + y1) / 2, oz], [(r() - 0.5) * 0.1, (r() - 0.5) * 0.1], (br & (j == 0 ? 0x33 : j == N - 1 ? 0xcc : 0)) | (r() < 0.6 ? 1 << floor(r() * 8) : 0));
        y = y1 + gap;
      }
    } else if (end) { // hand / foot: one broad slab and three finger / toe stones along its front
      piece(1, [hx, hy, hz - 0.45], 1, 0.3, 0, 1, [res(hx, 0.4), 5, res(hz, 0.4)], 0, [0, 0, -0.45], 0, br & 0xcc);
      for (let j = 0; j < 3; j++) { const fh = hy * (0.75 + 0.25 * r()); piece(2 + j, [hx / 3 - 0.05, fh, 0.5], 1, 0.18, 0, 0.7, [5, 4, 4], 0, [(j - 1) * hx * 2 / 3, fh - hy, hz - 0.5]); }
    } else if (kd == 3) piece(0, [hx, hy, hz], tp, 0.9 * min(hx, hz), 0, 1.8, [13, 15, 13], 0, 0, 0, br, 1); // eroded hooded lump with a dark hollow in front
    else piece(0, [hx, hy, hz], 1, 0.38, 0, 1.4, [res(hx, 0.3), 6, res(hz, 0.3)], 0, 0, 0, br | 1 << floor(hh(sd, 3, 3, 3) * 8)); // shoulder lintel: one huge slab, chipped ends
  }
  return { vb: new Float32Array(V), ib: new Uint32Array(F), nv: V.length / NV };
}
// ---- the giant's own moon shadow map: ortho along the moon, fitted to the bounding spheres of the masses plus the arena box in depth (receivers must lie inside 0..1), square, size quantized to 4 m and its origin snapped to whole texels (no shimmer while it moves)
const AXA = (() => { const l = hypot(MOON[2], MOON[0]); return [MOON[2] / l, 0, -MOON[0] / l]; })(), AXC = [MOON[1] * AXA[2] - MOON[2] * AXA[1], MOON[2] * AXA[0] - MOON[0] * AXA[2], MOON[0] * AXA[1] - MOON[1] * AXA[0]], AX = [AXA, AXC, MOON], LO = new Float64Array(3), HI = new Float64Array(3);
const AB = SECTORS[2].box; // arena sector: its corners bound the depth range
export const SHADOW_SIZE = SZ;
// out: Float32Array >= 16 (column-major world -> x,y in [-1,1], z in [0,1], 0 nearest the moon). Allocation-free. Returns the texel size in metres.
export function fitShadow(out) {
  LO.fill(1e9); HI.fill(-1e9);
  for (let m = 0; m < NM; m++) {
    const r = hypot(SH[m * 8], SH[m * 8 + 1], SH[m * 8 + 2]) + 0.6;
    for (let a = 0; a < 3; a++) { const d = X[m * 7] * AX[a][0] + X[m * 7 + 1] * AX[a][1] + X[m * 7 + 2] * AX[a][2]; LO[a] = min(LO[a], d - r); HI[a] = max(HI[a], d + r); }
  }
  for (let c = 0; c < 8; c++) { const d = (c & 1 ? AB[1][0] : AB[0][0]) * MOON[0] + (c & 2 ? AB[1][1] : AB[0][1]) * MOON[1] + (c & 4 ? AB[1][2] : AB[0][2]) * MOON[2]; LO[2] = min(LO[2], d); HI[2] = max(HI[2], d); }
  const s = ceil(max(HI[0] - LO[0], HI[1] - LO[1]) / 4) * 4, t = s / SZ;
  for (let a = 0; a < 2; a++) { const lo = floor(((LO[a] + HI[a]) / 2 - s / 2) / t) * t; LO[a] = lo; HI[a] = lo + s; }
  for (let a = 0; a < 3; a++) {
    const lo = LO[a], hi = HI[a], k = (a < 2 ? 2 : -1) / (hi - lo);
    for (let j = 0; j < 3; j++) out[j * 4 + a] = AX[a][j] * k;
    out[12 + a] = a < 2 ? -(hi + lo) / (hi - lo) : hi / (hi - lo);
  }
  out[3] = out[7] = out[11] = 0; out[15] = 1;
  return t;
}
// ---- footfall camera tremor: out = [vertical m, pitch rad, yaw rad]; each footfall of EV rings for ~1.2 s (6.5 Hz, decaying), strength falls off with the horizontal distance; T = the giant's clock. Allocation-free, deterministic.
const TG = [0.022, 0.0045, 0.0025], TL = [0.04, 0.008, 0.004]; // gain and clamp per channel
export function tremor(out, T, x, z) {
  out[0] = out[1] = out[2] = 0;
  for (let k = 0; k < 8; k++) {
    const s = EV[k * 5 + 4], age = T - EV[k * 5 + 3];
    if (!s || age < 0 || age > 1.5) continue;
    const d = hypot(x - EV[k * 5], z - EV[k * 5 + 2]), a = s / (1 + d * d / 225) * exp(-age * 3.2) * (1 - exp(-age * 30)) * sin(age * 2 * PI * 6.5);
    for (let j = 0; j < 3; j++) out[j] += TG[j] * a;
  }
  for (let j = 0; j < 3; j++) out[j] = min(TL[j], max(-TL[j], out[j]));
}
// ?giant=1: the arena mouth (SECTORS[2].rs, on the flat floor just outside the wake zone) facing the sleeping giant. [x, y, z, yaw]
export const giantSpawn = () => { const s = SECTORS[2].rs; return [s[0], s[1], s[2], Math.atan2(-s[2], 119.5 - s[0])]; };

// ---- GPU. Own pipelines in the scene's WGSL module (entries vg / fg, giantsh.js), own 2048^2 shadow map re-rendered only on frames where a mass moved, premade bind groups.
export function makeGiantGfx(device, mod, HDR) {
  const U = GPUBufferUsage, m = genMesh(), GU = new Float32Array(20), SU = new Float32Array(64), XC = new Float32Array(X.length); // GU: giant light matrix + on flag (binding 16); SU: the shadow pass's own scene uniform (only vp is read)
  const gub = mkBuf(device, 80, U.UNIFORM | U.COPY_DST), sub = mkBuf(device, 256, U.UNIFORM | U.COPY_DST), vb = mkBuf(device, m.vb.byteLength, U.STORAGE, m.vb), ib = mkBuf(device, m.ib.byteLength, U.INDEX, m.ib), xb = mkBuf(device, X.byteLength, U.STORAGE | U.COPY_DST);
  const tx = device.createTexture({ size: [SZ, SZ], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING }), tv = tx.createView();
  const pm = device.createRenderPipeline({ layout: 'auto', primitive: { cullMode: 'back' }, multisample: { count: 4 }, depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' }, vertex: { module: mod, entryPoint: 'vg' }, fragment: { module: mod, entryPoint: 'fg', targets: [{ format: HDR }] } });
  const ps = device.createRenderPipeline({ layout: 'auto', depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less', depthBiasSlopeScale: 2 }, vertex: { module: mod, entryPoint: 'vg' } });
  const e = (b, r) => ({ binding: b, resource: r.size ? { buffer: r } : r }), bgs = device.createBindGroup({ layout: ps.getBindGroupLayout(0), entries: [e(0, sub), e(18, vb), e(19, xb)] });
  const pd = { colorAttachments: [], depthStencilAttachment: { view: tv, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } };
  let bgm, on = 0, dirty = 1;
  return {
    res: [[16, gub], [17, tv]], // appended to every scene pipeline's shared bindings (msh reads the giant shadow)
    bind(ce) { bgm = device.createBindGroup({ layout: pm.getBindGroupLayout(0), entries: [...ce.filter((c) => [0, 2, 3, 8, 9, 10, 11, 12, 15, 16, 17].includes(c[0])).map((c) => e(c[0], c[1])), e(18, vb), e(19, xb)] }); },
    // before the scene pass: re-render the giant shadow when a mass moved. Nothing at all while the camera is far west of the arena.
    pre(enc, camX) {
      const o = camX > 60 ? 1 : 0;
      if (o != on) { on = o; dirty = 1; GU[16] = o; device.queue.writeBuffer(gub, 0, GU); }
      if (!on) return;
      let mv = dirty; for (let i = 0; i < XC.length; i++) if (XC[i] != X[i]) { mv = 1; XC[i] = X[i]; }
      if (!mv) return;
      dirty = 0; fitShadow(GU); for (let i = 0; i < 16; i++) SU[i] = GU[i];
      device.queue.writeBuffer(xb, 0, X); device.queue.writeBuffer(gub, 0, GU); device.queue.writeBuffer(sub, 0, SU);
      const p = enc.beginRenderPass(pd); p.setPipeline(ps); p.setBindGroup(0, bgs); p.setIndexBuffer(ib, 'uint32'); p.drawIndexed(m.ib.length); p.end();
    },
    draw(pass) { if (on) { pass.setPipeline(pm); pass.setBindGroup(0, bgm); pass.setIndexBuffer(ib, 'uint32'); pass.drawIndexed(m.ib.length); } },
  };
}
// <GIANT
