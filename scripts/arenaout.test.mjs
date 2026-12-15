// NOTHING OUTSIDE THE ARENA WALL: the elliptical wall (ring metric er = hypot(x - 108, z * E), E = 45/35, outer face er 45) drops straight into darkness. The open-air carve of src/arena.js is a BOX (local x 65 .. 157.5) and the wall an ellipse: the rock under the box's floor level FA stood on as a square slab outside the wall (the "square floor").
// The field is the real one: roomSector(m, aId(m)) (arena.js A list moved by D, as the page builds it), evalDensityCPU with the hall's noise frame D, in the set piece's frame (world = hall-local + D). solid = density > 0.
// (a) outside is empty, all the way round: on a grid over the sector box (inset 0.3 m, 1 m steps, from x 62.7: A's own samples start at 62.37) every point with er >= 45.5 is air, from the sector bottom to the sector top (above the wall top), seeds 1 and 2; the only rock kept outside the wall is the block around the tunnel (|z| < Z0 + 0.3 west of x 65.5).
// (b) inside unchanged: the field of er <= 44.8 and of the kept block (x < 64.5, |z| < Z0) is the field of commit 0aac8b8 (digests pinned, see PIN): the SIGN of every such point, the VALUE of every inside point (er <= 44.8, x >= 64.5) from the floor level FA up. Below the floor the value is a distance to the nearest face, and the rock face outside the wall now runs down to the sector bottom: nearer faces, other values by design; the sign may not change.
// (c) the kept block is closed: in it (x < 64.5, |z| < Z0) air exists only in the tunnel (cross-section and the ramp's height band) or in an arcade bay (er and y band); a carve reaching into the block fails it.
// (d) the rock under the floor ends at the wall's outer face (er 45 +- 0.06) all round; the walker flood itself is arenaclosed.test.mjs / arena-walk.test.mjs.
// The constants above (CX, E, OUT, OPEN_W, ZS ...) are copied from src/arena.js by hand: they are locals of area(), exporting them would cost release bytes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gen } from '../src/gen.js';
import { hallD, roomSector, aId } from '../src/rooms.js';
import { gate } from '../src/stream.js';
import { SECTOR, FA, FU } from '../src/arena.js';
import { evalDensityCPU } from '../src/field.js';

