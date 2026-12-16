// NOTHING OUTSIDE THE ARENA WALL ON THE OPEN SIDE: the elliptical wall (ring metric er = hypot(x - 108, z * E), E = 45/35, outer face er 45) drops straight into darkness. The open-air carve of src/arena.js is a BOX (local x 65 .. 157.5) and the wall an ellipse: the rock under the box's floor level FA stood on as a square slab outside the wall (the "square floor"). The west (x < 65: the rock face behind the wall, the tunnel, the ramp) is untouched.
// The field is the real one: roomSector(m, aId(m)) (arena.js A list moved by D, as the page builds it), evalDensityCPU with the hall's noise frame D, in the set piece's frame (world = hall-local + D). solid = density > 0.
// (a) outside is empty: on a grid over the sector box (inset 0.3 m, 1 m steps) every point on the open side (x > 65.5) with er >= 45.5 is air, from the sector bottom to the sector top (above the wall top), seeds 1 and 2.
// (b) unchanged: the SIGN of every sampled point with er <= 44.8 or x < 65 (the whole west, every y and z of the sector), and the VALUE of every such point that is a point of the arena at y >= FA (er <= 44.8, x >= 65) or of the west at y >= 7, equal the field of commit 0aac8b8. Pins: digests of the A list WITHOUT its first two records (the carve box and the disc, i.e. 0aac8b8's field; the same emulation reproduced the digests taken at the real 0aac8b8 in round 1), see PIN. Where the west's value differs (y < 6.8, 1,050 of 4,860 points per seed) the point is within 3 m of the rock face at x 65 that now continues below the floor level: a nearer face, another distance; its sign is the same.
// (c) the west is closed: for x < 64.5 (every z) air exists only in the tunnel (cross-section and the ramp's height band) or in an arcade bay (er and y band): a carve reaching x 62 .. 64.5 fails it.
// (d) the rock under the floor ends at the wall's outer face (er 45 +- 0.06) all round; the walker flood itself is arenaclosed.test.mjs / arena-walk.test.mjs.
// The constants (CX, E, OUT, OPEN_W, ZS ...) are copied from src/arena.js by hand: they are locals of area(), exporting them would cost release bytes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gen } from '../src/gen.js';
import { hallD, roomSector, aId } from '../src/rooms.js';
import { gate } from '../src/stream.js';
import { SECTOR, FA, FU } from '../src/arena.js';
import { evalDensityCPU } from '../src/field.js';

