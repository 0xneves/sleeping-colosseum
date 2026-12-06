// Node-only dev tool (never part of the release bundle): a browser-free SOFTWARE preview of the stone giant.
// It seek()s src/giant.js, takes the real mesh of src/giantgfx.js genMesh, applies the mass transforms X, and rasterises it (z-buffer, 2x2 supersampling, perspective exactly like the page:
// half vertical angle = fov, default 0.7) lit by the real moon (src/light.js) with lambert + cold ambient * the mesh's per-vertex AO + a per-stone tint + a hard moon shadow map + rim light, on a night sky,
// with scale references: the flat arena floor ellipse, the stepped tier ring (from arenaGround) and a 1.7 m walker marker. PNGs (zlib only) go to shots/preview/ (git-ignored).
//   node tools/giant-preview.mjs still --state dormant|rise|stand|stride|hold --cam west|mouth|floor|front|eye [--t T] [--walker x,z] [--w 1280 --h 720] [--out file.png]
//   node tools/giant-preview.mjs sheet rise|gait|states [--cam west|mouth|floor|front|3q|riseq] [--n 6] [--cols 3 --w 640 --h 360]   (n = frames of a rise / gait sheet)
//   node tools/giant-preview.mjs all        (the final set: 4 states x 3 standpoints, a front-on standing still, a hold still from the walker's eye, the 3 contact sheets)
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as G from '../src/giant.js';
import { genMesh } from '../src/giantgfx.js';
import { MOON } from '../src/light.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'), OUT = resolve(ROOT, 'shots/preview'), E = 45 / 35, NV = 11;
// timeline of the four states / the rise / one gait cycle (walker fixed at WK). Keep in step with the report.
export const TL = { dormant: 0, rise: 8.7, stand: 17.4, stride: 22.9, hold: 46, rise0: 0.5, rise1: 15.8, gait0: 19.6, gaitLen: 8.5 };
const WK = [86.5, 5.8, -6.3], MOUTH = [84.4, -6.3], FOV = { far: 0.55, mid: 0.8, near: 0.9 };
const args = process.argv.slice(2), flag = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : args[i + 1]; };
const cmd = args[0];

// ---- PNG
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'ascii'); d.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
export function png(rgb, w, h) { // rgb: Uint8Array w*h*3
  const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; Buffer.from(rgb.buffer, rgb.byteOffset + y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1); }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---- tiny digit font for frame labels (3x5)
