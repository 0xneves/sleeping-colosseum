import { SOLID_WGSL } from './shaders.js';
import { mkBuf } from './gpu.js';
import { bakeNoise } from './bake.js';
import { FOG } from './quality.js';
import { STRIDE } from './layout.js';

const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
const MOON = norm([-0.5, 0.7, 0.45]); // toward the moon: steep, drops through the ceiling breach
const MC = [0.75, 0.88, 1.2]; // pale blue-silver key (neutral readable light, replaced by the light slice)
const AMB = [0.09, 0.12, 0.19, 0.008]; // lifted cool hemisphere ambient + fog density
const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };

export async function makeRenderer({ device, ctx, format }, canvas, mesh, vb, hall, dec) {
  const mod = device.createShaderModule({ code: SOLID_WGSL });
  const err = (await mod.getCompilationInfo()).messages.filter((m) => m.type === 'error');
  if (err.length) throw new Error('solid WGSL: ' + err.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('; '));
  const base = { layout: 'auto', primitive: { cullMode: 'back', frontFace: 'ccw' }, multisample: { count: 4 }, depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' } };
  const pipe = device.createRenderPipeline({ ...base, primitive: { cullMode: 'none' }, vertex: { module: mod, entryPoint: 'vs', buffers: [] }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format }] } });
  const pi = device.createRenderPipeline({ ...base, vertex: { module: mod, entryPoint: 'vi' }, fragment: { module: mod, entryPoint: 'fi', targets: [{ format }] } });
  const ib = mkBuf(device, mesh.idx.byteLength, GPUBufferUsage.STORAGE, mesh.idx);
  const ub = mkBuf(device, 144, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  const pb = mkBuf(device, Math.max(hall.prims.byteLength, 16), GPUBufferUsage.STORAGE, hall.prims);
  const smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat' });
  const tex = await bakeNoise(device);
  const ce = [ub, pb, tex, smp].map((b, binding) => ({ binding, resource: binding > 1 ? b : { buffer: b } })); // bindings shared by both passes
  const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [...ce, { binding: 4, resource: { buffer: ib } }, { binding: 5, resource: { buffer: vb } }] });
  const ibuf = mkBuf(device, dec.inst.byteLength, GPUBufferUsage.STORAGE, dec.inst), gbuf = mkBuf(device, dec.geo.byteLength, GPUBufferUsage.STORAGE, dec.geo);
  const bgi = device.createBindGroup({ layout: pi.getBindGroupLayout(0), entries: [...ce, { binding: 6, resource: { buffer: ibuf } }, { binding: 7, resource: { buffer: gbuf } }] });
  const U = new Float32Array(36);
  U.set([...MOON, hall.count, ...MC, 0, ...AMB, ...FOG], 20);
  let z0 = 0; while (z0 < hall.count && hall.prims[z0 * STRIDE] !== 5) z0++; // ZONE records trail the geometry
  U[19] = z0;
  let depth, msaa;
  // Returns number of cull cells drawn.
  return (cam) => {
    const W = canvas.width, H = canvas.height;
    if (!depth || depth.width != W || depth.height != H) {
      depth && (depth.destroy(), msaa.destroy());
      depth = device.createTexture({ size: [W, H], format: 'depth24plus', sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT });
      msaa = device.createTexture({ size: [W, H], format, sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT });
    }
    const { p, yaw, pitch } = cam, cp = Math.cos(pitch);
    const f = [cp * Math.cos(yaw), Math.sin(pitch), cp * Math.sin(yaw)];
    const r = norm([-f[2], 0, f[0]]), up = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const d = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const V = [r[0], up[0], -f[0], 0, r[1], up[1], -f[1], 0, r[2], up[2], -f[2], 0, -d(r, p), -d(up, p), d(f, p), 1];
    const t = 1 / Math.tan(cam.fov || 0.6), n = 0.1, z = 120;
    const vp = mul([t * H / W, 0, 0, 0, 0, t, 0, 0, 0, 0, z / (n - z), -1, 0, 0, z * n / (n - z), 0], V);
    U.set(vp, 0); U.set(p, 16);
    device.queue.writeBuffer(ub, 0, U);
    const row = (i) => [vp[i], vp[4 + i], vp[8 + i], vp[12 + i]];
    const [r0, r1, r2, r3] = [0, 1, 2, 3].map(row);
    const pl = [r3.map((x, i) => x + r0[i]), r3.map((x, i) => x - r0[i]), r3.map((x, i) => x + r1[i]), r3.map((x, i) => x - r1[i]), r2, r3.map((x, i) => x - r2[i])];
    const enc = device.createCommandEncoder();
    const pass = enc.beginRenderPass({
      colorAttachments: [{ view: msaa.createView(), resolveTarget: ctx.getCurrentTexture().createView(), clearValue: FOG, loadOp: 'clear', storeOp: 'discard' }],
      depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    pass.setPipeline(pipe); pass.setBindGroup(0, bg); 
    let k = 0;
    for (const c of mesh.cells)
      if (pl.every((q) => q[0] * (q[0] > 0 ? c.max[0] : c.min[0]) + q[1] * (q[1] > 0 ? c.max[1] : c.min[1]) + q[2] * (q[2] > 0 ? c.max[2] : c.min[2]) + q[3] >= 0)) { pass.draw(c.count, 1, c.first); k++; }
    pass.setPipeline(pi); pass.setBindGroup(0, bgi); // instanced blocks: one draw per shape; a shadow pass re-issues these with its own uniform buffer
    for (const [n, f, c, i] of dec.draws) c && pass.draw(n, c, f, i);
    pass.end();
    device.queue.submit([enc.finish()]);
    return k;
  };
}

// Debug fly camera: click = pointer lock (or drag), WASD + Q/E, Shift = fast.
export function flyCam(canvas, p = [-10, 1.7, 0]) {
  const cam = { p, yaw: 0, pitch: 0 }, keys = {};
  addEventListener('keydown', (e) => (keys[e.code] = 1));
  addEventListener('keyup', (e) => (keys[e.code] = 0));
  canvas.onclick = () => canvas.requestPointerLock && canvas.requestPointerLock();
  addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== canvas && !(e.buttons & 1)) return;
    cam.yaw += e.movementX * 0.0025;
    cam.pitch = Math.max(-1.5, Math.min(1.5, cam.pitch - e.movementY * 0.0025));
  });
  cam.set = (o) => { cam.p = [...o.position]; cam.yaw = o.yaw; cam.pitch = o.pitch; cam.fov = o.fov; };
  cam.step = (dt) => {
    const s = dt * (keys.ShiftLeft ? 12 : 4), k = (c) => (keys[c] ? 1 : 0), cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
    const fw = k('KeyW') - k('KeyS'), rt = k('KeyD') - k('KeyA');
    cam.p = [cam.p[0] + (cy * fw - sy * rt) * s, cam.p[1] + (k('KeyE') - k('KeyQ')) * s, cam.p[2] + (sy * fw + cy * rt) * s];
  };
  return cam;
}
