import assert from 'node:assert/strict';
import { testHall } from '../src/layout.js';
import { evalDensityCPU } from '../src/field.js';
import { makeDecor, shapeGeo, gridDens } from '../src/decor.js';
import { POSES } from '../src/poses.js';
import { rng } from '../src/util.js';

export default async (t) => {
  const hall = testHall(1), dens = (x, y, z) => evalDensityCPU(hall.prims, hall.count, x, y, z);
  const D = makeDecor(hall.prims, hall.count, dens), n = D.inst.length / 12, rec = (i) => Array.from(D.inst.subarray(i * 12, i * 12 + 12));
  const lowest = (r, k) => { // lowest world y of an instance's vertices (shape k found from the draw table)
    const [x, y, z, , sx, sy, sz, , qx, qy, qz, qw] = r, row = [2 * (qx * qy + qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qw * qx)], [c, f] = D.draws[k];
    let m = 9;
    for (let i = f * 4; i < (f + c) * 4; i += 4) m = Math.min(m, y + row[0] * D.geo[i] * sx + row[1] * D.geo[i + 1] * sy + row[2] * D.geo[i + 2] * sz);
    return m;
  };
  const shapeOf = (i) => D.draws.findIndex(([, , c, f]) => i >= f && i < f + c);
  await t('decor: deterministic per seed, differs across seeds', () => {
    const again = makeDecor(hall.prims, hall.count, dens);
    assert.deepEqual(Array.from(again.inst), Array.from(D.inst));
    assert.deepEqual(Array.from(again.geo), Array.from(D.geo));
    assert.notDeepEqual(Array.from(makeDecor(hall.prims, hall.count, dens, 8).inst), Array.from(D.inst));
  });
  await t('decor: a few hundred instances, 5 shapes, size skewed to small, some large blocks', () => {
    assert.ok(n >= 150 && n <= 450, 'count ' + n);
    assert.equal(D.draws.length, 5);
    assert.equal(D.draws.reduce((a, d) => a + d[2], 0), n);
    const s = Array.from({ length: n }, (_, i) => D.inst[i * 12 + 4]);
    assert.ok(s.filter((x) => x < 0.5).length > n * 0.5, 'many small');
    assert.ok(s.filter((x) => x > 1).length >= 3, 'a few large');
  });
  await t('decor: no NaN/Infinity, unit quaternions, hash in [0,1)', () => {
    assert.ok(D.inst.every(Number.isFinite) && D.geo.every(Number.isFinite));
    for (let i = 0; i < n; i++) { const r = rec(i); assert.ok(Math.abs(Math.hypot(r[8], r[9], r[10], r[11]) - 1) < 1e-4); assert.ok(r[3] >= 0 && r[3] < 1); }
  });
  await t('decor: every instance inside the hall, none inside a pose clearing, nave lane kept', () => {
    for (let i = 0; i < n; i++) {
      const [x, y, z, , s] = rec(i);
      assert.ok(Math.abs(x) < 23.5 && Math.abs(z) < 11.6 && y > -1 && y < 6, `bounds ${x},${y},${z}`);
      for (const p of POSES) assert.ok(Math.hypot(x - p.position[0], z - p.position[2]) >= 2.5, 'pose ' + p.name);
      if (Math.abs(z) < 1.1 && x < 18.5) assert.ok(s <= 0.3 * 1.31, 'lane ' + s);
    }
  });
  await t('decor: instances rest on the floor (field rock below, lowest vertex at floorY, never floating)', () => {
    let bad = 0;
    for (let i = 0; i < n; i++) {
      const r = rec(i), low = lowest(r, shapeOf(i)), g = r[7], s = r[4];
      assert.ok(low <= g + 0.02 && low >= g - 0.4 * Math.max(s, 0.3) - 0.05, `rest ${low} vs ${g}`);
      if (dens(r[0], g - 0.3, r[2]) <= 0) bad++; // rock under the footprint centre
    }
    assert.ok(bad <= n * 0.05, 'rock below: ' + bad);
  });
  await t('decor.shapeGeo: faceted chunk, outward winding, finite, 72 vertices', () => {
    const g = shapeGeo(rng(3), [0.5, 0.4, 0.5]);
    assert.equal(g.length, 72 * 4);
    for (let i = 0; i < g.length; i += 12) {
      const a = [0, 1, 2].map((c) => g[i + c]), b = [0, 1, 2].map((c) => g[i + 4 + c]), w = [0, 1, 2].map((c) => g[i + 8 + c]);
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [w[0] - a[0], w[1] - a[1], w[2] - a[2]];
      const nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0];
      assert.ok(nx * a[0] + ny * a[1] + nz * a[2] >= 0, 'outward');
    }
  });
  await t('decor.gridDens: matches the field on a coarse grid; outside = rock', () => {
    const dims = [20, 20, 20], org = [-1, -0.13, -1], v = 0.25, G = new Float32Array(8000);
    for (let k = 0; k < 20; k++) for (let j = 0; j < 20; j++) for (let i = 0; i < 20; i++) G[i + 20 * (j + 20 * k)] = dens(org[0] + i * v, org[1] + j * v, org[2] + k * v);
    const f = gridDens(G, dims, org, v);
    for (const [x, y, z] of [[0, 0.5, 0], [1, 1.1, -0.5], [-0.5, 0.3, 0.5]]) assert.ok(Math.abs(f(x, y, z) - dens(x, y, z)) < 0.2, `${x},${y},${z}`);
    assert.equal(f(50, 0, 0), 1);
  });
};
