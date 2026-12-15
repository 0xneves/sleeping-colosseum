// The stone giant's cost (G5): makeGiantGfx against a recording mock device, no GPU. The giant does NOTHING in a frame where it cannot be seen (no shadow pass, no buffer write, no draw, no dust), its shadow map is rendered only
// when a mass moved (so a dormant giant renders it once and reuses it), and (C3) its shadow texture and mesh buffers are created only when the arena part is built. Deterministic.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as g from '../src/giant.js';
import * as gw from '../src/giantw.js';
import { makeGiantGfx } from '../src/giantgfx.js';

const rd = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
globalThis.GPUBufferUsage ??= { UNIFORM: 64, STORAGE: 128, INDEX: 16, COPY_DST: 8 };
globalThis.GPUTextureUsage ??= { RENDER_ATTACHMENT: 16, TEXTURE_BINDING: 4 };
// a device that records what the giant asks of it: buffers / textures created (with sizes), queue writes, passes begun, draws issued
const mock = () => {
  const L = { bufs: [], texs: [], writes: 0, passes: 0, draws: 0, pipes: 0 }, pass = { setPipeline() {}, setBindGroup() {}, setIndexBuffer() {}, drawIndexed() { L.draws++; }, draw() { L.draws++; }, end() {} };
  const device = {
    createBuffer: (d) => (L.bufs.push(d.size), { size: d.size, destroy() {} }),
    createTexture: (d) => (L.texs.push(d.size.join('x') + ':' + d.format), { createView: () => ({ tex: 1 }) }),
    createRenderPipeline: () => (L.pipes++, { getBindGroupLayout: () => ({}) }),
    createBindGroup: () => ({}),
    queue: { writeBuffer: () => { L.writes++; } },
  }, enc = { beginRenderPass: () => (L.passes++, pass) };
  return { L, device, enc, pass };
};
const CE0 = (gx) => [[0, { size: 1 }], [1, { size: 1 }], [2, {}], [3, {}], [8, {}], [9, {}], [10, {}], [11, {}], [12, {}], [13, { size: 1 }], [15, { size: 1 }], [16, {}], ...gx.res];
const frame = (gx, m, go) => { const before = { ...m.L }; gx.pre(m.enc, go); gx.draw(m.pass); gx.dust(m.pass); return { passes: m.L.passes - before.passes, writes: m.L.writes - before.writes, draws: m.L.draws - before.draws }; };
// bring the giant up in the arena: the arena part's bindings are handed over (render.js add -> gx.bind(ce)); `make` (C3) is the arena build's hook, absent before it
const arena = (gx) => { gx.make && gx.make(); gx.bind(CE0(gx)); gx.ready && gx.ready(); };
export default async (t) => {
  await t('giantcost: a frame where the arena is not drawn or the camera is not in it costs the GPU nothing (no pass, no write, no draw, no dust)', () => {
    g.reset(); const m = mock(), gx = makeGiantGfx(m.device, {}, 'rgba16float');
    for (let i = 0; i < 3; i++) assert.deepEqual(frame(gx, m, false), { passes: 0, writes: 0, draws: 0 }, 'arena part not built (no bind)');
    arena(gx); for (let i = 0; i < 30; i++) frame(gx, m, false); // built (the mesh is pumped one mass per frame meanwhile), resident, but the walker is far (go false): still nothing
    for (let i = 0; i < 3; i++) assert.deepEqual(frame(gx, m, false), { passes: 0, writes: 0, draws: 0 }, 'arena resident, walker far');
    g.reset();
  });
  await t('giantcost: the giant is drawn the first frame it may be seen (shadow pass + mesh + dust), and goes quiet again the frame it may not', () => {
    g.reset(); const m = mock(), gx = makeGiantGfx(m.device, {}, 'rgba16float'); arena(gx);
    const f = frame(gx, m, true); assert.equal(f.passes, 1, 'the shadow map is rendered when the giant comes on'); assert.equal(f.draws, 3, 'shadow mesh + colour mesh + dust');
    assert.deepEqual(frame(gx, m, false), { passes: 0, writes: 1, draws: 0 }, 'off: one uniform write (the on flag), nothing drawn'); // GU[16] = 0 so the scene's gsm() returns 1 (never reads the stale map)
    assert.deepEqual(frame(gx, m, false), { passes: 0, writes: 0, draws: 0 });
    g.reset();
  });
  await t('giantcost: a dormant giant renders its shadow map once and reuses it; it renders again the frame a mass moved (wake) and after a reset (respawn)', () => {
    g.reset(); const m = mock(), gx = makeGiantGfx(m.device, {}, 'rgba16float'); arena(gx);
    assert.equal(frame(gx, m, true).passes, 1);
    for (let i = 0; i < 120; i++) { g.step(1 / 60, 140, 5.8, 30); assert.equal(g.ST[1], 0, 'still dormant'); assert.equal(frame(gx, m, true).passes, 0, 'dormant frame ' + i + ': the map is reused'); assert.equal(frame(gx, m, true).draws, 2, 'the mesh and the dust are still drawn'); }
    g.seek(8, 86.5, 5.8, -6.3); assert.equal(frame(gx, m, true).passes, 1, 'awake and moving: re-rendered');
    g.reset(); assert.equal(frame(gx, m, true).passes, 1, 'respawn (reset): back to the dormant pose, re-rendered once');
    assert.equal(frame(gx, m, true).passes, 0);
    gw.setD([0, 0, 0]); g.reset();
  });
  await t('giantcost (lazy): at load the giant makes no shadow texture and no mesh buffers; the arena part\'s build makes the 2048^2 map once and pumps the mesh one mass per frame, quietly', () => {
    g.reset(); const m = mock(), gx = makeGiantGfx(m.device, {}, 'rgba16float');
    assert.deepEqual(m.L.texs, ['1x1:depth16unorm'], 'only the 1x1 placeholder at load'); assert.ok(Math.max(...m.L.bufs) <= 1180, 'no mesh buffers at load: ' + m.L.bufs);
    const ph = gx.res[1][1]; assert.deepEqual(gx.res[1][1], ph, 'the placeholder is stable');
    gx.make(); gx.make(); assert.deepEqual(m.L.texs, ['1x1:depth16unorm', '2048x2048:depth16unorm'], 'one real map, made once');
    assert.notEqual(gx.res[1][1], ph, 'the arena part is bound to the real map'); gx.bind(CE0(gx));
    const big = () => m.L.bufs.filter((b) => b > 1180).length;
    for (let i = 0; i < 17; i++) { assert.equal(big(), 0, 'frame ' + i + ': mesh not finished'); assert.deepEqual(frame(gx, m, false), { passes: 0, writes: 0, draws: 0 }); }
    assert.equal(big(), 0); const f = frame(gx, m, false); assert.equal(f.passes + f.draws, 0); assert.deepEqual(m.L.bufs.filter((b) => b > 1180), [1051512, 559584], 'vertex + index buffers once the last mass is built (17 masses + flora)');
    assert.deepEqual(frame(gx, m, true).draws, 3, 'drawn from the first frame the giant may be seen'); gw.setD([0, 0, 0]); g.reset();
  });
  await t('giantcost (lazy): a giant that may already be seen while its mesh is unfinished is finished at once (never an arena without its giant); the mesh is the same bytes as genMesh', async () => {
    g.reset(); const m = mock(), gx = makeGiantGfx(m.device, {}, 'rgba16float'); gx.make(); gx.bind(CE0(gx));
    assert.equal(m.L.bufs.filter((b) => b > 1180).length, 0); const f = frame(gx, m, true);
    assert.deepEqual(f, { passes: 1, writes: f.writes, draws: 3 }, 'first frame of sight: shadow pass, mesh, dust'); assert.equal(m.L.bufs.filter((b) => b > 1180).length, 2);
    g.reset(); const { genMesh } = await import('../src/giantgfx.js'), a = genMesh(); assert.equal(a.vb.byteLength, 1051512); assert.equal(a.ib.byteLength, 559584); g.reset();
  });
  await t('giantcost: the render hooks pass the skip condition (arena part drawable AND camera past hall-local x 60) and the scene reads the giant map only when it is on', () => {
    const rj = rd('../src/render.js'), sh = rd('../src/giantsh.js');
    assert.ok(/pt == 2 && gx\.make\(\);[^\n]*\n\s*const ce = \[/.test(rj), 'the arena part creates the giant\'s map and mesh before it reads gx.res');
    assert.ok(rj.includes('gx.pre(enc, hp & 4 && cam.p[0] - (rpd[bo(CAP + 2)] + 6.3) > 60)'), 'pre gets go = arena drawable and camera past x 60');
    assert.ok(/fn gsm\(q:V3\)->f32\{\s*if GU\.on\.x<\.5\{return 1\.;\}/.test(sh), 'gsm returns "lit" without reading the map while the giant is off');
  });
};
