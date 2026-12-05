import assert from 'node:assert/strict';
import { testHall } from '../src/layout.js';
import { evalDensityCPU } from '../src/field.js';
import { makeDecor, shapeGeo, gridDens, rubbleG, decorGeo, RCAP, inDoor } from '../src/decor.js';
import { gen } from '../src/gen.js';
import { roomsOf, roomSector } from '../src/rooms.js';
import { createHash } from 'node:crypto';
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

  // ---- per-room rubble
  const G = decorGeo(), drain = (g) => { let x; while (!(x = g.next()).done); return x.value; }, sha = (a) => createHash('sha1').update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).digest('hex');
  const room = (m, id, qf = 1) => { const c = roomsOf(m), sec = roomSector(m, id), dn = (x, y, z) => evalDensityCPU(sec.prims, sec.n, x, y, z), o = c.info[id]; return { o, dn, g: drain(rubbleG(o, dn, G, qf)) }; };
  await t('decor.rooms: per-room rubble is deterministic, rebuilds identically, differs between rooms, stays under its cap, uses all shapes over a maze', () => {
    const m = gen(42), a = room(m, 0), b = room(m, 0), c = room(m, 1);
    assert.equal(sha(a.g.inst), sha(b.g.inst)); assert.notEqual(sha(a.g.inst), sha(c.g.inst));
    const used = new Set();
    for (let id = 0; id < 12; id++) { const { o, g } = room(m, id); assert.ok(g.inst.length / 12 <= RCAP * (o.sigil.ring ? 2 : 1)); g.draws.forEach((d, k) => d[2] && used.add(k)); assert.ok(g.inst.length / 12 >= 8, `room ${id} has furniture: ${g.inst.length / 12}`); }
    assert.equal(used.size, 6);
  });
  await t('decor.rooms: every piece is finite, in its room box, resting on the floor (floorY slot = the surface), low, outside the door corridors', () => {
    let n = 0;
    for (const seed of [1, 42]) { const m = gen(seed); for (let id = 0; id < 14; id++) {
      const { o, dn, g } = room(m, id), [X0, Z0, X1, Z1] = o.cell;
      g.draws.forEach(([, , c, f], k) => { for (let i = f; i < f + c; i++, n++) {
        const q = Array.from(g.inst.subarray(i * 12, i * 12 + 12)); q.forEach((v) => assert.ok(Number.isFinite(v)));
        assert.ok(q[0] > X0 && q[0] < X1 && q[2] > Z0 && q[2] < Z1 && !inDoor(o, q[0], q[2], 0.5), `room ${id} piece at ${q[0]},${q[2]}`);
        assert.ok(Math.abs(dn(q[0], q[7], q[2])) < 0.08, 'floorY slot is the surface'); assert.ok(q[4] <= 1.6 && q[5] <= 0.6 && q[6] <= 0.6 || k == 5 || q[4] < 0.6, 'low pieces');
      } });
    } }
    assert.ok(n > 300, 'checked ' + n);
  });
};
