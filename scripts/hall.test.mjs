// Walking must not change what is drawn, and every walkable part of the hall must be reachable (operator walk-test: "only the central corridor", "damaged the pillar and the floor").
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { testHall } from '../src/layout.js';
import { evalGridCPU } from '../src/field.js';
import { surfaceNets } from '../src/mesh.js';
import { makeDecor, gridDens } from '../src/decor.js';
import { VOX, S1_DIMS, S1_ORIGIN, SECTORS } from '../src/quality.js';
import * as SDF from '../src/sdf.js';
import { P, step, respawn } from '../src/player.js';
const NAVE = [-19, 0.05, 0.5]; // the hall's own start (the old spawn): the game now spawns at the west end of the entry corridor, see map.test.mjs
const nave = () => { respawn(); [P[0], P[1], P[2]] = NAVE; };

const hex = (a) => createHash('sha256').update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).digest('hex').slice(0, 16);
// GOLDEN: produced by running develop@eef518c's own src (git worktree outside the checkout) on testHall(1): layout records, CPU density grid (evalGridCPU), surface-nets mesh, rubble geometry and instances (makeDecor over gridDens). sha256, first 16 hex.
// M1a: prims / D / vbuf / idx changed ONLY by opening the dead-end doorway stub west (two carve records, east face unchanged); geo / inst / draws (the rubble) are the original hashes. map.test.mjs proves the field is bit-identical for x >= -25.8.
const GOLDEN = { prims: 'c81b1e93810eb6d7', D: '2b41e8d00b2376e6', vbuf: '7d225c8c381ec986', idx: '126365f03d442e3d', geo: '79780de507eec77e', inst: 'a357b587449351d4', draws: '[[72,0,78,0],[72,72,76,78],[72,144,85,154],[72,216,68,239],[72,288,63,307]]' };
const H = [0.3, 0.9, 1.5];
const clear = () => Math.min(...H.map((h) => SDF.sdf(P[0], P[1] + h, P[2]) - 0.3));
// the walker's input for one 60 Hz frame toward (tx,tz); returns the distance left
const toward = (tx, tz, sprint = 0) => { const yaw = Math.atan2(tz - P[2], tx - P[0]); step(1, 0, yaw, 0, sprint, 1 / 60); return Math.hypot(tx - P[0], tz - P[2]); };
const goto = (tx, tz, secs = 30) => { for (let i = 0; i < secs * 60; i++) if (toward(tx, tz) < 0.3) return true; return false; };

