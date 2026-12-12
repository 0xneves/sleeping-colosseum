// Level-aware capture / bench views (door-l0, door-l1): pure Node, no Chrome. The existing names keep their rooms (pinned below) so earlier images stay comparable.
import assert from 'node:assert/strict';
import { gen, LH } from '../src/gen.js';
import { roomsOf, roomInfo } from '../src/rooms.js';
import { evalDensityCPU } from '../src/field.js';
import { views } from '../src/poses.js';
import { archViews, VIEW_NAMES, viewsArg, expectedViewShots } from '../tools/viewport.mjs';

const lvOf = (m, id) => m.rooms[id].lv | 0;
const cap = (seed) => { const m = gen(seed, 10, 10, 1), c = roomsOf(m), dn = (x, y, z) => evalDensityCPU(c.recs, c.n, x, y, z); return { m, V: { ...views(m, dn), ...archViews(m, dn) }, P: views(m) }; }; // V = the capture set (shots.mjs), P = the page's ?pose= set (src/main.js)
const SINGLE = 2; // no second level (also 44, 67); S1: was 5 (also 26, 31, 55, 75)

const run = async (t) => {
  await t('views: door-l0 / door-l1 on seeds 1, 7, 22: the rooms are level 0 / level 1, eye 1.6 above the room floor (-6.4 = 1.6 + LH on seeds 7, 22 level 1 rooms, 8 m BELOW, floor at LH; -6.15 on a .25 raised floor), inside the cell, capture and page agree on the room', () => {
    for (const s of [1, 7, 22]) {
      const { m, V, P } = cap(s);
      for (const [n, lv] of [['door-l0', 0], ['door-l1', 1]]) {
        for (const S of [V, P]) {
          const v = S[n]; assert.ok(v, `seed ${s} ${n} present`); assert.equal(v.name, n); assert.equal(lvOf(m, v.room), lv, `seed ${s} ${n} room ${v.room} level`);
          const F = roomInfo(m, v.room), [x0, z0, x1, z1] = F.cell; assert.ok(Math.abs(v.position[1] - (F.fy + 1.6)) < 1e-9, `seed ${s} ${n} eye y ${v.position[1]} vs floor ${F.fy}`);
          assert.ok(v.position[0] > x0 && v.position[0] < x1 && v.position[2] > z0 && v.position[2] < z1, `seed ${s} ${n} inside cell`);
          if (lv) assert.ok(v.position[1] >= LH + 1.6 - 1e-9 && v.position[1] <= LH + 1.6 + 0.25 + 1e-9);
        }
        assert.equal(V[n].room, P[n].room, `seed ${s} ${n} same room in capture and pose`);
      }
    }
    assert.equal(cap(7).V['door-l1'].position[1], 1.6 + LH); assert.equal(cap(1).P['door-l1'].room, 28); // S1: was 30
  });
  await t('views: a single-level seed (2) has door-l0 but no door-l1; VIEW_NAMES lists both and --views accepts them', () => {
    const { m, V, P } = cap(SINGLE); assert.ok(!m.rooms.some((r) => r.lv)); assert.ok(V['door-l0'] && !V['door-l1'] && !P['door-l1']);
    assert.ok(VIEW_NAMES.includes('door-l0') && VIEW_NAMES.includes('door-l1')); assert.deepEqual(viewsArg(['--views=door-l0,door-l1']), ['door-l0', 'door-l1']);
  });
  await t('views: the harness absent line for a hyphenated view name removes it from the expected files', () => {
    assert.deepEqual(expectedViewShots(['--seed=5,7', '--views=door-l0,door-l1'], 'seed 5: no door-l1 view (archetype absent)\n', []), ['seed5-door-l0', 'seed7-door-l0', 'seed7-door-l1']);
  });
  await t('views: the existing names keep their rooms (pinned: door, door1, door2, end, spawn, lit of the capture set)', () => {
    // re-pinned at S1 (END always on the east edge changed every maze): seed 1 door1 2 -> 13, door2 3 -> 8; seed 7 door1 30 -> 6, door2 2 -> 21, end 13 -> 18; seed 22 door1 35 -> 17, door2 2 -> 27, end 15 -> 13
    // re-pinned when the second level went DOWN (tools/viewport.mjs picks the doorways whose near / far lit patches both frame: the stair's patch moved to the host end of the hall, so the stair hall is now the door1 room and the old door1 became door2): seed 1 door1 13 -> 27 (the stair), door2 8 -> 13; seed 7 door1 6 -> 30 (the stair), door2 21 -> 6; seed 22 door1 17 -> 25 (the stair), door2 27 -> 17
    const want = { 1: { door: 1, door1: 27, door2: 13, end: 14, spawn: 0, lit: 1 }, 7: { door: 1, door1: 30, door2: 6, end: 18, spawn: 0, lit: 1 }, 22: { door: 1, door1: 25, door2: 17, end: 13, spawn: 0, lit: 1 } };
    for (const s of [1, 7, 22]) { const { m, V } = cap(s); for (const [n, id] of Object.entries(want[s])) assert.equal(V[n].room, id, `seed ${s} ${n}`); }
    assert.equal(lvOf(cap(1).m, 13), 0, 'seed 1 door2 is level 0'); assert.equal(lvOf(cap(7).m, 6), 0); assert.equal(lvOf(cap(22).m, 17), 0); // the stair itself is level 0 (in both)
    for (const [s, id] of [[1, 27], [7, 30], [22, 25]]) assert.equal(cap(s).m.rooms[id].arch, 'stair', `seed ${s} door1 is the stair hall`);
  });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('lvviews.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 90)); } catch (x) { f++; console.log('FAIL', n.slice(0, 90), x.message.slice(0, 400)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
