import { SOLID_WGSL, POST_WGSL } from './shaders.js';
import { GIANT_WGSL } from './giantsh.js';
import { makeGiantGfx } from './giantgfx.js';
import { mkBuf } from './gpu.js';
import { bakeNoise } from './bake.js';
import { STRIDE } from './layout.js';
import { MOON, lightMatrix, roomBlock, hallBlock } from './light.js';
import { sgData, NFF } from './quality.js';
import { CAP } from './stream.js';
import { TOP, placeSigil } from './rooms.js';
import { plantGeo } from './flora.js';
import { decorGeo } from './decor.js';
import { norm, cross, dot } from './util.js';

const MC = [2.2, 2.13, 2.05]; // moon key colour (linear HDR, neutral silver; the shafts tint it cold in post)
const AMB = [0.08, 0.128, 0.18, 0]; // night-sky ambient (linear), scaled by openness in the shader
const BOUNCE = 0.3; // bounce strength off each room's moonlit patch (shader: point source above the patch centre)
const RPS = 36; // floats per room in the room-params buffer RP (9 vec4, layout in shaders.js SOLID_WGSL); RP[0] is the header
export const PARTS = 3, partSlot = (i) => CAP + i; // the set piece (the hall = part 0, later the undercroft and the arena) has at most PARTS parts; part i renders in slot CAP + i, after the CAP maze slots (the maze slots 0..CAP-1 are untouched)
export const UB = 352, HF_AT = 80, AF_AT = 84; // the shaders' struct U in bytes (shaders.js UD) and the float offsets of its hf / af boxes (320 / 336 B)
const NB = 4; // bloom levels (1/2 .. 1/16 resolution)
// Render targets of a W x H canvas, scene colour format F (4 B rg11b10ufloat when the device renders it, else rgba16float): [4x depth (depth16unorm: near 0.15, step d*d/(0.15*65535) m), 4x colour, resolved colour, half-res shafts (rgb + nearest distance), bloom chain]. The view distance (post `dd`) is rebuilt from the 4x depth, so the colour needs no alpha.
export const rts = (W, H, F) => [['depth16unorm', 1, 4, 16 | 4], [F, 1, 4, 16], [F, 1, 1, 20], ['rgba16float', 2, 1, 20], ...[...Array(NB)].map((_, k) => [F, 2 ** (k + 1), 1, 20])].map(([format, k, sampleCount, usage]) => ({ size: [Math.ceil(W / k), Math.ceil(H / k)], format, sampleCount, usage }));
const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };

