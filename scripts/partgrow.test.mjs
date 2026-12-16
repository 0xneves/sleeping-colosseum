// The undercroft's and the arena's growth (flora.js growHall with the part's decor.js PK row): v1's plants and rubble of sectors U and A in the hall-local frame, the same in every maze. Pins the result (counts and a position hash per part) for two mazes with different END floor heights; scripts/partv1.mjs compares it with v1's own modules (manual). Node only.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gen, GRID } from '../src/gen.js';
import { roomSector, hallD, uId, aId } from '../src/rooms.js';
import { evalGridCPU } from '../src/field.js';
import { gridDensN, decorGeo, PK } from '../src/decor.js';
import { growHall, plantGeo } from '../src/flora.js';
import { bakeOpenG, gate } from '../src/stream.js';
import { OPEN_STEP } from '../src/quality.js';

const drain = (g) => { let x; while (!(x = g.next()).done); return x.value; }, DG = decorGeo(), PGV = plantGeo().v;
const PIN = [['a2f2a590d9521180d0ce6e7e55b4820cba6e036a', [36, 290, 85, 0, 0, 0]], ['3225a0daa97cd3b9a3bccedf991e67f5f71eb7f6',[64, 870, 255, 9, 0, 0]]]; // part 2 re-dealt: the rock shelf outside the wall (96 rows) is gone and the sequential stream deals the rest again (654 inside rows moved, 450 kept; flowers 11 -> 9, rows 1200 -> 1198; was a7b09d92f1d405388a12a749142d449cbc4409bc, 64 / 870 / 255 / 11); part 1 (undercroft), part 2 (arena): [sha1 of the hall-local rows rounded to 1 cm, counts: rubble | grass, ferns, flowers, vines, fungi]

export default async (t) => {
  const grow = (seed, part) => {
    const was = { ...gate }; Object.assign(gate, { hall: 1, u: 1, a: 1 }); try { return grow0(seed, part); } finally { Object.assign(gate, was); } // the gates are shared state: leave them as found
  }, grow0 = (seed, part) => {
    const m = gen(seed, GRID, GRID, 1), sc = roomSector(m, part == 1 ? uId(m) : aId(m)), D = hallD(m), os = sc.os ?? OPEN_STEP, { prims, n, dims, origin, vox } = sc, dens = gridDensN(evalGridCPU(prims, n, dims, origin, vox, D), dims, origin, vox);
    const op = drain(bakeOpenG(dens, origin, dims.map((d) => d * vox), os, origin[1] + dims[1] * vox, 1)), g = drain(growHall(D, dens, op, { ...sc, os }, DG, PGV, 1)), h = createHash('sha1'), cnt = [g.dec.draws.reduce((a, d) => a + d[2], 0), ...g.fl.draws.map((d) => d[2])];
    const rows = [];
    [[g.dec.inst, g.dec.draws, 0], [g.fl.inst, g.fl.draws, 1]].forEach(([inst, draws], q) => draws.forEach(([, , c, i0], k) => { for (let i = i0; i < i0 + c; i++) rows.push([q * 8 + k, ...[0, 1, 2].map((a) => inst[i * 12 + a] - D[a])]); }));
    rows.forEach((r) => h.update(r[0] + ':' + r.slice(1).map((v) => Math.round(v * 100)).join(',') + ';'));
    return { D, cnt, rows, sha: h.digest('hex') };
  };
  await t('partgrow: the undercroft\'s and the arena\'s growth is the same in two mazes (END floor 0 and .25) in hall-local coordinates and equals the pinned counts and hash', () => {
    for (const part of [1, 2]) {
      const [a, b] = [1, 5].map((s) => grow(s, part)), [sha, cnt] = PIN[part - 1];
      assert.notEqual(a.D[1], b.D[1], 'the other maze has the other END floor height');
      assert.deepEqual(b.cnt, a.cnt, 'part ' + part + ': counts differ between the mazes'); a.rows.forEach((r, i) => r.forEach((v, j) => assert.ok(Math.abs(v - b.rows[i][j]) <= 1e-3, `part ${part}: row ${i} col ${j}: ${v} vs ${b.rows[i][j]}`))); // f32 noise only (the hash rounds at 1 cm: it is pinned for the first maze)
      assert.deepEqual(a.cnt, cnt, 'part ' + part + ': pinned counts, now ' + a.cnt); assert.equal(a.sha, sha, 'part ' + part + ': pinned hash, now ' + a.sha);
    }
  });
  await t('partgrow: the PK rows are v1\'s sector rows (share, scale, flora seed, wild arena, no fungi / vines in the parts)', () => {
    assert.deepEqual([1, 2].map((i) => [PK[i].s, PK[i].z, PK[i].e, !!PK[i].w, PK[i].H]), [[0.1, 0.55, 14, false, 0], [0.3, 0.42, 13, true, 0]]);
    const g = grow(1, 2); assert.equal(g.cnt[4], 0, 'no vines'); assert.equal(g.cnt[5], 0, 'no fungi');
    assert.ok(g.cnt[0] > 20 && g.cnt[1] > 400, 'a planted bowl: ' + g.cnt);
  });
};