const CX = 108, E = 45 / 35, OUT = 45, OPEN_W = 65, ZS = -6.3; // wall centre x, ring squash, wall outer face, the open-air box's west edge (arena.js: `B([111.25, ...], [46.25, ...])` = x 65 .. 157.5), the tunnel's z
const BAY = 44.1 + 1.5 * E + 0.5, BAYY = [FA + 7.6 - 0.6, FA + 8.2 + 1.6 + 1.5 + 0.5]; // the arcade's blind bays (arena.js: round-headed shaft of radius <= 1.5 at ring radius 44.1, y FA + 7.9 +- 0.3 up to +1.6, dome +1.5 on top) cut into the rock behind the wall: the only air besides the tunnel west of the open-air box
const RAMP = (i) => FU + 1.35 + 0.1792 * (i + 1); // the ramp's step i: centre height (arena.js: 24 boxes x 55.75 + 0.5 i, half height 1.35, half width 1.3 at z = ZS)
const tunnel = (x, y, z) => { const i = (x - 55.75) / 0.5; return Math.abs(z - ZS) <= 1.3 + 0.15 && [Math.floor(i) - 1, Math.ceil(i) + 1].some((k) => Math.abs(y - RAMP(k)) <= 1.35 + 0.15); }; // inside the tunnel's cross-section (|z - ZS| <= 1.3) and the ramp's height band at x (+- one step, 0.15 m for the blend)
const [LO, HI] = SECTOR.A.box, IN = 0.3, STEP = 1, OFS = 0.37; // the sector box and the sampling grid (offset so that no sample sits on a .25 / .5 m lattice face)
const er = (x, z) => Math.hypot(x - CX, z * E);
const PIN = { // sha256 (first 16 hex) of the sampled field of commit 0aac8b8, per seed: the A list minus its first two records (the carve box under the open air and the ellipse disc), see (b)
  1: { sign: 'bfc610ee0ce42a78', value: '4cc7a15fbcd38d61' }, // 102,560 sign points, 81,805 value points per seed
  2: { sign: 'bfc610ee0ce42a78', value: 'bfefd206a40d4223' },
};
// the arena sector of a maze, in the world frame, and its density at a hall-local point; drop = the number of leading records to leave out (2 = the field of 0aac8b8, for the pins)
const field = (seed, drop = 0) => {
  const g0 = [gate.hall, gate.u, gate.a]; // the flags are module-global and check.mjs runs every suite in one process: put them back
  gate.hall = 1; gate.u = 1; gate.a = 1;
  let m, D, s;
  try { m = gen(seed); D = hallD(m); s = roomSector(m, aId(m)); } finally { [gate.hall, gate.u, gate.a] = g0; }
  const P = s.prims.subarray(drop * 12), n = s.n - drop;
  return { D, at: (x, y, z) => evalDensityCPU(P, n, x + D[0], y + D[1], z + D[2], false, D) };
};
const grid = (f) => { // f(x, y, z) over the sector box inset by IN; returns nothing
  for (let x = LO[0] + IN + OFS * STEP; x < HI[0] - IN; x += STEP) for (let z = LO[2] + IN + OFS * STEP; z < HI[2] - IN; z += STEP) for (let y = LO[1] + IN + OFS * STEP; y < HI[1] - IN; y += STEP) f(x, y, z);
};
export const digests = (seed, drop = 0) => {
  const { at } = field(seed, drop), sg = createHash('sha256'), va = createHash('sha256'), v = new Float32Array(1);
  let ns = 0, nv = 0;
  grid((x, y, z) => {
    const west = x < OPEN_W, inside = er(x, z) <= OUT - 0.2;
    if (!west && !inside) return;
    const d = at(x, y, z); sg.update(d > 0 ? '1' : '0'); ns++;
    if (west ? y >= 7 : y >= FA) { v[0] = d; va.update(new Uint8Array(v.buffer)); nv++; }
  });
  return { sign: sg.digest('hex').slice(0, 16), value: va.digest('hex').slice(0, 16), ns, nv };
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
  await t('arenaout: (b) unchanged: sign (er <= 44.8 or x < 65) and values (arena y >= FA, west y >= 7) equal the pinned digests of commit 0aac8b8, seeds 1 and 2', () => {
    for (const seed of [1, 2]) { const d = digests(seed); assert.ok(d.ns > 100000 && d.nv > 80000, `seed ${seed}: ${d.ns} / ${d.nv} samples`); assert.deepEqual({ sign: d.sign, value: d.value }, PIN[seed], `seed ${seed}`); }
  });
  await t('arenaout: (c) the west is closed: for x < 64.5 air exists only in the tunnel (its cross-section |z - ZS| <= 1.3 and the ramp\'s height band at x) or in an arcade bay (er <= BAY, y within the bays\' band)', () => {
    for (const seed of [1, 2]) {
      const { at } = field(seed); let n = 0, bad = null;
      for (let x = LO[0] + IN; x < OPEN_W - 0.5; x += 0.5) for (let z = LO[2] + IN; z < HI[2] - IN; z += 0.5) for (let y = LO[1] + IN; y < HI[1] - IN; y += 0.5) { n++; if (!bad && at(x, y, z) < 0 && !tunnel(x, y, z) && !(er(x, z) <= BAY && y >= BAYY[0] && y <= BAYY[1])) bad = [x, y, z]; }
      assert.ok(n > 20000);
      assert.equal(bad, null, `seed ${seed}: air outside the tunnel and the bays at ${bad}`);
    }
  });
  await t('arenaout: (d) the rock face under the floor is the wall\'s outer face carried down: on rays out of the centre at y 3, 4, 5 the rock ends at er 45 +- 0.06, every 5 degrees (open side, x > 65.5)', () => {
    for (const seed of [1, 2]) {
      const { at } = field(seed); let n = 0;
      for (const y of [3, 4, 5]) for (let a = 0; a < 360; a += 5) {
        const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180) / E; let r = 40, last = null;
        for (; r < 50; r += 0.02) { const x = CX + r * c, z = r * s; if (x < OPEN_W + 0.5 || x > HI[0] - 0.3 || Math.abs(z) > HI[2] - 0.3) { last = null; break; } if (at(x, y, z) < 0) { last = r; break; } }
        if (last == null) continue; n++;
        assert.ok(Math.abs(last - OUT) <= 0.06, `seed ${seed} y ${y} angle ${a}: the rock ends at er ${last.toFixed(2)}`);
      }
      assert.ok(n > 120, `seed ${seed}: ${n} rays`);
    }
  });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('arenaout.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 90)); } catch (x) { f++; console.log('FAIL', n.slice(0, 90), x.message.slice(0, 500)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
