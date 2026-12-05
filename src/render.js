import { SOLID_WGSL, POST_WGSL } from './shaders.js';
import { mkBuf } from './gpu.js';
import { bakeNoise } from './bake.js';
import { STRIDE } from './layout.js';
import { MOON, POOL, lightMatrix } from './light.js';
import { S1_DIMS, VOX, OPEN_STEP, NFF, NMT } from './quality.js';
import { norm, cross, dot } from './util.js';

const MC = [.98, .95, .91]; // moon key colour (linear HDR, neutral silver; the shafts tint it cold in post)
const AMB = [0.11, 0.19, 0.29, 0]; // night-sky ambient (linear), scaled by openness in the shader
const BOUNCE = 0.4; // fake bounce strength off the moon pool
const HDR = 'rgba16float'; // scene colour; alpha = view distance in metres (sky = 120), resolved from the 4x MSAA target
const NB = 4; // bloom levels (1/2 .. 1/16 resolution)
const SMS = 4096; // baked moon shadow map size
const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };

// D = the CPU density grid (S1_DIMS), uploaded as r16f for the openness / contact-AO taps. Returns draw(cam); draw.light = what the V2-b shafts pass needs.
export async function makeRenderer({ device, ctx, format }, canvas, mesh, vb, hall, dec, D) {
  const mod = device.createShaderModule({ code: SOLID_WGSL });
  const err = (await mod.getCompilationInfo()).messages.filter((m) => m.type === 'error');
  if (err.length) throw new Error('solid WGSL: ' + err.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('; '));
  const post = device.createShaderModule({ code: POST_WGSL });
  const err2 = (await post.getCompilationInfo()).messages.filter((m) => m.type === 'error');
  if (err2.length) throw new Error('post WGSL: ' + err2.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('; '));
  const ds = (f, w = true, c = 'less') => ({ format: f, depthWriteEnabled: w, depthCompare: c });
  const base = { layout: 'auto', primitive: { cullMode: 'back', frontFace: 'ccw' }, multisample: { count: 4 }, depthStencil: ds('depth24plus') };
  const pipe = device.createRenderPipeline({ ...base, primitive: { cullMode: 'none' }, vertex: { module: mod, entryPoint: 'vs', buffers: [] }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format: HDR }] } });
  const pi = device.createRenderPipeline({ ...base, vertex: { module: mod, entryPoint: 'vi' }, fragment: { module: mod, entryPoint: 'fi', targets: [{ format: HDR }] } });
  const pk = device.createRenderPipeline({ ...base, depthStencil: ds('depth24plus', false, 'less-equal'), vertex: { module: mod, entryPoint: 'vk' }, fragment: { module: mod, entryPoint: 'fk', targets: [{ format: HDR }] } }); // sky: fullscreen triangle at depth 1
  const fp = (e, target = {}) => device.createRenderPipeline({ layout: 'auto', vertex: { module: post, entryPoint: 'pv' }, fragment: { module: post, entryPoint: e, targets: [{ format: e == 'pf' ? format : HDR, ...target }] } });
  const one = { srcFactor: 'one', dstFactor: 'one' };
  const pp = fp('pf'), psf = fp('sf'), pbd = fp('bd'), pbu = fp('bu', { blend: { color: one, alpha: one } }); // final grade, half-res shafts, bloom down / up
  const sd = { primitive: { cullMode: 'none' }, depthStencil: { ...ds('depth32float'), depthBiasSlopeScale: 2 } }; // depth-only moon pass: hall mesh + rubble instances
  const ps = device.createRenderPipeline({ layout: 'auto', ...sd, vertex: { module: mod, entryPoint: 'vs' } });
  const psi = device.createRenderPipeline({ layout: 'auto', ...sd, vertex: { module: mod, entryPoint: 'vi' } });
  const pfl = device.createRenderPipeline({ ...base, primitive: { cullMode: 'none' }, vertex: { module: mod, entryPoint: 'vf' }, fragment: { module: mod, entryPoint: 'ff', targets: [{ format: HDR }] } }); // foliage
  const psl = device.createRenderPipeline({ layout: 'auto', ...sd, vertex: { module: mod, entryPoint: 'vf' } });
  const add = { color: one, alpha: { srcFactor: 'zero', dstFactor: 'one' } }; // additive RGB, alpha (view distance) untouched
  const psp = device.createRenderPipeline({ layout: 'auto', primitive: { cullMode: 'none' }, multisample: { count: 4 }, depthStencil: ds('depth24plus', false, 'less-equal'), vertex: { module: mod, entryPoint: 'vq' }, fragment: { module: mod, entryPoint: 'fq', targets: [{ format: HDR, blend: add }] } }); // fireflies + dust motes
  const dr = (pass, d) => { for (const [n, f, c, i] of d) c && pass.draw(n, c, f, i); }; // instanced draws [vertexCount, firstVertex, instanceCount, firstInstance]
  const sb = (a) => mkBuf(device, a.byteLength, GPUBufferUsage.STORAGE, a);
  const ib = mkBuf(device, mesh.idx.byteLength, GPUBufferUsage.STORAGE, mesh.idx);
  const ub = mkBuf(device, 256, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST), ub2 = mkBuf(device, 256, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  const pb = mkBuf(device, Math.max(hall.prims.byteLength, 16), GPUBufferUsage.STORAGE, hall.prims);
  const smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat' });
  const tex = await bakeNoise(device);
  const smt = device.createTexture({ size: [SMS, SMS], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  const smv = smt.createView(), cmp = device.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' });
  const dt = device.createTexture({ size: S1_DIMS, dimension: '3d', format: 'r16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture: dt }, new Float16Array(D), { bytesPerRow: S1_DIMS[0] * 2, rowsPerImage: S1_DIMS[1] }, S1_DIMS);
  // openness bake: rgba8 3D texture, OPEN_STEP-metre cells over the same 58 x 24 x 28 m box as the density texture; r = zenith cone, g = moon cone (bakeOpen), b / a = teal / violet fungi glow (bakeGlow)
  const on = S1_DIMS.map((d) => Math.round(d * VOX / OPEN_STEP)), ot = device.createTexture({ size: on, dimension: '3d', format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture: ot }, dec.op, { bytesPerRow: on[0] * 4, rowsPerImage: on[1] }, on);
  const ce = [ub, pb, tex, smp].map((b, binding) => ({ binding, resource: binding > 1 ? b : { buffer: b } })); // bindings shared by both scene pipelines
  ce.push({ binding: 8, resource: smv }, { binding: 9, resource: cmp }, { binding: 10, resource: dt.createView() }, { binding: 11, resource: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }) }, { binding: 12, resource: ot.createView() });
  const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [...ce, { binding: 4, resource: { buffer: ib } }, { binding: 5, resource: { buffer: vb } }] });
  const ibuf = sb(dec.inst), gbuf = sb(dec.geo);
  const bgi = device.createBindGroup({ layout: pi.getBindGroupLayout(0), entries: [...ce, { binding: 6, resource: { buffer: ibuf } }, { binding: 7, resource: { buffer: gbuf } }] });
  const fl = dec.fl, fib = sb(fl.inst), fgb = sb(fl.geo);
  const fbg = (pl, ub, ...e) => device.createBindGroup({ layout: pl.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: ub } }, { binding: 6, resource: { buffer: fib } }, { binding: 7, resource: { buffer: fgb } }, ...e] });
  const bgl = fbg(pfl, ub, ...ce.filter((c) => [8, 9, 11, 12].includes(c.binding)));
  const bgq = device.createBindGroup({ layout: psp.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: ub } }, { binding: 8, resource: smv }, { binding: 9, resource: cmp }, { binding: 13, resource: { buffer: sb(fl.anch) } }] });
  const bgk = device.createBindGroup({ layout: pk.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: ub } }] });
  const U = new Float32Array(64), lm = lightMatrix();
  U.set([...MOON, hall.count, ...MC, 0, ...AMB, ...POOL, BOUNCE], 20);
  U.set(lm, 36);
  let z0 = 0; while (z0 < hall.count && hall.prims[z0 * STRIDE] !== 5) z0++; // ZONE records trail the geometry
  U[19] = z0;
  // Bake the moon shadow map once: ortho from the moon, depth only.
  {
    const S = new Float32Array(U); S.set(lm, 0);
    device.queue.writeBuffer(ub2, 0, S);
    const enc = device.createCommandEncoder(), pass = enc.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: smv, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
    pass.setPipeline(ps); pass.setBindGroup(0, device.createBindGroup({ layout: ps.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: ub2 } }, { binding: 4, resource: { buffer: ib } }, { binding: 5, resource: { buffer: vb } }] }));
    pass.draw(mesh.idx.length);
    pass.setPipeline(psi); pass.setBindGroup(0, device.createBindGroup({ layout: psi.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: ub2 } }, { binding: 6, resource: { buffer: ibuf } }, { binding: 7, resource: { buffer: gbuf } }] }));
    dr(pass, dec.draws);
    pass.setPipeline(psl); pass.setBindGroup(0, fbg(psl, ub2));
    dr(pass, fl.draws.slice(0, 3)); // ground plants cast (vines and fungi are left out)
    pass.end();
    device.queue.submit([enc.finish()]);
  }
  let depth, msaa, hdr, sht, bgp, bgs, shv, bl = [], bgd = [], bgu = [];
  const clamp = device.createSampler({ magFilter: 'linear', minFilter: 'linear' }), t0 = performance.now();
  const bgf = (pl, ...e) => device.createBindGroup({ layout: pl.getBindGroupLayout(0), entries: e.map((resource, i) => resource && { binding: [0, 1, 2, 3, 8, 9, 12, 13, 14][i], resource: resource.size ? { buffer: resource } : resource }).filter(Boolean) });
  const draw = (cam) => { // returns number of cull cells drawn
    const W = canvas.width, H = canvas.height;
    if (!depth || depth.width != W || depth.height != H) {
      depth && (depth.destroy(), msaa.destroy(), hdr.destroy(), sht.destroy(), bl.forEach((b) => b.destroy()));
      depth = device.createTexture({ size: [W, H], format: 'depth24plus', sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT });
      msaa = device.createTexture({ size: [W, H], format: HDR, sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT });
      hdr = device.createTexture({ size: [W, H], format: HDR, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      const mk = (w, h) => device.createTexture({ size: [Math.ceil(w), Math.ceil(h)], format: HDR, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING }), hv = hdr.createView();
      sht = mk(W / 2, H / 2); shv = sht.createView();
      bl = [...Array(NB)].map((_, k) => mk(W / 2 ** (k + 1), H / 2 ** (k + 1)));
      const bv = bl.map((b) => b.createView());
      bgs = bgf(psf, hv, ub, tex, smp, smv, cmp, null, null, ot.createView());
      bgd = bv.map((_, k) => bgf(pbd, k ? bv[k - 1] : hv, null, null, clamp));
      bgu = bv.map((_, k) => k < NB - 1 && bgf(pbu, bv[k + 1], null, null, clamp));
      bgp = bgf(pp, hv, ub, null, clamp, null, null, shv, bv[0]);
    }
    const { p, yaw, pitch } = cam, cp = Math.cos(pitch);
    const f = [cp * Math.cos(yaw), Math.sin(pitch), cp * Math.sin(yaw)];
    const r = norm([-f[2], 0, f[0]]), up = cross(r, f), d = dot;
    const V = [r[0], up[0], -f[0], 0, r[1], up[1], -f[1], 0, r[2], up[2], -f[2], 0, -d(r, p), -d(up, p), d(f, p), 1];
    const t = 1 / Math.tan(cam.fov || 0.6), n = 0.1, z = 120;
    const vp = mul([t * H / W, 0, 0, 0, 0, t, 0, 0, 0, 0, z / (n - z), -1, 0, 0, z * n / (n - z), 0], V);
    U.set(vp, 0); U.set(p, 16); U[31] = (performance.now() - t0) / 1000;
    U.set([...f, 2 / (t * H), ...r.map((x) => x * W / (H * t)), 0, ...up.map((x) => x / t), 0], 52); // sky ray basis
    device.queue.writeBuffer(ub, 0, U);
    const row = (i) => [vp[i], vp[4 + i], vp[8 + i], vp[12 + i]];
    const [r0, r1, r2, r3] = [0, 1, 2, 3].map(row);
    const pl = [r3.map((x, i) => x + r0[i]), r3.map((x, i) => x - r0[i]), r3.map((x, i) => x + r1[i]), r3.map((x, i) => x - r1[i]), r2, r3.map((x, i) => x - r2[i])];
    const enc = device.createCommandEncoder();
    const pass = enc.beginRenderPass({
      colorAttachments: [{ view: msaa.createView(), resolveTarget: hdr.createView(), clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'discard' }],
      depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    pass.setPipeline(pipe); pass.setBindGroup(0, bg);
    let k = 0;
    for (const c of mesh.cells)
      if (pl.every((q) => q[0] * (q[0] > 0 ? c.max[0] : c.min[0]) + q[1] * (q[1] > 0 ? c.max[1] : c.min[1]) + q[2] * (q[2] > 0 ? c.max[2] : c.min[2]) + q[3] >= 0)) { pass.draw(c.count, 1, c.first); k++; }
    pass.setPipeline(pi); pass.setBindGroup(0, bgi); // instanced blocks: one draw per shape
    dr(pass, dec.draws);
    pass.setPipeline(pfl); pass.setBindGroup(0, bgl); // foliage: one draw per plant kind
    dr(pass, fl.draws);
    pass.setPipeline(pk); pass.setBindGroup(0, bgk); pass.draw(3); // night sky where nothing was drawn
    pass.setPipeline(psp); pass.setBindGroup(0, bgq); pass.draw(6, NFF + NMT); // fireflies, then motes (over the sky too; depth-tested, not depth-written)
    pass.end();
    const rp = (v, bind, pl, ld = 'clear') => { const q = enc.beginRenderPass({ colorAttachments: [{ view: v, loadOp: ld, storeOp: 'store' }] }); q.setPipeline(pl); q.setBindGroup(0, bind); q.draw(3); q.end(); };
    rp(shv, bgs, psf);
    bl.forEach((b, k) => rp(b.createView(), bgd[k], pbd));
    for (let k = NB - 2; k >= 0; k--) rp(bl[k].createView(), bgu[k], pbu, 'load');
    const pp2 = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }] });
    pp2.setPipeline(pp); pp2.setBindGroup(0, bgp); pp2.draw(3); // HDR -> exposure, filmic curve, vignette, dither (V2-b hook: `hook` in POST_WGSL)
    pp2.end();
    device.queue.submit([enc.finish()]);
    return k;
  };
  draw.light = { shadow: smt, view: smv, sampler: cmp, matrix: lm, uniform: ub, hdr: () => hdr }; // for V2-b: shafts march `shadow` with `matrix`; scene colour in hdr() (alpha = distance)
  return draw;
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
