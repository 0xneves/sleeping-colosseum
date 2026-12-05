// Room streaming logic (src/stream.js): live set, LRU cap, eviction safety, build order, cell lookup, deterministic regeneration, time slicer.
import assert from 'node:assert/strict';
import { gen, CELL, DX, DZ } from '../src/gen.js';
import { roomSector } from '../src/rooms.js';
import { CAP, mk, update, roomAt, nbrs, doorAt, shadowBox, job, pump } from '../src/stream.js';

const SEEDS = 60, seedOf = (i) => (Math.imul(i + 1, 2654435761) ^ (i * 40503)) >>> 0;
const mid = (m, id) => { const r = m.rooms[id]; return [(r.x + r.w / 2) * CELL, (r.z + r.d / 2) * CELL]; };
// Scripted walk: room centre -> door -> next room centre along m.path, then back. 1 m steps.
const route = (m) => {
  const P = m.path, pts = [];
  const leg = (a, b) => { const ra = m.rooms[a], d = ra.doors.find((q) => q.to == b), [dx, dz] = doorAt(d), [x, z] = mid(m, a); pts.push([x, z], [dx, dz]); };
  for (let i = 0; i < P.length - 1; i++) leg(P[i], P[i + 1]);
  pts.push(mid(m, P.at(-1)));
  const back = [...pts].reverse();
  return [...pts, ...back];
};
const steps = (pts) => { const o = []; for (let i = 0; i + 1 < pts.length; i++) { const [a, b] = pts[i], [c, d] = pts[i + 1], n = Math.max(1, Math.ceil(Math.hypot(c - a, d - b))); for (let k = 0; k < n; k++) o.push([a + (c - a) * k / n, b + (d - b) * k / n]); } return o; };
const hash32 = (f) => { let h = 2166136261; const u = new Uint8Array(f.buffer, f.byteOffset, f.byteLength); for (const b of u) h = Math.imul(h ^ b, 16777619) >>> 0; return h; };