const CX = 108, E = 45 / 35, OUT = 45, OPEN_W = 65, ZS = -6.3, CORR = 1.6; // wall centre x, ring squash, wall outer face, the open-air box's west edge (arena.js: `B([111.25, ...], [46.25, ...])` = x 65 .. 157.5), the tunnel's z, its allowed half width
const Z0 = Math.max(Math.abs(SECTOR.U.box[0][2]), Math.abs(SECTOR.U.box[1][2])) + 0.85; // |z| of U's grid (12.13) plus the seam test's 0.6 m near-surface band and a margin: the block of rock around the tunnel, |z| < Z0 + 0.3, is the only rock kept outside the wall (A's air there would meet U's rock at the U / A seam); the ellipse reaches x 65 at |z| = sqrt(OUT^2 - (CX - OPEN_W)^2) / E = 10.3 < Z0, so for |z| beyond Z0 everything west of x 65 is outside the wall
const BAY = 44.1 + 1.5 * E + 0.5, BAYY = [FA + 7.6 - 0.6, FA + 8.2 + 1.6 + 1.5 + 0.5]; // the arcade's blind bays (arena.js: round-headed shaft of radius <= 1.5 at ring radius 44.1, y FA + 7.9 +- 0.3 up to +1.6, dome +1.5 on top) cut into the rock behind the wall: the only air besides the tunnel west of the open-air box
const RAMP = (i) => FU + 1.35 + 0.1792 * (i + 1); // the ramp's step i: centre height (arena.js: 24 boxes x 55.75 + 0.5 i, half height 1.35, half width 1.3 at z = ZS)
const tunnel = (x, y, z) => { const i = (x - 55.75) / 0.5; return Math.abs(z - ZS) <= 1.3 + 0.15 && [Math.floor(i) - 1, Math.ceil(i) + 1].some((k) => Math.abs(y - RAMP(k)) <= 1.35 + 0.15); }; // inside the tunnel's cross-section (|z - ZS| <= 1.3) and the ramp's height band at x (+- one step, 0.15 m for the blend)
const [LO, HI] =SECTOR.A.box, IN = 0.3, STEP = 1, OFS = 0.37; // the sector box and the sampling grid (offset so that no sample sits on a .25 / .5 m lattice face)
const er = (x, z) => Math.hypot(x - CX, z * E);
const PIN = { // sha256 (first 16 hex) of the sampled field of commit 0aac8b8 (before the square slab was removed), per seed
  1: { sign: 'd7cf190ed9c05d57', value: 'cfe39869800a686d' }, // value pins computed at 0aac8b8 itself; the sign set was narrowed to the kept block (the wings changed the rest by design) and its pin checked against 0aac8b8's field (0 sign differences, 0 value differences over 99,060 points per seed)
  2: { sign: 'd7cf190ed9c05d57', value: '4764ad9b8d44bec1' },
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
const SHELL = (x, z) => x < OPEN_W - 0.5 && Math.abs(z) < Z0; // the kept block around the tunnel, west of the open-air box
// digests of the inside: sign of every point with er <= 44.8 or in the kept block, values of the inside ones (er <= 44.8, x >= 64.5) at y >= FA
export const digests = (seed) => {
  const { at } = field(seed), sg = createHash('sha256'), va = createHash('sha256'), v = new Float32Array(1);
  grid((x, y, z) => {
    const inside = er(x, z) <= OUT - 0.2;
    if (!inside && !SHELL(x, z)) return;
    const d = at(x, y, z); sg.update(d > 0 ? '1' : '0');
    if (inside && x >= OPEN_W - 0.5 && y >= FA) { v[0] = d; va.update(new Uint8Array(v.buffer)); }
  });
  return { sign: sg.digest('hex').slice(0, 16), value: va.digest('hex').slice(0, 16) };
};
const run = async (t) => {
  await t('arenaout: (a) nothing is solid outside the wall, all the way round (er >= 45.5 over the whole sector from x 62.7, the sector bottom up to its top; the block around the tunnel, |z| < Z0 + 0.3 west of x 65.5, excepted), seeds 1 and 2', () => {
    assert.ok(Math.abs(ZS) + 1.3 + CORR < Z0, 'the tunnel lies inside the kept block');
    for (const seed of [1, 2]) {
      const { at } = field(seed); let n = 0, bad = null;
      grid((x, y, z) => { if (x > LO[0] + 0.8 && er(x, z) >= OUT + 0.5 && (x > OPEN_W + 0.5 || Math.abs(z) > Z0 + 0.3)) { n++; if (!bad && at(x, y, z) > 0) bad = [x, y, z].map((q) => +q.toFixed(2)); } });
      assert.ok(n > 20000, `seed ${seed}: ${n} samples`);
      assert.equal(bad, null, `seed ${seed}: solid outside the wall at ${bad} (er ${bad && er(bad[0], bad[2]).toFixed(2)})`);
    }
  });
  await t('arenaout: (b) inside unchanged: sign (er <= 44.8 and the west shell) and values (er <= 44.8, from the floor level up) equal the pinned digests of commit 0aac8b8, seeds 1 and 2', () => {
    for (const seed of [1, 2]) assert.deepEqual(digests(seed), PIN[seed], `seed ${seed}`);
  });
  await t('arenaout: (c) west block closed: in the kept block (x < 64.5, |z| < Z0) air exists only in the tunnel (its cross-section |z - ZS| <= 1.3 and the ramp\'s height band at x) or in an arcade bay (er <= BAY, y within the bays\' band)', () => {
    for (const seed of [1, 2]) {
      const { at } = field(seed); let n = 0, bad = null;
      for (let x = LO[0] + IN; x < OPEN_W - 0.5; x += 0.5) for (let z = -Z0; z < Z0; z += 0.5) for (let y = LO[1] + IN; y < HI[1] - IN; y += 0.5) { n++; if (!bad && at(x, y, z) < 0 && !tunnel(x, y, z) && !(er(x, z) <= BAY && y >= BAYY[0] && y <= BAYY[1])) bad = [x, y, z]; }
      assert.ok(n > 5000);
      assert.equal(bad, null, `seed ${seed}: air outside the tunnel and the bays at ${bad}`);
    }
  });
  await t('arenaout: (d) the rock face under the floor is the wall\'s outer face carried down: on rays out of the centre at y 3, 4, 5 the rock ends at er 45 +- 0.06, every 5 degrees (x >= 62.7)', () => {
    for (const seed of [1, 2]) {
      const { at } = field(seed); let n = 0;
      for (const y of [3, 4, 5]) for (let a = 0; a < 360; a += 5) {
        const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180) / E; let r = 40, last = null;
        for (; r < 50; r += 0.02) { const x = CX + r * c, z = r * s; if (x < LO[0] + 0.8 || x > HI[0] - 0.3 || Math.abs(z) > HI[2] - 0.3 || (Math.abs(z) < Z0 + 0.3 && x < OPEN_W + 0.5)) { last = null; break; } if (at(x, y, z) < 0) { last = r; break; } }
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
