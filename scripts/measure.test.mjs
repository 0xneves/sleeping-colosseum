// DEV measurement tooling: pure helpers (percentiles, frame stats, byte estimates, memory sum, live GPU accounting), the --measure / --walk / --gov flag parsers, the report shape, and that none of it reaches the release.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { gen } from '../src/gen.js';
import { roomInfo, roomSector } from '../src/rooms.js';
import { pct, stats, rnd, MB, texBytes, bufKind, texKind, memSum, trackDevice } from '../src/measure.js';
import { measureArg, walkArg, govLive, measureReport } from '../tools/viewport.mjs';

export default async (t) => {
  await t('measure.pct / stats: nearest-rank percentiles, counts over 16.6 and 33.3 ms, empty list', () => {
    const a = Array.from({ length: 100 }, (_, i) => i + 1);
    assert.equal(pct(a, 50), 50); assert.equal(pct(a, 95), 95); assert.equal(pct(a, 100), 100); assert.equal(pct(a, 0), 1); assert.equal(pct([7], 95), 7); assert.equal(pct([], 50), null);
    assert.equal(pct([5, 1, 3, 2, 4], 50), 3); assert.equal(pct([3, 1, 2], 95), 3); // unsorted input, no mutation
    const x = [3, 1, 2]; pct(x, 50); assert.deepEqual(x, [3, 1, 2]);
    assert.deepEqual(stats([10, 16.6, 16.7, 20, 33.3, 33.4, 90]), { n: 7, p50: 20, p95: 90, max: 90, over16_6: 5, over33_3: 2 });
    assert.deepEqual(stats([]), { n: 0, p50: null, p95: null, max: null, over16_6: 0, over33_3: 0 });
    assert.deepEqual(rnd({ a: 1.23456, b: 'x', c: null }), { a: 1.23, b: 'x', c: null }); assert.equal(MB(1048576), 1); assert.equal(MB(1572864), 1.5);
  });
  await t('measure.texBytes / bufKind / texKind / memSum: texel sizes, mips, MSAA, 3D, categories, sums', () => {
    assert.equal(texBytes({ size: [42, 30, 42], dimension: '3d', format: 'r16float' }), 42 * 30 * 42 * 2);
    assert.equal(texBytes({ size: [21, 15, 21], dimension: '3d', format: 'rgba8unorm' }), 21 * 15 * 21 * 4);
    assert.equal(texBytes({ size: [100, 50], format: 'rgba16float', sampleCount: 4 }), 100 * 50 * 8 * 4);
    assert.equal(texBytes({ size: [4, 4], format: 'r8unorm', mipLevelCount: 3 }), 16 + 4 + 1); // 4x4 + 2x2 + 1x1
    assert.equal(texBytes({ size: { width: 8, height: 8, depthOrArrayLayers: 2 }, format: 'bgra8unorm' }), 8 * 8 * 2 * 4);
    assert.equal(texBytes({ size: [2048, 2048], format: 'depth32float' }), 2048 * 2048 * 4); assert.equal(texBytes({ size: [2048, 2048], format: 'depth16unorm' }), 2048 * 2048 * 2); assert.equal(texBytes({ size: [2, 2], format: 'weird' }), 16); // unknown format counts 4 B
    assert.equal(bufKind(32 | 128 | 8), 'vertex buffers'); assert.match(bufKind(128 | 8), /^storage/); assert.equal(bufKind(64 | 8), 'uniform buffers'); assert.equal(bufKind(1 | 8), 'readback staging'); assert.equal(bufKind(512 | 4), 'timestamp');
    assert.equal(texKind({ dimension: '3d', format: 'r16float', usage: 6 }), 'density textures'); assert.equal(texKind({ dimension: '3d', format: 'rgba8unorm', usage: 6 }), 'openness textures');
    assert.equal(texKind({ format: 'depth32float', usage: 16 | 4 }), 'shadow map'); assert.equal(texKind({ format: 'depth16unorm', usage: 16, sampleCount: 4 }), 'render targets');
    assert.equal(texKind({ format: 'rgba16float', usage: 16 | 4 }), 'render targets'); assert.equal(texKind({ format: 'rgba8unorm', usage: 2 | 4 }), 'noise / detail textures');
    assert.equal(texKind({ dimension: '3d', format: 'rgba16float', usage: 4 | 8 }), 'noise / detail textures'); // the 64^3 bake volume is not an openness texture
    assert.deepEqual(memSum([{ kind: 'a', bytes: 10 }, { kind: 'b', bytes: 5 }, { kind: 'a', bytes: 1 }]), { total: 16, by: { a: 11, b: 5 }, n: 3 }); assert.deepEqual(memSum([]), { total: 0, by: {}, n: 0 });
  });
  await t('measure.trackDevice: live set, destroy unregisters (once), transient peak, unknown formats', () => {
    const mk = () => ({ destroyed: 0, destroy() { this.destroyed++; } }), dev = { createBuffer: (d) => ({ ...mk(), d }), createTexture: (d) => ({ ...mk(), d }) };
    const trk = trackDevice(dev), b1 = dev.createBuffer({ size: 1000, usage: 128 }), b2 = dev.createBuffer({ size: 500, usage: 64 }), t1 = dev.createTexture({ size: [10, 10], format: 'rgba8unorm', usage: 16 });
    assert.equal(trk.snapshot().total, 1000 + 500 + 400); assert.equal(trk.snapshot().n, 3); assert.equal(trk.peak(), 1900);
    b1.destroy(); b1.destroy(); // twice: counted once, the real destroy still runs
    assert.equal(trk.snapshot().total, 900); assert.equal(b1.destroyed, 2); assert.equal(trk.peak(), 1900);
    trk.resetPeak(); assert.equal(trk.peak(), 900);
    const t2 = dev.createTexture({ size: [1, 1], format: 'exotic', usage: 4 }); assert.deepEqual(trk.snapshot().unknown, ['exotic']); assert.equal(trk.peak(), 904);
    b2.destroy(); t1.destroy(); t2.destroy(); assert.equal(trk.snapshot().total, 0); assert.equal(trk.peak(), 904);
  });
  await t('measure.args: --measure WxH[@dsf] list, --walk[=N], --gov live/off; junk throws', () => {
    assert.equal(measureArg([]), undefined);
    assert.deepEqual(measureArg(['--measure=2560x1440@1,1600x900@2']), [{ w: 2560, h: 1440, dsf: 1 }, { w: 1600, h: 900, dsf: 2 }]);
    assert.deepEqual(measureArg(['--measure', '800x600,800x600@1,800x600@3,800X600']), [{ w: 800, h: 600, dsf: 1 }, { w: 800, h: 600, dsf: 3 }]); // duplicates dropped, x case-insensitive
    for (const bad of ['--measure=1600', '--measure=1600x900@4', '--measure=1600x900@0', '--measure=0x900', '--measure=9000x900', '--measure=axb', '--measure=1600x900,', '--measure=1600x900@2@2']) assert.throws(() => measureArg([bad]), /bad --measure/, bad);
    assert.throws(() => measureArg(['--measure']), /needs a list/); assert.throws(() => measureArg(['--measure', '--walk=10']), /needs a list/);
    assert.equal(walkArg([]), 0); assert.equal(walkArg(['--walk']), 10); assert.equal(walkArg(['--walk=12']), 12); assert.equal(walkArg(['--walk', '--dev']), 10);
    for (const bad of ['--walk=1', '--walk=61', '--walk=x', '--walk=']) assert.throws(() => walkArg([bad]), /bad --walk/, bad);
    assert.equal(govLive([]), false); assert.equal(govLive(['--gov']), true); assert.equal(govLive(['--gov', '--dev']), true); assert.equal(govLive(['--gov=on']), true); assert.equal(govLive(['--gov=off']), false); assert.equal(govLive(['--gov=off,on']), true);
    assert.throws(() => govLive(['--gov=auto']), /bad --gov/);
  });
  await t('measure.report: one block per configuration with first room (both clocks, throttle flag), walk stats, governor, pump and memory', () => {
    const walk = { reached: true, boundaries: 9, frames: 600, frame: { n: 599, p50: 16.7, p95: 20, max: 40, over16_6: 300, over33_3: 2 }, governor: { n: 18, scale: 0.9 }, pump: { p95: 2, max: 4 }, cpuFrame: { n: 599, p50: 4, p95: 6, max: 9, over16_6: 0, over33_3: 0 }, worstPump: [{ ms: 4.1, stage: 'mesh', room: 3 }], built: 12, evicted: 3, memory: { estimateMB: 80, gpuMB: 60, cpuMB: 20 } };
    const ok = measureReport({ cfg: { w: 2560, h: 1440, dsf: 1 }, seed: 7, tier: 'High', gov: true, walkN: 10, first: { ttfw: [1500.4, 900.2], preN: 40, preMax: 120.04 }, walk, env: { adapter: 'x' } });
    assert.deepEqual(ok.config, { viewport: '2560x1440', dsf: 1, tier: 'High', governor: 'live', seed: 7, walkRooms: 10 });
    assert.equal(ok.firstRoom.fromNavigationMs, 1500.4); assert.equal(ok.firstRoom.fromPipelineReadyMs, 900.2); assert.equal(ok.firstRoom.longestRafGapBeforeWalkableMs, 120); assert.equal(ok.firstRoom.mayBeInflatedByThrottling, false); assert.match(ok.firstRoom.note, /BEFORE navigation/);
    assert.equal(ok.walk.boundariesOk, true); assert.equal(ok.walk.memory, undefined); assert.deepEqual(ok.memory, walk.memory); assert.equal(ok.walk.frame.p95, 20); assert.equal(ok.walk.cpuFrame.over33_3, 0); assert.deepEqual(ok.walk.worstPump[0], { ms: 4.1, stage: 'mesh', room: 3 }); // main-thread frame time + the stage behind the worst pump frames pass through
    const th = measureReport({ cfg: { w: 1, h: 1, dsf: 2 }, seed: 1, tier: undefined, gov: false, walkN: 5, first: { ttfw: [9000, 8000], preN: 5, preMax: 1000 }, walk: { ...walk, boundaries: 4 }, env: {} });
    assert.equal(th.firstRoom.mayBeInflatedByThrottling, true); assert.equal(th.walk.boundariesOk, false); assert.equal(th.config.governor, 'off'); assert.equal(th.config.tier, 'page default');
    assert.equal(measureReport({ cfg: { w: 1, h: 1, dsf: 1 }, seed: 1, gov: true, walkN: 2, first: { preN: 0, preMax: 0 }, walk, env: {} }).firstRoom.mayBeInflatedByThrottling, true); // never walkable: flagged
    JSON.parse(JSON.stringify(ok)); // plain JSON
  });
  await t('measure.release: the measurement module and its DEV hooks are not in the release bundle', () => {
    const r = spawnSync(process.execPath, ['build.mjs', '--out', 'dist/.check-measure.html'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!/src\/measure\.js/.test(r.stdout), 'measure.js listed in the release modules');
    const html = readFileSync('dist/.check-measure.html', 'utf8');
    for (const w of ['trackDevice', '__walk', '__trk', '__mem', 'preMax', 'transientGpuPeakMB', 'over33_3', 'cpuFrame', 'worstPump', 'worstCpuFrames', 'hidden-window wake']) assert.ok(!html.includes(w), w + ' leaked into the release');
    const d = spawnSync(process.execPath, ['build.mjs', '--dev', '--out', 'dist/.check-measure-dev.html'], { encoding: 'utf8' });
    assert.equal(d.status, 0, d.stderr); { const dh = readFileSync('dist/.check-measure-dev.html', 'utf8'); assert.match(dh, /transientGpuPeakMB/); for (const w of ['cpuFrame', 'worstPump', 'worstCpuFrames', 'distorted by the hidden-window wake capture']) assert.ok(dh.includes(w), w + ' missing from the DEV build'); }
  });
  await t('render.rts: render-target bytes at 2560x1440 (rg11b10 4 B colour, 4x depth16unorm, half-res shafts, bloom chain) are 35% under the rgba16float set; the fallback format gives 185.1 MB', async () => {
    const { rts } = await import('../src/render.js'), mb = (F) => MB(memSum(rts(2560, 1440, F).map((d) => ({ kind: 'x', bytes: texBytes(d) }))).total);
    assert.ok(mb('rg11b10ufloat') <= 110.2, 'targets ' + mb('rg11b10ufloat')); assert.ok(mb('rg11b10ufloat') < mb('rgba16float') * 0.65); assert.equal(rts(64, 64, 'rg11b10ufloat')[0].format, 'depth16unorm');
    assert.ok(Math.abs(mb('rgba16float') - 185.12) < 0.01, 'fallback ' + mb('rgba16float'));
    const t = rts(1001, 563, 'rg11b10ufloat'); assert.deepEqual(t.map((d) => d.size[0]), [1001, 1001, 1001, 501, 501, 251, 126, 63]); assert.equal(t[0].sampleCount, 4); assert.equal(t[1].sampleCount, 4); assert.equal(t[3].format, 'rgba16float');
  });
  await t('render: evicting a room destroys every texture and buffer its add created (live resource count returns to the pre-add count)', async () => {
    Object.assign(globalThis, { GPUTextureUsage: { COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 }, GPUBufferUsage: { COPY_DST: 8, STORAGE: 128, UNIFORM: 64 } });
    const { makeRenderer } = await import('../src/render.js'), { trackDevice } = await import('../src/measure.js'), noop = () => {}, pass = { setPipeline: noop, setBindGroup: noop, dispatchWorkgroups: noop, end: noop };
    const res = (o) => ({ ...o, destroy: noop, createView: () => ({}), getBindGroupLayout: () => ({}), getCompilationInfo: async () => ({ messages: [] }) });
    const dev = { features: new Set(), queue: { writeBuffer: noop, writeTexture: noop, submit: noop }, createSampler: res, createBindGroup: res, createShaderModule: res, createRenderPipeline: res, createComputePipelineAsync: async () => res(),
      createCommandEncoder: () => ({ beginComputePass: () => pass, finish: noop }), createBuffer: (d) => res(d), createTexture: (d) => res(d) }, trk = trackDevice(dev);
    const m = gen(7), id = m.path[1], info = roomInfo(m, id), sec = { ...roomSector(m, id), os: 0.5, lift: 0.2 }; info.sigil.placed = 1;
    const draw = await makeRenderer({ device: dev, ctx: {}, format: 'bgra8unorm' }, { width: 64, height: 64 }, { sm: 1024, steps: 12, nmt: 1200 }), n0 = trk.snapshot().n;
    const on = sec.dims.map((d) => Math.round(d * sec.vox / 0.5)), mk = (d) => dev.createTexture(d);
    draw.add(id, { sec, prims: sec.prims, n: sec.n, mesh: { idx: new Uint32Array(3), cells: [] }, vb: dev.createBuffer({ size: 64, usage: 32 }), dt: mk({ size: sec.dims, dimension: '3d', format: 'r16float', usage: 6 }), op: new Uint8Array(on[0] * on[1] * on[2] * 4), dens: new Float32Array(1), info, main: 1, dec: { inst: new Float32Array(0), draws: [] }, fl: { inst: new Float32Array(0), draws: [] } });
    assert.ok(trk.snapshot().n > n0 + 4); draw.del(id); assert.equal(trk.snapshot().n, n0); assert.deepEqual(draw.rooms(), []);
  });
  await t('render: the great hall draws from its own params slot CAP (past the CAP room slots): header and maze slots as before, its block flat and finite, its slot is never handed to a room', async () => {
    Object.assign(globalThis, { GPUTextureUsage: { COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 }, GPUBufferUsage: { COPY_DST: 8, STORAGE: 128, UNIFORM: 64 } });
    const { makeRenderer } = await import('../src/render.js'), { CAP } = await import('../src/stream.js'), { roomBlock } = await import('../src/light.js'), { TOP } = await import('../src/rooms.js'), noop = () => {}, pass = { setPipeline: noop, setBindGroup: noop, dispatchWorkgroups: noop, end: noop }, W = [];
    const res = (o) => ({ ...o, destroy: noop, createView: () => ({}), getBindGroupLayout: () => ({}), getCompilationInfo: async () => ({ messages: [] }) });
    const dev = { features: new Set(), queue: { writeBuffer: (b, o, d) => W.push(d), writeTexture: noop, submit: noop }, createSampler: res, createBindGroup: res, createShaderModule: res, createRenderPipeline: res, createComputePipelineAsync: async () => res(),
      createCommandEncoder: () => ({ beginComputePass: () => pass, finish: noop }), createBuffer: (d) => res(d), createTexture: (d) => res(d) };
    const m = gen(7), N = m.rooms.length, draw = await makeRenderer({ device: dev, ctx: {}, format: 'bgra8unorm' }, { width: 64, height: 64 }, { sm: 1024, steps: 12, nmt: 1200 }), LEN = 4 + (CAP + 3) * 36 + 256 /* the CAP maze blocks, the PARTS (3) set-piece blocks (the hall's, at slot CAP, keeps its offset), then the hall's 64 anchors */, rp = () => W.find((d) => d.length == LEN), blk = (s) => [...rp().subarray(4 + s * 36, 4 + (s + 1) * 36)];
    assert.equal(CAP, 12, 'CAP is unchanged'); assert.ok(rp(), 'the room-params buffer holds CAP + PARTS (3) blocks');
    const mkRoom = (id) => { const info = roomInfo(m, id), sec = { ...roomSector(m, id), os: 0.5, lift: 0.2 }, on = sec.dims.map((d) => Math.round(d * sec.vox / 0.5)); if (info.sigil) info.sigil.placed = 1; return { sec, prims: sec.prims, n: sec.n, mesh: { idx: new Uint32Array(3), cells: [] }, vb: dev.createBuffer({ size: 64, usage: 32 }), dt: dev.createTexture({ size: sec.dims, dimension: '3d', format: 'r16float', usage: 6 }), op: new Uint8Array(on[0] * on[1] * on[2] * 4), dens: new Float32Array(1), info, main: 0, dec: { inst: new Float32Array(0), draws: [] }, fl: { inst: new Float32Array(0), draws: [] } }; };
    draw.add(N, mkRoom(N)); assert.deepEqual(draw.rooms(), [N]);
    const h = blk(CAP), fy = roomInfo(m, N).fy;
    assert.deepEqual([...rp().subarray(0, 2)].map(Math.round), [Math.round(TOP), CAP], 'header: rock top, CAP slots (the shader loops stay on the maze slots)'); assert.ok(h.every(Number.isFinite) && h.length == 36 && h[8] == fy && h[11] == 17 && h[23] == 260, 'the hall block (h[23] = v1\'s 260 fireflies): finite, floor y, flags 1 live + 16 hall (was a flat block with flags 1: the light descriptor, scripts/halllight.test.mjs, now fills it)');
    for (let s = 0; s < CAP; s++) assert.ok(blk(s).every((v) => v === 0), `maze slot ${s} untouched`);
    for (let k = 0; k < CAP; k++) draw.add(m.rooms[k].id, mkRoom(m.rooms[k].id));
    for (let s = 0; s < CAP; s++) assert.ok(blk(s)[11] >= 1, `room ${s} took slot ${s}`); assert.deepEqual(blk(CAP), h, 'the hall slot is not overwritten by the rooms');
    draw.del(N); assert.ok(blk(CAP).every((v) => v === 0), 'deleting the hall zeroes its slot');
    draw.add(m.rooms[CAP].id, mkRoom(m.rooms[CAP].id)); assert.ok(blk(CAP).every((v) => v === 0), 'the 13th room does not get the hall slot (it takes the CAP-overflow slot 0, as before)');
    assert.deepEqual(roomBlock(roomInfo(m, m.rooms[3].id), 0).length, 36);
  });
  await t('render: the undercroft (part 1) draws from slot CAP + 1 with the HALL\'s block (nff 0), the hall block\'s cell box is the union of the drawn parts, the 64 anchors lie after the last part block (no overlap, no overrun), deleting U restores the hall\'s own box', async () => {
    const { makeRenderer, PARTS } = await import('../src/render.js'), { CAP } = await import('../src/stream.js'), { gate, partInfo, hallId, uId, aId, roomSector: rs, roomInfo: ri } = await import('../src/rooms.js'), noop = () => {}, pass = { setPipeline: noop, setBindGroup: noop, dispatchWorkgroups: noop, end: noop }, W = [];
    const res = (o) => ({ ...o, destroy: noop, createView: () => ({}), getBindGroupLayout: () => ({}), getCompilationInfo: async () => ({ messages: [] }) });
    const dev = { features: new Set(), queue: { writeBuffer: (b, o, d) => W.push(d), writeTexture: noop, submit: noop }, createSampler: res, createBindGroup: res, createShaderModule: res, createRenderPipeline: res, createComputePipelineAsync: async () => res(),
      createCommandEncoder: () => ({ beginComputePass: () => pass, finish: noop }), createBuffer: (d) => res(d), createTexture: (d) => res(d) };
    gate.hall = 1; gate.u = 1;
    try {
      const m = gen(7), N = hallId(m), draw = await makeRenderer({ device: dev, ctx: {}, format: 'bgra8unorm' }, { width: 64, height: 64 }, { sm: 1024, steps: 12, nmt: 1200 }), LEN = 4 + (CAP + PARTS) * 36 + 256, rp = () => W.find((d) => d.length == LEN), blk = (s) => [...rp().subarray(4 + s * 36, 4 + (s + 1) * 36)];
      const mkPart = (id, part) => { const info = partInfo(m, id), sec = { ...rs(m, id), os: 0.5 }, on = sec.dims.map((d) => Math.round(d * sec.vox / 0.5)); return { sec, prims: sec.prims, n: sec.n, mesh: { idx: new Uint32Array(3), cells: [] }, vb: dev.createBuffer({ size: 64, usage: 32 }), dt: dev.createTexture({ size: sec.dims, dimension: '3d', format: 'r16float', usage: 6 }), op: new Uint8Array(on[0] * on[1] * on[2] * 4), dens: new Float32Array(1), info, main: 0, part, dec: { inst: new Float32Array(0), draws: [] }, fl: { inst: new Float32Array(0), draws: [], an: new Float32Array(256).fill(7777.5) } }; };
      assert.equal(PARTS, 3); draw.add(N, mkPart(N, 0)); const h0 = blk(CAP), cell = ri(m, N).cell;
      assert.deepEqual(h0.slice(24, 28), cell.map(Math.fround), 'U not drawn: the hall block carries the hall\'s own cell box (hf = the hall box)');
      draw.add(uId(m), mkPart(uId(m), 1)); const h1 = blk(CAP), u = blk(CAP + 1), ux = ri(m, uId(m)).cell[2];
      assert.deepEqual(h1.slice(24, 28), [cell[0], cell[1], ux, cell[3]].map(Math.fround), 'U drawn: the union box'); assert.deepEqual(h1.slice(0, 24), h0.slice(0, 24)); assert.deepEqual(h1.slice(28), h0.slice(28), 'nothing else of the hall block moved');
      assert.deepEqual(u.slice(0, 23), h1.slice(0, 23), 'U reads the hall\'s block: constants, flags (16), palette hash'); assert.equal(u[23], 0, 'no fireflies in U'); assert.deepEqual(u.slice(24), h1.slice(24));
      const ab = 4 + (CAP + PARTS) * 36, all = rp(); assert.equal(all.length, ab + 256, 'the anchors are the last 256 floats'); assert.ok(all.subarray(ab, ab + 256).every((v) => v === 7777.5), 'the hall\'s 64 anchors (4 f32 each) sit after the last part block'); assert.ok(!all.subarray(0, ab).includes(7777.5), 'no anchor float inside the header or any block');
      assert.ok(blk(CAP + 2).every((v) => v === 0), 'the third part slot is empty');
      draw.del(uId(m)); assert.deepEqual(blk(CAP), h0, 'U gone: the hall block is its own again'); assert.ok(blk(CAP + 1).every((v) => v === 0));
      draw.del(N);
      // A4: the arena (part 2, slot CAP + 2) carries the hall's block with the hall's OWN cell box (the west-end terms read it); its footprint is not part of the hall block's union; deleting it changes nothing in the hall block
      gate.a = 1; draw.add(N, mkPart(N, 0)); draw.add(uId(m), mkPart(uId(m), 1)); draw.add(aId(m), mkPart(aId(m), 2));
      { const hb = blk(CAP), a2 = blk(CAP + 2), ux2 = ri(m, uId(m)).cell[2];
        assert.deepEqual(hb.slice(24, 28), [cell[0], cell[1], ux2, cell[3]].map(Math.fround), 'hall + U box only, the arena\'s x1 never in it'); assert.ok(ri(m, aId(m)).cell[2] > ux2 + 50, 'the arena footprint reaches far past it');
        assert.deepEqual(a2.slice(0, 24), blk(CAP + 1).slice(0, 24), 'the arena reads the hall\'s block'); assert.equal(a2[23], 0, 'no fireflies'); assert.deepEqual(a2.slice(24, 28), cell.map(Math.fround), 'the arena block keeps the hall\'s own cell box');
        draw.del(aId(m)); assert.deepEqual(blk(CAP), hb, 'deleting the arena changes nothing in the hall block'); assert.ok(blk(CAP + 2).every((v) => v === 0)); draw.del(uId(m)); draw.del(N); }
    } finally { gate.a = 0; gate.u = 0; gate.hall = 0; }
  });
};
