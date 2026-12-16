import assert from 'node:assert/strict';
import { fix } from './fixture.mjs';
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
  await t('sector: grid-list sdf equals the old single-grid lookup bit for bit (inside, edges, outside)', () => {
    const { D, dims, origin, vox } = fix(), r = rng(3);
    sdfInit(D, dims, origin, vox);
    for (let i = 0; i < 4000; i++) { // inside, across the faces and well outside the room's box
      const p = origin.map((o, a) => o - 3 + r() * (dims[a] * vox + 6));
      assert.ok(Object.is(sdf(...p), oldSdf(D, dims, origin, vox, ...p)), p.join());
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