const DIG = { 0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001', 5: '111100111001111', 6: '111100111101111', 7: '111001001001001', 8: '111101111101111', 9: '111101111001111', '.': '000000000000010', s: '011100010001110', ' ': '0'.repeat(15) };
function label(img, w, h, x0, y0, text, sc = 2) { let x = x0; for (const ch of text) { const g = DIG[ch] || DIG[' ']; for (let i = 0; i < 15; i++) if (g[i] == '1') for (let a = 0; a < sc; a++) for (let b = 0; b < sc; b++) { const px = x + (i % 3) * sc + a, py = y0 + ((i / 3) | 0) * sc + b; if (px < w && py < h) { const o = (py * w + px) * 3; img[o] = 255; img[o + 1] = 230; img[o + 2] = 140; } } x += 4 * sc; } }

// ---- mesh (once): world positions / normals per vertex per frame
const mesh = genMesh(), NVT = mesh.nv, vb = mesh.vb, ib = mesh.ib;
const nM = G.X.length / 7;
const hs = (n) => { let h = Math.imul(n + 7, 374761393); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const tintOf = (key) => 0.78 + 0.44 * hs(key | 0); // per-stone tint (the page's shader has its own per-key tone hr(ky))
const WP = new Float32Array(NVT * 3), WN = new Float32Array(NVT * 3);
function poseMesh() {
  for (let i = 0; i < NVT; i++) {
    const m = Math.floor(vb[i * NV + 6] / 64), o = m * 7, qx = G.X[o + 3], qy = G.X[o + 4], qz = G.X[o + 5], qw = G.X[o + 6];
    for (let s = 0; s < 2; s++) {
      const v = [vb[i * NV + 3 * s], vb[i * NV + 3 * s + 1], vb[i * NV + 3 * s + 2]], tx = 2 * (qy * v[2] - qz * v[1]), ty = 2 * (qz * v[0] - qx * v[2]), tz = 2 * (qx * v[1] - qy * v[0]);
      const r = [v[0] + qw * tx + qy * tz - qz * ty, v[1] + qw * ty + qz * tx - qx * tz, v[2] + qw * tz + qx * ty - qy * tx];
      const A = s ? WN : WP; for (let k = 0; k < 3; k++) A[i * 3 + k] = r[k] + (s ? 0 : G.X[o + k]);
    }
  }
}

// ---- static scene triangles: floor ellipse, tier ring (stepped, from arenaGround), walker marker. Per vertex: x y z nx ny nz ao tint kind (kind 1 stone, 2 floor, 3 ring, 4 marker)
function quad(T, a, b, c, d, n, kind, tint) { for (const t of [[a, b, c], [a, c, d]]) for (const p of t) T.push(p[0], p[1], p[2], n[0], n[1], n[2], 1, tint, kind); }
function staticScene(wk, cam) {
  const T = [], P = (r, th, y) => [108 + r * Math.cos(th), y, r * Math.sin(th) / E];
  const NA = 96, y0 = 5.8;
  for (let a = 0; a < NA; a++) { const t0 = a / NA * 2 * Math.PI, t1 = (a + 1) / NA * 2 * Math.PI; // floor: concentric cells so the shadow / light vary per fragment
    for (let k = 0; k < 10; k++) { const r0 = k * 2.5, r1 = (k + 1) * 2.5; quad(T, P(r0, t0, y0), P(r1, t0, y0), P(r1, t1, y0), P(r0, t1, y0), [0, 1, 0], 2, 1); }
    for (let k = 0; k < 18; k++) { // tiers: top of step k, riser at its inner edge
      const r0 = 25 + k * 1.01, r1 = r0 + 1.01, h = G.arenaGround(108 + (r0 + 0.5) * Math.cos((t0 + t1) / 2), (r0 + 0.5) * Math.sin((t0 + t1) / 2) / E), hp = k ? h - 0.33 : y0, tn = (a + k) & 1 ? 0.9 : 1.05;
      quad(T, P(r0, t0, h), P(r1, t0, h), P(r1, t1, h), P(r0, t1, h), [0, 1, 0], 3, tn);
      const c = (t0 + t1) / 2, n = [-Math.cos(c), 0, -Math.sin(c) * E]; quad(T, P(r0, t0, hp), P(r0, t1, hp), P(r0, t1, h), P(r0, t0, h), n, 3, tn);
    }
  }
  const bx = (cx, cz, hw, y0b, y1b) => { const f = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0]]; const c = (sx, sy, sz) => [cx + sx * hw, sy > 0 ? y1b : y0b, cz + sz * hw];
    quad(T, c(-1, 0, 1), c(1, 0, 1), c(1, 1, 1), c(-1, 1, 1), f[0], 4, 1); quad(T, c(1, 0, -1), c(-1, 0, -1), c(-1, 1, -1), c(1, 1, -1), f[1], 4, 1); quad(T, c(1, 0, 1), c(1, 0, -1), c(1, 1, -1), c(1, 1, 1), f[2], 4, 1); quad(T, c(-1, 0, -1), c(-1, 0, 1), c(-1, 1, 1), c(-1, 1, -1), f[3], 4, 1); quad(T, c(-1, 1, 1), c(1, 1, 1), c(1, 1, -1), c(-1, 1, -1), f[4], 4, 1); };
  if (Math.hypot(wk[0] - cam.p[0], wk[2] - cam.p[2]) > 3) bx(wk[0], wk[2], 0.3, wk[1], wk[1] + 1.7); // not when it would fill the lens
  return new Float32Array(T);
}

