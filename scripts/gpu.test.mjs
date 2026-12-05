import assert from 'node:assert/strict';
import { testHall, world, sectorPrims, STRIDE } from '../src/layout.js';
import { evalGridCPU, fieldPipes } from '../src/field.js';
import { surfaceNets } from '../src/mesh.js';
import { VOX, S1_DIMS, S1_ORIGIN, SECTORS, sgData } from '../src/quality.js';
import { SOLID_WGSL, POST_WGSL } from '../src/shaders.js';

// Per-sector GPU / load data. Pure checks only (no device): the hall must feed the GPU exactly what the hall-only pipeline did.
export default async (t) => {
  const hall = sectorPrims(world(1), SECTORS[0]), old = testHall(1), f = Math.fround;
  await t('gpu: the hall sector uniform equals the old shader literals (origin, 58x24x28 m, half texel of 232x96x112); the literals are gone from the WGSL', () => {
    let z0 = 0; while (hall.prims[z0 * STRIDE] !== 5) z0++;
    const g = sgData(SECTORS[0], z0, hall.count);
    assert.equal(g.length, 12);
    assert.deepEqual(Array.from(g), [f(-30.13), f(-2.13), f(-14.13), z0, 58, 24, 28, 255, f(0.5 / 232), f(0.5 / 96), f(0.5 / 112), 0]);
    for (const w of [SOLID_WGSL, POST_WGSL]) assert.doesNotMatch(w, /30\.13|232\.|58\.,24/);
    assert.match(SOLID_WGSL, /sg\.o\.w\);i<u32\(sg\.s\.w/);
  });
  await t('gpu: the hall local prim buffer handed to the GPU is the old hall buffer (255 records) except exactly records 46 and 224 (apse recess box and dais platform stretched 1.8 m east for the door)', () => {
    assert.equal(hall.count, old.count);
    assert.equal(hall.prims.byteLength, old.prims.byteLength);
    const d = [];
    for (let r = 0; r < hall.count; r++) {
      const a = Array.from(hall.prims.subarray(r * STRIDE, (r + 1) * STRIDE)), b = Array.from(old.prims.subarray(r * STRIDE, (r + 1) * STRIDE));
      if (a.join() !== b.join()) d.push([r, a.map((x, i) => (x !== b[i] ? i : -1)).filter((i) => i >= 0), a.map((x, i) => +(x - b[i]).toFixed(3))]);
    }
    assert.deepEqual(d.map((e) => e[0]), [46, 224]);
    for (const e of d) { assert.deepEqual(e[1], [4, 8]); assert.deepEqual([e[2][4], e[2][8]], [0.9, 0.9]); } // centre +0.9 m and half-size +0.9 m: the east face moved 1.8 m, the west face stayed
  });
  await t('gpu: hall mesh: 139,108 v / 277,608 t / 32 cull cells (138,872 / 277,216 before the doorway stub was opened), explicit full core = default', () => {
    const D = globalThis.__field || evalGridCPU(hall.prims, hall.count, S1_DIMS, S1_ORIGIN, VOX);
    const a = surfaceNets(D, S1_DIMS, S1_ORIGIN, VOX), b = surfaceNets(D, S1_DIMS, S1_ORIGIN, VOX, 8, [[0, 0, 0], S1_DIMS]);
    assert.equal(a.vcount, 139108);
    assert.equal(a.idx.length / 3, 277608);
    assert.equal(a.cells.length, 32);
    assert.ok(Buffer.from(a.vbuf).equals(Buffer.from(b.vbuf)) && Buffer.from(a.idx.buffer).equals(Buffer.from(b.idx.buffer)));
  });
  await t('gpu: two overlapping grids with complementary cores mesh the union exactly once (no double-drawn overlap, no hole)', () => {
    const N = [44, 20, 22], full = new Float32Array(N[0] * N[1] * N[2]), o = [0.37, -0.21, 0.13];
    const fd = (x, y, z) => Math.min(Math.hypot(x - 5.4, y - 2.3, z - 2.7) - 2.2, Math.hypot(x - 8.6, y - 2.1, z - 2.9) - 1.9, 1.3 - y); // two merged blobs on a slab, the seam at x = 5.37..5.87 crosses the surface
    for (let k = 0; k < N[2]; k++) for (let j = 0; j < N[1]; j++) for (let i = 0; i < N[0]; i++) full[i + N[0] * (j + N[1] * k)] = -fd(o[0] + i * VOX, o[1] + j * VOX, o[2] + k * VOX);
    const sub = (i0, n) => { const D = new Float32Array(n * N[1] * N[2]); for (let k = 0; k < N[2]; k++) for (let j = 0; j < N[1]; j++) for (let i = 0; i < n; i++) D[i + n * (j + N[1] * k)] = full[i0 + i + N[0] * (j + N[1] * k)]; return D; };
    const key = (m) => { const p = new Float32Array(m.vbuf), r = []; for (let c = 0; c < m.idx.length; c += 3) r.push([0, 1, 2].map((e) => { const v = m.idx[c + e] * 4; return [p[v], p[v + 1], p[v + 2]].map((x) => Math.round(x * 1000)).join(','); }).sort().join('|')); return r; };
    const A = surfaceNets(sub(0, 24), [24, 20, 22], o, VOX, 8, [[0, 0, 0], [23, 20, 22]]); // grid A = samples 0..23, grid B = samples 22..43: two shared samples
    const B = surfaceNets(sub(22, 22), [22, 20, 22], [o[0] + 22 * VOX, o[1], o[2]], VOX, 8, [[1, 0, 0], [22, 20, 22]]);
    const F = surfaceNets(full, N, o, VOX), want = key(F).sort(), got = [...key(A), ...key(B)].sort();
    assert.ok(want.length > 500 && A.idx.length > 0 && B.idx.length > 0);
    assert.deepEqual(got, want);
    const dbl = surfaceNets(sub(0, 24), [24, 20, 22], o, VOX).idx.length + surfaceNets(sub(22, 22), [22, 20, 22], [o[0] + 22 * VOX, o[1], o[2]], VOX).idx.length;
    assert.ok(dbl > F.idx.length, 'without cores the overlap would be drawn twice');
  });
  await t('gpu: the density module and both compute pipelines are built once, whatever the sector count', async () => {
    const n = { mod: 0, pipe: 0 }, device = {
      createShaderModule: () => (n.mod++, { getCompilationInfo: async () => ({ messages: [] }) }),
      createComputePipelineAsync: async ({ compute }) => (n.pipe++, compute.entryPoint),
    };
    const p = await fieldPipes(device);
    assert.deepEqual(p, { main: 'main', proj: 'proj' });
    assert.deepEqual(n, { mod: 1, pipe: 2 });
  });
};
