// NOTHING OUTSIDE THE ARENA WALL: the elliptical wall (ring metric er = hypot(x - 108, z * E), E = 45/35, outer face er 45) drops straight into darkness. The open-air carve of src/arena.js is a BOX (local x 65 .. 157.5) and the wall an ellipse: the rock under the box's floor level FA stood on as a square slab outside the wall (the "square floor").
// The field is the real one: roomSector(m, aId(m)) (arena.js A list moved by D, as the page builds it), evalDensityCPU with the hall's noise frame D, in the set piece's frame (world = hall-local + D). solid = density > 0.
// (a) outside is empty: on a grid over the sector box (inset 0.3 m, 1 m steps) every point on the open side (x > the open-air box's west edge + 0.5) with er >= 45.5 is air, from the sector bottom to the sector top (above the wall top), seeds 1 and 2.
// (b) inside unchanged: the field of er <= 44.8 and of the west shell (x < 64.5, left of the open-air box) is the field of commit 0aac8b8 (digests pinned before the edit, see PIN): the SIGN of every such point, the VALUE of every inside point (er <= 44.8) from the floor level FA up. Below the floor and in the west shell the value is a distance to the nearest face, and the rock face outside the wall (er 45, and the open-air box's west plane x 65) now runs down to the sector bottom: nearer faces, other values by design; the sign may not change.
// (c) west shell closed: west of the open-air box (x < 64.5) the only air is the entry tunnel's corridor (z = -6.3 +- 1.6, the same corridor scripts/arenaclosed.test.mjs allows) and the arcade's blind bays at the wall (er <= BAY); the walker flood itself is arenaclosed.test.mjs / arena-walk.test.mjs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gen } from '../src/gen.js';
import { hallD, roomSector, aId } from '../src/rooms.js';
import { gate } from '../src/stream.js';
import { SECTOR, FA } from '../src/arena.js';
import { evalDensityCPU } from '../src/field.js';

const CX = 108, E = 45 / 35, OUT = 45, OPEN_W = 65, ZS = -6.3, CORR = 1.6; // wall centre x, ring squash, wall outer face, the open-air box's west edge (arena.js: `B([111.25, ...], [46.25, ...])` = x 65 .. 157.5), the tunnel's z, its allowed half width
const BAY = 44.1 + 1.5 * E + 0.5; // the arcade's blind bays (arena.js: shaft radius <= 1.5 at ring radius 44.1, round-headed) cut into the rock behind the wall: the only other air west of the open-air box
const [LO, HI] =SECTOR.A.box, IN = 0.3, STEP = 1, OFS = 0.37; // the sector box and the sampling grid (offset so that no sample sits on a .25 / .5 m lattice face)
const er = (x, z) => Math.hypot(x - CX, z * E);
const PIN = { // sha256 (first 16 hex) of the sampled field of commit 0aac8b8 (before the square slab was removed), per seed
  1: { sign: '569f2566e7d92f0d', value: 'cfe39869800a686d' },
  2: { sign: '569f2566e7d92f0d', value: '4764ad9b8d44bec1' },
};
// the arena sector of a maze, in the world frame, and its density at a hall-local point
const field = (seed) => {
  gate.hall = 1; gate.u = 1; gate.a = 1;
  const m = gen(seed), D = hallD(m), s = roomSector(m, aId(m));
  return { D, at: (x, y, z) => evalDensityCPU(s.prims, s.n, x + D[0], y + D[1], z + D[2], false, D) };
};
const grid = (f) => { // f(x, y, z) over the sector box inset by IN; returns nothing
  for (let x = LO[0] + IN + OFS * STEP; x < HI[0] - IN; x += STEP) for (let z = LO[2] + IN + OFS * STEP; z < HI[2] - IN; z += STEP) for (let y = LO[1] + IN + OFS * STEP; y < HI[1] - IN; y += STEP) f(x, y, z);
};
// digests of the inside: sign of every point with er <= 44.8 or in the west shell (x < 64.5), values of the inside ones at y >= FA
export const digests = (seed) => {
  const { at } = field(seed), sg = createHash('sha256'), va = createHash('sha256'), v = new Float32Array(1);
  grid((x, y, z) => {
    const west = x < OPEN_W - 0.5;
    if (!west && er(x, z) > OUT - 0.2) return;
    const d = at(x, y, z); sg.update(d > 0 ? '1' : '0');
    if (!west && y >= FA) { v[0] = d; va.update(new Uint8Array(v.buffer)); }
  });
  return { sign: sg.digest('hex').slice(0, 16), value: va.digest('hex').slice(0, 16) };
};
const run = async (t) => {
  await t('arenaout: (a) nothing is solid outside the wall on the open side (er >= 45.5, x > 65.5, the sector bottom up to its top), seeds 1 and 2', () => {
    for (const seed of [1, 2]) {
      const { at } = field(seed); let n = 0, bad = null;
      grid((x, y, z) => { if (x > OPEN_W + 0.5 && er(x, z) >= OUT + 0.5) { n++; if (!bad && at(x, y, z) > 0) bad = [x, y, z].map((q) => +q.toFixed(2)); } });
      assert.ok(n > 20000, `seed ${seed}: ${n} samples`);
      assert.equal(bad, null, `seed ${seed}: solid outside the wall at ${bad} (er ${bad && er(bad[0], bad[2]).toFixed(2)})`);
    }
  });
  await t('arenaout: (b) inside unchanged: sign (er <= 44.8 and the west shell) and values (er <= 44.8, from the floor level up) equal the pinned digests of commit 0aac8b8, seeds 1 and 2', () => {
    for (const seed of [1, 2]) assert.deepEqual(digests(seed), PIN[seed], `seed ${seed}`);
  });
  await t('arenaout: (c) west shell closed: west of the open-air box the only air is the entry tunnel corridor', () => {
    for (const seed of [1, 2]) {
      const { at } = field(seed); let n = 0, bad = null;
      for (let x = LO[0] + IN; x < OPEN_W - 0.5; x += 0.5) for (let z = LO[2] + IN; z < HI[2] - IN; z += 0.5) for (let y = LO[1] + IN; y < HI[1] - IN; y += 0.5) { n++; if (!bad && at(x, y, z) < 0 && Math.abs(z - ZS) > CORR && er(x, z) > BAY) bad = [x, y, z]; }
      assert.ok(n > 10000);
      assert.equal(bad, null, `seed ${seed}: air outside the corridor at ${bad}`);
    }
  });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('arenaout.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 90)); } catch (x) { f++; console.log('FAIL', n.slice(0, 90), x.message.slice(0, 500)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