// ---- rasteriser
function makeRaster(W, H) {
  const Z = new Float32Array(W * H), C = new Float32Array(W * H * 3);
  return { W, H, Z, C, clear(sky) { Z.fill(1e9); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 3, s = sky(x, y); C[o] = s[0]; C[o + 1] = s[1]; C[o + 2] = s[2]; } } };
}
// tri in screen space: arrays [sx, sy, depth, invw] x3; frag(px, py, depth, b0, b1, b2) called when the depth test passes (perspective-correct barycentrics b*)
function tri(R, a, b, c, frag) {
  const { W, H, Z } = R, x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], c[0]))), y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
  const d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]); if (!d || x1 < x0 || y1 < y0) return; const id = 1 / d;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const px = x + 0.5, py = y + 0.5, w1 = ((px - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (py - a[1])) * id, w2 = ((b[0] - a[0]) * (py - a[1]) - (px - a[0]) * (b[1] - a[1])) * id, w0 = 1 - w1 - w2;
    if (w0 < 0 || w1 < 0 || w2 < 0) continue;
    const iw = w0 * a[3] + w1 * b[3] + w2 * c[3], z = 1 / iw, o = y * W + x; if (z >= Z[o]) continue;
    Z[o] = z; frag(o, z, w0 * a[3] * z, w1 * b[3] * z, w2 * c[3] * z);
  }
}

// ---- shadow map: ortho along the moon, the giant only
const AXA = (() => { const l = Math.hypot(MOON[2], MOON[0]); return [MOON[2] / l, 0, -MOON[0] / l]; })(), AXC = [MOON[1] * AXA[2] - MOON[2] * AXA[1], MOON[2] * AXA[0] - MOON[0] * AXA[2], MOON[0] * AXA[1] - MOON[1] * AXA[0]];
const SM = 1024;
function shadowMap() {
  let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (let i = 0; i < NVT; i++) for (const [k, A] of [[0, AXA], [1, AXC], [2, MOON]]) { const d = WP[i * 3] * A[0] + WP[i * 3 + 1] * A[1] + WP[i * 3 + 2] * A[2]; lo[k] = Math.min(lo[k], d); hi[k] = Math.max(hi[k], d); }
  const R = makeRaster(SM, SM), sx = (SM - 2) / (hi[0] - lo[0]), sy = (SM - 2) / (hi[1] - lo[1]);
  R.Z.fill(1e9); const P = new Array(3);
  for (let t = 0; t < ib.length; t += 3) {
    for (let k = 0; k < 3; k++) { const v = ib[t + k] * 3, x = WP[v], y = WP[v + 1], z = WP[v + 2]; P[k] = [1 + (x * AXA[0] + y * AXA[1] + z * AXA[2] - lo[0]) * sx, 1 + (x * AXC[0] + y * AXC[1] + z * AXC[2] - lo[1]) * sy, x * MOON[0] + y * MOON[1] + z * MOON[2], 1]; }
    tri(R, P[0], P[1], P[2], (o, z) => { R.Z[o] = z; });
  }
  return { Z: R.Z, lo, hi, sx, sy };
}
// hard shadow: 3x3 PCF (so the edge is not a staircase)
function lit(sm, x, y, z) {
  const u = 1 + (x * AXA[0] + y * AXA[1] + z * AXA[2] - sm.lo[0]) * sm.sx, v = 1 + (x * AXC[0] + y * AXC[1] + z * AXC[2] - sm.lo[1]) * sm.sy, dp = x * MOON[0] + y * MOON[1] + z * MOON[2];
  if (u < 1 || v < 1 || u >= SM - 1 || v >= SM - 1) return 1; let s = 0;
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) s += sm.Z[((v | 0) + b) * SM + (u | 0) + a] < dp - 0.35 ? 0 : 1;
  return s / 9;
}

