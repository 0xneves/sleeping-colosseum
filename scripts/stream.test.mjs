// Room streaming logic (src/stream.js): live set, LRU cap, eviction safety, build order, cell lookup, deterministic regeneration, time slicer.
import assert from 'node:assert/strict';
import { gen as gen0, CELL, DX, DZ, LH, HALL, hash } from '../src/gen.js';
const gen = (s, W, H, lv = 1) => gen0(s, W, H, lv); // the shipped configuration (src/main.js: gen(seed, GRID, GRID, 1)): the second level is ON unless a test passes lv = 0
import { roomSector, roomsOf, worldBox, hallRec } from '../src/rooms.js';
import { views, VIEWS } from '../src/poses.js';
import { seedArg, viewsArg } from '../tools/viewport.mjs';
import { plugVis, plugDists } from '../src/measure.js';
import { gate, CAP, mk, update, roomAt, nbrs, doorAt, shadowBox, coreOf, plugsOf, job, pump, bakeOpenG, shellsOf, shellOf, plugsShell, shellTick, SHC, FADE, PRE, PARK, urgent, slot, needed, rescue } from '../src/stream.js';
import { readFileSync } from 'node:fs';
import { surfaceNetsG } from '../src/mesh.js';
import { gridDens, rubbleG, decorGeo } from '../src/decor.js';
import { growG, growKinds, plantGeo } from '../src/flora.js';
import { bakeOpen, bakeGlow } from '../src/light.js';
import { OPEN_STEP } from '../src/quality.js';
import { roomInfo as rInfo, TOP, placeSigil, placeGuide } from '../src/rooms.js';
import { evalDensityCPU } from '../src/field.js';
import { roomInfo } from '../src/rooms.js';
import { sdfInit, sdfDel, sdfPlugs, sdf, collideG, collideAdd } from '../src/sdf.js';
import { evalGridCPU, evalGridG, fieldG, projG, zSlabs, BIG, SLAB } from '../src/field.js';
import * as pl from '../src/player.js';
import { SOLID_WGSL, POST_WGSL } from '../src/shaders.js';
import { roomBlock, NOWELL, wellOf } from '../src/light.js';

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
        const y = (d.lv | 0) * LH; // a level-1 door (an upper room's, or the stair's upper door) is read on level 1
        assert.equal(roomAt(m, x - DX[d.side] * 0.01, z - DZ[d.side] * 0.01, y), r.id);
        assert.equal(roomAt(m, x + DX[d.side] * 0.01, z + DZ[d.side] * 0.01, y), d.to);
        n++;
      }
    }
    const m = gen(1);
    for (const [x, z] of [[-0.01, 4], [4, -0.01], [m.W * CELL, 4], [4, m.H * CELL + 1]]) assert.equal(roomAt(m, x, z), -1);
    assert.ok(n > 500);
  });
  await t('stream: HALL GATE OFF (the page\'s value; the maze alone): east of the seam roomAt is -1 and a walker there keeps the END as current room: it stays live, built (in have) and is never evicted, the END has no hall neighbour and no id past m.rooms is ever live; a FRESH state east of the seam resolves to the spawn room', () => {
    assert.equal(gate.hall, 0, 'the gate defaults OFF');
    let frames = 0;
    for (let s = 0; s < 20; s++) {
      const m = gen(seedOf(s)), E = m.end, F = m.fin, st = mk(), have = new Set(), X = m.W * CELL, z = F.z;
      const frame = (x) => { const r = update(st, m, x, z, new Set(have)); r.queue.forEach((id) => have.add(id)); r.evict.forEach((id) => have.delete(id)); frames++; assert.ok(r.live.every((id) => id < m.rooms.length) && r.hall == -1, `seed ${s}: x ${x}: an id past the maze is live`); return r; };
      for (const x of [X - 12, X - 8, X - 4, X - 3]) assert.equal(frame(x).cur, E, `seed ${s}: x ${x} is in the END court`); // the court a few metres west of the door; builds are instant here
      assert.ok(have.has(E), `seed ${s}: the END is built before the walker steps out`);
      assert.ok(nbrs(m, E).every((id) => id < m.rooms.length), `seed ${s}: the END has a neighbour past the maze`);
      for (let x = X + 0.5; x <= X + 3.5; x += 0.5) for (let k = 0; k < 5; k++) {
        assert.equal(roomAt(m, x, z), -1, 'east of the seam is outside the cell map');
        const r = frame(x), at = `seed ${s} x ${(x - X).toFixed(1)} m east of the seam, frame ${k}`;
        assert.equal(r.cur, E, `${at}: current room is not the END`);
        assert.ok(r.live.includes(E), `${at}: the END left live`);
        assert.ok(!r.evict.includes(E), `${at}: the END was evicted`);
        assert.ok(have.has(E), `${at}: the END is no longer built`);
      }
      assert.equal(update(mk(), m, X + 2, z).cur, m.spawn, `seed ${s}: a fresh state east of the seam starts at the spawn room (the page's contract with the gate off)`);
    }
    assert.equal(frames, 20 * (4 + 7 * 5), 'every seed ran 4 court frames and 7 positions east of the seam x 5 frames');
  });
  // HALL GATE ON (Node only; the page leaves it off). The hall is the unit with id m.rooms.length (rooms.js hallRec): it is not in m.rooms, so the maze records, their doors and hash() stay as they were.
  const hallOn = (f) => { gate.hall = 1; try { return f(); } finally { gate.hall = 0; } };
  await t('stream: HALL ON, roomAt: the hall claims x in [W*CELL, fin.D[0] + HALL.x1) and z in [fin.z + HALL.z0, fin.z + HALL.z1) (any y); east of the seam outside that footprint stays -1; inside the maze every cell reads as before; the hall is not in m.rooms (hash unchanged)', () => hallOn(() => {
    let n = 0;
    for (let s = 0; s < 20; s++) {
      const m = gen(seedOf(s)), F = m.fin, X = m.W * CELL, N = m.rooms.length, x1 = F.D[0] + HALL.x1, z0 = F.z + HALL.z0, z1 = F.z + HALL.z1, h0 = hash(m), at = `seed ${s}`;
      assert.equal(hallRec(m).id, N); assert.ok(hallRec(m).hall && !m.rooms.some((r) => r.hall));
      for (const [x, z, want, w] of [[X, F.z, N, 'on the seam plane (+x side)'], [X - 0.01, F.z, m.end, 'just inside the END court'], [X + 20, F.z, N, 'mid nave'], [x1 - 0.01, F.z, N, 'inside the far wall'], [x1, F.z, -1, 'at the far wall'], [X + 5, z0, N, 'on the low z edge'], [X + 5, z0 - 0.01, -1, 'past the low z edge'], [X + 5, z1 - 0.01, N, 'inside the high z edge'], [X + 5, z1, -1, 'on the high z edge'], [X + 5, F.z + 40, -1, 'far north / south of the hall'], [X + 30, F.z, N, 'x 30 m east']]) assert.equal(roomAt(m, x, z, 0), want, `${at}: ${w}`);
      assert.equal(roomAt(m, X + 5, F.z, 9), N, 'any y'); // the hall is tall: the level-1 rule does not apply east of the seam
      for (let c = 0; c < m.W * m.H; c++) { const x = (c % m.W) * CELL + 4, z = ((c / m.W) | 0) * CELL + 4; assert.equal(roomAt(m, x, z), m.cell[c], `${at}: cell ${c}`); gate.hall = 0; assert.equal(roomAt(m, x, z), m.cell[c]); gate.hall = 1; n++; }
      assert.equal(hash(m), h0); assert.equal(m.rooms.length, N, 'the maze records did not grow');
    }
    assert.ok(n >= 20 * 100);
  }));
  await t('stream: HALL ON, a walker crossing the END door: the court is the END, east of the seam the hall; the END stays live as ring 1 (built, never evicted), the hall is live and built, ring 1 of each is the other; a FRESH state inside the hall footprint resolves to the hall, outside the maze and the footprint to the spawn room', () => hallOn(() => {
    let frames = 0;
    for (let s = 0; s < 20; s++) {
      const m = gen(seedOf(s)), E = m.end, F = m.fin, N = m.rooms.length, st = mk(), have = new Set(), X = m.W * CELL, z = F.z;
      const frame = (x) => { const r = update(st, m, x, z, new Set(have)); r.queue.forEach((id) => have.add(id)); r.evict.forEach((id) => have.delete(id)); frames++; assert.ok(!r.evict.includes(N), 'the hall was evicted'); return r; };
      for (const x of [X - 12, X - 8, X - 4, X - 3]) { const r = frame(x); assert.equal(r.cur, E, `seed ${s}: x ${x} is in the END court`); assert.ok(r.live.includes(N), `seed ${s}: the hall is ring 1 of the END`); }
      assert.deepEqual(nbrs(m, N), [E]); assert.ok(nbrs(m, E).includes(N) && nbrs(m, E).slice(0, -1).every((id) => id < N));
      assert.ok(have.has(E) && have.has(N), `seed ${s}: END and hall are built before the walker steps out`);
      for (let x = X + 0.5; x <= X + 3.5; x += 0.5) for (let k = 0; k < 5; k++) {
        const r = frame(x), at = `seed ${s} x ${(x - X).toFixed(1)} m east of the seam, frame ${k}`;
        assert.equal(r.cur, N, `${at}: current room is not the hall`);
        assert.ok(r.live.includes(E) && r.live.includes(N), `${at}: END / hall not live`);
        assert.equal(r.live[1], E, `${at}: the END is ring 1`);
        assert.ok(!r.evict.includes(E), `${at}: the END was evicted`);
        assert.ok(have.has(E) && have.has(N), `${at}: built state lost`);
      }
      for (let x = X + 2; x >= X - 4; x -= 1) assert.equal(frame(x).cur, x >= X ? N : E, `seed ${s}: back through the door at ${x - X}`);
      assert.equal(update(mk(), m, X + 2, z).cur, N, `seed ${s}: a fresh state inside the hall footprint is the hall`);
      assert.equal(update(mk(), m, X + 2, z + 30).cur, m.spawn, `seed ${s}: a fresh state outside the maze and the footprint starts at the spawn room`);
    }
    assert.equal(frames, 20 * (4 + 7 * 5 + 7));
  }));
  await t('stream: HALL ON, priority: in the END court closing on the east door the hall is the first ring-1 room (live[1], queue[1] right after the END, `needed`), far from it (at the maze door) the maze neighbour is first and the hall is still ring 1; the hall is never rescued (CPU fallback), the END is', () => hallOn(() => {
    for (let s = 0; s < 20; s++) {
      const m = gen(seedOf(s)), E = m.end, F = m.fin, N = m.rooms.length, X = m.W * CELL, at = `seed ${s}`, r = update(mk(), m, X - 2, F.z, new Set()); // 2 m from the east door: every other door of the END is farther (>= 4.5 m)
      assert.equal(r.cur, E); assert.equal(r.hall, N);
      assert.deepEqual([r.live[0], r.live[1]], [E, N], `${at}: live ${r.live}`);
      assert.deepEqual(r.queue.slice(0, 2), [E, N], `${at}: queue ${r.queue}`);
      assert.ok(needed(r, N) && needed(r, E) && r.dn[N] <= PRE, `${at}: needed / within PRE (${r.dn[N]} m)`);
      const d = m.rooms[E].doors[0], [dx, dz] = doorAt(d), f = update(mk(), m, dx - DX[d.side], dz - DZ[d.side], new Set());
      assert.equal(f.cur, E); assert.equal(f.live[1], d.to, `${at}: at the maze door the maze neighbour is first`); assert.ok(f.live.includes(N) && f.live.indexOf(N) > 1);
      const jb = (id) => ({ id, c: { rd: 1 }, w: 0, j: { sw() {} } });
      assert.ok(!rescue(jb(N), PARK + 1, r), `${at}: the hall was rescued onto the CPU path`);
      const e = jb(E); assert.ok(rescue(e, PARK + 1, r) && e.c.cpu, `${at}: the END is still rescued`);
    }
  }));
  await t('stream: HALL ON, the hall is RESIDENT: absent from the live set until the walker nears the END, then (first built) live in every later frame, never in `evict`, outside the CAP rooms of the LRU (CAP maze rooms + the hall); the whole main path to the END, into the hall and back, then the far side of the maze, 20 seeds; shells / plugs / shadow window ignore the hall', () => hallOn(() => {
    let maxN = 0, withHall = 0, first = 0, frames = 0;
    for (let s = 0; s < 20; s++) {
      const m = gen(seedOf(s)), E = m.end, F = m.fin, N = m.rooms.length, X = m.W * CELL, P = route(m), fwd = P.slice(0, P.length / 2), pts = [...fwd, [X - 4, F.z], [X + 10, F.z], [X - 4, F.z], ...P.slice(P.length / 2)], st = mk(), st0 = mk(), have = new Set(), q = [], built = new Set();
      let seen = 0;
      steps(pts).forEach(([x, z], i) => {
        const r = update(st, m, x, z, new Set([...have, ...q])), at = `seed ${s} step ${i}`, was = seen; // was: the hall has been live in an earlier frame (pinned)
        gate.hall = 0; const r0 = update(st0, m, x, z, new Set([...have, ...q])); gate.hall = 1; // the same walk through a parallel state with the hall absent (gate off): the floor of the maze rooms
        assert.equal(r.live.filter((id) => id != N).length, r0.live.length, `${at}: ${r.live.filter((id) => id != N).length} maze rooms live with the hall (current ${r.cur}, live ${r.live}), ${r0.live.length} without it: the hall takes a maze slot`);
        assert.equal(new Set(r.live).size, r.live.length);
        assert.ok(!r.evict.includes(N), `${at}: the hall was evicted`);
        if (i == 0) assert.ok(!r.live.includes(N), `${at}: the hall is live at the spawn`);
        if (r.live.includes(N) && !seen) { seen = 1; first++; assert.ok(r.cur == E || r.cur == N || nbrs(m, E).includes(r.cur), `${at}: the hall became live in room ${r.cur}, far from the END`); }
        if (seen) assert.ok(r.live.includes(N), `${at}: the hall left the live set`);
        const nh = r.live.filter((id) => id != N).length;
        assert.ok(nh <= Math.max(CAP, 1 + nbrs(m, r.cur).filter((id) => id != N).length), `${at}: ${nh} maze rooms live`);
        if (r.live.includes(N)) withHall++;
        if (was) maxN = Math.max(maxN, nh); // the pinned hall in the live set: the maze rooms must still fill the whole CAP at some point
        const live = r.live.filter((id) => id < m.rooms.length), info = (id) => roomInfo(m, id);
        assert.ok(shellsOf(m, r.live).every((id) => id < N), `${at}: a shell id past the maze`);
        plugsOf(m, info, r.live, new Set()); // nothing built: every door is a plug candidate, the hall id must not throw
        assert.deepEqual(shadowBox(m, r.live), shadowBox(m, live), `${at}: the hall changed the shadow window`);
        for (const id of r.evict) have.delete(id);
        for (const id of r.queue) if (!q.includes(id)) q.push(id);
        for (let k = q.length - 1; k >= 0; k--) if (!r.live.includes(q[k])) q.splice(k, 1);
        if (i % 3 == 0) q.splice(0, 1).forEach((id) => have.add(id));
        frames++;
      });
      assert.ok(seen, `seed ${s}: the hall never became live`);
    }
    assert.equal(first, 20);
    assert.equal(maxN, CAP, `with the hall live the maze rooms still fill the whole CAP (${maxN}): the hall is not counted in the LRU`);
    assert.ok(withHall > frames * 0.4, `the hall was live in ${withHall} of ${frames} frames`);
  }));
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
  await t('views: spawn / lit / door / end stand in air, 1.6 m above the floor, the lit view sees the patch and the door view looks through a doorway (10 seeds)', () => {
    for (let s = 0; s < 10; s++) {
      const m = gen(seedOf(s)), c = roomsOf(m), d = (x, y, z) => evalDensityCPU(c.recs, c.n, x, y, z), V = views(m, d);
      for (const n of VIEWS) {
        const v = V[n], [x, y, z] = v.position, f = c.info[v.room].fy;
        assert.ok(Math.abs(y - f - 1.6) < 1e-9, `${n}: eye height`);
        assert.ok(d(x, y, z) < 0 && d(x, f + 0.5, z) < 0, `seed ${s} ${n}: stands in rock`);
        assert.ok(Math.abs(v.yaw) <= 3.1416 && v.fov > 0);
      }
      const L = c.info[V.lit.room], dir = [Math.cos(V.lit.yaw) * Math.cos(V.lit.pitch), Math.sin(V.lit.pitch), Math.sin(V.lit.yaw) * Math.cos(V.lit.pitch)], dl = Math.hypot(L.lit[0] - V.lit.position[0], L.lit[2] - V.lit.position[2]);
      assert.ok(dl > 1.5 && dl < 4.6 && V.lit.pitch < -0.2, 'lit view looks down at the patch from a few metres');
      assert.ok(Math.hypot(...[0, 1, 2].map((q) => V.lit.position[q] + dir[q] * dl / Math.cos(V.lit.pitch) - [L.lit[0], L.lit[1], L.lit[2]][q])) < 0.7); // the aim point is 0.6 m above the patch, so the shaft shares the frame
      assert.equal(V.end.room, m.end); assert.equal(V.spawn.room, m.spawn);
    }
  });
  await t('tools: --seed / --views parse (several seeds, unsigned integers, names checked)', () => {
    assert.deepEqual(seedArg(['--seed=1,22,4294967295']), [1, 22, 4294967295]); assert.equal(seedArg([]), undefined);
    for (const bad of ['--seed=-1', '--seed=1.5', '--seed=4294967296', '--seed=a', '--seed=']) assert.throws(() => seedArg([bad]), /bad --seed/);
    assert.deepEqual(viewsArg(['--views=lit,end,lit']), ['lit', 'end']); assert.throws(() => viewsArg(['--views=sky']), /bad --views/);
  });
  await t('stream: mesh cores of neighbouring rooms abut exactly on the lattice (every edge meshed once), 20 seeds', () => {
    let n = 0;
    for (let s = 0; s < 20; s++) {
      const m = gen(seedOf(s));
      for (const r of m.rooms) {
        const a = roomSector(m, r.id), ca = coreOf(a, r);
        for (let k = 0; k < 3; k++) assert.ok(ca[0][k] >= 0 && ca[0][k] < ca[1][k] && ca[1][k] <= a.dims[k], 'non-empty core inside the grid');
        for (const d of r.doors) {
          const b = roomSector(m, d.to), cb = coreOf(b, m.rooms[d.to]), ax = d.side & 1 ? 0 : 2;
          const [out, inn] = d.side == 1 || d.side == 2 ? [ca[1], cb[0]] : [ca[0], cb[1]];
          assert.ok(Math.abs(a.origin[ax] + out[ax] * a.vox - (b.origin[ax] + inn[ax] * b.vox)) < 1e-9, `seed ${s} door ${r.id}->${d.to}`);
          n++;
        }
      }
    }
    assert.ok(n > 500);
  });
  await t('stream: door plugs - one per doorway whose neighbour is not drawable, gone the moment it is, solid for the walker', () => {
    const m = gen(seedOf(3)), info = (id) => roomInfo(m, id), c = m.path[1], I = info(c), nb = nbrs(m, c);
    const all = plugsOf(m, info, [c], new Set()), one = plugsOf(m, info, [c], new Set([nb[0]]));
    assert.equal(all.quads.length, I.doors.length * 8); assert.equal(all.boxes.length, I.doors.length);
    assert.equal(one.boxes.length, I.doors.length - I.doors.filter((d) => d.to == nb[0]).length);
    assert.equal(plugsOf(m, info, [c], new Set(nb)).boxes.length, 0);
    const d = I.doors[0], s = m.rooms[c].doors[0].side, ox = DX[s], oz = DZ[s];
    assert.ok(Math.abs(all.quads[0] - (d.p[0] + ox * 0.2)) < 1e-9 && all.quads[3] > d.w / 2 && all.quads[6] > d.h / 2, 'quad past the edge, wider and taller than the opening');
    // solid: a big open grid with the plugs laid over it
    const D = new Float32Array(100 * 40 * 100).fill(-1), o = [d.p[0] - 12.5, d.p[1] - 5, d.p[2] - 12.5];
    sdfInit(D, [100, 40, 100], o, 0.25); sdfPlugs(all.boxes);
    const at = (k, y) => sdf(d.p[0] + ox * k, d.p[1] + y, d.p[2] + oz * k);
    assert.ok(at(-0.5, 1) > 0.3 && at(0.45, 1) < 0 && at(0.8, 1) < 0, 'free inside the room, solid in the plug');
    assert.ok(at(0.45, 2.9) < 0 && at(0.45, 1) < at(-1.5, 1), 'full door height');
    sdfPlugs([]); assert.ok(at(0.45, 1) > 0, 'the plug is gone with its box');
    sdfDel(D); assert.ok(sdf(0, 0, 0) < 0, 'no grid at all = solid');
  });
  await t('stream: WALK, 3 seeds: rooms built on demand (CPU twin, one per 10 frames, cap 4 so rooms are evicted and rebuilt), door plugs on unbuilt doorways, player.step along the main path at SPRINT never snags or leaves the path', () => {
    let ev = 0, plugged = 0, frames = 0;
    for (let i = 0; i < 3; i++) {
      const m = gen(seedOf(i + 40)), c = roomsOf(m), path = m.path.slice(0, 4), info = (id) => c.info[id], SS = mk(), have = new Set(), rooms = new Map(), cache = new Map();
      const build = (id) => { // the page's build, minus the GPU: density grid -> eikonal repair -> register
        const sec = roomSector(m, id);
        if (!cache.has(id)) { const g = collideG(sec, evalGridCPU(sec.prims, sec.n, sec.dims, sec.origin, sec.vox)); let r; while (!(r = g.next()).done); cache.set(id, r.value); }
        const grid = new Float32Array(cache.get(id)); collideAdd(sec, grid, 1); rooms.set(id, grid); have.add(id);
      };
      const refresh = () => sdfPlugs(plugsOf(m, info, rooms.keys(), rooms).boxes);
      const sp = info(m.spawn).spawn, mid = (id) => [(info(id).cell[0] + info(id).cell[2]) / 2, info(id).fy, (info(id).cell[1] + info(id).cell[3]) / 2], door = (a, b) => info(a).doors.find((d) => d.to == b).p;
      const way = []; for (let k = 0; k < path.length - 1; k++) way.push(door(path[k], path[k + 1]), mid(path[k + 1]));
      pl.setWorld([[-2, -3, -2], [m.W * 8 + 2, 9, m.H * 8 + 2]], [...sp.pos, sp.yaw]);
      const seen = [];
      let f = 0, ok = 1;
      const tick = () => {
        f++;
        const r = update(SS, m, pl.P[0], pl.P[2], have, 4);
        for (const id of r.evict) { if (rooms.has(id)) sdfDel(rooms.get(id)), rooms.delete(id), ev++; have.delete(id); }
        if (f % 10 == 0 && r.queue.length) build(r.queue[0]);
        refresh();
        const here = roomAt(m, pl.P[0], pl.P[2]);
        if (here != seen.at(-1)) seen.push(here);
        return rooms.has(r.cur);
      };
      while (!tick()) assert.ok(f < 500, 'spawn room never built');
      for (let w = 0; w < way.length && ok; w++) {
        let best = 1e9, stall = 0, n = 0;
        for (; n < 60 * 30; n++) {
          const dx = way[w][0] - pl.P[0], dz = way[w][2] - pl.P[2], d = Math.hypot(dx, dz);
          if (d < 0.45) break;
          tick(); pl.step(1, 0, Math.atan2(dz, dx), 0, 1, 1 / 60); frames++; // sprint
          assert.ok(Math.abs(pl.P[1] - info(roomAt(m, pl.P[0], pl.P[2])).fy) < 0.6 && pl.P[1] > -0.5, `seed ${i}: fell / climbed to y ${pl.P[1]}`);
          if (d < best - 0.01) { best = d; stall = 0; } else if (++stall > 180) assert.fail(`seed ${i}: snagged ${d.toFixed(2)} m from waypoint ${w}: ${way[w]} room ${roomAt(m, pl.P[0], pl.P[2])} have ${[...rooms.keys()]}`);
        }
        assert.ok(n < 60 * 30, `seed ${i}: did not reach waypoint ${w}`);
      }
      assert.deepEqual(seen.slice(0, path.length), path, 'rooms visited in main-path order');
      plugged += f;
      sdfPlugs([]); rooms.forEach((g) => sdfDel(g));
    }
    assert.ok(ev > 0, 'cap 4 never evicted: vacuous');
    console.log(`     stream walk (CPU twin): ${frames} walking frames over 3 seeds, ${ev} evictions`);
  });
  await t('stream: sightline build order (A2) - simulated scripted walk (main path, 10 rooms, sprint 6.2 m/s, an unbuilt room is solid, one room built per 20 / 45 frames): % of frames with an unbuilt door in view (measure.plugVis) is not higher than with the distance-only order', () => {
    const SP = 6.2 / 60, out = [], tot = { 0: 0, 1: 0 };
    for (const BF of [20, 45]) for (const seed of [7, 1, 22]) {
      const m = gen(seed), info = (id) => roomInfo(m, id), pa = m.path.slice(0, 10), way = [], mid = (id) => [(info(id).cell[0] + info(id).cell[2]) / 2, info(id).fy, (info(id).cell[1] + info(id).cell[3]) / 2];
      for (let k = 0; k < pa.length - 1; k++) way.push(info(pa[k]).doors.find((d) => d.to == pa[k + 1]).p, mid(pa[k + 1]));
      const r2 = [];
      for (const aim of [0, 1]) {
        const st = mk(), built = new Set(), have = new Set(); let job = null, [x, , z] = info(pa[0]).spawn.pos, yaw = info(pa[0]).spawn.yaw, vis = 0, run = 0, mx = 0, n = 0;
        const tick = () => {
          const r = update(st, m, x, z, have, CAP, aim ? yaw : undefined);
          for (const id of r.evict) built.delete(id), have.delete(id);
          if (job && !have.has(job.id)) job = null; // evicted while building
          if (!job && r.queue.length) have.add(r.queue[0]), job = { id: r.queue[0], left: BF };
          if (job && --job.left <= 0) built.add(job.id), job = null;
          return r;
        };
        for (let f = 0; f < 5000; f++) { const r = tick(); if ([r.cur, ...nbrs(m, r.cur)].every((id) => built.has(id))) break; }
        for (const w of way) for (let g = 0; g < 6000; g++) {
          const dx = w[0] - x, dz = w[2] - z, d = Math.hypot(dx, dz); if (d < 0.45) break;
          yaw = Math.atan2(dz, dx); const nx = x + dx / d * Math.min(SP, d), nz = z + dz / d * Math.min(SP, d), rn = roomAt(m, nx, nz); if (rn < 0 || built.has(rn)) x = nx, z = nz; // an unbuilt room is solid: the walker waits at its door
          tick(); const v = plugVis(m, info, built, [x, 1.6, z], yaw) > 0; n++; vis += v; run = v ? run + 1 : 0; mx = Math.max(mx, run);
        }
        assert.ok(n > 500, 'walk too short'); r2.push(+(100 * vis / n).toFixed(1), mx); tot[aim] += vis / n;
      }
      out.push(`${BF}f seed ${seed}: base ${r2[0]}% (max run ${r2[1]}) -> sightline ${r2[2]}% (max run ${r2[3]})`);
    }
    console.log('     plug visibility, simulated walk: ' + out.join(' | '));
    assert.ok(tot[1] <= tot[0] + 1e-9, 'sightline order shows unbuilt doors more often than the base order');
  });
  await t('stream: near unbuilt doors are rare (A2b) - simulated scripted walk at walk speed 3.2 m/s and at 6.2 m/s, one room per 20 frames: bands of the nearest unbuilt door in view (< 12 / 12-24 / 24-40 m); an unbuilt door < 16 m in view in <= 5% of frames at walk speed', () => {
    const out = [];
    for (const [V, BF] of [[3.2, 20], [6.2, 20], [3.2, 40]]) {
      const SP = V / 60, T = { n: 0, vis: 0, b: [0, 0, 0], near: 0 };
      for (const seed of [7, 1, 22]) {
        const m = gen(seed), info = (id) => roomInfo(m, id), pa = m.path.slice(0, 10), way = [], md = (id) => [(info(id).cell[0] + info(id).cell[2]) / 2, info(id).fy, (info(id).cell[1] + info(id).cell[3]) / 2];
        for (let k = 0; k < pa.length - 1; k++) way.push(info(pa[k]).doors.find((d) => d.to == pa[k + 1]).p, md(pa[k + 1]));
        const st = mk(), built = new Set(), have = new Set(); let job = null, [x, , z] = info(pa[0]).spawn.pos, yaw = info(pa[0]).spawn.yaw;
        const tick = () => {
          const r = update(st, m, x, z, have, CAP, yaw);
          for (const id of r.evict) built.delete(id), have.delete(id);
          if (job && !have.has(job.id)) job = null;
          if (!job && r.queue.length) have.add(r.queue[0]), job = { id: r.queue[0], left: BF };
          if (job && --job.left <= 0) built.add(job.id), job = null;
          return r;
        };
        for (let f = 0; f < 5000; f++) { const r = tick(); if ([r.cur, ...nbrs(m, r.cur)].every((id) => built.has(id))) break; }
        for (const w of way) for (let g = 0; g < 9000; g++) {
          const dx = w[0] - x, dz = w[2] - z, d = Math.hypot(dx, dz); if (d < 0.45) break;
          yaw = Math.atan2(dz, dx); const nx = x + dx / d * Math.min(SP, d), nz = z + dz / d * Math.min(SP, d), rn = roomAt(m, nx, nz); if (rn < 0 || built.has(rn)) x = nx, z = nz;
          tick(); const ds = plugDists(m, info, built, [x, 1.6, z], yaw); T.n++;
          if (ds.length) { const mn = Math.min(...ds); T.vis++; T.b[mn < 12 ? 0 : mn < 24 ? 1 : 2]++; T.near += mn < 16; }
        }
      }
      const p = (v) => (100 * v / T.n).toFixed(1);
      out.push(`${V} m/s ${BF}f: any ${p(T.vis)}% | <12 m ${p(T.b[0])}% 12-24 m ${p(T.b[1])}% 24-40 m ${p(T.b[2])}% | <16 m ${p(T.near)}%`);
      if (V == 3.2 && BF == 20) assert.ok(T.near / T.n <= 0.05, 'a near unbuilt door is in view in more than 5% of the walk-speed frames: ' + p(T.near));
    }
    console.log('     plug visibility bands, simulated walk (3 seeds): ' + out.join(' | '));
  });
  await t('measure.plugVis: an unbuilt door in front of the camera is seen; not behind it, not beyond the fog range, not when every room is built', () => {
    const m = gen(7), info = (id) => roomInfo(m, id), id = m.spawn, d = info(id).doors[0], built = new Set([id]), c = [info(id).spawn.pos[0], 1.6, info(id).spawn.pos[2]], yaw = Math.atan2(d.p[2] - c[2], d.p[0] - c[0]);
    assert.ok(plugVis(m, info, built, c, yaw) >= 1, 'door straight ahead');
    assert.ok(plugVis(m, info, built, c, yaw + Math.PI) < info(id).doors.length, 'turning round loses at least the door that was ahead');
    assert.equal(plugVis(m, info, built, c, yaw, 1.2, 0.5), 0, 'beyond the fog range');
    assert.equal(plugVis(m, info, new Set(m.rooms.map((r) => r.id)), c, yaw), 0, 'everything built: no unbuilt door');
  });
  await t('shaders: door plug entries exist; no v1 position-keyed terms (arena x > 60, cam.x > 27.5, x fades) remain in the scene / shaft shaders a room can trigger', () => {
    assert.match(SOLID_WGSL, /fn vl\(/); assert.match(SOLID_WGSL, /fn fv\(/);
    for (const w of [SOLID_WGSL, POST_WGSL]) for (const bad of ['sg.o.x>60.', 'cam.x>27.5', 'step(62.,p.x)', 'step(64.,w.x)', 'step(-63.,w.x)']) assert.ok(!w.includes(bad), bad);
  });
  await t('shaders: room params, no position-keyed or dead v1 terms left (arena guard, hall ledge, 260 literal, pool anchor, shaft cap), RP block is 9 vec4 and matches the descriptor', () => {
    for (const w of [SOLID_WGSL, POST_WGSL]) for (const bad of ['false&&', 'u.fog.xz', 'u.fog.xyz', '260u', '14.5', '11.4', 'abs(p.z)', 'ledge=', 'SGP', 'AN[']) assert.ok(!w.includes(bad), bad);
    assert.match(SOLID_WGSL, /var<storage,read> RP:array<V4>/); assert.match(POST_WGSL, /@binding\(14\) var<storage,read> RP/); assert.match(SOLID_WGSL, /1u\+u32\(sg\.k\.x\)\*9u/);
    for (const s of [1, 42]) {
      const m = gen(seedOf(s)), c = roomsOf(m);
      for (const f of c.info) {
        const b = roomBlock(f, m.path.includes(f.id));
        assert.equal(b.length, 36); assert.ok(b.every(Number.isFinite), 'finite'); assert.deepEqual(b.slice(0, 3), wellOf(f).p); assert.deepEqual(b.slice(4, 7), wellOf(f).open); assert.equal(b[8], f.fy); assert.equal(b[11], 1 + 2 * (f.id == m.end) + 4 * m.path.includes(f.id) + 8 * (f.arch == 'cistern')); // flag 8 = the flooded cistern (shaders.js wetM)
        assert.ok(f.nl || f.sigil.ring ? b[3] > 0.2 && b[7] > 0.2 : b[3] == 0 && b[7] == 0, 'patch half extents (none for a room with no opening)'); assert.deepEqual(b.slice(24, 28), f.cell); assert.ok(f.dy ? b[9] - f.dy > 3 : b[9] == 0 || b[9] > 3, 'ceiling'); // a ground-level room: the absolute ceiling > 3 as ever; a lower room (dy -8): the same bound over its own level (ceiling y -4.75 .. -4.25)
        assert.equal(b[23] > 0, f.flies.length > 0, 'fly spread only where the room has flies');
      }
    }
  });
  await t('stream: every CPU stage of the build job is resumable (main.js yields to each stage); bakeOpenG equals bakeOpen', () => {
    const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    for (const f of ['surfaceNetsG', 'bakeOpenG', 'growG', 'rubbleG', 'collideG', 'fieldG', 'projG']) assert.ok(new RegExp('yield\\* ' + f + '\\(').test(src), `main.js build: ${f} must run under yield*`);
    assert.ok(!/[^A-Za-z]bakeOpen\(/.test(src.replace(/\/\/.*$/gm, '')), 'main.js must not call the monolithic bakeOpen');
    assert.ok(/placeSigil\(info, dens\); placeGuide\(info, dens\); yield/.test(src), 'the sigil search is its own step, not part of the commit');
    const m = gen(7), sc = roomSector(m, m.path[2]), D = evalGridCPU(sc.prims, sc.n, sc.dims, sc.origin, sc.vox), dens = gridDens(D, sc.dims, sc.origin, sc.vox), size = sc.dims.map((d) => d * sc.vox);
    const g = bakeOpenG(dens, sc.origin, size, OPEN_STEP, TOP); let r, y = 0; while (!(r = g.next()).done) y++;
    assert.deepEqual(r.value, bakeOpen(dens, sc.origin, size, OPEN_STEP, TOP), 'slabbed openness bake is byte-identical');
    assert.ok(y >= Math.ceil(size[2] / OPEN_STEP / 2), 'one yield per 2-cell z slab, got ' + y);
  });
  let stageRun; // the build stages are measured once; the hard test (invariants) and the soft test (p90 budget) share the run
  const stages = () => stageRun ||= (() => {
    const DG = decorGeo(), PG = plantGeo(), T = {}, L = {}, Y = {}, ends = [], top = (k, ms) => { T[k] = Math.max(T[k] || 0, ms); (L[k] ||= []).push(ms); }; // T: max step; L: the max step of each call (one per room, per cluster for glow): a loaded machine or a GC pause hits a few rooms, a monolithic stage is slow in most of them
    const drain = (k, g, min) => { let r, y = 0, mx = 0; for (;;) { const t0 = performance.now(); r = g.next(); mx = Math.max(mx, performance.now() - t0); if (r.done) break; y++; } top(k, mx); (Y[k] ||= []).push([y, min]); return r.value; };
    const once = (k, f) => { const t0 = performance.now(), v = f(); top(k, performance.now() - t0); return v; };
    let rooms = 0;
    for (const seed of [7, 1, 42]) {
      const m = gen(seed), kinds = growKinds(roomsOf(m).info), live = [];
      for (const id of m.path) {
        const sc = roomSector(m, id), { dims, origin, vox, prims, n } = sc, o = m.rooms[id], sec = { ...sc, os: OPEN_STEP }, core = coreOf(sc, o), D = evalGridCPU(prims, n, dims, origin, vox);
        const mesh = drain('mesh', surfaceNetsG(D, dims, origin, vox, 8, core), core[1][2] - core[0][2]), dens = gridDens(D, dims, origin, vox), size = dims.map((d) => d * vox);
        const op = drain('open', bakeOpenG(dens, origin, size, OPEN_STEP, TOP), Math.ceil(size[2] / OPEN_STEP / 2) - 1), info = rInfo(m, id);
        const fl = drain('grow', growG(info, kinds[id], dens, 1, PG.v), 0), dec = drain('rubble', rubbleG(info, dens, DG, 1, (x, y, z) => evalDensityCPU(prims, n, x, y, z)), 20);
        for (const c of fl.fg) once('glow (one cluster)', () => bakeGlow(op, dens, origin, size, OPEN_STEP, [c]));
        const grid = drain('collide', collideG(sec, D), dims[2] - 2);
        once('sigil', () => (placeSigil(info, dens), placeGuide(info, dens))); once('commit: collideAdd + seams', () => collideAdd(sec, grid, 1)); live.push(grid); if (live.length > 4) sdfDel(live.shift());
        if (o.end) ends.push(seed); rooms++;
        assert.ok(mesh.vcount > 0 && dec.inst.length >= 0);
      }
    }
    return { T, L, Y, ends, rooms };
  })();
  await t('stream: CPU build stages (seeds 7, 1, 42, main path incl. END): yield per bounded unit, END court on every main path', () => {
    const { Y, ends } = stages();
    assert.equal(ends.length, 3, 'the END court is on every main path measured');
    for (const [k, l] of Object.entries(Y)) for (const [y, min] of l) assert.ok(y >= min, `${k}: ${y} yields < ${min} (a stage that runs in fewer steps than it has units of work)`);
  });
  await t('stream: CPU build stages: max single-step ms per stage (report), 90th percentile of the per-room max step < 12 ms (soft)', () => {
    const { T, L, rooms } = stages();
    console.log(`     max single step over ${rooms} rooms (ms, Node, this machine): ` + Object.entries(T).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(' | '));
    for (const k in L) { const p90 = [...L[k]].sort((x, y) => x - y)[Math.ceil(0.9 * L[k].length) - 1]; assert.ok(p90 < 12, `${k}: p90 of the per-room max step ${p90.toFixed(1)} ms (max ${T[k].toFixed(1)}; soft bound 12 ms)`); }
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
  // Far shells: every door of every main-path room, walker in that room: the ray along the door axis meets live-room or shell geometry (solid) before any unbuilt room (a plug) within 40 m, or leaves the maze.
  const SW = +process.env.SWEEP || 0, NS = SW || 8, fine = (m, x, y, z, id = roomAt(m, x, z)) => { const s = roomSector(m, id); return evalDensityCPU(s.prims, s.n, x, y, z); };
  // BUILD SLOT (A1, B2, B4): the one build slot must never keep the room the walker needs behind another job's GPU wait, and a needed room whose readback never returns takes the CPU path. The slot logic is main.js's (update, urgent, rescue, job start, pump), driven here with mock jobs: a sprint walk
  // (4.5 m/s, 1/60 s steps, the real player on real collision grids, plugs of unbuilt rooms solid) over the WHOLE main path, spawn room to END room, along door-to-door waypoints planned on each room's own collision grid (breadth-first on a 0.25 m lattice, 0.2 m clearance, straightened).
  // A job is a mock of the page's: ~8 budget frames, the density readback wait (1..5 frames, or never), CPU stages, the projection wait (1..5 frames), commit; a rescued job (jb.c.cpu) runs CPUF budget frames of CPU grid between the readback and the CPU stages: deterministic frame counts, not wall-clock.
  // CPU frames per room kind, measured at the 3.5 ms pump budget (B2 test below, pure Node, loaded machine): one-cell room 131 ms = 40 frames (73 in a more loaded run), nave 258 ms = 83, END court 328 ms = 93; the mock uses about twice the quiet-machine count: 80 / 170 / 190.
  const CPUF = { one: 80, nave: 170, end: 190 }, cpuF = (o) => o.arch == 'end' ? CPUF.end : o.arch == 'nave' ? CPUF.nave : CPUF.one * Math.max(1, o.w * o.d);
  const NB = Math.max(20, SW), STALL = 60, PARKF = Math.ceil(PARK * 0.06), WMAX = PARKF + 2, JOBF = 21, LAGF = 3, SLACK = 6, STAND_C = 6, slotCache = new Map();
  // Longest stand (frames in which the walker has reached the door waypoint and the room behind it is unbuilt: he pushes against the plug) allowed at the plug of room o. C: a few frames. A: the PARK drop of the job holding the slot (WMAX) + one normal job (JOBF: start lag 3, readback <= 5, 7 budget frames, projection <= 5, commit) + SLACK.
  // B: ONE job: the slot never stays with another room's job at the plug (urgent drops a CPU-path job for the room he closes on), so the room's own job starts, waits PARK for its readback (+ lag), is rescued and runs its CPU grid (cpuF), then the later stages (LATERF: 7 budget frames,
  // projection wait <= 5, 3 frames of hand-over); + SLACK. (Before: two jobs in sequence, 2 x (PARKF + LAGF) + CPUF.end + cpuF + 2 x LATERF + SLACK.)
  const LATERF = 15, standMax = (mode, o) => mode == 0 ? STAND_C : mode == 1 ? WMAX + JOBF + SLACK : PARKF + LAGF + cpuF(o) + LATERF + SLACK;
  // Waypoints of one room: a path from a to b on the room's collision grid g (sdf at three heights over the lattice must clear 0.5 m), straightened by line of sight; null when b is not reachable. Goal = within tol m of b.
  const planLeg = (sc, g, fy, [bx0, bz0, bx1, bz1], a, b, tol) => {
    sdfInit(g, sc.dims, sc.origin, sc.vox); sdfPlugs([]);
    try {
      const R = 0.25, nx = Math.ceil((bx1 - bx0) / R) + 1, nz = Math.ceil((bz1 - bz0) / R) + 1, fr = new Int8Array(nx * nz), cx = (i) => bx0 + (i % nx) * R, cz = (i) => bz0 + (i / nx | 0) * R;
      const free = (x, z) => [0.6, 1.1, 1.5].every((h) => sdf(x, fy + h, z) >= 0.5), ok = (i) => (fr[i] || (fr[i] = free(cx(i), cz(i)) ? 1 : 2)) == 1, cell = ([x, z]) => Math.min(nz - 1, Math.max(0, Math.round((z - bz0) / R))) * nx + Math.min(nx - 1, Math.max(0, Math.round((x - bx0) / R)));
      const s0 = cell(a), par = new Int32Array(nx * nz).fill(-1), q = [s0]; par[s0] = s0; let g1 = -1;
      for (let h = 0; h < q.length && g1 < 0; h++) {
        const i = q[h]; if (Math.hypot(cx(i) - b[0], cz(i) - b[1]) <= tol) { g1 = i; break; }
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const x = i % nx + dx, z = (i / nx | 0) + dz, j = z * nx + x; if ((dx || dz) && x >= 0 && z >= 0 && x < nx && z < nz && par[j] < 0 && ok(j)) par[j] = i, q.push(j); }
      }
      if (g1 < 0) return null;
      const cells = []; for (let i = g1; ; i = par[i]) { cells.push([cx(i), cz(i)]); if (i == s0) break; } cells.reverse();
      const clear = (p, r) => { const n = Math.ceil(Math.hypot(r[0] - p[0], r[1] - p[1]) / 0.1); for (let k = 1; k <= n; k++) if (!free(p[0] + (r[0] - p[0]) * k / n, p[1] + (r[1] - p[1]) * k / n)) return 0; return 1; };
      const out = []; for (let i = 0; i < cells.length - 1;) { let j = cells.length - 1; while (j > i + 1 && !clear(cells[i], cells[j])) j--; out.push(cells[j]); i = j; }
      return out;
    } finally { sdfDel(g); }
  };
  // One seed: maze, room descriptors, collision grids (built once, cached per seed), and the waypoints of the whole main path: {x, z, tol, door}. A room with no route on its grid falls back to the straight line to its exit (the control walk then reports where it snags).
  const seedCtx = (s) => {
    const m = gen(seedOf(s + 300)), c = roomsOf(m), info = (id) => c.info[id], path = m.path, sp = info(m.spawn).spawn, secs = new Map(), way = [], noRoute = [];
    const secOf = (id) => secs.get(id) || (secs.set(id, roomSector(m, id)), secs.get(id));
    const grid = (id) => { const k = s + ':' + id; if (!slotCache.has(k)) { const sc = secOf(id), g = collideG(sc, evalGridCPU(sc.prims, sc.n, sc.dims, sc.origin, sc.vox)); let r; while (!(r = g.next()).done); slotCache.set(k, r.value); } return slotCache.get(k); };
    const door = (a, b) => info(a).doors.find((d) => d.to == b).p, md = (id) => [(info(id).cell[0] + info(id).cell[2]) / 2, (info(id).cell[1] + info(id).cell[3]) / 2];
    for (let k = 0; k < path.length; k++) {
      const id = path[k], last = k == path.length - 1, a = k ? [door(path[k - 1], id)[0], door(path[k - 1], id)[2]] : [sp.pos[0], sp.pos[2]], b = last ? md(id) : [door(id, path[k + 1])[0], door(id, path[k + 1])[2]], i = info(id), box = [i.cell[0] - 0.5, i.cell[1] - 0.5, i.cell[2] + 0.5, i.cell[3] + 0.5];
      const pts = planLeg(secOf(id), grid(id), i.fy, box, a, b, last ? 1.2 : 0.4);
      if (!pts) noRoute.push(id);
      (pts || [b]).forEach((p, j, L) => way.push({ x: p[0], z: p[1], tol: j < L.length - 1 ? 0.6 : last ? 0.9 : 0.45, k }));
      if (pts && !last) way.at(-1).x = b[0], way.at(-1).z = b[1];
    }
    return { s, m, info, path, sp, grid, secOf, door, way, noRoute };
  };
  const slotWalk = (X, mode) => { // mode 0: nothing hangs (control), 1: every readback of a room off the walked path hangs, 2: every readback hangs
    const { s, m, info, path, sp, grid, secOf, door, way } = X, SS = mk(), have = new Set(), rooms = new Map(), SP = { pk: 0 }, clk = { t: 0 }, waits = [], onPath = new Set(path), ever = new Set(), cpuIds = [], stand = new Map(), reach = new Set();
    pl.setWorld([[-2, -3, -2], [m.W * 8 + 2, 9, m.H * 8 + 2]], [...sp.pos, sp.yaw]);
    const ev = []; // slot events (frame:what room), the last ones go into a failure message
    let cw = 0, f = 0, jb = 0, pre = 0, starts = 0, maxWait = 0, wrun = 0, hung = 0, wd = 0, snag = 0, here = m.spawn, atPlug = 0;
    const refresh = () => sdfPlugs(plugsOf(m, info, rooms.keys(), rooms).boxes), wait = (n) => ({ then(ok) { n == null ? hung++ : waits.push([f + n, ok]); } });
    const mock = function* (id, never, c) { // the page's job: a budget frame per yield (3.5 ms), density readback wait (c.rd as fieldG sets it), the CPU grid when rescued, CPU stages, projection wait, commit
      const hs = Math.imul(id + 1, 2654435761) >>> 0, w1 = 1 + hs % 5, w2 = 1 + (hs >>> 8) % 5, sc = secOf(id);
      try {
        clk.t += 3.5; yield; c.rd = 1; yield wait(never ? null : w1); c.rd = 0;
        if (c.cpu) for (let i = 0, n = cpuF(m.rooms[id]); i < n; i++) { clk.t += 3.5; yield; }
        for (let i = 0; i < 7; i++) { clk.t += 3.5; yield; }
        yield wait(w2); clk.t += 3.5; yield;
        if (!SS.live.includes(id)) { have.delete(id); return; }
        const g = new Float32Array(grid(id)); collideAdd(sc, g, 1); rooms.set(id, g); ever.add(id); have.add(id); refresh();
      } finally { c.rd = 0; if (never) wd++; }
    };
    const where = () => `walker (${pl.P[0].toFixed(1)}, ${pl.P[2].toFixed(1)}) in room ${here}, door distances ${m.rooms[here].doors.map((d) => d.to + ':' + Math.hypot(doorAt(d)[0] - pl.P[0], doorAt(d)[1] - pl.P[2]).toFixed(1))}, path ${path}`;
    const state = () => `${where()}; events ${ev.slice(-10).join(', ')}; slot job ${jb && jb.id} (wait ${jb && jb.j.wait}, rd ${jb && jb.c.rd}, cpu ${jb && jb.c.cpu}), hung ${hung}, live ${SS.live}, queue ${[...SS.live.filter((id) => !have.has(id))]}`;
    const tick = (hd) => { // one page frame, the call order of src/main.js: update, evictions, finished job, urgent (drop), rescue (CPU path), job start, pump
      f++; const now = f * 1000 / 60;
      for (let i = waits.length - 1; i >= 0; i--) if (waits[i][0] <= f) waits.splice(i, 1)[0][1]();
      const h0 = new Set(have), r = update(SS, m, pl.P[0], pl.P[2], have, undefined, hd, pl.P[1]); here = r.cur;
      for (const id of r.evict) { if (rooms.has(id)) sdfDel(rooms.get(id)), rooms.delete(id); have.delete(id); }
      if (jb && jb.j.done) { assert.ok(!jb.j.err, 'mock job failed: ' + jb.j.err); jb = 0; }
      { const o = jb, s = slot(SP, jb, r, now); if (o && o != s.jb) { ev.push(`${f}:${o == SP.pk ? 'park' : 'drop'} ${o.id}`); pre++; } jb = s.jb; s.kill.forEach((k) => (k.j.g.return(), have.delete(k.id))); SP.pk && have.delete(SP.pk.id); jb && have.add(jb.id); } // main.js: slot parks / drops / resumes, the caller applies kill and `have`
      if (jb && rescue(jb, now, r)) { assert.ok(r.live.slice(0, Math.min(2, r.nm)).includes(jb.id), `seed ${s} frame ${f}: room ${jb.id} took the CPU path and is not needed (live ${r.live}, nm ${r.nm})`); cpuIds.push(jb.id); ev.push(`${f}:cpu ${jb.id}`); }
      const k = path.indexOf(here), T = k >= 0 && k < path.length - 1 ? path[k + 1] : -1, dp = T >= 0 ? door(here, T) : 0, near = dp && Math.hypot(dp[0] - pl.P[0], dp[2] - pl.P[2]) <= PRE; // closing on the door (<= PRE m); at the plug the distance stays under 0.5 m until the room is built
      if (!jb && r.queue.length) { const id = r.queue[0], c = {}; have.add(id); starts++; ev.push(`${f}:start ${id}`); jb ={ id, c, j: job(mock(id, mode == 2 || mode == 1 && !onPath.has(id), c)) }; } // mode 1: a path room's OWN readback is not hung (the earlier test's premise); mode 2 hangs it too
      if (jb) pump(jb.j, 3.5, () => clk.t);
      const need = !rooms.has(here) ? here : near && !rooms.has(T) ? T : -1; // the room the walker needs now: its own, or the one behind the door it is closing on (<= PRE m)
      // every mode asserts: the exact queue order each frame (below), no other room's job sits in a GPU wait past WMAX frames in front of the needed room (the visitor-facing bound, with the STAND bound), and at the door waypoint the room he closes on is the slot's job or the queue head with no other CPU-path job holding the slot (STAND block).
      // Instantaneous "needed room at the head within PRE m" is NOT asserted: urgent waits PARK ms on a GPU wait and a gaze may favour a side room, for a frame or two, while he is still PRE m from the door; the visitor is never stopped by it (the STAND bound). Modes 0 and 1: nd = the room within PRE m; mode 2: the room he is CLOSING ON.
      const nd = mode < 2 ? need : !rooms.has(here) ? here : T >= 0 && !rooms.has(T) && cw > k ? T : -1;
      { // the documented order of src/stream.js (header, lines 2-5), every frame: live = current room first, then ring 1 by the weighted door distance r.dw (ties by id); queue = the live rooms not in `have`, in live order
        const n1 = nbrs(m, r.cur).length, ring = r.live.slice(1, 1 + n1);
        assert.equal(r.live[0], r.cur, `seed ${s} frame ${f}: the current room is not first in the live order (live ${r.live})`);
        assert.deepEqual([...ring].sort((a, b) => a - b), [...nbrs(m, r.cur)].sort((a, b) => a - b), `seed ${s} frame ${f}: ring 1 does not follow the current room (live ${r.live})`);
        for (let i = 1; i < ring.length; i++) assert.ok(r.dw[ring[i - 1]] < r.dw[ring[i]] || r.dw[ring[i - 1]] == r.dw[ring[i]] && ring[i - 1] < ring[i], `seed ${s} frame ${f}: ring 1 not by door distance (live ${r.live}, dw ${JSON.stringify(r.dw)})`);
        assert.deepEqual(r.queue, r.live.filter((id) => !h0.has(id)), `seed ${s} frame ${f}: the queue is not the live rooms not in have, in live order (${state()})`);
      }
      wrun = nd >= 0 && jb && jb.id != nd && jb.j.wait ? wrun + 1 : 0; maxWait = Math.max(maxWait, wrun);
      assert.ok(wrun <= WMAX, `seed ${s} frame ${f}: room ${nd} queued ${wrun} frames behind the GPU wait of job ${jb.id}`);
      atPlug = 0;
      if (T >= 0 && !rooms.has(T) && cw > k) { // STAND: the walker has reached the door waypoint of the room he is in (his next waypoint lies beyond it) and the room behind it is unbuilt: he pushes against its solid plug
        atPlug = 1; reach.add(T);
        // the room he closes on, at the door waypoint (all modes): it is the slot's job or the queue head, and no other room's CPU-path job holds the slot (urgent drops / parks it; a GPU wait of another job is the bounded WMAX case above)
        assert.ok(jb && jb.id == T || r.queue[0] == T, `seed ${s} frame ${f}: room ${T}, the one he closes on at the door, is neither the slot's job nor the queue head (queue ${r.queue}, ${state()})`);
        assert.ok(!(jb && !jb.j.done && jb.id != T && jb.c.cpu), `seed ${s} frame ${f}: room ${T}, the one he closes on at the door, waits behind the CPU-path job of room ${jb && jb.id} (queue ${r.queue}, ${state()})`);
        const n = (stand.get(T) || 0) + 1, o = m.rooms[T]; stand.set(T, n); assert.ok(n <= standMax(mode, o), `seed ${s} frame ${f}: stood ${n} frames (${(n / 60).toFixed(1)} s) at the plug of room ${T} (${o.arch}, path index ${k + 1}), bound ${standMax(mode, o)}; ${state()}`);
      }
    };
    try {
      while (!rooms.has(m.spawn)) { tick(sp.yaw); assert.ok(f < 600, `seed ${s}: the spawn room never built (${state()})`); }
      for (let wi = 0; wi < way.length && !snag; wi++) {
        const w = way[wi]; let best = 1e9, stall = 0; cw = w.k;
        for (let n = 0; ; n++) {
          const dx = w.x - pl.P[0], dz = w.z - pl.P[2], d = Math.hypot(dx, dz), yaw = Math.atan2(dz, dx);
          if (d < w.tol) break;
          assert.ok(n < 60 * 90 && f < 60 * 1500, `seed ${s}: did not reach waypoint ${wi} of ${way.length} (room ${path[w.k]}, ${d.toFixed(2)} m away) in ${n} frames; ${state()}`);
          tick(yaw); pl.step(1, 0, yaw, 0, 1, 1 / 60);
          if (d < best - 0.01 || atPlug) { best = Math.min(best, d); stall = 0; } else stall++;
          if (stall > STALL) { // not a plug: the walk snags on room geometry (the scripted walker's own limit), the slot is not involved
            snag = { why: `${m.rooms[path[w.k]].arch} room ${path[w.k]} (path index ${w.k}), waypoint ${wi}: stalled ${d.toFixed(1)} m from it${X.noRoute.length ? ', no route planned in rooms ' + X.noRoute : ''}`, room: path[w.k] };
            assert.ok(mode == 0, `seed ${s}: ${snag.why}, only with hung jobs (${state()})`); break;
          }
        }
      }
      const END = path.at(-1), ok = !snag && roomAt(m, pl.P[0], pl.P[2]) == END && rooms.has(END);
      return { f, pre, starts, maxWait, hung, wd, snag, ok, resc: cpuIds.length, rescOff: cpuIds.filter((id) => !onPath.has(id)).length, unbuilt: path.filter((id) => !ever.has(id)), stands: [...reach].map((T) => [stand.get(T) || 0, T, m.rooms[T].arch]) };
    } finally { sdfPlugs([]); rooms.forEach((g) => sdfDel(g)); }
  };
  // The three scenarios share one sweep (the collision grids are built once per seed and reused); each test asserts its own scenario and reads the sweep's results.
  const med = (a) => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0, secs = (n) => (n / 60).toFixed(2) + ' s';
  let SWP = 0;
  const sweep = () => SWP ||= (() => {
    const R = { C: [], A: [], B: [], bad: [], tried: 0, lens: [], ms: [0, 0, 0] };
    for (let s = 0; R.C.length < NB && s < NB * 3; s++) {
      const X = seedCtx(s); R.tried++;
      const run = (mode) => { const t0 = performance.now(); try { return { s, ...slotWalk(X, mode) }; } catch (err) { return { s, err }; } finally { R.ms[mode] += performance.now() - t0; } };
      const c = run(0);
      if (c.snag) { R.bad.push({ s, ...c.snag }); slotCache.clear(); continue; }
      R.C.push(c); R.lens.push(X.path.length);
      if (!c.err) { R.A.push(run(1)); R.B.push(run(2)); }
      slotCache.clear();
    }
    return R;
  })();
  const agg = (L) => {
    const a = { seeds: L.length, f: 0, starts: 0, pre: 0, resc: 0, rescOff: 0, hung: 0, wd: 0, reached: 0, maxStand: -1, at: '', stands: [] };
    for (const h of L) { for (const k of ['f', 'starts', 'pre', 'resc', 'rescOff', 'hung', 'wd']) a[k] += h[k]; a.reached += h.stands.length; a.stands.push(...h.stands.map((x) => x[0])); for (const [n, T, k] of h.stands) if (n > a.maxStand) a.maxStand = n, a.at = `seed ${h.s} room ${T} (${k})`; }
    return a;
  };
  const line = (name, L) => { const a = agg(L); console.log(`     slot ${name}: ${a.seeds} seeds, ${a.f} frames, ${a.starts} job starts, ${a.pre} preemptions, ${a.resc} CPU-path rooms (${a.rescOff} off the path), ${a.reached} plugs reached before their room was built, longest stand ${a.maxStand} frames = ${secs(a.maxStand)} at ${a.at || '-'}, median stand ${med(a.stands)} frames = ${secs(med(a.stands))}, ${a.hung} hung promises`); return a; };
  const all = (L, f) => { const bad = []; for (const h of L) try { f(h); } catch (e) { bad.push([h.s, String(e.message).split('\n')[0]]); } if (bad.length) assert.fail(`${bad.length} of ${L.length} seeds failed, seeds [${bad.map((b) => b[0])}]:\n  ` + bad.map((b) => `seed ${b[0]}: ${b[1]}`).join('\n  ')); }; // every failing seed, not the first
  const fail = (L) => all(L, (h) => { if (h.err) throw h.err; });
  await t(`stream: BUILD SLOT, control (C), whole main path to the END, >= ${NB} walkable seeds: nothing hangs, zero preemptions, zero CPU-path rooms, no stand at a plug > ${STAND_C} frames; the walker is scripted door to door on the collision grid`, () => {
    const R = sweep();
    console.log(`     slot walker: ${R.tried} seeds tried, ${R.C.length} walkable, ${R.bad.length} not walkable${R.bad.length ? ': ' + R.bad.map((b) => `seed ${b.s} (${b.why})`).join(', ') : ''}; main path ${Math.min(...R.lens)} / ${med(R.lens)} / ${Math.max(...R.lens)} rooms (min / median / max), walked from the spawn room to the END room`);
    fail(R.C);
    assert.ok(R.C.length >= NB, `only ${R.C.length} of ${NB} walkable seeds (${R.bad.length} not walkable of ${R.tried} tried)`);
    all(R.C, (h) => { assert.ok(h.ok, `seed ${h.s}: the END was not reached`); assert.equal(h.pre, 0, `seed ${h.s}: no hung job, yet a job was preempted`); assert.equal(h.resc, 0, `seed ${h.s}: no hung job, yet a room took the CPU path`); });
    const a = line('C (nothing hung)', R.C); assert.ok(a.maxStand <= STAND_C, `control stand ${a.maxStand} frames at ${a.at}`);
  });
  await t(`stream: BUILD SLOT, scenario A (the earlier test on the whole path): every job of a room off the walked path hangs on its density readback; the END is reached, every main-path room is built, no stand at a plug > ${WMAX + JOBF + SLACK} frames (the PARK drop ${WMAX} + one normal job ${JOBF} + ${SLACK}), the queue follows the documented order in every frame, the room he closes on at the door is the slot's job or the queue head with no other CPU-path job holding the slot, and the needed room is never queued > ${WMAX} frames behind another job's GPU wait`, () => {
    const R = sweep(); fail(R.A);
    all(R.A, (h) => { assert.ok(h.ok, `seed ${h.s}: the END was not reached`); assert.deepEqual(h.unbuilt, [], `seed ${h.s}: main-path rooms never built`); });
    const a = line('A (off-path jobs hung)', R.A);
    assert.ok(a.hung > 0 && a.pre > 0, `vacuous: ${a.hung} promises hung, ${a.pre} preemptions`);
    assert.ok(a.wd > 0 && a.wd <= a.hung, `abandoned jobs run their finally (generator return): ${a.wd} of ${a.hung}`);
  });
  await t(`stream: BUILD SLOT, scenario B: EVERY density readback hangs, the path rooms' too: the END is reached, every main-path room is built, no stand at a plug > ONE job: (PARK ${PARKF} + start lag ${LAGF}) + the CPU frames of the room (${CPUF.one} / nave ${CPUF.nave} / END ${CPUF.end}) + ${LATERF} later-stage frames + ${SLACK}; the queue follows the documented order in every frame; at the door the room he closes on is the slot's job or the queue head and no other room's CPU-path job holds the slot; only a needed room (current, first ring 1) takes the CPU path`, () => {
    const R = sweep(); fail(R.B);
    all(R.B, (h) => { assert.ok(h.ok, `seed ${h.s}: the END was not reached`); assert.deepEqual(h.unbuilt, [], `seed ${h.s}: main-path rooms never built`); });
    const a = line('B (every readback hung)', R.B);
    assert.ok(a.hung > 0 && a.resc > 0 && a.pre > 0, `vacuous: ${a.hung} promises hung, ${a.resc} CPU-path rooms, ${a.pre} preemptions`);
    console.log(`     slot B: ${(a.resc / a.seeds).toFixed(1)} CPU-path rooms per walk (${a.rescOff} off the path); queue order asserted in every frame, worst queued behind another job's wait ${Math.max(...R.B.map((h) => h.maxWait))} frames; sweep time ms C / A / B: ${R.ms.map((x) => x.toFixed(0)).join(' / ')}`);
  });
  // HEADING FOR (B3): the drop rule reaches one step further. HEADING-FOR rooms = current + ring 1 + the rooms behind the approached door (the first ring-1 room, live[1]) other than the current room (ring 2 through that one door).
  // The slot logic is main.js's (update, then urgent -> drop, then the start of the queue head); positions are scripted (no physics): the walker goes in a straight line through the doors and room centres of the main path, 4.5 m/s, 1/60 s frames.
  const hwPts = (m, info, ids) => { const md = (id) => [(info(id).cell[0] + info(id).cell[2]) / 2, info(id).fy, (info(id).cell[1] + info(id).cell[3]) / 2], w = [md(ids[0])]; for (let k = 0; k < ids.length - 1; k++) w.push(info(ids[k]).doors.find((d) => d.to == ids[k + 1]).p, md(ids[k + 1])); return w; };
  const hwWalk = (s, hold) => { // hold = frames until the hung job's wait resolves (null: never)
    const m = gen(seedOf(s + 300)), c = roomsOf(m), info = (id) => c.info[id], path = m.path, A = 1;
    if (path.length < A + 3) return 0;
    const R = path[A + 2], near = new Set(path.slice(0, A + 3).flatMap((id) => [id, ...nbrs(m, id)])), X = m.rooms.findIndex((o, i) => !near.has(i));
    if (X < 0) return 0;
    const SS = mk(), have = new Set(m.rooms.map((o, i) => i)), waits = [], pts = hwPts(m, info, path.slice(0, A + 3));
    have.delete(R);
    let f = 0, jb = { id: X, j: job((function* () { yield { then(ok) { hold == null || waits.push([f + hold, ok]); } }; })()) }, drop = -1, dropHere = -1, startR = -1, startHere = -1, tQ = -1, nd = 0;
    pump(jb.j, 0, () => 0); // X's job sits in its GPU wait from the first frame (started while the walker is in path[0])
    const tick = (x, y, z, yaw) => {
      f++; const now = f * 1000 / 60;
      for (let i = waits.length - 1; i >= 0; i--) if (waits[i][0] <= f) waits.splice(i, 1)[0][1]();
      const r = update(SS, m, x, z, have, undefined, yaw, y);
      if (tQ < 0 && r.cur == path[A] && r.live[1] == path[A + 1] && r.queue.includes(R)) tQ = f; // R is queued while the walker is in path[A], closing on the door of path[A + 1]: heading-for
      if (jb && jb.j.done) jb = 0;
      if (jb && urgent(jb, now, r)) { jb.j.g.return(); have.delete(jb.id); jb = 0; nd++; if (drop < 0) drop = f, dropHere = r.cur; }
      if (!jb && r.queue.length) { const id = r.queue[0]; have.add(id); jb = { id, j: job((function* () { yield; yield; yield; })()) }; if (id == R && startR < 0) startR = f, startHere = r.cur; }
      if (jb) pump(jb.j, 0, () => 0);
    };
    let x = pts[0][0], y = pts[0][1], z = pts[0][2];
    for (const p of pts.slice(1)) for (let n = 0; n < 600; n++) {
      const dx = p[0] - x, dz = p[2] - z, d = Math.hypot(dx, dz), st = Math.min(d, 4.5 / 60);
      if (d < 0.05) break;
      x += dx / d * st; z += dz / d * st; y += (p[1] - y) * Math.min(1, st / d); tick(x, y, z, Math.atan2(dz, dx));
    }
    return { f, drop, dropHere, startR, startHere, tQ, nd, A, path, R, X };
  };
  const HW_SLACK = 3, HW_SEEDS = 8;
  await t(`stream: HEADING FOR (B3), ${HW_SEEDS} seeds: a job in a GPU wait that never resolves (a room off the walker's way, started in path[0]) is dropped and the job of R = path[3] started within PARK + ${HW_SLACK} frames of R being queued as heading-for, while the walker is still in path[1]`, () => {
    let ran = 0, skipped = 0, worst = 0;
    for (let s = 0; s < HW_SEEDS * 2 && ran < HW_SEEDS; s++) {
      const h = hwWalk(s, null); if (!h || h.tQ < 0) { skipped++; continue; } ran++;
      const lim = Math.max(h.tQ, 1 + Math.ceil(PARK * 0.06)); // the wait began in frame 1: PARK ms old at frame 22
      assert.ok(h.drop >= 0 && h.startR >= 0, `seed ${s}: dropped ${h.drop}, R=${h.R} started ${h.startR}`);
      assert.equal(h.dropHere, h.path[h.A], `seed ${s}: dropped at frame ${h.drop} with the walker in ${h.dropHere}, not in ${h.path[h.A]} (R queued as heading-for at frame ${h.tQ})`);
      assert.ok(h.drop <= lim + 1 && h.startR <= lim + HW_SLACK && h.startHere == h.path[h.A], `seed ${s}: R=${h.R} queued heading-for at ${h.tQ}, wait PARK-old at 22, dropped ${h.drop}, R started ${h.startR} in room ${h.startHere}`);
      worst = Math.max(worst, h.startR - lim);
    }
    assert.ok(ran >= 4, `vacuous: ${ran} seeds ran (${skipped} skipped)`);
    console.log(`     heading-for: ${ran} seeds (${skipped} skipped), R started at most ${worst} frames after max(R queued, wait = PARK)`);
  });
  await t('stream: HEADING FOR (B3), waits under PARK: zero preemptions; a job that is not waiting is never dropped; a waiting job of a heading-for room at least as urgent as the head is kept', () => {
    for (let s = 0, ran = 0; s < 12 && ran < 4; s++) { const h = hwWalk(s, 10); if (!h || h.tQ < 0) continue; ran++; assert.equal(h.nd, 0, `seed ${s}: ${h.nd} preemptions with a 10-frame wait`); assert.ok(h.startR >= 0); }
    const live = [10, 11, 12, 13, 14], r = (q) => ({ live, nm: 2, nh: 4, queue: [q], cur: 10 }), jb = (id, wait = 1) => ({ id, w: 0, j: { wait } });
    const U = (q, id, now = 1000, wait = 1) => urgent(jb(id, wait), now, r(q));
    assert.ok(U(12, 14), 'the head (heading-for) beats a sightline job');
    assert.ok(U(12, 99), 'the head (heading-for) beats a job of a room that left the live set');
    assert.ok(U(11, 12) && U(12, 13), 'earlier in the live order beats later (ring 1 over heading-for, heading-for over heading-for)');
    assert.ok(!U(13, 12) && !U(12, 11) && !U(12, 12), 'a waiting job at least as urgent as the head is kept');
    assert.ok(!U(14, 99) && !U(14, 13), 'a head beyond the heading-for rooms (sightline only) drops nothing');
    assert.ok(!U(12, 14, 1e6, 0), 'a job that is not waiting is never dropped'); const nw = jb(14, 0); urgent(nw, 1e6, r(12)); assert.equal(nw.w, null);
    assert.ok(!U(12, 14, 349.9) && U(12, 14, 350), 'only after PARK ms in the wait');
    assert.ok(!urgent(jb(14), 1000, { live, nm: 2, queue: [12], cur: 10 }), 'a result without nh counts current + ring 1 only');
  });
  await t('stream: HEADING FOR (B3), two needed rooms (the current room and the first ring-1 room) both starved: the more urgent one gets the slot or the CPU path first (main.js: urgent, then rescue)', () => {
    const step = (jb, now, r) => urgent(jb, now, r) ? 'drop' : rescue(jb, now, r) ? 'cpu' : 'keep', mkjb = (id) => ({ id, w: 0, c: { rd: 1 }, j: { wait: 1, sw() {} } });
    const n = { drop: 0, cpu: 0 };
    for (const nm of [1, 2, 3]) for (const nh of [nm, nm + 1, nm + 2]) for (let a = 0; a < 6; a++) for (let b = -1; b < 6; b++) {
      if (a == b) continue; const live = [0, 1, 2, 3, 4, 5], r = { live, nm, nh, queue: [a], cur: 0 }, o = step(mkjb(b < 0 ? 99 : b), 1000, r), more = a < Math.min(2, nm) && (b < 0 || a < b);
      if (more) { assert.equal(o, 'drop', `head ${a} job ${b} nm ${nm}`); n.drop++; } else if (o == 'cpu') { n.cpu++; assert.ok(b >= 0 && b < 2, 'cpu only for a needed job'); }
    }
    assert.ok(n.drop > 0 && n.cpu > 0, JSON.stringify(n));
    for (let s = 0; s < 4; s++) { // real update: current room queued while the first ring-1 room's job holds the slot (drop), and the reverse (the CPU path for the current room)
      const m = gen(seedOf(s + 300)), c = roomsOf(m), P = c.info[m.spawn].spawn.pos, u = update(mk(), m, P[0], P[2], new Set(), undefined, 0, P[1]);
      if (u.nm < 2) continue;
      const q = (id) => ({ ...u, queue: [id] });
      assert.equal(step(mkjb(u.live[1]), 1000, q(u.live[0])), 'drop', `seed ${s}: current queued behind the ring-1 job`);
      assert.equal(step(mkjb(u.live[0]), 1000, q(u.live[1])), 'cpu', `seed ${s}: ring 1 queued behind the current room's job: the current room keeps the slot and takes the CPU path`);
    }
  });
  await t('stream: HEADING FOR (B3), order invariant: ring 1, then the rooms behind the approached door (nh), then the sightline-only rooms; every yaw, turned around and none', () => {
    let nHd = 0, nRest = 0, nS = 0;
    for (let s = 0; s < 8; s++) {
      const m = gen(seedOf(s + 300)), c = roomsOf(m), info = (id) => c.info[id], pts = hwPts(m, info, m.path.slice(0, 7));
      for (let k = 0; k + 1 < pts.length; k += 2) for (const fr of [0, 0.5, 0.9]) for (const yo of [0, Math.PI, null]) {
        const [a, b] = [pts[k], pts[k + 1]], yaw = yo == null ? undefined : Math.atan2(b[2] - a[2], b[0] - a[0]) + yo, x = a[0] + (b[0] - a[0]) * fr, z = a[2] + (b[2] - a[2]) * fr, r = update(mk(), m, x, z, new Set(), undefined, yaw, a[1]);
        if (r.cur != m.path[k >> 1]) continue; nS++;
        const must = r.live.slice(0, r.nm), ap = r.live.length > 1 ? nbrs(m, r.live[1]).filter((q) => !must.includes(q)) : [];
        assert.ok(r.nh >= r.nm && r.nh <= r.live.length, `seed ${s} k ${k}: nh ${r.nh} nm ${r.nm}`);
        r.live.forEach((q, i) => { if (i < r.nm) return; assert.equal(i < r.nh, ap.includes(q), `seed ${s} k ${k} fr ${fr} yaw ${yo}: room ${q} at live index ${i} (nm ${r.nm} nh ${r.nh}, heading-for ${ap}, live ${r.live})`); });
        nHd += r.nh - r.nm; nRest += r.live.length - r.nh;
      }
    }
    assert.ok(nS > 20 && nHd > 0 && nRest > 0, `vacuous: ${nS} samples, ${nHd} heading-for rooms, ${nRest} others`);
  });
  const tri = (h, x, y, z) => { // trilinear density of a shell grid (clamped)
    const [i, j, k] = [x, y, z].map((v, a) => Math.min(Math.max((v - h.origin[a]) / h.vox, 0), h.dims[a] - 1 - 1e-9)), [a, b, c] = [i, j, k].map(Math.floor), [u, v, w] = [i - a, j - b, k - c], g = (p, q, r) => h.D[a + p + h.dims[0] * (b + q + h.dims[1] * (c + r))];
    let s = 0; for (let n = 0; n < 8; n++) { const p = n & 1, q = (n >> 1) & 1, r = n >> 2; s += g(p, q, r) * (p ? u : 1 - u) * (q ? v : 1 - v) * (r ? w : 1 - w); }
    return s;
  };
  const SH = new Map(), shell = (m, id) => { let c = SH.get(m); c || SH.set(m, (c = new Map())); return c.get(id) || (c.set(id, shellOf(m, id)), c.get(id)); };
  const sight = (noShell) => { // -> [doors checked, failures [seed, room, side]]
    let n = 0; const bad = [];
    for (let i = 0; i < NS; i++) {
      const m = gen(seedOf(i));
      for (const o of m.rooms) if (o.main) for (const d of o.doors) {
        const [wx, wz] = mid(m, o.id), u = update(mk(), m, wx, wz, new Set(), CAP, Math.atan2(DZ[d.side], DX[d.side])), live = new Set(u.live), sh = new Set(noShell ? [] : shellsOf(m, u.live)), [px, fy, pz] = roomInfo(m, o.id).doors.find((q) => q.to == d.to).p;
        n++;
        for (let t = 0.25; t <= 40; t += 0.5) {
          const x = px + DX[d.side] * t, z = pz + DZ[d.side] * t, r = roomAt(m, x, z);
          if (r < 0) break; // left the maze
          if (!live.has(r) && !sh.has(r)) { bad.push([i, o.id, d.side]); break; } // an unbuilt room: the plug stands here
          if ((live.has(r) ? fine(m, x, fy + 1.5, z) : tri(shell(m, r), x, fy + 1.5, z)) > 0) break; // solid: the view ends on real geometry
        }
      }
    }
    return [n, bad];
  };
  await t(`shells: ${NS} seeds: shell set sorted and disjoint from live; every main-path door sightline hits live / shell geometry before any plug within 40 m; negative control (no shells) fails`, () => {
    const [n, bad] = sight(); assert.ok(n > 50, 'doors ' + n);
    assert.deepEqual(bad.slice(0, 5), [], `${bad.length} / ${n} doorway sightlines end in a plug`);
    const [, neg] = sight(1); assert.ok(neg.length > 0, 'negative control: without shells some sightline must end in a plug');
    const m = gen(seedOf(0)), u = update(mk(), m, ...mid(m, 0), new Set(), CAP), sh = shellsOf(m, u.live);
    assert.ok(sh.length && sh.every((v, k) => !u.live.includes(v) && (!k || sh[k - 1] < v)));
    console.log(`  shells: ${n} doors, ${neg.length} fail without shells`);
  });
  await t(`stream: NAVE (2-cell room), ${Math.min(NS, 60)} seeds: roomAt answers the room on both cells and its neighbours across every door, doorAt sits on the footprint edge, shadowBox / coreOf / sector dims / plug quads match 2 cells, a walker inside it has every door neighbour live and the live set stays <= max(CAP, ring 1)`, () => {
    let n = 0, worst = 0;
    for (let i = 0; i < Math.min(NS, 60); i++) {
      const m = gen(seedOf(i)), info = (id) => roomInfo(m, id);
      for (const o of m.rooms.filter((q) => q.arch == 'nave')) {
        const cells = [];
        for (let a = 0; a < o.w; a++) for (let b = 0; b < o.d; b++) cells.push([o.x + a, o.z + b]);
        for (const [cx, cz] of cells) assert.equal(roomAt(m, (cx + 0.5) * CELL, (cz + 0.5) * CELL), o.id);
        assert.equal(roomAt(m, (o.x + o.w) * CELL + 0.01, (o.z + 0.5) * CELL) == o.id, false);
        for (const d of o.doors) { const [x, z] = doorAt(d), s = d.side; assert.equal(roomAt(m, x + DX[s] * 0.5, z + DZ[s] * 0.5), d.to); assert.equal(roomAt(m, x - DX[s] * 0.5, z - DZ[s] * 0.5), o.id); }
        const sb = shadowBox(m, [o.id]);
        assert.deepEqual([sb[0][0], sb[0][2], sb[1][0], sb[1][2]], [(o.x - 1) * CELL, (o.z - 1) * CELL, (o.x + o.w + 1) * CELL, (o.z + o.d + 1) * CELL]);
        const sc = roomSector(m, o.id), cr = coreOf(sc, o), long = o.w > o.d;
        assert.deepEqual([sc.dims[0], sc.dims[1], sc.dims[2]], long ? [74, 30, 42] : [42, 30, 74]);
        assert.equal((cr[1][0] - cr[0][0]) * sc.vox, o.w * CELL); assert.equal((cr[1][2] - cr[0][2]) * sc.vox, o.d * CELL);
        const P = plugsOf(m, info, [o.id], new Set());
        assert.equal(P.quads.length / 8, o.doors.length); assert.equal(P.boxes.length, o.doors.length);
        o.doors.forEach((d, k) => { const [x, z] = doorAt(d); assert.ok(Math.abs(P.quads[k * 8] - x - DX[d.side] * 0.2) < 1e-9 && Math.abs(P.quads[k * 8 + 2] - z - DZ[d.side] * 0.2) < 1e-9, 'plug on the door'); });
        const st = mk(), [wx, wz] = [(o.x + o.w / 2) * CELL, (o.z + o.d / 2) * CELL], u = update(st, m, wx, wz, new Set(), CAP);
        assert.equal(u.cur, o.id); for (const to of nbrs(m, o.id)) assert.ok(u.live.includes(to), `seed ${i} nave ${o.id}: neighbour ${to} live`);
        assert.ok(u.live.length <= Math.max(CAP, nbrs(m, o.id).length + 1) && new Set(u.live).size == u.live.length);
        worst = Math.max(worst, u.live.reduce((a, id) => { const s = roomSector(m, id).dims; return a + s[0] * s[1] * s[2]; }, 0)); n++;
      }
    }
    assert.ok(n >= 4, 'naves checked ' + n);
    console.log(`  nave streaming: ${n} halls ok, CAP ${CAP}, worst live density samples with a nave as the current room ${worst} (f16 ${(worst * 2 / 1048576).toFixed(2)} MB)`);
  });
  await t(`shells: scheduler (shellTick), ${Math.min(NS, 12)} seeds, scripted walk at 6 m/s, one room built per 20 frames: <= 1 shell build per frame and none while a room job runs, cap SHC holds, a shell goes when its room is live and built (after FADE) or leaves the set, a settled walker has every wanted shell, render plugs == plugsShell`, () => {
    let nb = 0, mx = 0;
    for (let i = 0; i < Math.min(NS, 12); i++) {
      const m = gen(seedOf(i)), info = (id) => roomInfo(m, id), st = mk(), built = new Set(), ss = new Map(), pts = route(m);
      let x = pts[0][0], z = pts[0][1], k = 0, cnt = 0, id0 = -1, fr = 0;
      const step = (busyOk = 1) => {
        const u = update(st, m, x, z, new Set([...built, ...(id0 >= 0 ? [id0] : [])]), CAP, 0.3); for (const e of u.evict) built.delete(e);
        if (id0 < 0 && u.queue.length) id0 = u.queue[0], cnt = 20;
        const busy = id0 >= 0; id0 >= 0 && !--cnt && (st.live.includes(id0) && built.add(id0), id0 = -1);
        const r = shellTick(m, ss, st.live, built, x, z, fr / 60, busy && busyOk); fr++;
        assert.ok(r.build < 0 || !busy, 'no shell build while a room job runs'); for (const f of r.free) assert.ok(!ss.has(f));
        if (r.build >= 0) { assert.ok(!ss.has(r.build) && !built.has(r.build), 'a built room gets no shell'); ss.set(r.build, -1); nb++; }
        mx = Math.max(mx, ss.size); assert.ok(ss.size <= SHC, 'cap ' + ss.size);
        for (const [s, f] of ss) assert.ok(!built.has(s) || f < 0 || fr / 60 - f < FADE + 0.02, 'a built room keeps its shell only during the fade');
        return u;
      };
      for (const [px, pz] of pts.slice(1)) for (let d = Math.hypot(px - x, pz - z); d > 0.1; d = Math.hypot(px - x, pz - z)) { x += (px - x) / d * 0.1; z += (pz - z) / d * 0.1; step(); }
      for (let q = 0; q < 400; q++) step();
      const w = new Set(shellsOf(m, st.live, 6, x, z)); for (const id of st.live) built.has(id) || w.add(id);
      const near = [...w].sort((a, b) => Math.hypot(...mid(m, a).map((v, j) => v - [x, z][j])) - Math.hypot(...mid(m, b).map((v, j) => v - [x, z][j])) || a - b).slice(0, SHC);
      for (const id of near) assert.ok(ss.has(id), `seed ${i}: settled walker lacks shell ${id}`);
      for (const [s, f] of ss) assert.ok(near.includes(s) && f < 0, `seed ${i}: stale shell ${s}`);
      const sl = [...ss.keys()].filter((id) => !built.has(id)), q =plugsShell(m, info, built, built, sl).quads.length / 8; let want = 0;
      for (const id of [...built, ...sl]) for (const d of info(id).doors) want += !built.has(d.to) && !ss.has(d.to);
      assert.equal(q, want, 'plugs only where the neighbour is neither built nor a shell');
    }
    assert.ok(nb > 20 && mx > 2, `builds ${nb} max held ${mx}`); console.log(`  shell scheduler: ${nb} shell builds, max held ${mx} (cap ${SHC})`);
  });
  await t('shells: every cistern (flooded dead-end reward) has a coarse shell (its lit patch open), and plugsShell takes a Map or a Set or an array of built ids alike', () => {
    let n = 0;
    for (let i = 0; i < Math.min(NS, 20); i++) {
      const m = gen(seedOf(i)), info = (id) => roomInfo(m, id), u = update(mk(), m, ...mid(m, 0), new Set(), CAP), sh = shellsOf(m, u.live);
      for (const o of m.rooms.filter((q) => q.arch == 'cistern')) { const h = shellOf(m, o.id), f = info(o.id); assert.ok(h.vcount > 0 && h.idx.length > 0 && tri(h, f.lit[0], f.fy + 1, f.lit[2]) < 0, `seed ${i} cistern ${o.id} shell`); n++; }
      const ids = u.live, b = [...ids].slice(0, 3), A = plugsShell(m, info, ids, new Map(b.map((id) => [id, 1])), sh), B = plugsShell(m, info, ids, new Set(b), sh), C = plugsShell(m, info, ids, b, sh);
      assert.deepEqual(A.quads, B.quads); assert.deepEqual(C.quads, B.quads);
    }
    assert.ok(n >= Math.min(NS, 20), 'cisterns checked: ' + n);
  });
  await t('shells: a room with no opening (every lower room, every stair whose well was skipped) uploads an EMPTY well: the shell\'s well buffer and the room-params block carry NOWELL (nothing in the world), every other room its real patch and opening', () => {
    let low = 0, nws = 0, wst = 0, real = 0;
    const NONE = [...NOWELL.p, 0, ...NOWELL.open, 0];
    for (let i = 0; i < 40; i++) {
      const m = gen(seedOf(i));
      for (const o of m.rooms) {
        const f = roomInfo(m, o.id), b = roomBlock(f, false), none = !(f.nl || f.sigil.ring);
        assert.equal(none, !!o.lv || (o.arch == 'stair' && f.nl == 0), `seed ${i} room ${o.id} (${o.arch}): no well exactly for a lower room and a stair whose well was skipped`);
        if (none) { assert.deepEqual(b.slice(0, 8), NONE, `seed ${i} room ${o.id}: block carries a well`); assert.equal(wellOf(f), NOWELL); o.lv ? low++ : nws++; if (i < 12) assert.deepEqual(shellOf(m, o.id).well, NOWELL, `seed ${i} room ${o.id}: shell well`); }
        else { assert.deepEqual(b.slice(0, 3), f.lit); assert.deepEqual(b.slice(4, 7), f.open); assert.ok(b[3] > 0 && b[7] > 0, 'a real patch has a size'); real++; if (o.arch == 'stair') wst++; }
      }
    }
    assert.ok(low > 50 && nws > 3 && wst > 3 && real > 300, `lower ${low}, stairs with no well ${nws}, stairs with a well ${wst}, rooms with a well ${real}`);
  });
  await t('shells: coarse shell of a 1-cell room <= 1000 samples, door openings open along the axis, roof opening and lit patch match the fine room, shell plugs only behind the farthest shell', () => {
    let ms = 0, nsh = 0, mxs = 0, mxn = 0;
    for (let i = 0; i < Math.min(NS, 20); i++) {
      const m = gen(seedOf(i)), info = (id) => roomInfo(m, id), u = update(mk(), m, ...mid(m, 0), new Set(), CAP), sh = shellsOf(m, u.live);
      for (const o of m.rooms) {
        const t0 = performance.now(), h = shellOf(m, o.id); ms += performance.now() - t0; nsh++;
        if (o.w == 1 && o.d == 1) mxs = Math.max(mxs, h.dims[0] * h.dims[1] * h.dims[2]);
        if (o.arch == 'nave') { mxn = Math.max(mxn, h.dims[0] * h.dims[1] * h.dims[2]); assert.ok(tri(h, ...info(o.id).lit.map((v, a) => a == 1 ? v + 1 : v)) < 0, `seed ${i} nave ${o.id}: shell lit patch open`); }
        assert.ok(h.vcount > 0 && h.idx.length > 0 && h.vbuf.byteLength == h.vcount * 16);
        for (const d of info(o.id).doors) for (const k of [-2, -1, 0, 1]) { // 2 m inside .. 1 m past the edge, on the door axis, mid height
          const s = o.doors.find((q) => q.to == d.to).side;
          assert.ok(tri(h, d.p[0] + DX[s] * k, d.p[1] + 1.5, d.p[2] + DZ[s] * k) < 0, `seed ${i} room ${o.id} door ${d.to} shell density at ${k}`);
        }
        const f = info(o.id), q = f.open;
        if (f.nl || f.sigil.ring) assert.ok((!f.nl || fine(m, q[0], q[1] - 0.3, q[2], o.id) < 0 && (q[0] > h.origin[0] + h.dims[0] - 1 || q[2] > h.origin[2] + h.dims[2] - 1 || tri(h, q[0], q[1] + 0.5, q[2]) < 0)) && h.well.open === f.open && h.well.size[0] > 0, `seed ${i} room ${o.id} breach`); // a real opening to the sky above its patch (the END court is open by itself)
        else assert.ok(h.well === NOWELL && (o.lv || o.arch == 'stair'), `seed ${i} room ${o.id} (${o.arch}): no opening, so it publishes no well`); // otherwise NONE, and only a lower room or a stair can have none
      }
      const S = new Set([...u.live, ...sh]), P = plugsShell(m, info, u.live, new Set(u.live), sh);
      assert.equal(P.quads.length / 8, [...S].reduce((a, id) => a + info(id).doors.filter((d) => !S.has(d.to)).length, 0));
      assert.equal(plugsOf(m, info, u.live, new Set(u.live)).boxes.length, u.live.reduce((a, id) => a + info(id).doors.filter((d) => !u.live.includes(d.to)).length, 0)); // the collision boxes stay those of plugsOf
    }
    console.log(`  shell: ${(ms / nsh).toFixed(2)} ms each (${nsh} rooms), samples of a 1-cell room ${mxs}, of a nave ${mxn}`);
    assert.ok(mxs <= 1000, 'samples ' + mxs);
    assert.ok(mxn > 0 && mxn <= 2000, 'nave shell samples ' + mxn); // 2 cells: 19 x 8 x 11 = 1672 (about 2 x 968 less the shared border)
  });
  await t('shells: settled doorway views (seeds 7, 22, 1; door, door1, door2): the capture / __ready state (ring 1 built, rest streaming in) has fading + unbuilt-live shells (negative control), and once every live room is built no shell of a built room is held or fading and no plug is nearer than 20 m', () => {
    const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), info = (m) => (id) => roomInfo(m, id);
    assert.ok(/\+\+ready >= 4 && sr && ok\)/.test(src), 'main.js: __ready waits for the settled flag');
    let early = 0, worst = 1e9, views_ = 0;
    for (const s of new Set([7, 22, 1, 42, ...Array.from({ length: process.env.SWEEP ? Math.min(+process.env.SWEEP, 150) : 24 }, (_, i) => i + 1)])) for (const nm of ['door', 'door1', 'door2']) { // seed 7 door2 (a mandated review view) once settled with a plug 14.7 m away: shellTick now also shells the neighbour of every door within 21 m of the walker; the range of seeds covers the views that violated before (65 of 450 over seeds 1..150)
      const m = gen(s), v = views(m)[nm], [x, , z] = v.position, u = update(mk(), m, x, z, new Set(), CAP, v.yaw), ring = new Set([u.cur, ...nbrs(m, u.cur)]), built = new Set(ring), ss = new Map(), q = u.live.filter((id) => !ring.has(id));
      let fr = 0, fade = 0;
      const tick = () => { const r = shellTick(m, ss, u.live, built, x, z, fr / 60, false); r.build >= 0 && ss.set(r.build, -1); fr++; for (const f of ss.values()) fade += f >= 0; };
      for (let i = 0; i < 60; i++) tick(); // ring 1 is ready: shells of every other live room are drawn
      if (q.length) assert.ok([...ss.keys()].some((id) => u.live.includes(id) && !built.has(id)), 'early state: unbuilt live rooms are drawn as shells');
      for (const id of q) { built.add(id); for (let i = 0; i < 12; i++) tick(); } // one room completes every 12 frames: its shell fades
      early += fade > 0 || q.length == 0;
      for (let i = 0; i < 60; i++) tick(); // > FADE s later (60 frames = 1 s)
      for (const [id, f] of ss) assert.ok(!built.has(id) && f < 0, `${s} ${nm}: shell ${id} of a built room still held / fading (f ${f})`);
      assert.ok(u.live.every((id) => built.has(id)));
      const pq = plugsShell(m, info(m), built.keys(), built, [...ss.keys()]).quads;
      views_++;
      for (let i = 0; i < pq.length; i += 8) { worst = Math.min(worst, Math.hypot(pq[i] - x, pq[i + 2] - z)); assert.ok(Math.hypot(pq[i] - x, pq[i + 2] - z) > 20, `${s} ${nm}: plug ${Math.hypot(pq[i] - x, pq[i + 2] - z).toFixed(1)} m away`); }
    }
    console.log(`     settled views: ${views_}, nearest plug ${worst.toFixed(1)} m`);
    assert.ok(early > 0, 'negative control: at least one pose shows a fade while the live rooms stream in');
  });
  // SECOND LEVEL (option ON: gen(seed, 10, 10, 1)): level-aware lookup / neighbours / live set / shadow window / shells; the default (y omitted) is level 0
  const NO = SW ? Math.min(SW, 60) : 6, ONL = []; for (let i = 0; ONL.length < NO && i < 6 * NO + 20; i++) { const m = gen(seedOf(i), 10, 10, 1); if (m.lv) ONL.push(m); }
  await t(`stream: SECOND LEVEL, ${NO} ON mazes: roomAt(x, z, y) reads level 1 below the ground grid (y < BOT, 8 m down; stair in both), nbrs / update cross the stair, live <= CAP with a stair in the set, shadow box holds both levels, stair + upper-room shells (samples stated), door-axis sightlines stay on their level, plugs`, () => {
    let wl = 0, ws = 0, wsm = 0, nsh = 0, upSamples = 0, stSamples = 0, nd = 0;
    for (const m of ONL) {
      const st = m.rooms.find((o) => o.arch == 'stair'), ups = m.rooms.filter((o) => o.lv), [sx, sz] = mid(m, st.id), host = st.doors.find((d) => !d.lv).to;
      assert.equal(roomAt(m, sx, sz), st.id); assert.equal(roomAt(m, sx, sz, LH), st.id); // the stair is in both maps
      for (const o of ups) { const [x, z] = mid(m, o.id); assert.equal(roomAt(m, x, z, LH + 0.5), o.id); assert.equal(roomAt(m, x, z, 0), m.cell[Math.floor(z / CELL) * m.W + Math.floor(x / CELL)]); assert.notEqual(roomAt(m, x, z, 0), o.id); assert.ok(nbrs(m, o.id).length >= 1 && nbrs(m, o.id).every((n) => m.rooms[n].lv || n == st.id)); }
      assert.deepEqual(nbrs(m, st.id).sort((a, b) => a - b), [host, ...st.doors.filter((d) => d.lv).map((d) => d.to)].sort((a, b) => a - b));
      // the walker stands on the top landing / in an upper room / at the foot: the live set keeps current + ring 1 (through the stair), cap respected
      for (const [x, z, y, want] of [[sx, sz, LH, st.id], [sx, sz, 0, st.id], ...ups.map((o) => [...mid(m, o.id), LH + 0.5, o.id])]) {
        const u = update(mk(), m, x, z, new Set(), CAP, undefined, y);
        assert.equal(u.cur, want); assert.ok(u.live.length <= CAP && u.live[0] == want && nbrs(m, want).every((n) => u.live.includes(n)), `maze ${m.seed} cur ${want}`);
        wl = Math.max(wl, u.live.length); wsm = Math.max(wsm, u.live.reduce((a, id) => a + roomSector(m, id).dims.reduce((p, q) => p * q, 1), 0)); if (u.live.includes(st.id)) ws = Math.max(ws, u.live.reduce((a, id) => a + (m.rooms[id].lv || m.rooms[id].arch == 'stair' ? 1 : 0), 0));
      }
      const box = shadowBox(m, [st.id, ...ups.map((o) => o.id)]); assert.ok(box[0][1] <= -1.4 + LH && box[1][1] >= 6.5 && box[1][1] <= 6.5, `shadow box y ${box[0][1]}..${box[1][1]}`); assert.ok(shadowBox(m, [0])[1][1] < 8 && shadowBox(m, [0])[0][1] == -1.5, 'a level-0 window keeps its y range');
      // sector cores of the stair and an upper room sit inside their sectors (complementary edges)
      for (const o of [st, ups[0]]) { const s = roomSector(m, o.id), [a, b] = coreOf(s, o); assert.ok(a[0] < b[0] && a[2] < b[2] && b[0] <= s.dims[0] && b[2] <= s.dims[2] && b[1] == s.dims[1]); }
      // shells
      for (const o of [st, ...ups.slice(0, 3)]) {
        const h = shell(m, o.id), f = roomInfo(m, o.id), n = h.dims[0] * h.dims[1] * h.dims[2]; nsh++;
        if (o == st) stSamples = Math.max(stSamples, n); else upSamples = Math.max(upSamples, n);
        assert.ok(h.vcount > 0 && h.idx.length > 0 && h.vbuf.byteLength == h.vcount * 16 && h.min[1] <= (o.lv || o == st ? -9 : -1) && h.max[1] >= TOP + (o.lv ? LH : 0), `shell ${o.id} ${o.arch}`);
        for (const d of f.doors) for (const k of [-2, -1, 0, 1]) { const s = o.doors.find((q) => q.to == d.to).side; assert.ok(tri(h, d.p[0] + DX[s] * k, d.p[1] + 1.5, d.p[2] + DZ[s] * k) < 0, `maze ${m.seed} ${o.arch} ${o.id} door ${d.to} shell density at ${k}`); }
        const q = f.open; assert.ok(f.nl ? fine(m, q[0], q[1] - 0.3, q[2], o.id) < 0 && h.well.open === f.open && h.well.size[0] > 0 : h.well === NOWELL, `${o.id} breach`); // a stair with a well has its breach open and published; a lower room / a stair without a well publishes none
        assert.ok(tri(h, f.lit[0], f.lit[1] + 1, f.lit[2]) < 0, `${o.arch} ${o.id}: shell lit patch open`);
      }
      // the live set round the top landing and the foot of the stair; shells of the rest; door-axis rays stay on their level and meet live / shell geometry or leave the maze
      for (const [x, z, y] of [[sx, sz, LH], [...mid(m, host), 0]]) {
        const u = update(mk(), m, x, z, new Set(), CAP, undefined, y), live = new Set(u.live), sh = new Set(shellsOf(m, u.live));
        assert.ok(sh.size && [...sh].every((v) => !live.has(v)) && shellsOf(m, u.live).every((v, k, a) => !k || a[k - 1] < v));
        for (const id of live) for (const d of m.rooms[id].doors) {
          const [px, fy, pz] = roomInfo(m, id).doors.find((q) => q.to == d.to).p, lvl = d.lv | 0; nd++;
          for (let t = 0.25; t <= 40; t += 0.5) {
            const px2 = px + DX[d.side] * t, pz2 = pz + DZ[d.side] * t, r = roomAt(m, px2, pz2, lvl ? LH : 0);
            if (r < 0) break;
            assert.ok(live.has(r) || sh.has(r), `maze ${m.seed}: door ${id}-${d.to} (lv ${lvl}) ray ends in a plug at ${t} m (room ${r})`);
            if ((live.has(r) ? fine(m, px2, fy + 1.5, pz2, r) : tri(shell(m, r), px2, fy + 1.5, pz2)) > 0) break;
          }
        }
        // plug rule: every door of a drawn room whose neighbour is neither built nor a shell gets a quad; nothing else
        const info = (id) => roomInfo(m, id), S = new Set([...live, ...sh]), P = plugsShell(m, info, [...live], new Set(live), [...sh]);
        assert.equal(P.quads.length / 8, [...S].reduce((a, id) => a + info(id).doors.filter((d) => !S.has(d.to)).length, 0));
        for (let i = 0; i < P.quads.length; i += 8) assert.ok(P.quads[i + 1] > -9 && P.quads[i + 1] < 12, 'plug height');
      }
      // shellTick with the stair in the live set: <= 1 build per call, <= SHC held
      { const u = update(mk(), m, sx, sz, new Set(), CAP, undefined, LH), built = new Set(u.live.filter((id) => id == st.id || nbrs(m, st.id).includes(id))), ss = new Map(); let held = 0;
        for (let f = 0; f < 400; f++) { const r = shellTick(m, ss, u.live, built, sx, sz, f / 60, false); if (r.build >= 0) { assert.ok(!ss.has(r.build)); ss.set(r.build, -1); } held = Math.max(held, ss.size); }
        assert.ok(held <= SHC && held > 0, 'shells held ' + held); }
    }
    console.log(`  second level: ${ONL.length} mazes, ${nsh} shells; stair shell samples ${stSamples} (19 x 16 x 11), upper-room shell samples ${upSamples} (11 x 8 x 11); worst live ${wl} rooms (CAP ${CAP}) = ${wsm} density samples (f16 ${(wsm * 2 / 1e6).toFixed(2)} MB; the nave test's worst without a stair is 146160); most level-1 rooms + stair live at once ${ws}; ${nd} door-axis rays`);
    assert.ok(wl <= CAP && stSamples > 0 && stSamples <= 3400 && upSamples <= 1000);
  });
  // THE SHIPPED CONFIGURATION: src/main.js builds gen(seed, GRID, GRID, 1), reads / streams with the walker's y, and its respawn box holds the upper level (the box expression is taken from main.js itself)
  await t(`stream: SHIPPED level ON (src/main.js): maze option, y reaches roomAt / update, respawn box holds the upper level; same (x, z) streams the level of y, ${ONL.length} ON mazes`, () => {
    const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), bx = /bnd = (worldBox\(maze\))/.exec(src); // the box is rooms.js worldBox(maze); main.js must call exactly that
    assert.ok(/maze = gen\(seed, GRID, GRID, 1\)/.test(src) && /roomAt\(maze, P\[0\], P\[2\], P\[1\]\)/.test(src) && /have, undefined, [^;]*cam\.yaw, fx\[1\]\)/.test(src), 'main.js passes the level option and y');
    assert.ok(bx, 'respawn box found in main.js');
    for (const m of ONL) {
      const [lo, hi] = new Function('maze', 'worldBox', 'return ' + bx[1])(m, worldBox), ups = m.rooms.filter((o) => o.lv), st = m.rooms.find((o) => o.arch == 'stair');
      assert.ok(ups.length >= 2 && hi[1] >= TOP + 4 && lo[1] <= -3 + LH, `box y ${lo[1]}..${hi[1]}`); // the second level is 8 m below: the box reaches down, nothing above 9
      for (const o of [st, ...ups]) { const I = roomInfo(m, o.id); assert.ok(I.cell[0] > lo[0] && I.cell[2] < hi[0] && I.cell[1] > lo[2] && I.cell[3] < hi[2] && I.fy - 0.1 > lo[1] && I.fy + 1.6 < hi[1] && I.open[1] < hi[1], `maze ${m.seed} room ${o.id} inside the box`); }
      for (const o of ups) {
        const [x, z] = mid(m, o.id), low = m.cell[Math.floor(z / CELL) * m.W + Math.floor(x / CELL)], a = update(mk(), m, x, z, new Set(), CAP, undefined, LH + 0.5), b = update(mk(), m, x, z, new Set(), CAP, undefined, 0.5);
        assert.equal(a.cur, o.id); assert.equal(b.cur, low >= 0 ? low : m.spawn); assert.notEqual(a.cur, b.cur); // y -7.5 streams the lower room, y 0.5 the level-0 room below (or the spawn when nothing is below)
        assert.ok(a.live[0] == o.id && nbrs(m, o.id).every((n) => a.live.includes(n)));
      }
    }
  });
  // CPU DENSITY FALLBACK (B2): the density readback of the slot's job that has not returned after PARK ms is replaced by evalGridG (the CPU grid, one row per slice) when the room is `needed` (the walker's room or the room behind the door he closes on).
  // The slot logic is main.js's (urgent, then rescue, then pump), driven here with the REAL fieldG on a stub device whose readback promise the test resolves, rejects or never settles.
  const stubDev = (sc, onMap) => {
    globalThis.GPUBufferUsage ??= { UNIFORM: 1, COPY_DST: 2, STORAGE: 4, COPY_SRC: 8, MAP_READ: 16 }; globalThis.GPUMapMode ??= { READ: 1 };
    const bufs = [], enc = { beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} }), copyBufferToBuffer() {}, finish() {} }, len = sc.dims[0] * sc.dims[1] * sc.dims[2];
    return { bufs, device: { createBuffer: () => { const b = { destroyed: 0, destroy() { b.destroyed = 1; b.rej && b.no && b.no(new Error('destroyed')); }, mapAsync: () => new Promise((ok, no) => { b.ok = ok; b.no = no; onMap(b); }), getMappedRange: (o, n) => new Float32Array(n != null ? n / 4 : len).fill(7).buffer, unmap() {} }; bufs.push(b); return b; }, queue: { writeBuffer() {}, submit() {} }, createBindGroup() {}, createCommandEncoder: () => enc } };
  };
  const slotRun = async (sc, id, rf, { at, rej = 0, frames = 3000, stop = (R) => R.jb.j.done }) => { // rf(frame) = the update() result the page would hold; at = the frame the readback resolves (undefined: never); rej: destroy rejects the pending map (the WebGPU behaviour) or leaves it pending
    let rb = 0; const { bufs, device } = stubDev(sc, (b) => { b.rej = rej; rb = b; }), c = {}, jb = { id, c, j: job(fieldG(device, { main: { getBindGroupLayout() {} } }, sc.prims, sc.n, sc.dims, sc.origin, sc.vox, c)) };
    const R = { jb, bufs, f: 0, sw: -1, maxPump: 0, freedAtSw: 0, get rb() { return rb; } };
    for (let f = 1; f <= frames && !stop(R); f++) {
      R.f = f; await 0; const now = f * 1000 / 60, r = rf(f);
      if (!jb.j.done && !urgent(jb, now, r) && rescue(jb, now, r) && R.sw < 0) R.sw = f;
      if (at === f && rb) rb.ok();
      const t = performance.now(); pump(jb.j, 3.5); R.maxPump = Math.max(R.maxPump, performance.now() - t);
      if (R.sw == f) R.freedAtSw = bufs.every((b) => b.destroyed) ? 1 : 0; // the switch frame's own pump step ran the generator's finally
    }
    return R;
  };
  const cpuRooms = (() => { const out = {}; for (let s = 0; s < 40 && Object.keys(out).length < 3; s++) { const m = gen(seedOf(s)); for (const o of m.rooms) { const k = o.arch == 'end' ? 'END court' : o.arch == 'nave' ? 'nave' : o.w * o.d == 1 && o.arch == 'chamber' ? 'one-cell room' : 0; if (k && !out[k]) out[k] = roomSector(m, o.id); } } return out; })();
  const PUMP_TOL = 12; // ms over the 3.5 ms budget: one slice is one row of <= 74 samples (about 1 ms), the rest is load jitter
  const unhandled = []; process.on('unhandledRejection', (e) => unhandled.push(e));
  await t('stream: CPU DENSITY FALLBACK (B2), the readback of a needed room never returns: after PARK ms the grid is the CPU grid, sliced inside the pump budget, the readback is abandoned cleanly (buffers freed, a late resolve / reject is inert)', async () => {
    const sc = cpuRooms['one-cell room'], ref = evalGridCPU(sc.prims, sc.n, sc.dims, sc.origin, sc.vox), rf = () => ({ live: [5, 9, 3], nm: 2, queue: [], cur: 5 });
    for (const [rej, late] of [[0, 'ok'], [0, 'no'], [1, 'no']]) {
      const R = await slotRun(sc, 9, rf, { rej }), j = R.jb.j; // room 9 = the first ring-1 room: needed
      assert.ok(j.done && !j.err, `rej ${rej}: the job must finish (done ${j.done}, err ${j.err})`);
      assert.ok(R.sw >= 20 && R.sw <= 30, `switched at frame ${R.sw}, expected about PARK ms = ${Math.ceil(PARK * 0.06)} frames after the wait began`);
      assert.ok(R.freedAtSw, 'the abandoned readback buffers are destroyed when the job leaves the wait');
      assert.equal(Buffer.compare(Buffer.from(j.out.buffer), Buffer.from(ref.buffer)), 0, 'the job continues with exactly the evalGridCPU grid');
      assert.ok(R.maxPump <= 3.5 + PUMP_TOL, `a pump step took ${R.maxPump.toFixed(1)} ms (budget 3.5 + ${PUMP_TOL})`);
      const w = j.wait, o = j.out, d = j.done; late == 'ok' ? R.rb.ok() : R.rb.no(new Error('late')); await 0; await 0; await new Promise((r) => setImmediate(r));
      assert.ok(j.wait == w && j.out === o && j.done == d && !j.err, 'a late resolve / reject must not touch the job');
    }
    assert.equal(unhandled.length, 0, 'unhandled rejection: ' + unhandled[0]);
  });
  await t('stream: CPU DENSITY FALLBACK (B2), a room that is not needed keeps waiting on the GPU (no CPU, droppable by PARK) and switches at once when it becomes needed', async () => {
    const sc = cpuRooms['one-cell room'], far = { live: [5, 9, 3], nm: 2, queue: [], cur: 5 }, head = { live: [5, 9, 3], nm: 2, queue: [5], cur: 5 }; // room 3 = ring 2+: not needed
    assert.ok(needed(far, 5) && needed(far, 9) && !needed(far, 3) && !needed({ live: [5], nm: 1, queue: [] }, 9), 'needed = current + the first ring-1 room only');
    const R = await slotRun(sc, 3, () => far, { frames: 100, stop: () => 0 });
    assert.equal(R.sw, -1); assert.ok(!R.jb.c.cpu && R.jb.j.wait && !R.jb.j.done && R.bufs.every((b) => !b.destroyed), 'not needed: still parked in the readback, buffers alive, no CPU slice run');
    let drop = -1; for (let f = 101; f < 140 && drop < 0; f++) urgent(R.jb, f * 1000 / 60, head) && (drop = f);
    assert.ok(drop > 0, 'a waiting job of a non-needed room stays droppable by the PARK rule');
    // becomes needed after having waited far longer than PARK: switches in the very frame
    const S = await slotRun(sc, 3, (f) => (f < 100 ? far : { live: [5, 3, 9], nm: 2, queue: [], cur: 5 }), {});
    assert.equal(S.sw, 100, `switched at frame ${S.sw}`); assert.ok(S.jb.j.done && !S.jb.j.err);
  });
  await t('stream: CPU DENSITY FALLBACK (B2), readbacks that return in time (1..5 frames): no room takes the CPU path', async () => {
    for (let k = 1; k <= 5; k++) {
      const sc = cpuRooms['one-cell room'], R = await slotRun(sc, 9, () => ({ live: [5, 9], nm: 2, queue: [], cur: 5 }), { at: k + 1 });
      assert.ok(R.jb.j.done && !R.jb.j.err && R.sw < 0 && !R.jb.c.cpu, `readback after ${k} frames took the CPU path`);
      assert.equal(R.jb.j.out[0], 7, 'the job used the GPU readback data');
    }
  });
  // ---- THE GREAT HALL IN THE PAGE (engine slice 2): z slabs, never the CPU, the build job's hall id, the plug on the END's east door.
  await t('hall wiring: zSlabs partitions every grid into z slabs exactly once; the hall (232 x 96 x 112) is cut into slabs of <= SLAB samples, every room grid stays ONE slab', () => {
    const m = gen(1), N = m.rooms.length, hs = roomSector(m, N), [nx, ny, nz] = hs.dims, sl = zSlabs(hs.dims);
    assert.deepEqual(hs.dims, [232, 96, 112]); assert.ok(nx * ny * nz > BIG && sl.length > 1);
    const seen = new Array(nz).fill(0); let z = 0;
    for (const [z0, zn] of sl) { assert.equal(z0, z, 'slabs follow each other without a gap or an overlap'); assert.ok(zn >= 1 && zn * nx * ny <= SLAB, `slab of ${zn} layers = ${zn * nx * ny} samples`); for (let k = z0; k < z0 + zn; k++) seen[k]++; z += zn; }
    assert.equal(z, nz); assert.ok(seen.every((c) => c == 1), 'every layer lies in exactly one slab');
    for (const d of [[232, 96, 1], [233, 97, 113], [700, 700, 3], [1000, 1000, 2], [1, 1, 5e6]]) { const s = zSlabs(d), c = new Uint8Array(d[2]); s.forEach(([a, n]) => { for (let k = a; k < a + n; k++) c[k]++; }); assert.ok(c.every((v) => v == 1), 'cover ' + d); assert.equal(s.reduce((a, [, n]) => a + n, 0), d[2], 'no slab reaches past the grid: ' + d); }
    for (let s = 0; s < 6; s++) { const mm = gen(seedOf(s)); for (const o of mm.rooms) { const r = roomSector(mm, o.id); assert.deepEqual(zSlabs(r.dims), [[0, r.dims[2]]], `seed ${s} room ${o.id}: one slab (the room path is unchanged)`); } }
  });
  const slabStub = () => { // a stub device that records every submit (dispatch size, uniform bytes, copy size) and answers each readback with its slab's number
    globalThis.GPUBufferUsage ??= { UNIFORM: 1, COPY_DST: 2, STORAGE: 4, COPY_SRC: 8, MAP_READ: 16 }; globalThis.GPUMapMode ??= { READ: 1 };
    const R = { bufs: [], subs: [], uni: 0 }, pass = { setPipeline() {}, setBindGroup() {}, dispatchWorkgroups: (...g) => (R.g = g), end() {} }, enc = { beginComputePass: () => pass, copyBufferToBuffer: (a, ao, b, bo, n) => (R.n = n), finish: () => ({ g: R.g, n: R.n, uni: R.uni }) };
    R.device = { createBuffer: ({ size }) => { const b = { size, destroyed: 0, destroy() { b.destroyed = 1; }, mapAsync: () => new Promise(() => {}), getMappedRange: (o, n) => new Float32Array(n / 4).fill(R.subs.length).buffer, unmap() {} }; R.bufs.push(b); return b; }, queue: { writeBuffer: (b, o, d) => { if (d instanceof ArrayBuffer) R.uni = d.slice(0); }, submit: ([c]) => R.subs.push(c) }, createBindGroup() {}, createCommandEncoder: () => enc };
    return R;
  };
  await t('hall wiring: fieldG on the hall sector (the REAL fieldG, stub device): one dispatch + one readback per z slab, each slab its own grid at origin z + z0 * vox, every sample read exactly once, buffers sized for ONE slab and all freed', () => {
    const m = gen(1), N = m.rooms.length, sc = roomSector(m, N), [nx, ny, nz] = sc.dims, per = nx * ny, sl = zSlabs(sc.dims), R = slabStub(), c = {}, g = fieldG(R.device, { main: { getBindGroupLayout() {} } }, sc.prims, sc.n, sc.dims, sc.origin, sc.vox, c);
    let r, waits = 0; while (!(r = g.next()).done) waits++;
    const out = r.value;
    assert.equal(waits, sl.length, 'one readback wait per slab'); assert.equal(R.subs.length, sl.length, 'one submit per slab'); assert.ok(!c.rd && !('big' in c), 'no readback left in flight; the dead ctl.big flag is gone');
    sl.forEach(([z0, zn], k) => {
      const s = R.subs[k], u = new Uint32Array(s.uni), f = new Float32Array(s.uni);
      assert.deepEqual([...s.g], [Math.ceil(nx / 4), Math.ceil(ny / 4), Math.ceil(zn / 4)], `slab ${k} dispatch`);
      assert.deepEqual([...u.slice(0, 4)], [nx, ny, zn, sc.n], `slab ${k} dims + record count`); assert.equal(s.n, per * zn * 4, `slab ${k} readback bytes`);
      assert.deepEqual([...f.slice(4, 8)], [...new Float32Array([sc.origin[0], sc.origin[1], sc.origin[2] + z0 * sc.vox, sc.vox])], `slab ${k} origin z = origin + z0 * vox`);
      for (let z = z0; z < z0 + zn; z++) assert.ok(out[z * per] == k + 1 && out[z * per + per - 1] == k + 1, `layer ${z} comes from slab ${k} only`);
    });
    assert.equal(out.length, per * nz); assert.ok(out.every((v) => v >= 1), 'no sample left unwritten');
    assert.equal(R.bufs.length, 4, 'uniform, prims, density, readback'); assert.ok(Math.max(...R.bufs.map((b) => b.size)) <= SLAB * 4, 'no buffer larger than one slab (the old path held 2 x 10 MB)'); assert.ok(R.bufs.every((b) => b.destroyed), 'all buffers freed');
  });
  await t('hall wiring: the hall NEVER takes the CPU path: a hall job in the END court whose readback waits far past PARK (needed, r.hall) is not rescued, waits slab by slab and ends with the GPU grid; a forced ctl.cpu is ignored too (2.5 M x 254 records on the CPU would freeze the page)', async () => {
    const m = gen(1), N = m.rooms.length, F = m.fin, sc = roomSector(m, N), X = m.W * CELL, n = zSlabs(sc.dims).length, r = hallOn(() => update(mk(), m, X - 2, F.z, new Set([m.end]))); // the END is built, the hall is the queue head
    assert.equal(r.hall, N); assert.equal(r.queue[0], N); assert.ok(needed(r, N), 'the hall is needed (the walker closes on the door) and still never rescued');
    for (const forced of [0, 1]) {
      let cf = 0, first = 1, sw = -1, maps = 0; const pend = [], { bufs, device } = stubDev(sc, (b) => { b.t = cf; pend.push(b); }), c = forced ? { cpu: 1 } : {}, jb = { id: N, c, j: job(fieldG(device, { main: { getBindGroupLayout() {} } }, sc.prims, sc.n, sc.dims, sc.origin, sc.vox, c)) };
      for (let f = 1; f <= 600 && !jb.j.done; f++) {
        cf = f; await 0; const now = f * 1000 / 60;
        if (!urgent(jb, now, r) && rescue(jb, now, r) && sw < 0) sw = f;
        const b = pend[0]; if (b && f - b.t >= (first ? 70 : 1)) { pend.shift(); first = 0; maps++; b.ok(); } // the first readback waits 70 frames = 1.2 s (PARK is 350 ms); the others return at once
        pump(jb.j, 3.5);
      }
      assert.ok(jb.j.done && !jb.j.err, `forced ${forced}: the job must finish on the GPU path (done ${jb.j.done}, err ${jb.j.err})`);
      assert.equal(sw, -1, `forced ${forced}: the hall was rescued at frame ${sw}`); assert.equal(!!c.cpu, !!forced, 'nobody switched it to the CPU'); assert.equal(maps, n, 'one readback per slab');
      assert.equal(jb.j.out.length, sc.dims[0] * sc.dims[1] * sc.dims[2]); assert.ok(jb.j.out.every((v) => v === 7), 'the grid is the GPU readback data, not a CPU grid'); assert.ok(bufs.every((b) => b.destroyed));
    }
  });
  await t('hall wiring: the END east door is a plug while the hall is unbuilt (gate on) and gone once it is built; gate off: no plug; the walker cannot pass the slab (real sdf + plugs over an open field)', () => {
    for (let s = 0; s < 20; s++) {
      const m = gen(seedOf(s)), E = m.end, N = m.rooms.length, F = m.fin, X = m.W * CELL, info = (id) => roomInfo(m, id), at = `seed ${s}`, base = plugsOf(m, info, [E], new Set([E])), fy = info(N).fy;
      const on = hallOn(() => plugsOf(m, info, [E], new Set([E]))), built = hallOn(() => plugsOf(m, info, [E], new Set([E, N])));
      assert.equal(on.boxes.length, base.boxes.length + 1, `${at}: one more plug box`); assert.equal(on.quads.length, base.quads.length + 8, `${at}: one more plug quad`);
      const hw = F.w / 2 + 0.45, hh = F.h / 2 + 0.35, box = on.boxes.at(-1), q = on.quads.slice(-8);
      assert.deepEqual(box, [X + 0.45, fy + F.h / 2, F.z, 0.45, hh, hw], `${at}: the box spans 0 .. 0.9 m east of the seam over the door`); assert.deepEqual(q, [X + 0.2, fy + F.h / 2, F.z, hw, 0, 1, hh, 0], `${at}: the quad sits 0.2 m past the edge`);
      assert.deepEqual(built, base, `${at}: the hall is built: no plug`); assert.deepEqual(hallOn(() => plugsOf(m, info, [], new Set())), { quads: [], boxes: [] }, 'no END drawable, no plug');
      assert.deepEqual(hallOn(() => plugsOf(m, info, new Map([[E, 1]]).keys(), new Map([[E, 1]]))), on, `${at}: an iterator of ids (main.js rooms.keys()) works`);
      assert.deepEqual(hallOn(() => plugsShell(m, info, [], new Set([E]), [E])), on, `${at}: the END as a shell gets the plug too`);
      if (s > 2) continue;
      sdfInit(new Float32Array(1000).fill(-5), [10, 10, 10], [X - 5, fy - 3, F.z - 5], 1, false); // an open field round the door: clearance 5 m everywhere
      sdfPlugs([]); assert.ok(sdf(X + 0.45, fy + 1.6, F.z) > 4, 'open without the plug');
      sdfPlugs(on.boxes);
      for (let x = X + 0.05; x < X + 0.9; x += 0.1) for (const z of [-2, 0, 2]) for (const y of [0.1, 1.6, 3.2]) assert.ok(sdf(x, fy + y, F.z + z) < 0, `${at}: the plug slab is solid at ${(x - X).toFixed(2)} m, z ${z}, y ${y}`);
      assert.ok(sdf(X - 1, fy + 1.6, F.z) > 0.4, 'the court in front of the plug is open'); sdfPlugs(built.boxes); assert.ok(sdf(X + 0.45, fy + 1.6, F.z) > 2, 'built: the walker passes');
    }
    sdfInit(new Float32Array(8), [2, 2, 2], [0, 0, 0], 1, false); sdfPlugs([]);
  });
  await t('hall wiring: main.js build() on the hall id (the REAL function text over fakes): the record is the sector (no maze record), core from the sector, z slabs of 6, rock plane = grid top with 1-cell bake steps, no plants / rubble / sigil, collision registered WITH the sector (core), drawn with the hall info, window.__hall; a room keeps its old path; the page switches the gate on', () => {
    const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), a = src.indexOf('function* build('), b = src.indexOf('// Input + camera'), text = src.slice(a, b).trim().replace(/\}\s*$/, '}');
    assert.match(src, /async function main\(\) \{\s*gate\.u = 1;[^\n]*\n\s*gate\.hall = 1;/, 'main() switches the undercroft and the hall gates on before anything reads them'); assert.match(src, /import \{ gate, /);
    const run = (hall) => {
      const id = hall ? 99 : 7, sc = { dims: [4, 3, hall ? 12 : 30], origin: [1, 2, 3], vox: 0.25, prims: new Float32Array(0), n: 0, ...(hall ? { hall: 1, core: [[2, 0, 0], [4, 3, 12]] } : {}) }, L = { core: [], bake: 0, add: [], cadd: [], grow: 0, rub: 0, sig: 0, wt: [], win: {}, sc }, ys = (v) => function* () { yield; return v; };
      const F = { DEV: false, dbg: {}, fr: 0, mround: (x) => x, mmin: Math.min, roomSector: () => sc, maze: { rooms: { 7: { arch: 'x' } }, path: [] }, coreOf: (s, o) => (L.core.push([s, o]), [[0, 0, 0], [1, 1, 1]]),
        dev: { createTexture: () => ({ destroy() {} }), queue: { writeTexture: (t, v, l, z) => L.wt.push(z[2]) } }, fp: {}, fieldG: function* () { yield; return new Float32Array(sc.dims[0] * sc.dims[1] * sc.dims[2]); }, GPUTextureUsage: { TEXTURE_BINDING: 1, COPY_DST: 2 }, Float16Array: Float32Array,
        surfaceNetsG: ys({ vbuf: {}, vcount: 1, idx: [] }), projG: ys({ destroy() {} }), gridDens: () => () => 0, gridDensN: () => () => 0, bakeOpenG: function* (d, o, s, st, top, sl) { L.bake = [top, sl]; yield; return new Uint8Array(1); }, OPEN_STEP: 0.5, partOs: (sc, s) => sc.os ?? s, TOP: 4.75, roomInfo: () => ({ hall: hall ? 1 : 0 }), partInfo: () => ({ hall: hall ? 1 : 0 }), thrw: (s) => { throw new Error(s); },
        draw: { geo: { PG: { v: 1 }, DG: 1 }, add: (i, o) => L.add.push([i, o]) }, kinds: [], q: { flora: 1 }, growG: function* () { L.grow++; yield; return { fg: [], inst: [] }; }, rubbleG: function* () { L.rub++; yield; return { inst: [] }; }, evalDensityCPU: () => 0, bakeGlow() {}, collideG: ys(new Float32Array(1)), hallD: () => [0, 0, 0], growHall: function* () { L.hg = (L.hg || 0) + 1; yield; return { fl: { fg: [], inst: [], draws: [] }, dec: { inst: [], draws: [] } }; },
        placeSigil: () => L.sig++, placeGuide: () => L.sig++, SS: { live: [id] }, have: new Set(), collideAdd: (s, g, ad) => L.cadd.push([s, ad]), rooms: new Map(), refresh() {}, window: L.win };
      F.maze.rooms.length = 99; F.V1 = { GLOW_R: 5 }; F.NOGROW = 0; F.PD = new Function('hallD', 'growHall', 'V1', 'return ' + /const PD = (\[.*\]), NOGROW/.exec(src)[1])(F.hallD, F.growHall, F.V1); // the part table of main.js (the real text) over the fakes; the hall = part 99 - 99 = 0
      const g = new Function(...Object.keys(F), 'return ' + text)(...Object.values(F))(id, [], {}); while (!g.next().done);
      return { L, F, id };
    };
    const H = run(1), R = run(0);
    assert.equal(H.L.core[0][0], H.L.sc); assert.equal(H.L.core[0][1], H.L.sc, 'coreOf reads the hall sector (no m.rooms[id])'); assert.equal(R.L.core[0][1], R.F.maze.rooms[7]);
    assert.deepEqual(H.L.wt, [6, 6], 'hall: f16 upload in slabs of 6 layers'); assert.deepEqual(R.L.wt, [24, 6], 'room: slabs of 24 as before');
    assert.deepEqual(H.L.bake, [2 + 3 * 0.25, 1]); assert.deepEqual(R.L.bake, [4.75, 2]);
    assert.deepEqual([H.L.grow, H.L.rub, H.L.sig, H.L.hg], [0, 0, 0, 1], 'the hall grows through growHall only (v1 plants and rubble, not the room generators), no sigil'); assert.deepEqual([R.L.grow, R.L.rub, R.L.sig, R.L.hg], [1, 1, 2, undefined]);
    assert.equal(H.L.cadd.length, 1); assert.ok(H.L.cadd[0][1] && H.L.cadd[0][0].core && H.L.cadd[0][0].core[0][0] == 2, 'collision registered (add) with the sector core'); assert.equal(R.L.cadd[0][0].core, undefined);
    assert.equal(H.L.add[0][0], 99); assert.ok(H.L.add[0][1].info.hall && H.F.rooms.has(99) && H.F.have.has(99)); assert.equal(H.L.win.__hall, true); assert.equal(R.L.win.__hall, undefined, 'a maze room does not set __hall');
  });
  await t('stream: LEAK (N1), main.js build: a job dropped after its grid phase (CPU path, or in the projection wait) destroys its density texture and vertex buffer; a committed room keeps them', () => {
    const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), a = src.indexOf('function* build('), b = src.indexOf('// Input + camera'), text = src.slice(a, b).trim().replace(/\}\s*$/, '}'); // the real build generator, evaluated over fakes (main() itself needs a GPU page)
    assert.ok(a > 0 && b > a, 'build() not found in main.js');
    const names = ['DEV', 'dbg', 'fr', 'mround', 'mmin', 'roomSector', 'maze', 'coreOf', 'dev', 'fp', 'fieldG', 'GPUTextureUsage', 'Float16Array', 'surfaceNetsG', 'projG', 'gridDens', 'gridDensN', 'bakeOpenG', 'OPEN_STEP', 'TOP', 'roomInfo', 'draw', 'kinds', 'q', 'growG', 'rubbleG', 'evalDensityCPU', 'bakeGlow', 'collideG', 'placeSigil', 'placeGuide', 'SS', 'have', 'collideAdd', 'rooms', 'refresh', 'window', 'lowK', 'partOs'];
    const mkBuild = (stop, inLive = true) => {
      const n = { dt: 0, vb: 0 }, st = { hit: 0 }, y1 = (v) => function* () { yield; return v; }, never = { then() {} };
      const dev = { createTexture: () => ({ destroy: () => n.dt++ }), queue: { writeTexture() {} } }, draw = { geo: { PG: { v: 1 }, DG: 1 }, add() {} }, rooms = new Map(), have = new Set([7]);
      const at = (name, v) => function* () { if (stop == name) { st.hit = 1; if (name == 'project') try { yield never; } finally { n.vb++; } /* the real projG contract: a drop in the projection frees its own vb */ } yield; return v; }; // the stage `stop`: the projection waits on a promise that never settles, collide just stands at a slice boundary (st.hit)
      const vals = [false, { cpu: 0 }, 0, (x) => x, Math.min, () => ({ dims: [2, 2, 2], origin: [0, 0, 0], vox: 1, prims: [], n: 0 }), { rooms: { 7: {} }, path: [] }, () => [[0, 0, 0], [2, 2, 2]], dev, {}, y1(new Float32Array(8)), { TEXTURE_BINDING: 1, COPY_DST: 2 }, Float32Array,
        y1({ vbuf: {}, vcount: 1, idx: [] }), at('project', { destroy: () => n.vb++ }), () => ({}), () => ({}), y1({}), 0.5, 1, () => ({}), draw, [], { flora: 1 }, y1({ fg: [], inst: { byteLength: 0 } }), y1({ inst: { byteLength: 0 } }), () => 0, () => {}, at('collide', new Float32Array(1)), () => {}, () => {}, { live: inLive ? [7] : [] }, have, () => {}, rooms, () => {}, {}, () => 1, (sc, s) => sc.os ?? s];
      return { n, st, have, rooms, make: () => new Function(...names, 'return ' + text)(...vals)(7, [], { cpu: 1 }) };
    };
    const drop = (g) => { for (let i = 0; i < 200; i++) if (g.next().done) return 'done'; return 'running'; };
    // CPU path, dropped by `urgent` in its CPU-path clause after the grid phase (the walker closes on room 5, which is nearer than job 7)
    const r = { cur: 3, live: [3, 5, 7], queue: [5], nm: 2, nh: 3, dn: { 5: 2, 7: 6 } };
    for (const stop of ['collide', 'project']) {
      const B = mkBuild(stop), jb = { id: 7, c: { cpu: 1 }, j: job(B.make()) };
      let c = 0; while (!B.st.hit && !jb.j.wait && !jb.j.done) pump(jb.j, 0.5, () => c++);
      assert.ok(B.st.hit && !jb.j.done && jb.j.wait == +(stop == 'project'), 'the job stands at the stage ' + stop);
      if (stop == 'collide') assert.ok(urgent(jb, 0, r), 'the CPU-path job is dropped for the nearer ring-1 room after its grid phase');
      jb.j.g.return();
      assert.deepEqual(B.n, stop == 'collide' ? { dt: 1, vb: 1 } : { dt: 1, vb: 1 }, `dropped at ${stop}: destroyed {dt, vb}`);
    }
    for (const [inLive, want] of [[true, { dt: 0, vb: 0 }], [false, { dt: 1, vb: 1 }]]) { const B = mkBuild('', inLive); assert.equal(drop(B.make()), 'done'); assert.deepEqual(B.n, want, inLive ? 'a committed room keeps its texture and buffer' : 'evicted at the commit: both destroyed (once)'); }
  });
  await t('stream: LEAK (A1), the REAL projG on a counting stub device: g.return() at each yield leaves no live buffer; run to completion leaves exactly the returned vb', () => {
    const NV = 70000, pipe = { proj: { getBindGroupLayout() {} } }, P = new Float32Array(8), vbuf = new Float32Array(4), live = (bufs) => bufs.filter((b) => !b.destroyed).length; // 70000 vertices = 3 chunks: 3 chunk yields + the pacing yield
    const start = () => { const { bufs, device } = stubDev({ dims: [1, 1, 1] }, () => {}); device.queue.onSubmittedWorkDone = () => new Promise(() => {}); return { bufs, g: projG(device, pipe, P, 1, vbuf, NV) }; };
    const full = start(); let y = 0, s; while (!(s = full.g.next()).done) y++;
    assert.equal(y, 4, 'projG yields 4 times for 3 chunks'); assert.equal(full.bufs.length, 5, 'pb, vb and 3 uniform buffers');
    assert.deepEqual(full.bufs.filter((b) => !b.destroyed), [s.value], 'run to completion: only the returned vb survives');
    for (let k = 1; k <= y; k++) { const r = start(); for (let i = 0; i < k; i++) r.g.next(); r.g.return(); assert.equal(live(r.bufs), 0, `closed at yield ${k}: live buffers (of ${r.bufs.length} created)`); }
  });
  await t('stream: FLIP-FLOP (N2), standing between two ring-1 doors, gaze swept through every offset, the slot in a GPU wait past PARK: no two rooms drop each other (order and drop rule agree)', () => {
    const OFF = Array.from({ length: 24 }, (_, i) => (i / 24) * 2 * Math.PI), FR = Math.ceil(6 * PARK * 0.06); // 6 PARK periods at 60 fps
    let worst = 0, at = '', runs = 0, withFlip = 0;
    const flips = (m, id, x, z, yaw, B) => { // the page's order of calls: update, urgent (drop), start the queue head; every job waits on the GPU forever
      const st = mk(), have = new Set([id]), ev = []; let jb = 0; // the walker's own room is built
      update(st, m, x, z, have, undefined, yaw); have.add(B); jb = { id: B, c: {}, j: { wait: 1 } };
      for (let f = 1; f <= FR; f++) {
        const now = f * 1000 / 60, r = update(st, m, x, z, have, undefined, yaw);
        if (jb && urgent(jb, now, r)) { ev.push([jb.id, r.queue[0]]); have.delete(jb.id); jb = 0; }
        if (!jb && r.queue.length) { const q = r.queue[0]; have.add(q); jb = { id: q, c: {}, j: { wait: 1 } }; }
      }
      return ev.filter(([a, b], i) => ev.slice(0, i).some(([c, d]) => c == b && d == a)).length; // drops whose reverse (b dropped for a) happened before: room a dropped for b after b was dropped for a
    };
    for (let s = 0; s < 30; s++) {
      const m = gen(seedOf(s + 700));
      for (const o of m.rooms) {
        const ds = [...new Map(o.doors.map((d) => [d.to, d])).values()]; if (ds.length < 2) continue;
        for (let i = 0; i < ds.length; i++) for (let j = i + 1; j < ds.length; j++) {
          const [ax, az] = doorAt(ds[i]), [bx, bz] = doorAt(ds[j]), x = ax + (bx - ax) * 0.45, z = az + (bz - az) * 0.45;
          if (roomAt(m, x, z) != o.id || Math.hypot(ax - x, az - z) > PRE || Math.hypot(bx - x, bz - z) > PRE) continue;
          const base =Math.atan2(bz - az, bx - ax);
          for (const off of OFF) {
            const yaw = base + off, r0 = update(mk(), m, x, z, new Set(), undefined, yaw), B = r0.live.indexOf(ds[i].to) > r0.live.indexOf(ds[j].to) ? ds[i].to : ds[j].to, n = flips(m, o.id, x, z, yaw, B);
            runs++; withFlip += n > 1; if (n > worst) worst = n, at = `seed ${s + 700} room ${o.id} doors ${ds[i].to}/${ds[j].to} at (${x.toFixed(1)}, ${z.toFixed(1)}) yaw offset ${(off * 180 / Math.PI).toFixed(0)} deg`;
          }
        }
      }
    }
    console.log(`     flip-flop sweep: ${runs} stand / gaze cases, ${withFlip} with more than one mutual drop, worst ${worst} (${at || '-'})`);
    assert.ok(runs > 200, 'the sweep ran ' + runs + ' cases');
    assert.equal(worst, 0, `${withFlip} of ${runs} cases flip-flop (mutual drops over ${FR} frames): worst ${worst} at ${at}`);
  });
  await t('stream: MOVING GAZE (A3), the walker dithers between two doors of a room with every job on the CPU path: every ring-1 room is built within 2 x the steady time, no job is dropped more than twice', () => {
    // The page's order of calls (main.js:202-211): update, done -> clear, urgent (drop), start the queue head, pump. A CPU-path job (jb.c.cpu, never in a GPU wait) needs `N` pump frames: 78 = 1.3 s, 180 = 3 s at 60 fps (the file's FR assumption; the 1.3..3 s CPU build of the audit, stream.js:49 "80..190 CPU frames").
    const FPS = 60, MAXF = 3000, DWELL = [1, 15, 60, 120, 180], BUILD = [78, 180], worst = {}; // DWELL = frames spent at one door before the walker turns to the other (1 = every frame, 15 = 0.25 s, 60 = 1 s, 120 = 2 s, 180 = 3 s)
    const sim = (m, o, pts, dwell, N) => { // returns {T: simulated ms until every ring-1 room is built (Infinity: not within MAXF frames), D: max discards of one room}
      const st = mk(), S = { pk: 0 }, have = new Set([o.id]), done = new Set([o.id]), need = nbrs(m, o.id), drops = {}; let jb = 0, T = Infinity;
      for (let f = 1; f <= MAXF; f++) {
        const [x, z, yaw] = pts[Math.floor((f - 1) / dwell) % pts.length], now = f * 1000 / FPS, r = update(st, m, x, z, have, undefined, yaw);
        if (jb && jb.n >= N) { done.add(jb.id); jb = 0; }
        { const s = slot(S, jb, r, now); jb = s.jb; for (const k of s.kill) drops[k.id] = (drops[k.id] | 0) + 1, have.delete(k.id); S.pk && have.delete(S.pk.id); jb && have.add(jb.id); }
        if (!jb && r.queue.length) { have.add(r.queue[0]); jb = { id: r.queue[0], c: { cpu: 1 }, j: { wait: 0 }, n: 0 }; }
        if (jb) { jb.n++; if (jb.n >= N) { done.add(jb.id); jb = 0; } }
        if (need.every((id) => done.has(id))) { T = now; break; }
      }
      return { T, D: Math.max(0, ...Object.values(drops)) };
    };
    let cases = 0;
    for (let s = 0; s < 30; s++) {
      const m = gen(seedOf(s + 700)); let per = 0;
      for (const o of m.rooms) {
        const ds = [...new Map(o.doors.map((d) => [d.to, d])).values()]; if (ds.length < 2 || per >= 3) continue;
        const [ax, az] = doorAt(ds[0]), [bx, bz] = doorAt(ds[1]), pa = [ax + (bx - ax) * 0.35, az + (bz - az) * 0.35], pb = [ax + (bx - ax) * 0.65, az + (bz - az) * 0.65];
        if (roomAt(m, ...pa) != o.id || roomAt(m, ...pb) != o.id || Math.hypot(bx - ax, bz - az) * 0.65 > PRE) continue; // both stand points inside the room, both doors within PRE of both points
        per++; cases++;
        const pts = [[...pa, Math.atan2(az - pa[1], ax - pa[0])], [...pb, Math.atan2(bz - pb[1], bx - pb[0])]]; // facing the door he stands next to
        for (const N of BUILD) {
          const base = sim(m, o, [pts[0]], 1, N);
          for (const dw of DWELL) {
            const r = sim(m, o, pts, dw, N), k = `${N}f/${dw}f`, w = worst[k] ??= { T0: 0, T1: 0, ratio: 0, D: 0, at: '' }, ratio = r.T / base.T;
            w.T0 = Math.max(w.T0, base.T); w.T1 = Math.max(w.T1, r.T); w.D = Math.max(w.D, r.D);
            if (!(ratio <= w.ratio)) w.ratio = ratio, w.at = `seed ${s + 700} room ${o.id} doors ${ds[0].to}/${ds[1].to}`;
          }
        }
      }
    }
    let bad = '';
    for (const [k, w] of Object.entries(worst)) {
      console.log(`     moving gaze, CPU job / dwell ${k}: T0 worst ${(w.T0 / 1000).toFixed(2)} s, T1 worst ${(w.T1 / 1000).toFixed(2)} s, worst T1/T0 ${w.ratio.toFixed(2)} (${w.at}), D (max discards of one job) ${w.D}`);
      if (!(w.ratio <= 2) || w.D > 2) bad += `${k}: T1/T0 ${w.ratio.toFixed(2)} D ${w.D}; `;
    }
    assert.ok(cases >= 20, 'the sweep ran ' + cases + ' rooms');
    assert.equal(bad, '', 'T1 <= 2 x T0 and D <= 2 required: ' + bad);
  });
  // PARKING (A3b): `slot` (stream.js, the one function main.js calls where it used to drop on `urgent`) on hand-made slot states. r: current room 3, ring 1 = 5 and 7 (door distance 2 and 3 m), 9 behind; a CPU job that is not the nearest door is urgent.
  const SLR = (o = {}) => ({ cur: 3, live: [3, 5, 7, 9], queue: [5, 7, 9], nm: 3, nh: 4, dn: { 5: 2, 7: 3, 9: 4 }, ...o });
  const SJ = (id, c = { cpu: 1 }) => ({ id, c, j: { wait: 0 }, w: null });
  await t('stream: PARKING (A3b), slot: a CPU job preempted outside a readback is parked (not killed), the head starts at once, a GPU-path job or one inside a readback is discarded, the slot resumes when its room is the head', () => {
    const S = { pk: 0 }, j7 = SJ(7), a = slot(S, j7, SLR(), 0);
    assert.ok(a.jb === 0 && S.pk === j7 && a.kill.length == 0, 'parked, nothing killed, the slot is free for the queue head (main.js starts room 5 in this very frame)');
    assert.equal(slot(S, 0, SLR(), 1).jb, 0, 'the parked room is not the head: it keeps waiting');
    const b = slot(S, 0, SLR({ queue: [7, 9] }), 2);
    assert.ok(b.jb === j7 && S.pk === 0 && b.kill.length == 0 && j7.w === null, 'the head is the parked room: resumed, w reset');
    const S5 = { pk: 0 }, rd = SJ(7, { cpu: 1, rd: 1 }), c = slot(S5, rd, SLR(), 0); // one frame after rescue: still inside the readback
    assert.ok(c.jb === 0 && S5.pk === 0 && c.kill[0] === rd && c.kill.length == 1, 'T5: a CPU job still inside a readback (c.rd) is discarded, not parked');
    const S6 = { pk: 0 }, gp = SJ(7, {}); gp.j.wait = 1; gp.w = 0; const d = slot(S6, gp, SLR(), 1000); // GPU path, waited past PARK
    assert.ok(S6.pk === 0 && d.kill[0] === gp && d.jb === 0, 'a GPU-path job is discarded as before');
    const S7 = { pk: 0 }, e = SJ(7), f = slot(S7, e, SLR({ live: [3, 5, 9] }), 0);
    assert.ok(S7.pk === 0 && f.kill[0] === e, 'a preempted CPU job whose room left the live set is discarded');
  });
  await t('stream: PARKING (A3b), slot: eviction comes first: a parked room that left `live` is killed BEFORE the park block, so the preempted CPU job is parked (not killed in its place)', () => {
    const ev = SJ(11), o = SJ(7), S = { pk: ev }, a = slot(S, o, SLR(), 0); // 11 is not in live [3, 5, 7, 9]; running 7 is preempted (it parks in the default case above)
    assert.ok(S.pk === o && a.kill.length == 1 && a.kill[0] === ev && a.jb === 0, `evicted parked 11 killed, preempted 7 parked (pk ${S.pk && S.pk.id}, kill ${a.kill.map((k) => k.id)}); eviction after the park block would keep 11 in the slot, kill 7, then kill 11 too`);
  });
  await t('stream: PARKING (A3b), slot: one slot: on overflow the less urgent room (later in the live order) is killed; the parked head swaps with the running job; a parked room that leaves `live` is killed', () => {
    let S = { pk: SJ(7) }, j9 = SJ(9), a = slot(S, j9, SLR(), 0);
    assert.ok(S.pk.id == 7 && a.kill.length == 1 && a.kill[0] === j9 && a.jb === 0, 'running 9 is less urgent than parked 7: 9 is killed, 7 stays');
    const p9 = SJ(9), j7 = SJ(7); S = { pk: p9 }; a = slot(S, j7, SLR(), 0);
    assert.ok(S.pk === j7 && a.kill.length == 1 && a.kill[0] === p9, 'parked 9 is less urgent than preempted 7: 9 is killed, 7 parked');
    const p7 = SJ(7), j5 = SJ(5); S = { pk: p7 }; a = slot(S, j5, SLR({ live: [3, 7, 5, 9], queue: [7, 5, 9], dn: { 5: 6, 7: 2, 9: 4 } }), 0);
    assert.ok(a.jb === p7 && S.pk === j5 && a.kill.length == 0, 'the parked room is the head: it takes the slot, the preempted job is parked in its place');
    S = { pk: SJ(7) }; a = slot(S, 0, SLR({ live: [3, 5, 9], queue: [5, 9] }), 0);
    assert.ok(S.pk === 0 && a.kill.length == 1 && a.kill[0].id == 7, 'T3: parked, then evicted from live: killed');
    S = { pk: SJ(7) }; a = slot(S, 0, SLR(), 0);
    assert.ok(S.pk.id == 7 && a.kill.length == 0, 'still live: stays parked');
  });
  await t('stream: PARKING (A3b), a walker who walks straight to the door of the newly urgent room is not delayed: the head starts in the park frame and builds in the same N frames as with no parked job', () => {
    const N = 78, build = (parked) => { // the page's order: slot, start the head, pump; room 7 is the running CPU job (parked at frame 1 when `parked`), room 5 the head
      const S = { pk: 0 }, have = new Set(parked ? [7] : []); let jb = parked ? { ...SJ(7), n: 20 } : 0, n5 = 0;
      for (let f = 1; f <= 400; f++) {
        const r = SLR({ queue: [5, 7, 9].filter((id) => !have.has(id)) }), s = slot(S, jb, r, f * 1000 / 60); jb = s.jb; s.kill.forEach((k) => have.delete(k.id)); S.pk && have.delete(S.pk.id); jb && have.add(jb.id);
        if (!jb && r.queue.length) { have.add(r.queue[0]); jb = { ...SJ(r.queue[0]), n: 0 }; }
        jb.n++; if (jb.id == 5 && ++n5 >= N) return f; if (jb.n >= N) jb = 0;
      }
    };
    assert.equal(build(1), build(0), 'room 5 is done at the same frame with and without a parked job in the slot');
    assert.equal(build(1), N, 'and that frame is N (started in frame 1)');
  });
  await t('stream: PARKING (A3b), a parked job that is killed (overflow or eviction) returns its generator once: its texture and the REAL projG buffers are freed exactly once', async () => {
    const mkJ = (id) => { // a job inside the projection wait: dt counted by its own finally (like main.js build), vb / pb / uniforms by the real projG on the counting stub device
      const { bufs, device } = stubDev({ dims: [1, 1, 1] }, () => {}); device.queue.onSubmittedWorkDone = () => new Promise(() => {});
      const n = { dt: 0 }, pipe = { proj: { getBindGroupLayout() {} } }, c = { cpu: 1 }, g = (function* () { try { yield* projG(device, pipe, new Float32Array(8), 1, new Float32Array(4), 70000); } finally { n.dt++; } })(), jb = { id, c, j: job(g), w: null };
      let k = 0; while (!jb.j.wait && k++ < 50) pump(jb.j, 0.5, () => k); // runs to the projection's wait
      assert.ok(jb.j.wait, 'the job stands in the projection wait'); return { jb, n, bufs };
    };
    const live = (x) => x.bufs.filter((b) => !b.destroyed).length;
    for (const how of ['overflow', 'eviction']) {
      const A = mkJ(9), B = mkJ(7), S = { pk: 0 }, all = [A, B]; let s = slot(S, A.jb, SLR(), 0);
      assert.ok(S.pk === A.jb && live(A) > 0, 'job 9 parked: its buffers are alive');
      if (how == 'overflow') s = slot(S, B.jb, SLR(), 1); else s = slot(S, 0, SLR({ live: [3, 5, 7], queue: [5, 7] }), 1);
      for (const k of s.kill) { k.j.g.return(); k.j.g.return(); } // main.js returns it once; a second return is a no-op by the generator contract
      assert.equal(s.kill.length, 1, how + ': one job killed'); assert.equal(s.kill[0], A.jb);
      assert.deepEqual([live(A), A.n.dt], [0, 1], how + ': killed parked job: no live buffer, texture freed once');
      assert.ok(live(B) > 0 && B.n.dt == 0, how + ': the other job is untouched (parked or never preempted): its buffers are alive');
      assert.ok(all.every((x) => x.n.dt <= 1), 'no texture freed twice');
    }
  });
  await t('stream: PARKING (A3b), the REAL CPU grid (evalGridG) of room A run halfway, room B built completely in between, A resumed: A equals an uninterrupted build', () => {
    const sc = cpuRooms['one-cell room'], other = (() => { for (let s = 41; s < 80; s++) { const m = gen(seedOf(s)); for (const o of m.rooms) if (o.arch == 'chamber' && o.w * o.d == 1) { const x = roomSector(m, o.id); if (hash32(new Float32Array(x.origin)) != hash32(new Float32Array(sc.origin))) return x; } } })();
    assert.ok(other, 'a second one-cell room');
    const mk2 = (s) => job(evalGridG(s.prims, s.n, s.dims, s.origin, s.vox)), step = (j) => { let c = 0; pump(j, 0.5, () => c++); }, ref = evalGridCPU(sc.prims, sc.n, sc.dims, sc.origin, sc.vox), refB = evalGridCPU(other.prims, other.n, other.dims, other.origin, other.vox);
    let total = 0; for (const g = evalGridG(sc.prims, sc.n, sc.dims, sc.origin, sc.vox); !g.next().done;) total++;
    const A = mk2(sc), B = mk2(other); for (let i = 0; i < total >> 1; i++) step(A);
    assert.ok(!A.done, 'A is half built'); while (!B.done) step(B); while (!A.done) step(A);
    assert.ok(!A.err && !B.err, 'no error');
    assert.equal(Buffer.compare(Buffer.from(A.out.buffer), Buffer.from(ref.buffer)), 0, 'A, resumed after B ran, equals the uninterrupted grid');
    assert.equal(Buffer.compare(Buffer.from(B.out.buffer), Buffer.from(refB.buffer)), 0, 'B, built in between, equals its own uninterrupted grid');
  });
  await t('stream: CPU DENSITY FALLBACK (B2), measured:evalGridCPU ms and pump frames at 3.5 ms (printed; agrees with evalGridCPU)', () => {
    const budget = 3.5;
    for (const [k, sc] of Object.entries(cpuRooms)) {
      const N = sc.dims[0] * sc.dims[1] * sc.dims[2], t0 = performance.now(), ref = evalGridCPU(sc.prims, sc.n, sc.dims, sc.origin, sc.vox), ms = performance.now() - t0;
      const j = job(evalGridG(sc.prims, sc.n, sc.dims, sc.origin, sc.vox)); let fr = 0, mx = 0; while (!j.done) { const a = performance.now(); pump(j, budget); mx = Math.max(mx, performance.now() - a); fr++; assert.ok(fr < 1e5); }
      assert.equal(Buffer.compare(Buffer.from(j.out.buffer), Buffer.from(ref.buffer)), 0, k + ': evalGridG == evalGridCPU');
      console.log(`  CPU density ${k}: ${sc.dims.join('x')} = ${N} samples, evalGridCPU ${ms.toFixed(0)} ms, ${fr} frames at the ${budget} ms pump budget (${(fr / 60).toFixed(1)} s at 60 fps), worst pump step ${mx.toFixed(1)} ms`);
      assert.ok(fr > 1 && ms < 120000);
    }
  });
  // CPU against GPU grids: no GPU-free comparison exists in the repo (the WGSL runs only in a browser; check.mjs / gpu.test.mjs read the shader text), so none is asserted here.
  // LIVE BUDGET (stair): the walker in the stair room at the foot, on the flight, on the mid and the top landing, every yaw (and none), the previous live set already built (have) = the fullest live set update returns; density samples = the sector grids of the live rooms (what main.js holds)
  const LIVE_MAX = 982000; // finale S1 geometry: 946,000 -> 982,000 (about 2% over the new worst 962,016 = 926,496 + 35,520: the END sector grew from 74x30x74 to 90x30x74 to hold the 4 m stub; measured on the default 6 mazes, maze 2027699297, 12 rooms; an END adds at most those 35,520 to any live set, so the old 60-maze worst cannot exceed it); S1: 830,000 -> 946,000 (about 2% over the new 60-maze worst) because END is always east, which changes the mazes; the live set is still capped at CAP rooms. Measured worst: 926,496 over the SWEEP=500 60 mazes (12 rooms = CAP, 1.85 MB at f16, maze 2027699297) and over the default 6 mazes. Before S1: 709,296 over the default 6 mazes (10 rooms), 815,136 over the 60 mazes (12 rooms, 1.63 MB at f16)
  await t(`stream: SECOND LEVEL live budget, ${ONL.length} ON mazes: the worst live set with the walker in the stair hall / on the top landing stays <= ${LIVE_MAX} density samples`, () => {
    let wsm = 0, wl = 0, wtop = 0, at = '';
    for (const m of ONL) {
      const st = m.rooms.find((o) => o.arch == 'stair'), [sx, sz] = mid(m, st.id), sam = (id) => roomSector(m, id).dims.reduce((p, q) => p * q, 1), s = mk();
      for (const [y, top] of [[0, 0], [3.8, 0], [8, 1]]) for (let dx = -6; dx <= 6; dx += 3) for (let dz = -6; dz <= 6; dz += 3) for (const yaw of [undefined, 0, 0.785, 1.571, 2.356, 3.1416, 3.927, 4.712, 5.498]) {
        const x = sx + dx, z = sz + dz; if (roomAt(m, x, z, y) != st.id) continue;
        const u = update(s, m, x, z, new Set(s.live), CAP, yaw, y), n = u.live.reduce((a, id) => a + sam(id), 0);
        assert.ok(u.cur == st.id && u.live.length <= CAP, `maze ${m.seed} stair live ${u.live.length}`);
        if (n > wsm) { wsm = n; at = `maze ${m.seed} y ${y} yaw ${yaw}`; } wl = Math.max(wl, u.live.length); if (top) wtop = Math.max(wtop, n);
      }
    }
    console.log(`  live budget with the walker in the stair hall: worst ${wsm} density samples = ${(wsm * 2 / 1e6).toFixed(2)} MB at f16 (${(wsm * 4 / 1e6).toFixed(2)} MB at f32), ${wl} rooms (${at}); on the top landing ${wtop}`);
    assert.ok(wsm > 0 && wsm <= LIVE_MAX && wtop > 0, `live budget ${wsm}`);
  });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('stream.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 70)); } catch (x) { f++; console.log('FAIL', n.slice(0, 70), x.stack.split("\n").slice(0,3).join(" | ").slice(0, 500)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
