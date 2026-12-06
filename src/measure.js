// DEV-only measurement helpers (imported by main.js behind `if (DEV)`, so the release bundle drops this module). Pure: no DOM, Node-importable.
// pct / stats: frame-time statistics. texBytes / bufBytes / memSum: byte estimates of GPU resources. trackDevice: live GPU buffer + texture accounting.
export const pct = (a, p) => { // nearest-rank percentile (p in 0..100) of a numeric list, null when empty
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p / 100 * s.length) - 1))];
};
// { n, p50, p95, max, over16_6, over33_3 } of frame times in ms (null stats when empty)
export const stats = (a) => ({ n: a.length, p50: pct(a, 50), p95: pct(a, 95), max: a.length ? Math.max(...a) : null, over16_6: a.filter((x) => x > 16.6).length, over33_3: a.filter((x) => x > 33.3).length });
export const rnd = (o, d = 2) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v == 'number' ? Math.round(v * 10 ** d) / 10 ** d : v])); // round every number of a flat object
export const MB = (b) => Math.round(b / 1048.576) / 1000; // bytes -> MB (2^20), 3 decimals
// Bytes per texel of the formats the page uses (anything else counts as 4 and is listed in `unknown`).
export const BPT = { r8unorm: 1, r16float: 2, rg16float: 4, rgba8unorm: 4, 'rgba8unorm-srgb': 4, bgra8unorm: 4, 'bgra8unorm-srgb': 4, r32float: 4, rgba16float: 8, rgba32float: 16, rg11b10ufloat: 4, depth16unorm: 2, depth24plus: 4, depth32float: 4, 'depth24plus-stencil8': 4 };
// Estimated bytes of a texture descriptor: all mip levels, times the sample count (MSAA), times the texel size. size: [w, h?, d?] or {width, height, depthOrArrayLayers}.
export const texBytes = ({ size, format, dimension = '2d', sampleCount = 1, mipLevelCount = 1 }) => {
  let [w, h, d] = Array.isArray(size) ? size : [size.width, size.height, size.depthOrArrayLayers];
  h ??= 1; d ??= 1;
  let t = 0;
  for (let m = 0; m < mipLevelCount; m++) {
    t += Math.max(1, w >> m) * Math.max(1, h >> m) * (dimension == '3d' ? Math.max(1, d >> m) : d);
  }
  return t * sampleCount * (BPT[format] ?? 4);
};
export const bufBytes = ({ size }) => size;
// Usage flags (GPUBufferUsage / GPUTextureUsage values, written out so Node needs no WebGPU globals).
const BU = { MAP_READ: 1, VERTEX: 32, UNIFORM: 64, STORAGE: 128, QUERY_RESOLVE: 512 }, TU = { TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 };
export const bufKind = (u) => (u & BU.VERTEX ? 'vertex buffers' : u & BU.STORAGE ? 'storage buffers (index, prims, instances, geometry)' : u & BU.UNIFORM ? 'uniform buffers' : u & BU.MAP_READ ? 'readback staging' : u & BU.QUERY_RESOLVE ? 'timestamp' : 'other buffers');
export const texKind = ({ dimension = '2d', format, usage, sampleCount = 1 }) =>
  dimension == '3d' ? (format == 'r16float' ? 'density textures' : usage & TU.STORAGE_BINDING ? 'noise / detail textures' : 'openness textures')
    : format.startsWith('depth') && sampleCount == 1 && usage & TU.TEXTURE_BINDING ? 'shadow map'
      : usage & TU.RENDER_ATTACHMENT ? 'render targets' : 'noise / detail textures';
// Sum [{kind, bytes}] -> { total, by: { kind: bytes }, n }.
export const memSum = (items) => { const by = {}; let total = 0; for (const { kind, bytes } of items) { by[kind] = (by[kind] || 0) + bytes; total += bytes; } return { total, by, n: items.length }; };
// Wrap device.createBuffer / createTexture so every live resource is known (destroy() unregisters). snapshot() -> memSum of the live set + the unknown formats;
// peak() -> the highest live total seen since the last resetPeak() (transient buffers included). Estimates, not driver numbers.
export const trackDevice = (device) => {
  const live = new Map(), unknown = new Set();
  let total = 0, top = 0;
  const reg = (o, kind, bytes) => {
    live.set(o, { kind, bytes }); total += bytes; top = Math.max(top, total);
    const d = o.destroy.bind(o);
    o.destroy = () => { if (live.delete(o)) total -= bytes; d(); };
    return o;
  };
  const cb = device.createBuffer.bind(device), ct = device.createTexture.bind(device);
  device.createBuffer = (d) => reg(cb(d), bufKind(d.usage), bufBytes(d));
  device.createTexture = (d) => { if (!(d.format in BPT)) unknown.add(d.format); return reg(ct(d), texKind(d), texBytes(d)); };
  return { snapshot: () => ({ ...memSum([...live.values()]), unknown: [...unknown] }), peak: () => top, resetPeak: () => (top = total) };
};