// ---- one frame at time T: returns Uint8Array w*h*3
const SKY = (x, y, W, H) => { const t = y / H; return [0.012 + 0.02 * t, 0.02 + 0.03 * t, 0.05 + 0.07 * t]; };
export function renderFrame(T, cam, wk, W, H, SS = 2) {
  G.seek(T, wk[0], wk[1], wk[2]); poseMesh();
  const sm = shadowMap(), st = staticScene(wk, cam), w = W * SS, h = H * SS, R = makeRaster(w, h);
  const { p, yaw, pitch, fov } = cam, cp = Math.cos(pitch), f = [cp * Math.cos(yaw), Math.sin(pitch), cp * Math.sin(yaw)], rl = Math.hypot(f[2], f[0]), r = [-f[2] / rl, 0, f[0] / rl], up = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]], tn = 1 / Math.tan(fov);
  R.clear((x, y) => SKY(x, y, w, h));
  const sc = (x, y, z) => { const dx = x - p[0], dy = y - p[1], dz = z - p[2], dp = dx * f[0] + dy * f[1] + dz * f[2]; if (dp < 0.1) return null; const rx = dx * r[0] + dy * r[1] + dz * r[2], ry = dx * up[0] + dy * up[1] + dz * up[2]; return [w / 2 + rx / dp * tn * h / 2, h / 2 - ry / dp * tn * h / 2, dp, 1 / dp]; };
  const mo = MOON, shade = (wx, wy, wz, nx, ny, nz, ao, tint, kind, mu) => {
    const dx = wx - p[0], dy = wy - p[1], dz = wz - p[2], dl = Math.hypot(dx, dy, dz) || 1, vx = -dx / dl, vy = -dy / dl, vz = -dz / dl;
    const nl = nx * mo[0] + ny * mo[1] + nz * mo[2], sh = nl > 0 ? lit(sm, wx, wy, wz) : 1, lam = Math.max(0, nl) * sh, base = kind == 1 ? [0.50, 0.47, 0.43] : kind == 2 ? [0.15, 0.15, 0.15] : kind == 3 ? [0.17, 0.17, 0.17] : [1, 0.6, 0.2];
    if (kind == 4) return [1.2, 0.7, 0.25]; const gm = kind == 1 ? Math.max(0, mu) * 0.5 : 0, k = tint * (kind == 1 ? 1 : 1);
    const rim = Math.pow(1 - Math.max(0, nx * vx + ny * vy + nz * vz), 4) * (0.3 + 0.7 * Math.max(0, ny * 0.6 + nl * 0.8)) * (kind == 1 ? 1 : 0.3);
    const amb = [0.06, 0.085, 0.14], sk = 0.6 + 0.4 * ny, ec = [0.5 + 0.5 * (1 - gm), 0.5 + 0.5 * (1 + gm * 0.4), 0.5], out = [];
    for (let c = 0; c < 3; c++) { const cm = [0.78, 0.9, 1.1][c]; out.push(base[c] * k * (1 - gm * 0.1 * (c != 1)) * (lam * 1.25 * cm * 0.55 + amb[c] * sk * ao * (kind == 1 ? 2.8 : 1.6) + (kind == 1 ? 0.07 * Math.max(0, nx * vx + ny * vy + nz * vz) * ao * [0.8, 0.9, 1][c] : 0)) + [0.03, 0.05, 0.1][c] * rim * 1.5 * ao); }
    const fog = 1 - Math.exp(-dl / 700); for (let c = 0; c < 3; c++) out[c] = out[c] * (1 - fog) + SKY(0, h * 0.6, w, h)[c] * fog + 0; void ec; return out;
  };
  // static
  const sv = new Array(3);
  for (let t = 0; t < st.length; t += 27) {
    let ok = 1; for (let k = 0; k < 3; k++) { const o = t + k * 9; sv[k] = sc(st[o], st[o + 1], st[o + 2]); if (!sv[k]) ok = 0; }
    if (!ok) continue; const kind = st[t + 8];
    tri(R, sv[0], sv[1], sv[2], (o, z, b0, b1, b2) => { const A = (c) => st[t + c] * b0 + st[t + 9 + c] * b1 + st[t + 18 + c] * b2; const nn = [st[t + 3], st[t + 4], st[t + 5]]; const col = shade(A(0), A(1), A(2), nn[0], nn[1], nn[2], 1, A(7), kind, 0); R.C[o * 3] = col[0]; R.C[o * 3 + 1] = col[1]; R.C[o * 3 + 2] = col[2]; });
  }
  // giant
  const pv = new Array(NVT);
  for (let i = 0; i < NVT; i++) pv[i] = sc(WP[i * 3], WP[i * 3 + 1], WP[i * 3 + 2]);
  const tints = new Float32Array(NVT); for (let i = 0; i < NVT; i++) tints[i] = tintOf(vb[i * NV + 6]);
  for (let t = 0; t < ib.length; t += 3) {
    const a = ib[t], b = ib[t + 1], c = ib[t + 2], A = pv[a], B = pv[b], C = pv[c]; if (!A || !B || !C) continue;
    tri(R, A, B, C, (o, z, b0, b1, b2) => {
      const I = (k) => k, V = (k, ch) => vb[a * NV + ch] * b0 + vb[b * NV + ch] * b1 + vb[c * NV + ch] * b2, W3 = (arr, k) => arr[a * 3 + k] * b0 + arr[b * 3 + k] * b1 + arr[c * 3 + k] * b2; void I;
      let nx = W3(WN, 0), ny = W3(WN, 1), nz = W3(WN, 2); const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const col = shade(W3(WP, 0), W3(WP, 1), W3(WP, 2), nx, ny, nz, V(0, 10), tints[a] * b0 + tints[b] * b1 + tints[c] * b2, 1, V(0, 8));
      R.C[o * 3] = col[0]; R.C[o * 3 + 1] = col[1]; R.C[o * 3 + 2] = col[2];
    });
  }
  const out = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) { let s = 0; for (let a = 0; a < SS; a++) for (let b = 0; b < SS; b++) s += R.C[((y * SS + a) * w + x * SS + b) * 3 + c]; s /= SS * SS; out[(y * W + x) * 3 + c] = Math.max(0, Math.min(255, Math.round(255 * Math.pow(Math.min(1, s), 1 / 2.2)))); }
  return out;
}