export default async (t) => {
  const hall = testHall(1), D = globalThis.__field || evalGridCPU(hall.prims, hall.count, S1_DIMS, S1_ORIGIN, VOX);
  const dec = makeDecor(hall.prims, hall.count, gridDens(D, S1_DIMS, S1_ORIGIN, VOX));
  // the field the game walks on, assembled the way main.js does (collision data must be a separate copy)
  const collide = () => SDF.collide(SECTORS[0], D, dec);
  await t('hall: render inputs (layout records, density grid, mesh, rubble) are bit-identical to develop@eef518c', () => {
    const m = surfaceNets(D, S1_DIMS, S1_ORIGIN, VOX), got = { prims: hex(hall.prims), D: hex(D), vbuf: hex(new Uint8Array(m.vbuf)), idx: hex(m.idx), geo: hex(dec.geo), inst: hex(dec.inst), draws: JSON.stringify(dec.draws) };
    assert.deepEqual(got, GOLDEN);
  });
  await t('hall: building the collision field and walking never touch the array the renderer uses', () => {
    const before = hex(D), c = collide();
    assert.notEqual(c.buffer, D.buffer, 'collision data is its own buffer');
    assert.equal(hex(D), before, 'unchanged after building collision');
    nave(); for (let i = 0; i < 600; i++) step(1, 0.2, i * 0.01, i % 97 == 0, i % 2, 1 / 60);
    assert.equal(hex(D), before, 'unchanged after 600 walker steps');
    assert.equal(hex(D), GOLDEN.D);
  });
  // Flood fill at capsule size over the real field: nodes (i,k,level) on a 0.25 m xz / 0.05 m y lattice; a node is standing room when all three capsule spheres are clear and the foot sphere rests on walkable floor (normal.y > 0.64, the walker's slope limit); moves go to the 8 neighbours with feet within 0.4 m (the walker's step-up). Returns the parent map and the cell set.
  const Q = 0.25, YS = 0.05, ok = (x, y, z, m = -0.02) => H.every((h) => SDF.sdf(x, y + h, z) - 0.3 > -0.02) && [0.7, 0.9, 1.5].every((h) => SDF.sdf(x, y + h, z) - 0.3 > m) && SDF.sdf(x, y + 0.3, z) < 0.3 + 0.1 && SDF.grad(x, y + 0.3, z)[1] > 0.64, key = (i, k, j) => (i + 2048) * 1048576 + (k + 2048) * 256 + j;
  const flood = (r0 = [Math.round(NAVE[0] / Q), Math.round(NAVE[2] / Q), Math.round(NAVE[1] / YS) + 2], m) => { // m: extra clearance margin (planning routes the walker can follow without grazing corners)
    const par = new Map(), q = [r0];
    par.set(key(...q[0]), null);
    for (let n = 0; n < q.length; n++) {
      const [i, k, j] = q[n];
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (a || b) for (let d = 0; d <= (m ? 3 : 16); d++) { // routing floods (m set) stay on the flat floor (climb <= 0.1 m a move): rubble is walked around, not over
        const dj = d & 1 ? (d + 1) >> 1 : -(d >> 1), y = (j + dj) * YS;
        if (ok((i + a) * Q, y, (k + b) * Q, m)) { const kk = key(i + a, k + b, j + dj); if (!par.has(kk)) { par.set(kk, [i, k, j]); q.push([i + a, k + b, j + dj]); } break; }
      }
    }
    return { par, q };
  };
  const nearest = (F, x, z) => F.q.filter(([i, k]) => Math.hypot(i * Q - x, k * Q - z) < 0.5)[0];
  const pathTo = (F, [i, k, j]) => { const p = []; for (let c = [i, k, j]; c; c = F.par.get(key(...c))) p.push([c[0] * Q, c[1] * Q]); return p.reverse(); };
  await t('hall: flood fill at capsule size from the nave start reaches nave, both aisles, dais, stairs and the doorway; area >= 700 m2', () => {
    collide(); const F = flood(), cells = new Set(F.q.map(([i, k]) => i * 4096 + k)), area = cells.size * Q * Q;
    // expected: nave 10.7 x 47 + two aisles 4.95 x 47 = 968 m2 gross, minus 14 plinths (2.8 + 2 x 0.3)^2 = 162 m2, minus ~66 m2 of 0.3 m wall margin = ~740 m2 (the 1.3 m arcade strips, dais and stairs only add): require >= 700
    assert.ok(area >= 700, 'reachable ' + area.toFixed(0) + ' m2');
    for (const [name, x, z] of [['nave west', -18, 0], ['nave east', 14, -3], ['left aisle west', -20, -9.1], ['left aisle east', 20, -9.1], ['right aisle west', -20, 9.1], ['right aisle east', 20, 9.1], ['stairs', 17.6, 0], ['dais', 24, 0], ['doorway', -25.5, 0]]) assert.ok(nearest(F, x, z), name + ' (' + x + ',' + z + ') unreachable');
    assert.ok(nearest(F, 24, 0)[2] * YS - 0.1 > 1.9, 'the dais platform is reached by the stairs');
  });
  await t('hall: walk from the nave start between the columns into each side aisle, along its full length and back to the nave', () => {
    collide();
    const route = (F, x, z) => pathTo(F, nearest(F, x, z)).filter((_, i) => i % 3 == 0);
    for (const s of [-1, 1]) {
      const A = [-19.5, s * 9.1], B = [19.5, s * 9.1], N = [-19, 0.5], FS = flood(undefined, 0.1), a = nearest(FS, ...A), FA = a && flood(a, 0.1), b = FA && nearest(FA, ...B), FB = b && flood(b, 0.1);
      assert.ok(a && b && FB && nearest(FB, ...N), `side ${s}: no clean route spawn -> aisle west end -> east end -> nave`);
      nave();
      // spawn -> west end of the aisle (through the columns), west end -> east end (its full length), east end -> back into the nave
      for (const [F, [x, z]] of [[FS, A], [FA, B], [FB, N]]) { for (const [wx, wz] of route(F, x, z)) assert.ok(goto(wx, wz, 12), `side ${s}: walker stuck at ${P[0].toFixed(2)},${P[2].toFixed(2)} going to ${wx.toFixed(2)},${wz.toFixed(2)} y ${P[1].toFixed(2)} gr ${P[6]} cl ${H.map((h) => (SDF.sdf(P[0], P[1] + h, P[2]) - 0.3).toFixed(2))}`); }
      assert.ok(Math.hypot(P[0] + 19, P[2] - 0.5) < 1.5 && clear() > -0.05, `side ${s}: back in the nave at ${P[0].toFixed(2)},${P[2].toFixed(2)}`);
    }
  });
};
