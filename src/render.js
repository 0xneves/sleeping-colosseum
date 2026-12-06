import { SOLID_WGSL, POST_WGSL } from './shaders.js';
import { GIANT_WGSL } from './giantsh.js'; // GIANT>
import { makeGiantGfx } from './giantgfx.js'; // <GIANT
import { mkBuf } from './gpu.js';
import { bakeNoise } from './bake.js';
import { STRIDE } from './layout.js';
import { MOON, POOL, lightMatrix } from './light.js';
import { NFF, sgData } from './quality.js';
import { norm, cross, dot } from './util.js';

const MC = [1.27, 1.23, 1.18]; // moon key colour (linear HDR, neutral silver; the shafts tint it cold in post)
const AMB = [0.11, 0.19, 0.29, 0]; // night-sky ambient (linear), scaled by openness in the shader
const BOUNCE = 0.4; // fake bounce strength off the moon pool
const HDR = 'rgba16float'; // scene colour; alpha = view distance in metres (sky = 120), resolved from the 4x MSAA target
const NB = 4; // bloom levels (1/2 .. 1/16 resolution)
const SMS = 4096; // baked moon shadow map size
const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };

export async function makeRenderer({ device, ctx, format, ts }, canvas, secs, q) { // secs = one record per sector {sec, hall, mesh, vb, D, dec}; q = quality tier row (steps, nmt)
  const rp = (d) => device.createRenderPipeline(d), TU = GPUTextureUsage, BU = GPUBufferUsage;
  const mod = device.createShaderModule({ code: SOLID_WGSL + GIANT_WGSL }); // GIANT: + giant entries
  DEV && mod.getCompilationInfo().then((r) => r.messages.forEach((m) => console.error(`WGSL ${m.type} ${m.lineNum}:${m.linePos} ${m.message}`))); // GIANT: dev only, the exact shader error reaches the harness log
  const err = (await mod.getCompilationInfo()).messages.filter((m) => m.type === 'error');
  if (err.length) throw new Error('solid WGSL: ' + err.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('; '));
  const post = device.createShaderModule({ code: POST_WGSL.replace('STEPS=24', 'STEPS=' + q.steps) });
  const err2 = (await post.getCompilationInfo()).messages.filter((m) => m.type === 'error');
  if (err2.length) throw new Error('post WGSL: ' + err2.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('; '));
  const ds = (f, w = true, c = 'less') => ({ format: f, depthWriteEnabled: w, depthCompare: c });
  const base = { layout: 'auto', primitive: { cullMode: 'back', frontFace: 'ccw' }, multisample: { count: 4 }, depthStencil: ds('depth24plus') };
  const pipe = rp({ ...base, primitive: { cullMode: 'none' }, vertex: { module: mod, entryPoint: 'vs', buffers: [] }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format: HDR }] } });
  const pi = rp({ ...base, vertex: { module: mod, entryPoint: 'vi' }, fragment: { module: mod, entryPoint: 'fi', targets: [{ format: HDR }] } });
  const pk = rp({ ...base, depthStencil: ds('depth24plus', false, 'less-equal'), vertex: { module: mod, entryPoint: 'vk' }, fragment: { module: mod, entryPoint: 'fk', targets: [{ format: HDR }] } }); // sky: fullscreen triangle at depth 1
  const fp = (e, target = {}) => rp({ layout: 'auto', vertex: { module: post, entryPoint: 'pv' }, fragment: { module: post, entryPoint: e, targets: [{ format: e == 'pf' ? format : HDR, ...target }] } });
  const one = { srcFactor: 'one', dstFactor: 'one' };
  const pp = fp('pf'), psf = fp('sf'), pbd = fp('bd'), pbu = fp('bu', { blend: { color: one, alpha: one } }); // final grade, half-res shafts, bloom down / up
  const sd = { primitive: { cullMode: 'none' }, depthStencil: { ...ds('depth32float'), depthBiasSlopeScale: 2 } }; // depth-only moon pass: hall mesh + rubble instances
  const ps = rp({ layout: 'auto', ...sd, vertex: { module: mod, entryPoint: 'vs' } });
  const psi = rp({ layout: 'auto', ...sd, vertex: { module: mod, entryPoint: 'vi' } });
  const pfl = rp({ ...base, primitive: { cullMode: 'none' }, vertex: { module: mod, entryPoint: 'vf' }, fragment: { module: mod, entryPoint: 'ff', targets: [{ format: HDR }] } }); // foliage
  const add = { color: one, alpha: { srcFactor: 'zero', dstFactor: 'one' } }; // additive RGB, alpha (view distance) untouched
  const psp = rp({ layout: 'auto', primitive: { cullMode: 'none' }, multisample: { count: 4 }, depthStencil: ds('depth24plus', false, 'less-equal'), vertex: { module: mod, entryPoint: 'vq' }, fragment: { module: mod, entryPoint: 'fq', targets: [{ format: HDR, blend: add }] } }); // fireflies + dust motes
  const dr = (pass, d) => { for (const [n, f, c, i] of d) c && pass.draw(n, c, f, i); }; // instanced draws [vertexCount, firstVertex, instanceCount, firstInstance]
  const sb = (a) => mkBuf(device, a.byteLength, BU.STORAGE, a);
  const ub = mkBuf(device, 256, BU.UNIFORM | BU.COPY_DST), ub2 = mkBuf(device, 256, BU.UNIFORM | BU.COPY_DST);
  const smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat' });
  const tex = await bakeNoise(device), lin = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  const smt = device.createTexture({ size: [SMS, SMS], format: 'depth32float', usage: TU.RENDER_ATTACHMENT | TU.TEXTURE_BINDING });
  const smv = smt.createView(), cmp = device.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' });
  const gx = makeGiantGfx(device, mod, HDR); // GIANT: pipelines, shadow map, mesh (its bindings 16/17 join every scene bind group below)
  const U = new Float32Array(64), lm = lightMatrix();
  U.set([...MOON, 0, ...MC, 0, ...AMB, ...POOL, BOUNCE], 20);
  U.set(lm, 36);
  const bg1 = (pl, ...e) => device.createBindGroup({ layout: pl.getBindGroupLayout(0), entries: e.map(([binding, buffer]) => ({ binding, resource: buffer.size ? { buffer } : buffer })) });
  // Per-sector GPU resources: prim buffer, r16f density texture, rgba8 openness texture (r = zenith cone, g = moon cone, b / a = teal / violet fungi glow; OPEN_STEP-metre cells over the same box), the `sg` grid uniform, mesh + decor + flora buffers and their bind groups. The moon shadow map, the sky and the post stack are shared.
  const S = secs.map(({ sec, hall, mesh, vb, D, dec }) => {
    let z0 = 0; while (z0 < hall.count && hall.prims[z0 * STRIDE] !== 5) z0++; // ZONE records trail the geometry
    const sg = mkBuf(device, 48, BU.UNIFORM, sgData(sec, z0, hall.count)), ib = sb(mesh.idx), pb = mkBuf(device, Math.max(hall.prims.byteLength, 16), BU.STORAGE, hall.prims);
    const dt = device.createTexture({ size: sec.dims, dimension: '3d', format: 'r16float', usage: TU.TEXTURE_BINDING | TU.COPY_DST });
    device.queue.writeTexture({ texture: dt }, new Float16Array(D), { bytesPerRow: sec.dims[0] * 2, rowsPerImage: sec.dims[1] }, sec.dims);
    const on = sec.dims.map((d) => Math.round(d * sec.vox / sec.os)), ot = device.createTexture({ size: on, dimension: '3d', format: 'rgba8unorm', usage: TU.TEXTURE_BINDING | TU.COPY_DST });
    device.queue.writeTexture({ texture: ot }, dec.op, { bytesPerRow: on[0] * 4, rowsPerImage: on[1] }, on);
    const ce = [[0, ub], [1, pb], [2, tex], [3, smp], [8, smv], [9, cmp], [10, dt.createView()], [11, lin], [12, ot.createView()], [15, sg], ...gx.res]; // bindings shared by every scene pipeline (GIANT: + giant shadow)
    const ibuf = sb(dec.inst), gbuf = sb(dec.geo), fl = dec.fl, fib = sb(fl.inst), fgb = sb(fl.geo), pick = (...n) => ce.filter((c) => n.includes(c[0]));
    return {
      mesh, dec, fl, ot, sg, ib, vb, ibuf, gbuf, ce, // GIANT: ce
      bg: bg1(pipe, ...ce, [4, ib], [5, vb]),
      bgi: bg1(pi, ...ce, [6, ibuf], [7, gbuf]),
      bgl: bg1(pfl, [0, ub], [6, fib], [7, fgb], ...pick(8, 9, 11, 12, 15, 16, 17)),
      bgq: bg1(psp, [0, ub], ...pick(8, 9, 10, 11, 15, 16, 17), [13, sb(fl.anch)]),
      sm: bg1(ps, [0, ub2], [4, ib], [5, vb]), smi: bg1(psi, [0, ub2], [6, ibuf], [7, gbuf]),
    };
  });
  const bgk = bg1(pk, [0, ub]);
  gx.bind(S[2].ce); // GIANT: the arena sector's bindings (sector 2)
  // Bake the moon shadow map once: ortho from the moon, depth only, every sector's mesh and rubble.
  {
    const sh = new Float32Array(U); sh.set(lm, 0);
    device.queue.writeBuffer(ub2, 0, sh);
    const enc = device.createCommandEncoder(), pass = enc.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: smv, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
    for (const s of S) { pass.setPipeline(ps); pass.setBindGroup(0, s.sm); pass.draw(s.mesh.idx.length); pass.setPipeline(psi); pass.setBindGroup(0, s.smi); dr(pass, s.dec.draws); }
    pass.end();
    device.queue.submit([enc.finish()]);
  }
  let depth, msaa, hdr, sht, bgp, bgs, shv, bl = [], bgd = [], bgu = [];
  const clamp = lin, t0 = performance.now();
  const bgf = (pl, ...e) => device.createBindGroup({ layout: pl.getBindGroupLayout(0), entries: e.map((resource, i) => resource && { binding: [0, 1, 2, 3, 8, 9, 12, 13, 14, 15][i], resource: resource.size ? { buffer: resource } : resource }).filter(Boolean) });
  const qs = ts && device.createQuerySet({ type: 'timestamp', count: 2 }), qb = ts && mkBuf(device, 16, 516 /* QUERY_RESOLVE | COPY_SRC */), mb = ts && mkBuf(device, 16, 9 /* MAP_READ | COPY_DST */), tw = (t) => ts && { timestampWrites: { querySet: qs, ...t } };
  // draw.t = latest GPU ms (0 = none new; the caller zeroes it after reading)
  const draw = (cam) => { // returns number of cull cells drawn
    const W = canvas.width, H = canvas.height;
    if (!depth || depth.width != W || depth.height != H) {
      depth && (depth.destroy(), msaa.destroy(), hdr.destroy(), sht.destroy(), bl.forEach((b) => b.destroy()));
      depth = device.createTexture({ size: [W, H], format: 'depth24plus', sampleCount: 4, usage: TU.RENDER_ATTACHMENT });
      msaa = device.createTexture({ size: [W, H], format: HDR, sampleCount: 4, usage: TU.RENDER_ATTACHMENT });
      hdr = device.createTexture({ size: [W, H], format: HDR, usage: TU.RENDER_ATTACHMENT | TU.TEXTURE_BINDING });
      const mk = (w, h) => device.createTexture({ size: [Math.ceil(w), Math.ceil(h)], format: HDR, usage: TU.RENDER_ATTACHMENT | TU.TEXTURE_BINDING }), hv = hdr.createView();
      sht = mk(W / 2, H / 2); shv = sht.createView();
      bl = [...Array(NB)].map((_, k) => mk(W / 2 ** (k + 1), H / 2 ** (k + 1)));
      const bv = bl.map((b) => b.createView());
      bgs = bgf(psf, hv, ub, tex, smp, smv, cmp, null, null, S[0].ot.createView(), S[0].sg); // shafts / fog glow read the hall's openness texture (sector 0)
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
    gx.pre(enc, p[0]); // GIANT: its shadow map (only when a mass moved, nothing while the camera is far west)
    const pass = enc.beginRenderPass({
      ...tw({ beginningOfPassWriteIndex: 0 }),
      colorAttachments: [{ view: msaa.createView(), resolveTarget: hdr.createView(), clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'discard' }],
      depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    let k = 0;
    pass.setPipeline(pipe);
    for (const { bg, mesh } of S) {
      pass.setBindGroup(0, bg);
      for (const c of mesh.cells)
        if (pl.every((q) => q[0] * (q[0] > 0 ? c.max[0] : c.min[0]) + q[1] * (q[1] > 0 ? c.max[1] : c.min[1]) + q[2] * (q[2] > 0 ? c.max[2] : c.min[2]) + q[3] >= 0)) { pass.draw(c.count, 1, c.first); k++; }
    }
    pass.setPipeline(pi); // instanced blocks: one draw per shape
    for (const s of S) { pass.setBindGroup(0, s.bgi); dr(pass, s.dec.draws); }
    pass.setPipeline(pfl); // foliage: one draw per plant kind
    for (const s of S) { pass.setBindGroup(0, s.bgl); dr(pass, s.fl.draws); }
    gx.draw(pass); // GIANT: the stone giant (writes depth like the rest)
    pass.setPipeline(pk); pass.setBindGroup(0, bgk); pass.draw(3); // night sky where nothing was drawn
    pass.setPipeline(psp); pass.setBindGroup(0, S[0].bgq); pass.draw(6, NFF + q.nmt); // fireflies, then motes (hall sector only; over the sky too; depth-tested, not depth-written)
    gx.dust(pass); // GIANT: grit + footfall puffs (additive, after the sky)
    pass.end();
    const rp = (v, bind, pl, ld = 'clear') => { const q = enc.beginRenderPass({ colorAttachments: [{ view: v, loadOp: ld, storeOp: 'store' }] }); q.setPipeline(pl); q.setBindGroup(0, bind); q.draw(3); q.end(); };
    rp(shv, bgs, psf);
    bl.forEach((b, k) => rp(b.createView(), bgd[k], pbd));
    for (let k = NB - 2; k >= 0; k--) rp(bl[k].createView(), bgu[k], pbu, 'load');
    const pp2 = enc.beginRenderPass({ ...tw({ endOfPassWriteIndex: 1 }), colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }] });
    pp2.setPipeline(pp); pp2.setBindGroup(0, bgp); pp2.draw(3); // HDR -> exposure, filmic curve, vignette, dither (V2-b hook: `hook` in POST_WGSL)
    pp2.end();
    const rd = ts && mb.mapState > 'u'; // GPU time of the frame: resolve and read back only when the mappable buffer is free (never stalls)
    if (rd) enc.resolveQuerySet(qs, 0, 2, qb, 0), enc.copyBufferToBuffer(qb, 0, mb, 0, 16);
    device.queue.submit([enc.finish()]);
    if (rd) mb.mapAsync(1 /* READ */).then(() => { const t = new BigInt64Array(mb.getMappedRange()); draw.t = Number(t[1] - t[0]) / 1e6; mb.unmap(); });
    return k;
  };
  draw.light = { shadow: smt, view: smv, sampler: cmp, matrix: lm, uniform: ub, hdr: () => hdr }; // for V2-b: shafts march `shadow` with `matrix`; scene colour in hdr() (alpha = distance)
  return draw;
}