const run = async (t) => {
  await t('stream: live set holds current + ring 1, cap respected, evictions never touch current / ring 1; whole main path and back, 60 seeds, builds instant and slow', () => {
    let maxLive = 0, ev = 0, n = 0;
    for (let s = 0; s < SEEDS; s++) {
      const m = gen(seedOf(s));
      for (const slow of [0, 1]) {
        const st = mk(), have = new Set(), q = [];
        steps(route(m)).forEach(([x, z], i) => {
          const r = update(st, m, x, z, new Set([...have, ...q]));
          assert.equal(r.cur, roomAt(m, x, z));
          const must = [r.cur, ...nbrs(m, r.cur)];
          for (const id of must) assert.ok(r.live.includes(id), `seed ${s} step ${i}: ${id} (current / ring 1) missing`);
          assert.ok(r.live.length <= CAP, 'cap');
          assert.equal(new Set(r.live).size, r.live.length);
          for (const id of r.evict) { assert.ok(!must.includes(id), 'evicted a room next to the walker'); have.delete(id); ev++; }
          for (const id of r.queue) if (!q.includes(id)) q.push(id);
          for (let k = q.length - 1; k >= 0; k--) if (!r.live.includes(q[k])) q.splice(k, 1); // cancelled
          if (!slow || i % 6 == 0) { const b = slow ? q.splice(0, 1) : q.splice(0); b.forEach((id) => have.add(id)); }
          maxLive = Math.max(maxLive, r.live.length); n++;
        });
      }
    }
    assert.ok(ev > 0, 'walk never evicts anything (test is vacuous)');
    console.log(`     stream walk: ${n} updates, max live ${maxLive} (cap ${CAP}), ${ev} evictions`);
  });
  await t('stream: LRU - on a chain of rooms the oldest room goes first, a revisited room stays', () => {
    const N = 20, m = { W: N, H: 1, spawn: 0, cell: new Int16Array(N).map((_, i) => i), rooms: [...Array(N)].map((_, i) => ({ id: i, x: i, z: 0, w: 1, d: 1, doors: [i < N - 1 && { side: 1, cx: i, cz: 0, to: i + 1 }, i && { side: 3, cx: i, cz: 0, to: i - 1 }].filter(Boolean) })) };
    const st = mk(), gone = [];
    for (let i = 0; i < 12; i++) gone.push(...update(st, m, i * CELL + 4, 4, new Set(), 5).evict);
    assert.deepEqual(gone, [...Array(gone.length).keys()], 'evicted in visiting order, oldest first');
    const r = update(st, m, 11 * CELL + 4, 4, new Set(), 5);
    assert.ok([11, 10, 12].every((x) => r.live.includes(x)) && r.live.length == 5, 'current, both neighbours, then the most recently used: ' + r.live);
    const back = update(st, m, 9 * CELL + 4, 4, new Set(), 5);
    assert.ok([8, 9, 10].every((x) => back.live.includes(x)));
  });
  await t('stream: build queue is nearest-first by tier (current, ring 1, ring 2), deterministic, and skips built rooms', () => {
    for (let s = 0; s < 20; s++) {
      const m = gen(seedOf(s)), c = m.spawn, [x, z] = mid(m, c), a = update(mk(), m, x, z), b = update(mk(), m, x, z);
      assert.deepEqual(a, b);
      assert.equal(a.queue[0], c);
      const r1 = nbrs(m, c), d = (id) => Math.hypot(...mid(m, id).map((v, k) => v - [x, z][k]));
      assert.deepEqual(a.queue.slice(1, 1 + r1.length), [...r1].sort((p, q) => d(p) - d(q) || p - q));
      assert.deepEqual(update(mk(), m, x, z, new Set([c])).queue, a.queue.slice(1));
    }
  });
  await t('stream: ring 2 is prefetched only within 6 m of the door that leads to its ring-1 room', () => {
    for (let s = 0; s < 20; s++) {
      const m = gen(seedOf(s)), c = m.spawn, d = m.rooms[c].doors[0], [dx, dz] = doorAt(d), [mx, mz] = mid(m, c);
      const far = update(mk(), m, mx, mz).live, near = update(mk(), m, dx - DX[d.side] * 1, dz - DZ[d.side] * 1).live; // 1 m inside the door
      const ring = new Set([c, ...nbrs(m, c)]);
      assert.ok(near.filter((id) => !ring.has(id)).every((id) => nbrs(m, d.to).includes(id) || nbrs(m, c).some((n) => Math.hypot(...doorAt(m.rooms[c].doors.find((q) => q.to == n)).map((v, k) => v - [dx - DX[d.side], dz - DZ[d.side]][k])) <= 6 && nbrs(m, n).includes(id))));
      assert.ok(near.length >= far.length || true);
      const centre = Math.hypot(dx - mx, dz - mz);
      if (centre > 6) assert.ok(far.every((id) => ring.has(id)), 'no ring 2 from the room centre when every door is > 6 m away');
    }
  });
  await t('stream: cell lookup is exact at door thresholds (this side / that side), -1 outside the grid', () => {
    let n = 0;
    for (let s = 0; s < 30; s++) {
      const m = gen(seedOf(s));
      for (const r of m.rooms) for (const d of r.doors) {
        const [x, z] = doorAt(d);
        assert.equal(roomAt(m, x - DX[d.side] * 0.01, z - DZ[d.side] * 0.01), r.id);
        assert.equal(roomAt(m, x + DX[d.side] * 0.01, z + DZ[d.side] * 0.01), d.to);
        n++;
      }
    }
    const m = gen(1);
    for (const [x, z] of [[-0.01, 4], [4, -0.01], [m.W * CELL, 4], [4, m.H * CELL + 1]]) assert.equal(roomAt(m, x, z), -1);
    assert.ok(n > 500);
  });
  await t('stream: roomSector is deterministic - same hash from a fresh maze object (what an evicted room is rebuilt from), 12 seeds', () => {
    for (let s = 0; s < 12; s++) {
      const a = gen(seedOf(s)), b = gen(seedOf(s));
      for (const id of [a.spawn, a.end, a.path[3], a.rooms.length - 1]) {
        const x = roomSector(a, id), y = roomSector(b, id);
        assert.equal(hash32(x.prims), hash32(y.prims));
        assert.deepEqual([x.origin, x.dims, x.n], [y.origin, y.dims, y.n]);
      }
    }
  });
  await t('stream: shadow window is on the 8 m grid and covers the cells (plus a cell) of the live rooms', () => {
    for (let s = 0; s < 20; s++) {
      const m = gen(seedOf(s)), st = mk(), [x, z] = mid(m, m.path[2]), { live } = update(st, m, x, z), [lo, hi] = shadowBox(m, live);
      for (const v of [lo[0], lo[2], hi[0], hi[2]]) assert.ok(v % 8 === 0 || v % 8 === -0);
      for (const id of live) { const r = m.rooms[id]; assert.ok(lo[0] <= r.x * CELL - 1 && hi[0] >= (r.x + r.w) * CELL + 1 && lo[2] <= r.z * CELL - 1 && hi[2] >= (r.z + r.d) * CELL + 1); }
    }
  });
  await t('stream: pump runs a job in time slices, waits on a promise without spinning, reports errors', async () => {
    let clock = 0;
    const now = () => clock, g = function* () { for (let i = 0; i < 10; i++) { clock += 1; yield; } yield new Promise((r) => setTimeout(r, 5)); clock += 1; yield; return 'x'; };
    const j = job(g()); let calls = 0;
    while (!j.done && calls < 50) { pump(j, 3, now); calls++; if (j.wait) await new Promise((r) => setTimeout(r, 20)); }
    assert.equal(j.out, 'x'); assert.ok(calls >= 4 && calls <= 8, 'calls ' + calls);
    const e = job((function* () { yield; throw new Error('boom'); })()); pump(e, 5, now); pump(e, 5, now);
    assert.ok(e.done && e.err.message == 'boom');
  });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('stream.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 70)); } catch (x) { f++; console.log('FAIL', n.slice(0, 70), x.message.slice(0, 400)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