// ---- cameras (same standpoints as tools/shots.mjs)
const aim = (pos, t, fov) => ({ p: pos, yaw: Math.atan2(t[2] - pos[2], t[0] - pos[0]), pitch: Math.atan2(t[1] - pos[1], Math.hypot(t[0] - pos[0], t[2] - pos[2])), fov });
function gstate(T, wk) { G.seek(T, wk[0], wk[1], wk[2]); let cx = 0, cy = 0, cz = 0; const n = G.X.length / 7; for (let i = 0; i < n; i++) { cx += G.X[i * 7] / n; cy += G.X[i * 7 + 1] / n; cz += G.X[i * 7 + 2] / n; } return { cx, cy, cz, top: G.ST[G.I.HTOP] }; }
function camera(name, T, wk) {
  const g = gstate(T, wk), tgt = [g.cx, Math.max(g.cy, g.top * 0.55), g.cz];
  if (name == 'front') return aim([MOUTH[0], 7.5, g.cz], [g.cx, 13, g.cz], 0.6); // front-on from the arena mouth, level with the giant's lateral position
  if (name == 'eye') return aim([wk[0], wk[1] + 1.7, wk[2]], [g.cx - 6, g.top * 0.75, g.cz], FOV.near); // the walker's own eye
  if (name == 'west') return aim([66.4, 12.4, 5.7], tgt, FOV.far); // west top tier
  if (name == 'mouth') return aim([84.4, 7.5, -6.3], tgt, FOV.mid); // arena mouth
  if (name == '3q' || name == 'riseq') { // strips: ONE fixed three-quarter camera per strip (it does not follow the giant): from the walker's side, 24 m in front of the giant's position at the strip's start / middle
    const f = gstate(name == '3q' ? TL.gait0 + TL.gaitLen / 2 : 12, wk), z = name == '3q' ? 14 : -14; return name == '3q' ? aim([f.cx - 21, 7.5, f.cz + z], [f.cx - 2, 11, f.cz], 0.75) : aim([f.cx - 30, 9, f.cz + z * 0.7], [f.cx - 2, 10, f.cz], 0.75);
  }
  // floor: 10 m horizontal from the nearest mass, eye 1.7 m, looking up at the figure
  let q = MOUTH; for (let k = 0; k <= 200; k++) { const x = MOUTH[0] + (g.cx - MOUTH[0]) * k / 200, z = MOUTH[1] + (g.cz - MOUTH[1]) * k / 200; q = [x, z]; if (G.near(x, z) <= 10) break; }
  return aim([q[0], G.arenaGround(q[0], q[1]) + 1.7, q[1]], [g.cx, Math.max(g.cy, g.top * 0.8), g.cz], FOV.near);
}
function save(name, rgb, w, h) { mkdirSync(OUT, { recursive: true }); const f = name.startsWith('/') ? name : resolve(OUT, name); writeFileSync(f, png(rgb, w, h)); console.log(f); return f; }
function sheet(name, frames, cols, W, H, wk) { // frames: [{ T, cam }]
  const rows = Math.ceil(frames.length / cols), SW = W * cols, SHh = H * rows, img = new Uint8Array(SW * SHh * 3);
  frames.forEach((fr, i) => { const im = renderFrame(fr.T, fr.cam || camera(fr.camName, fr.T, wk), wk, W, H), ox = (i % cols) * W, oy = ((i / cols) | 0) * H; for (let y = 0; y < H; y++) img.set(im.subarray(y * W * 3, (y + 1) * W * 3), ((oy + y) * SW + ox) * 3); label(img, SW, SHh, ox + 6, oy + 6, fr.label || fr.T.toFixed(1) + 's'); });
  return save(name, img, SW, SHh);
}
const W0 = +flag('w', 1280), H0 = +flag('h', 720), wk = flag('walker', null) ? flag('walker').split(',').map(Number) : [WK[0], WK[2]];
const WKP = [wk[0], 5.8, wk[1]];
const stT = (s) => TL[s], NF = +flag('n', 6);
if (cmd == 'still') {
  const state = flag('state', 'stand'), T = flag('t', null) != null ? +flag('t') : stT(state), cn = flag('cam', 'west');
  save(flag('out', `still-${state}-${cn}.png`), renderFrame(T, camera(cn, T, WKP), WKP, W0, H0), W0, H0);
} else if (cmd == 'sheet') {
  const kind = flag('sheet', args[1] || 'states'), cols = +flag('cols', 3), W = +flag('w', 640), H = +flag('h', 360), cn = flag('cam', null);
  if (kind == 'rise') sheet(flag('out', 'sheet-rise.png'), Array.from({ length: NF }, (_, k) => { const T = TL.rise0 + (TL.rise1 - TL.rise0) * k / (NF - 1); return { T, cam: camera(cn || 'riseq', T, WKP) }; }), cols, W, H, WKP);
  else if (kind == 'gait') sheet(flag('out', 'sheet-gait.png'), Array.from({ length: NF }, (_, k) => { const T = TL.gait0 + TL.gaitLen * k / NF; return { T, cam: camera(cn || '3q', T, WKP) }; }), cols, W, H, WKP);
  else sheet(flag('out', 'sheet-states.png'), ['dormant', 'rise', 'stand', 'stride', 'hold'].map((s) => ({ T: TL[s], camName: cn || 'west', label: s[0] + ' ' + TL[s] + 's' })), 3, W, H, WKP);
} else if (cmd == 'all') {
  for (const s of ['dormant', 'rise', 'stand', 'stride']) for (const cn of ['west', 'mouth', 'floor']) save(`still-${s}-${cn}.png`, renderFrame(TL[s], camera(cn, TL[s], WKP), WKP, W0, H0), W0, H0);
  save('still-stand-front.png', renderFrame(TL.stand, camera('front', TL.stand, WKP), WKP, W0, H0), W0, H0);
  save('still-hold-eye.png', renderFrame(TL.hold, camera('eye', TL.hold, WKP), WKP, W0, H0), W0, H0); // the walker's own eye (86.5, 1.7 m) at the stop distance
  const W = 640, H = 360;
  sheet('sheet-rise.png', Array.from({ length: 6 }, (_, k) => { const T = TL.rise0 + (TL.rise1 - TL.rise0) * k / 5; return { T, cam: camera('riseq', T, WKP) }; }), 3, W, H, WKP);
  sheet('sheet-gait.png', Array.from({ length: 6 }, (_, k) => { const T = TL.gait0 + TL.gaitLen * k / 6; return { T, cam: camera('3q', T, WKP) }; }), 3, W, H, WKP);
  sheet('sheet-states.png', ['dormant', 'rise', 'stand', 'stride', 'hold'].map((s) => ({ T: TL[s], camName: 'west', label: s[0] + ' ' + TL[s] + 's' })), 3, W, H, WKP);
} else if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log('usage: node tools/giant-preview.mjs still|sheet|all (see the header of this file)'); // silent when imported (tools/shots.mjs shares TL)
