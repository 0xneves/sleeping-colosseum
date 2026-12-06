export const say = (t) => {
  const m = document.getElementById('m');
  m.textContent = t;
  m.style.display = 'flex';
};
// Returns {device, ctx, format, ts (GPU timestamp queries available)} or null (message shown).
export async function initGPU(canvas) {
  const gpu = navigator.gpu;
  const ad = gpu && (await gpu.requestAdapter());
  if (!ad) return say('This needs a WebGPU browser (Chrome/Edge)');
  const i = ad.info || {};
  window.__gpu = [i.vendor, i.architecture, i.device, i.description].filter(Boolean).join('/') + (ad.isFallbackAdapter ? ' (fallback)' : '');
  const device = await ad.requestDevice({ requiredFeatures: ['timestamp-query', 'rg11b10ufloat-renderable'].filter((f) => ad.features.has(f)) }), ts = device.features.has('timestamp-query'); // never count features: Chrome adds implicit ones
  device.onuncapturederror = (e) => console.error('GPU error: ' + e.error.message); // validation / out-of-memory errors (bind group, WGSL, resources) reach the console, and so the harness
  device.lost.then((i) => say('GPU device lost: ' + (i.message || i.reason)));
  const ctx = canvas.getContext('webgpu');
  const format = gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });
  return { device, ctx, format, ts };
}
export const mkBuf = (d, size, usage, data) => {
  const b = d.createBuffer({ size: (size + 3) & ~3, usage: usage | (data ? GPUBufferUsage.COPY_DST : 0) });
  if (data) d.queue.writeBuffer(b, 0, data);
  return b;
};
