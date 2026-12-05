import assert from 'node:assert/strict';
import { world, testHall, sectorPrims, STRIDE, MAXP } from '../src/layout.js';
import { evalGridCPU } from '../src/field.js';
import { VOX, S1_DIMS, S1_ORIGIN, SECTORS } from '../src/quality.js';
import { BOUNDS } from '../src/light.js';
import { POSES } from '../src/poses.js';
import { spawn } from '../src/player.js';
import { sdfInit, sdf } from '../src/sdf.js';
import { rng } from '../src/util.js';

// The pre-sector single-grid lookup, verbatim (the reference for the equivalence test).
const lerp = (a, b, t) => a + (b - a) * t;
const oldSdf = (D, [nx, ny, nz], [ox, oy, oz], V, x, y, z) => {
  const cl = (u, n) => Math.min(Math.max(u, 0), n - 1), T = (n, f, g) => lerp(lerp(D[n], D[n + 1], f), lerp(D[n + nx], D[n + nx + 1], f), g);
  const u = (x - ox) / V, w = (y - oy) / V, s = (z - oz) / V, a = cl(u, nx), b = cl(w, ny), c = cl(s, nz),
    i = Math.min(a | 0, nx - 2), j = Math.min(b | 0, ny - 2), k = Math.min(c | 0, nz - 2), n = i + nx * (j + ny * k), m = n + nx * ny, f = a - i, g = b - j,
    d = -lerp(T(n, f, g), T(m, f, g), c - k), o = Math.hypot(u - a, w - b, s - c) * V;
  return o ? Math.min(d, 0) - o : d;
};

export default async (t) => {
  const W = world(1), hall = sectorPrims(W, SECTORS[0]);
  await t('sector: the hall list filtered from the global list equals the hall alone float for float but for the two doorway records (255 records, order kept); the global list is the hall plus E plus the undercroft and arena', () => {
    const H = testHall(1), dif = new Set();
    assert.ok(W.count > 255);
    assert.equal(hall.count, 255);
    assert.equal(hall.prims.length, 255 * STRIDE);
    hall.prims.forEach((v, i) => { if (!Object.is(v, H.prims[i])) dif.add(Math.floor(i / STRIDE)); });
    assert.deepEqual([...dif], [46, 224], 'apse recess box, dais platform');
  });
  await t('sector: filter drops far records, keeps the rest in order; every sector list <= 255 records', () => {
    const far = { box: [[900, 900, 900], [910, 910, 910]] }, half = { box: [[-30, -3, -14], [-20, 22, 14]] };
    assert.equal(sectorPrims(W, far).count, 0);
    const h = sectorPrims(W, half), rec = (P, i) => Array.from(P.subarray(i * STRIDE, i * STRIDE + STRIDE)).join();
    assert.ok(h.count > 0 && h.count < 255);
    let at = -1;
    for (let i = 0; i < h.count; i++) { let n = at + 1; while (n < W.count && rec(W.prims, n) !== rec(h.prims, i)) n++; assert.ok(n < W.count, 'record ' + i + ' in order'); at = n; }
    for (const s of SECTORS) assert.ok(sectorPrims(W, s).count <= MAXP);
  });
  await t('sector: every origin sits on the shared lattice; the hall keeps S1 origin and dims; box = origin + dims * vox', () => {
    for (const s of SECTORS) s.origin.forEach((v, a) => { const k = (v - S1_ORIGIN[a]) / VOX; assert.ok(Math.abs(k - Math.round(k)) < 1e-9); assert.ok(s.vox === VOX || s.vox === 2 * VOX); assert.equal(s.box[1][a], v + s.dims[a] * s.vox); });
    assert.deepEqual(SECTORS[0].origin, S1_ORIGIN);
    assert.deepEqual(SECTORS[0].dims, S1_DIMS);
  });
  await t('sector: BOUNDS from the sector table is the union of the boxes rounded out to 0.1 m; spawn and poses come from the table', () => {
    assert.deepEqual(BOUNDS, [[-63.4, -2.2, -40.2], [156.9, 22.2, 40.9]]); // the hall's old literal, extended west by E and east / north / south by the arena (x 156.87, y 22.12, z -40.13 .. 40.87)
    assert.equal(spawn, SECTORS[1].spawn);
    assert.deepEqual(POSES, SECTORS.flatMap((s) => s.poses));
  });
  await t('sector: grid-list sdf equals the old single-grid lookup bit for bit (inside, edges, outside)', () => {
    const D = globalThis.__field || evalGridCPU(hall.prims, hall.count, S1_DIMS, S1_ORIGIN, VOX), r = rng(3);
    sdfInit(D, S1_DIMS, S1_ORIGIN, VOX);
    for (let i = 0; i < 4000; i++) {
      const p = [-35 + r() * 68, -6 + r() * 34, -18 + r() * 36];
      assert.ok(Object.is(sdf(...p), oldSdf(D, S1_DIMS, S1_ORIGIN, VOX, ...p)), p.join());
    }
  });
  await t('sector: two overlapping synthetic grids read continuously across the seam; outside both is solid; earlier grid wins ties', () => {
    const V = 0.25, dims = [24, 16, 12], f = (x, y, z) => 0.5 - y + 0.2 * Math.sin(x * 0.4) * z * 0.1, grid = (o) => {
      const D = new Float32Array(dims[0] * dims[1] * dims[2]);
      for (let k = 0; k < dims[2]; k++) for (let j = 0; j < dims[1]; j++) for (let i = 0; i < dims[0]; i++) D[i + dims[0] * (j + dims[1] * k)] = -f(o[0] + i * V, o[1] + j * V, o[2] + k * V);
      return D;
    }, oa = [0, 0, 0], ob = [4 * V * 3, 0, 0]; // B starts 3 m on: overlap 2.75 m of 5.75
    sdfInit(grid(oa), dims, oa, V); sdfInit(grid(ob), dims, ob, V, 1);
    let md = 0;
    for (let x = 0.1; x < 8.4; x += 0.0371) md = Math.max(md, Math.abs(sdf(x, 1.3, 1.1) - f(x, 1.3, 1.1)), Math.abs(sdf(x, 2.1, 0.4) - f(x, 2.1, 0.4)));
    assert.ok(md < 2e-3, 'continuous across the seam, max |err| ' + md);
    assert.equal(sdf(4, 1, 1), oldSdf(grid(oa), dims, oa, V, 4, 1, 1)); // inside both: grid A
    assert.ok(sdf(10, 1, 1) < 0 && sdf(-3, 1, 1) < 0 && sdf(4, 1, 20) < 0 && sdf(1e6, 1, 1) < -1e5, 'outside every grid is solid');
    assert.ok(sdf(10, 1, 1) > sdf(12, 1, 1), 'solid deepens with distance');
    sdfInit(grid(ob), dims, ob, V); // restore single-grid state for later tests
  });
};