// Streamed rooms: draw.add(id, room = {sec, prims, n, mesh, vb, dt, op, info (rooms.js descriptor), main (on the main path)}) / draw.del(id) / draw.win(box) / draw.plugs(list) change what is drawn; the moon shadow map (q.sm, ONE sliding ortho window) is re-rendered only when a room or the window changed. q = quality tier row (steps, sm).
export async function makeRenderer({ device, ctx, format, ts }, canvas, q) {
  const HDR = device.features.has('rg11b10ufloat-renderable') ? 'rg11b10ufloat' : 'rgba16float', rp = (d) => device.createRenderPipeline(d), TU = GPUTextureUsage, BU = GPUBufferUsage;
  const mod = device.createShaderModule({ code: SOLID_WGSL + GIANT_WGSL }); // the stone giant's entries share the scene's shade / msb / bond (giantsh.js)
  const err = (await mod.getCompilationInfo()).messages.filter((m) => m.type === 'error');
  if (err.length) throw new Error('solid WGSL: ' + err.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('; '));
  const post = device.createShaderModule({ code: POST_WGSL.replace('STEPS=24', 'STEPS=' + q.steps) });
  const err2 = (await post.getCompilationInfo()).messages.filter((m) => m.type === 'error');
  if (err2.length) throw new Error('post WGSL: ' + err2.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('; '));
  const ds = (f, w = true, c = 'less') => ({ format: f, depthWriteEnabled: w, depthCompare: c });
  const base = { layout: 'auto', primitive: { cullMode: 'back', frontFace: 'ccw' }, multisample: { count: 4 }, depthStencil: ds('depth16unorm') };
  const pipe = rp({ ...base, primitive: { cullMode: 'none' }, vertex: { module: mod, entryPoint: 'vs', buffers: [] }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format: HDR }] } });
  const ppl = rp({ ...base, primitive: { cullMode: 'none' }, depthStencil: { ...ds('depth16unorm'), depthBias: 4 }, vertex: { module: mod, entryPoint: 'vl' }, fragment: { module: mod, entryPoint: 'fv', targets: [{ format: HDR }] } }); // door plugs
  const psh = rp({ ...base, primitive: { cullMode: 'none' }, depthStencil: { ...ds('depth16unorm'), depthBias: 6 }, vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fh', targets: [{ format: HDR }] } }); // far-room shells: the room vertex stage, flat stone + moon well
  const pi = rp({ ...base, vertex: { module: mod, entryPoint: 'vi' }, fragment: { module: mod, entryPoint: 'fi', targets: [{ format: HDR }] } }); // rubble: instanced chipped blocks and drums
  const pfl = rp({ ...base, primitive: { cullMode: 'none' }, vertex: { module: mod, entryPoint: 'vf' }, fragment: { module: mod, entryPoint: 'ff', targets: [{ format: HDR }] } }); // foliage
  const pk = rp({ ...base, depthStencil: ds('depth16unorm', false, 'less-equal'), vertex: { module: mod, entryPoint: 'vk' }, fragment: { module: mod, entryPoint: 'fk', targets: [{ format: HDR }] } }); // sky: fullscreen triangle at depth 1
  const fp = (e, target = {}) => rp({ layout: 'auto', vertex: { module: post, entryPoint: 'pv' }, fragment: { module: post, entryPoint: e, targets: [{ format: e == 'pf' ? format : e == 'sf' ? 'rgba16float' : HDR, ...target }] } });
  const one = { srcFactor: 'one', dstFactor: 'one' };
  const pq = rp({ ...base, primitive: { cullMode: 'none' }, depthStencil: ds('depth16unorm', false, 'less-equal'), vertex: { module: mod, entryPoint: 'vq' }, fragment: { module: mod, entryPoint: 'fq', targets: [{ format: HDR, blend: { color: one, alpha: { srcFactor: 'zero', dstFactor: 'one' } } }] } }); // additive sprites: fireflies and moon-beam motes of every live room (no depth write, alpha = view distance kept)
  const pp = fp('pf'), psf = fp('sf'), pbd = fp('bd'), pbu = fp('bu', { blend: { color: one, alpha: one } }); // final grade, half-res shafts, bloom down / up
  const sd = { primitive: { cullMode: 'none' }, depthStencil: { ...ds('depth16unorm'), depthBiasSlopeScale: 2 } }; // depth-only moon pass: room meshes
  const ps = rp({ layout: 'auto', ...sd, vertex: { module: mod, entryPoint: 'vs' } }), psi = rp({ layout: 'auto', ...sd, vertex: { module: mod, entryPoint: 'vi' } });
  const sb = (a) => mkBuf(device, a.byteLength, BU.STORAGE, a), SMS = q.sm;
  const ub = mkBuf(device, UB, BU.UNIFORM | BU.COPY_DST), ub2 = mkBuf(device, UB, BU.UNIFORM | BU.COPY_DST), ub3 = mkBuf(device, UB, BU.UNIFORM | BU.COPY_DST); // UB = 352 B = the shaders' struct U (shaders.js UD: lh = the set-piece map's light matrix at 256, hf = the hall + undercroft cell box at 320, af = the arena's cell box at 336); ub2 / ub3 = the maze / hall shadow pass's (the light matrix first)
  const smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat' });
  const tex = await bakeNoise(device), lin = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  const smt = device.createTexture({ size: [SMS, SMS], format: 'depth16unorm', usage: TU.RENDER_ATTACHMENT | TU.TEXTURE_BINDING });
  const smh = device.createTexture({ size: [SMS, SMS], format: 'depth16unorm', usage: TU.RENDER_ATTACHMENT | TU.TEXTURE_BINDING }), smhv = smh.createView(); // the great hall's own shadow map (same size: Q.sm^2 x 2 B more GPU memory)
  const smv = smt.createView(), cmp = device.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' });
  const gx = makeGiantGfx(device, mod, HDR); // the giant's own pipelines at load; its mesh and 2048^2 shadow map when the arena part is first built (gx.make) (a pass only runs while the arena is drawn and the camera is in it)
  const PG = plantGeo(), DG = decorGeo(), pgb = sb(PG.geo), dgb = sb(DG.geo), dr = (pass, d) => { for (const [n, f, c, i] of d) c && pass.draw(n, c, f, i); }; // shared plant / rubble geometry; instanced draws [vertexCount, firstVertex, instanceCount, firstInstance]
  const U = new Float32Array(UB / 4), NOHF = [1, 1, -1, -1], R = new Map(), pbuf = mkBuf(device, 2048, BU.STORAGE | BU.COPY_DST);
  let lm = lightMatrix(MOON, [[-63.4, -2.2, -40.2], [156.9, 22.2, 40.9]]), dirty = 1, np = 0, wk = '', hk = '', hbx = 0, lh = lm, hd = 1, hp = 0, ng = 0, gs = 0; // lm = the maze window's light matrix (maze map: every room but the set piece); hbx / lh = the set piece's own window box and light matrix; hd / hp = bitmasks over the parts (bit i = part i): hd "the set-piece map needs rendering" (only part meshes are drawn into it), hp the part is drawable (part 0, the hall: its beam motes are drawn)
  U.set([...MOON, 0, ...MC, 0, ...AMB, 0, 0, 0, BOUNCE], 20);
  // Room params: header = rock top y, slot count (the stream cap), fireflies per slot, motes per slot (the global instance caps NFF / q.nmt split over the slots); a freed slot is all zero (flags 0 = not drawn, no sprites)
  // Block offsets: every slot s (the CAP maze slots, then the PARTS set-piece slots CAP + i) at 4 + s * RPS, so the shaders' rb() = 1 + slot * 9 reads any part's block; the hall's 64 firefly anchors (4 f32 each) follow the LAST slot, RP[1 + (CAP + PARTS) * 9 + k] (shaders.js vq: PARTS = 3).
  const bo = (s) => 4 + s * RPS, ANB = bo(CAP + PARTS), hcell = [];
  const rpd = new Float32Array(ANB + 256), rpb = mkBuf(device, rpd.byteLength, BU.STORAGE | BU.COPY_DST), FPR = Math.floor(NFF / CAP), MPR = Math.floor(q.nmt / CAP), slots = [...Array(CAP).keys()];
  rpd.set([TOP, CAP, FPR, MPR]); device.queue.writeBuffer(rpb, 0, rpd);
  const park = (s, f) => { rpd.fill(0, bo(s), bo(s) + RPS); f && rpd.set(f, bo(s)); device.queue.writeBuffer(rpb, 0, rpd); };
  // THE HALL BLOCK'S CELL BOX (floats 24..27 = the shaders' hf / rt / plg / hkf box and the set-piece shadow zone) is the union of the drawn parts' cell boxes (x only grows: the parts share the z band): hall alone = the hall's own, hall + U = to U's far end. Rewritten whenever a part comes or goes.
  const hfix = () => { const c = hcell[0]; if (!c) return; const u = [...c]; for (let k = 1; k < PARTS - 1; k++) hp >> k & 1 && hcell[k] && (u[2] = Math.max(u[2], hcell[k][2])); rpd.set(u, bo(CAP) + 24); device.queue.writeBuffer(rpb, 0, rpd); };
  const bg1 = (pl, ...e) => device.createBindGroup({ layout: pl.getBindGroupLayout(0), entries: e.map(([binding, buffer]) => ({ binding, resource: buffer.size ? { buffer } : buffer })) });
  const gbuf = mkBuf(device, 32, BU.STORAGE | BU.COPY_DST), pgs = rp({ layout: 'auto', ...sd, vertex: { module: mod, entryPoint: 'vl' } }), bgg = bg1(pgs, [0, ub2], [6, gbuf]); // the END east door occluder, maze shadow pass only (vl on the light matrix in ub2)
  const bgq = bg1(pq,[0, ub], [8, smv], [9, cmp], [13, rpb], [16, smhv]), bgk = bg1(pk, [0, ub]), bgl = bg1(ppl, [0, ub], [6, pbuf]);
  // Per-room GPU resources: prim buffer, openness texture (r = zenith cone, g = moon cone, b / a = fungi glow, OPEN_STEP-metre cells over the room box), the `sg` grid uniform, index buffer and the bind groups. rm = {sec, prims, n, mesh, vb, dt (r16f density texture, filled), op (openness bytes)}.
  const add = (id, { sec, prims, n, mesh, vb, dt, op, dens, info: i, main, dec, fl, part = i.hall ? 0 : -1 }) => { // part = the set-piece part index (-1: a maze room)
    const pt = part, s = pt >= 0 ? partSlot(pt) : slots.shift() ?? 0; // a part has its own slot past the CAP room slots (header counts, sprite and shaft loops stay on CAP: the maze is drawn exactly as before)
    pt >= 0 || placeSigil(i, dens); // the room's sigil goes on a real wall (the room's CPU density grid)
    pt == 0 && fl.an && rpd.set(fl.an, ANB); // the hall's (part 0) 64 firefly anchors (4 f32 each) follow the last part block: RP[1 + (CAP + PARTS) * 9 + k]
    park(s, pt >= 0 ? hallBlock(i, pt ? 0 : NFF) : roomBlock(i, main)); // every part carries the hall's block (one frame, one v1 look: main.js passes partInfo, whose cell box is the union of the parts); only the hall has fireflies (nff)
    pt >= 0 && (hcell[pt] = i.ab || i.cell); // the arena (part 2) keeps its own footprint apart (rooms.js partInfo ab): it is the shaders' af box, never part of the hall block's
    let z0 = 0; while (z0 < n && prims[z0 * STRIDE] !== 5) z0++; // ZONE records trail the geometry
    const sg = mkBuf(device, 64, BU.UNIFORM, new Float32Array([...sgData(sec, z0, n), s, 0, 0, 0])), ib = sb(mesh.idx), pb = mkBuf(device, Math.max(prims.byteLength, 16), BU.STORAGE, prims);
    const on = sec.dims.map((d) => Math.round(d * sec.vox / sec.os)), ot = device.createTexture({ size: on, dimension: '3d', format: 'rgba8unorm', usage: TU.TEXTURE_BINDING | TU.COPY_DST });
    device.queue.writeTexture({ texture: ot }, op, { bytesPerRow: on[0] * 4, rowsPerImage: on[1] }, on);
    pt == 2 && gx.make(); // the arena part: the giant's shadow map and mesh are created now (once), before gx.res is read
    const ce = [[0, ub], [1, pb], [2, tex], [3, smp], [8, smv], [9, cmp], [10, dt.createView()], [11, lin], [12, ot.createView()], [13, rpb], [15, sg], [16, smhv], ...gx.res]; // bindings shared by every scene pipeline (17, 18: the giant's uniform and shadow map, read by the scene's shade)
    const ibuf = sb(dec.inst.length ? dec.inst : new Float32Array(12)), fib = sb(fl.inst.length ? fl.inst : new Float32Array(12)), pick = (...k) => ce.filter((c) => k.includes(c[0])); // an empty storage binding is invalid: one dummy instance, never drawn (count 0)
    pt >= 0 && (hp |= 1 << pt, hfix());
    pt == 2 && gx.bind(ce); // the arena part's bindings: the giant is shaded with its sg / density / openness (arn() true), drawn only while it is
    R.set(id, { slot: s, hall: i.hall, part: pt, mesh, dec, fl, kill: [ib, pb, sg, vb, dt, ot, ibuf, fib], bg: bg1(pipe, ...ce, [4, ib], [5, vb]), bgi: bg1(pi, ...ce, [6, ibuf], [7, dgb]), bgl: bg1(pfl, [0, ub], [6, fib], [7, pgb], ...pick(8, 9, 11, 12, 13, 15, 16)), sm: bg1(ps, [0, pt >= 0 ? ub3 : ub2], [4, ib], [5, vb]), smi: bg1(psi, [0, pt >= 0 ? ub3 : ub2], [6, ibuf], [7, dgb]) }); // a part's shadow bind groups carry the set-piece map's own uniform
    pt >= 0 ? (hd |= 1 << pt) : (dirty = 1); // a part mesh is no caster of the maze map: its arrival only re-renders the set-piece map
  };
  const del = (id) => { const r = R.get(id); if (r) r.part == 2 && gx.bind(0), r.kill.forEach((b) => b.destroy()), R.delete(id), park(r.slot), r.slot < CAP && slots.push(r.slot), r.part >= 0 ? (hp &= ~(1 << r.part), hcell[r.part] = 0, hfix()) : (dirty = 1); };
  // Far-room shells: SH id -> {n (index count), bg, kill, wb (well + fade uniform)}; fade 0..1 = dither fade-out while the full room takes over
  const SH = new Map(), F1 = new Float32Array(4);
  const shs = {
    add: (id, s) => { const [vb, ib] = [s.vbuf, s.idx].map(sb), wb = mkBuf(device, 48, BU.STORAGE | BU.COPY_DST, new Float32Array([...s.well.p, s.well.size[0] / 2, ...s.well.open, s.well.size[1] / 2, 0, 0, 0, 0])); SH.set(id, { n: s.idx.length, bg: bg1(psh, [0, ub], [4, ib], [5, vb], [6, wb]), kill: [vb, ib, wb], wb }); },
    del: (id) => { const r = SH.get(id); r && (r.kill.forEach((b) => b.destroy()), SH.delete(id)); },
    fade: (id, f) => { F1[0] = f; device.queue.writeBuffer(SH.get(id).wb, 32, F1); },
  };
  let depth, msaa, hdr, sht, bgp, bgs, shv, bl = [], bgd = [], bgu = [];
  const clamp = lin, t0 = performance.now();
  const bgf = (pl, ...e) => device.createBindGroup({ layout: pl.getBindGroupLayout(0), entries: e.map((resource, i) => resource && { binding: [0, 1, 2, 3, 8, 9, 12, 13, 14, 15, 16][i], resource: resource.size ? { buffer: resource } : resource }).filter(Boolean) });
  const qs = ts && device.createQuerySet({ type: 'timestamp', count: 2 }), qb = ts && mkBuf(device, 16, 516 /* QUERY_RESOLVE | COPY_SRC */), mb = ts && mkBuf(device, 16, 9 /* MAP_READ | COPY_DST */), tw = (t) => ts && { timestampWrites: { querySet: qs, ...t } };
  // draw.t = latest GPU ms (0 = none new; the caller zeroes it after reading)
  const draw = (cam) => { // returns number of cull cells drawn
    const W = canvas.width, H = canvas.height;
    if (!depth || depth.width != W || depth.height != H) {
      depth && (depth.destroy(), msaa.destroy(), hdr.destroy(), sht.destroy(), bl.forEach((b) => b.destroy()));
      [depth, msaa, hdr, sht, ...bl] = rts(W, H, HDR).map((d) => device.createTexture(d));
      const hv = hdr.createView(), dv = depth.createView(); shv = sht.createView();
      const bv = bl.map((b) => b.createView());
      bgs = bgf(psf, null, ub, tex, smp, smv, cmp, null, null, rpb, dv, smhv); // shafts: march the shared moon map, glow around each room's patch (room params)
      bgd = bv.map((_, k) => bgf(pbd, k ? bv[k - 1] : hv, null, null, clamp));
      bgu = bv.map((_, k) => k < NB - 1 && bgf(pbu, bv[k + 1], null, null, clamp));
      bgp = bgf(pp, hv, ub, null, clamp, null, null, shv, bv[0], rpb, dv);
    }
    const { p, yaw, pitch } = cam, cp = Math.cos(pitch);
    const f = [cp * Math.cos(yaw), Math.sin(pitch), cp * Math.sin(yaw)];
    const r = norm([-f[2], 0, f[0]]), up = cross(r, f), d = dot;
    const V = [r[0], up[0], -f[0], 0, r[1], up[1], -f[1], 0, r[2], up[2], -f[2], 0, -d(r, p), -d(up, p), d(f, p), 1];
    const t = 1 / Math.tan(cam.fov || 0.6), n = 0.15, z = 120; // near 0.15 m (16-bit depth; shaders.js `dd` and `plg` use the same near/far)
    const vp = mul([t * H / W, 0, 0, 0, 0, t, 0, 0, 0, 0, z / (n - z), -1, 0, 0, z * n / (n - z), 0], V);
    U.set(vp, 0); U.set(p, 16); U[19] = hbx && hp & 1 ? rpd[4 + CAP * RPS] + 6.3 + 27.5 : 1e9; /* cam.w: world x of v1's hall-local 27.5 (the pool anchor x = D.x - 6.3), shaders.js hku */ U[31] = (performance.now() - t0) / 1000; U.set(lm, 36); U.set(lh, 64); U.set(hbx && hp & 1 ? rpd.subarray(4 + CAP * RPS + 24, 4 + CAP * RPS + 28) : NOHF, HF_AT); U.set(hbx && hp & 4 && hcell[2] ? hcell[2] : NOHF, AF_AT); // (af: the arena's footprint box, while the arena is drawable) the hall map's light matrix and, while the hall is drawable, its cell box (RP hall block float 24..27: the shaders' rt() box): the by-position map choice
    U.set([...f, 2 / (t * H), ...r.map((x) => x * W / (H * t)), 0, ...up.map((x) => x / t), 0], 52); // sky ray basis
    device.queue.writeBuffer(ub, 0, U);
    const row = (i) => [vp[i], vp[4 + i], vp[8 + i], vp[12 + i]];
    const [r0, r1, r2, r3] = [0, 1, 2, 3].map(row);
    const pl = [r3.map((x, i) => x + r0[i]), r3.map((x, i) => x - r0[i]), r3.map((x, i) => x + r1[i]), r3.map((x, i) => x - r1[i]), r2, r3.map((x, i) => x - r2[i])];
    const enc = device.createCommandEncoder();
    const go = +!!(ng && hp & 1); if (go != gs) gs = go, dirty = 1; // the occluder appears / goes with the hall: the maze map re-renders once
    for (const [on, tv, ub_, m, h] of [[dirty, smv, ub2, lm, 0], [hd && hbx && hp, smhv, ub3, lh, 1]]) if (on) { // moon shadow maps: depth only, ortho over each window. MAZE map: every drawable maze room's mesh (no part), when the room set or the window changed; SET-PIECE map: the meshes of the present parts (today the hall), when one became drawable or the box changed (it does not depend on the walker)
      h ? (hd = 0) : (dirty = 0);
      device.queue.writeBuffer(ub_, 0, new Float32Array([...m, ...U.subarray(16, 64)]));
      const sp = enc.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: tv, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
      for (const r of R.values()) if ((r.part >= 0) == !!h) sp.setPipeline(ps), sp.setBindGroup(0, r.sm), sp.draw(r.mesh.idx.length), sp.setPipeline(psi), sp.setBindGroup(0, r.smi), dr(sp, r.dec.draws);
      if (!h && go) sp.setPipeline(pgs), sp.setBindGroup(0, bgg), sp.draw(6, 1); // the END east door's plug: closes the tunnel's open east end in the maze map while the hall stands behind it (the colour pass never draws it)
      sp.end();
    }
    gx.pre(enc, hp & 4 && cam.p[0] - (rpd[bo(CAP + 2)] + 6.3) > 60); // the giant's shadow map (when a mass moved) and uploads: nothing unless the arena is drawn and the camera is past hall-local x 60 (v1 giantgfx.js:183); rpd[bo(CAP + 2)] + 6.3 = D.x
    const pass = enc.beginRenderPass({
      ...tw({ beginningOfPassWriteIndex: 0 }),
      colorAttachments: [{ view: msaa.createView(), resolveTarget: hdr.createView(), clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'discard' }],
      depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    let k = 0;
    pass.setPipeline(pipe);
    for (const { bg, mesh } of R.values()) {
      pass.setBindGroup(0, bg);
      for (const c of mesh.cells)
        if (pl.every((q) => q[0] * (q[0] > 0 ? c.max[0] : c.min[0]) + q[1] * (q[1] > 0 ? c.max[1] : c.min[1]) + q[2] * (q[2] > 0 ? c.max[2] : c.min[2]) + q[3] >= 0)) { pass.draw(c.count, 1, c.first); k++; }
    }
    pass.setPipeline(pi); // rubble, then foliage: one draw per shape / plant kind per room
    for (const r of R.values()) pass.setBindGroup(0, r.bgi), dr(pass, r.dec.draws);
    pass.setPipeline(pfl);
    for (const r of R.values()) pass.setBindGroup(0, r.bgl), dr(pass, r.fl.draws);
    gx.draw(pass); // the stone giant (after the foliage, before the sky: depth-tested, MSAA)
    pass.setPipeline(psh); for (const { bg, n } of SH.values()) pass.setBindGroup(0, bg), pass.draw(n); // far-room shells (no culling: a few hundred triangles each)
    if (np) pass.setPipeline(ppl), pass.setBindGroup(0, bgl), pass.draw(6, np); // door plugs: unlit fog-dark quads, depth-tested
    pass.setPipeline(pk); pass.setBindGroup(0, bgk); pass.draw(3); // night sky where nothing was drawn
    pass.setPipeline(pq); pass.setBindGroup(0, bgq); pass.draw(6, CAP * (FPR + MPR) + (hp & 1) * (NFF + q.nmt)); // sprites last, depth-tested against the rooms; the hall's own slot (CAP, part 0) adds v1's 260 fireflies then its q.nmt motes, numbered after every room's instances (the instances before them keep their ids)
    gx.dust(pass); // the giant's shards and dust puffs (alpha blended, after the sprites)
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
  // Streaming interface. plugs: flat list of 8 floats each (centre xyz, half width | tangent x, z, half height, 0), at most 64.
  draw.sh = shs; draw.add = add; draw.del = del; draw.has = (id) => R.has(id); draw.rooms = () => [...R.keys()];
  draw.plugs = (l, g = []) => { np = Math.min(64, l.length >> 3); np && device.queue.writeBuffer(pbuf, 0, new Float32Array(l.slice(0, np * 8))); ng = g.length >> 3; ng && device.queue.writeBuffer(gbuf, 0, new Float32Array(g.slice(0, 8))); }; // g: the END east door's occluder quad (stream.js gateQuad), drawn into the MAZE shadow map only, while the hall is drawable
  draw.win = (box, hb = 0) => { const k = box.join(), h = hb ? hb.join() : ''; if (k != wk) wk = k, (lm = lightMatrix(MOON, box)), (dirty = 1); if (h != hk) hk = h, (hbx = hb), hb && ((lh = lightMatrix(MOON, hb)), (hd = 1)); }; // the maze window moves in whole 8 m steps (stream.js shadowBox); hb = the great hall's own window box (stream.js hallBox) while it is drawable, else 0: its map is re-rendered only when the box changes or the hall mesh arrives. The header's roof plane stays the maze's: the hall's is per position in the shaders (rt)
  draw.geo = { PG, DG }; // shared geometry (vertex ranges for growG / rubbleG)
  draw.light = { shadow: smt, view: smv, sampler: cmp, uniform: ub, hdr: () => hdr };
  return draw;
}
