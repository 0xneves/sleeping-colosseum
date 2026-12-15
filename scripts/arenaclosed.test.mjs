// ARENA CLOSED: the arena must be closed to the walker. Collision only: src/sdf.js sdfCap + src/rooms.js capOf (wired at src/main.js beside the lid) keep the walker's capsule inside the bowl (ring metric er = hypot(x - 108, z * E) in the set piece's frame, world = hall-local + hallD(m)).
// Diagnosis (before the cap, seed 1): the wall's low wedges (flush with or below the top tier), the collapse gap and the arched bays are all walkable or one jump (apex 1.0 m) away from the top tier, and every one drops the walker onto the outer slab; a flood of the real walker found 1,446 states outside.
// The world is the one scripts/undercroft.test.mjs builds (hall window + U + A, the real grids, collision repaired as the page does); the flood is the real step() of src/player.js: 16 headings x {walk, run} x {no jump, jump}, each move 24 frames (45 with the jump) then settled; states keyed 0.4 m x 0.25 m.
// The flood expands only the band er 40 .. 43.2 (the top tiers and what touches the wall) from standable seeds on the tier tops every 10 degrees, run to exhaustion (the cap on and off compare the same closed set); every exit of the diagnosis starts there; the arena floor is checked by runs in 16 headings.
// Env (test-only, no release bytes): ARENACLOSED_SEEDS="1,2" mazes (default 1,2; END floor height and D differ, the wall's wedge heights too), ARENACLOSED_N = expansion bound per flood (default 30000; the floods must exhaust below it).
import assert from 'node:assert/strict';
import { gen, GRID } from '../src/gen.js';
import { hallD, capOf, respawnA } from '../src/rooms.js';
import { sdf, sdfCap } from '../src/sdf.js';
import { P, step, EYE } from '../src/player.js';
import { world, walk } from './undercroft.test.mjs';

const env = (k, d) => process.env[k] ?? d, SEEDS = env('ARENACLOSED_SEEDS', '1,2').split(',').map(Number), NEXP = +env('ARENACLOSED_N', 30000);
const SENT = 1e6, E = 45 / 35, R = 0.3, H = [0.3, 0.9, 1.5], FA = 5.8, XZ = 0.4;
const ER_MAX = 43.2 + 0.03; // the tier edge (arena.js: tiers r 25 .. 43.2, the outer wall 43.2 .. 45) + 3 cm for the key rounding: a walker is never farther out. Not derived from CAPR on purpose, so that pushing the cap out beyond the wall fails the test. (CAPR - R * E = 43.21 is where the cap actually stops a capsule centre.)
const er = (lx, lz) => Math.hypot(lx - 108, lz * E);
// the legal region of the cap: x >= 64 and not the vomitorium (|z + 6.3| < 1.6, x < 88); states elsewhere (ramp, U) are not the cap's business
const capped = (lx, lz) => lx >= 64 && !(Math.abs(lz + 6.3) < 1.6 && lx < 88);
const MV = []; for (let h = 0; h < 16; h++) for (const sp of [0, 1]) for (const j of [0, 1]) MV.push({ yaw: h * Math.PI / 8, sp, j });
const exec = (x, y, z, mv) => {
  P.fill(0); P[0] = x; P[1] = y; P[2] = z; P[6] = 1; P[11] = y + EYE;
  for (let i = 0; i < (mv.j ? 45 : 24); i++) { step(1, 0, mv.yaw, mv.j && i == 0 ? 1 : 0, mv.sp, 1 / 60); if (P[0] === SENT) return { resp: 1 }; }
  for (let k = 0; k < 150 && !P[6]; k++) { step(0, 0, 0, 0, 0, 1 / 60); if (P[0] === SENT) return { resp: 1 }; }
  return P[6] ? { x: P[0], y: P[1], z: P[2] } : null;
};
// seeds: the top tier every 10 degrees at ring radius 41.5, feet on the highest solid top below y 14 (local), settled with the real walker (the cap is whatever is switched on)
const seeds = (D) => {
  const o = [];
  for (let a = 0; a < 360; a += 10) {
    const x = 108 + 41.5 * Math.cos(a * Math.PI / 180), z = 41.5 * Math.sin(a * Math.PI / 180) / E; let y = null;
    for (let yy = 14; yy > 5.5; yy -= 0.05) if (sdf(x + D[0], yy + D[1], z + D[2]) < 0) { y = yy; break; }
    if (y == null) continue;
    P.fill(0); P[0] = x + D[0]; P[1] = y + D[1] + 0.05; P[2] = z + D[2]; for (let i = 0; i < 200 && !P[6]; i++) step(0, 0, 0, 0, 0, 1 / 60);
    if (P[6] && er(P[0] - D[0], P[2] - D[2]) < 43.2) o.push([P[0], P[1], P[2]]);
  }
  return o;
};
// the band flood: returns { states: Map key -> [x, y, z] (local), resp, n }
const flood = (D, sd, nexp) => {
  const S = new Map(), q = [], key = (x, y, z) => Math.round(x / XZ) * 1e5 + Math.round(z / XZ) * 100 + (Math.round(y * 4) % 100) + 50;
  const add = (x, y, z) => { const k = key(x, y, z); if (!S.has(k)) { S.set(k, [x - D[0], y - D[1], z - D[2]]); q.push([x, y, z]); } };
  sd.forEach((s) => add(...s));
  let hd = 0, resp = 0;
  while (hd < q.length && hd < nexp) {
    const [x, y, z] = q[hd++], e = er(x - D[0], z - D[2]);
    if (e < 41.5 || e >= 43.2 || !capped(x - D[0], z - D[2])) continue; // only the band is expanded
    for (const mv of MV) { const r = exec(x, y, z, mv); if (!r) continue; if (r.resp) { resp++; continue; } add(r.x, r.y, r.z); }
  }
  return { S, resp, n: hd };
};
const bowl = (S) => { const o = new Set(); for (const [k, [x, , z]] of S) if (er(x, z) < 43.2) o.add(k); return o; };
const f1 = (a) => a.map((v) => v.toFixed(1)).join(',');

export default async (t) => {
  const W = {};
  for (const seed of SEEDS) {
    const m = gen(seed, GRID, GRID, 1), D = hallD(m); let w, sd, on, off;
    await t(`arenaclosed: seed ${seed} (D ${D}): CLOSED, the flood from the top tiers finds no state beyond er ${ER_MAX.toFixed(2)} and none on the wall band, no respawn; the same flood without the cap (control) finds exits`, () => {
      w = world(m, 2); sd = seeds(D); assert.ok(sd.length >= 30, 'seeds on the top tier: ' + sd.length);
      const t0 = performance.now(); let outOff = 0, outOn = [];
      if (seed == SEEDS[0]) { sdfCap(0); off = flood(D, sd, NEXP); } // the control (cap off) once: the arena is the same for every maze (arena.js area(1)), only D differs
      const t1 = performance.now(); sdfCap(capOf(m)); sd = seeds(D); on = flood(D, sd, NEXP); const t2 = performance.now();
      if (off) for (const [, [x, y, z]] of off.S) if (capped(x, z) && er(x, z) > ER_MAX) outOff++;
      for (const [, [x, y, z]] of on.S) if (capped(x, z) && er(x, z) > ER_MAX) outOn.push(f1([x, y, z]) + ' er ' + er(x, z).toFixed(2));
      assert.equal(outOn.length, 0, `states beyond the cap with the cap on: ${outOn.slice(0, 5).join(' | ')}`);
      assert.ok(on.n < NEXP && (!off || off.n < NEXP), `the floods must exhaust (expanded ${off && off.n} / ${on.n}, bound ${NEXP})`); assert.equal(on.resp, 0, 'no respawn'); assert.ok(on.S.size > 1500, 'the flood covers the top tiers');
      if (off) assert.ok(outOff > 100, `control: without the cap the flood must leave the bowl (found ${outOff})`);
      console.log(`     seed ${seed}: ${sd.length} seeds; ${off ? `cap off ${off.S.size} states (${off.n} expanded, ${outOff} beyond, ${((t1 - t0) / 1000).toFixed(1)} s); ` : ''}cap on ${on.S.size} states (${on.n} expanded, 0 beyond, ${((t2 - t1) / 1000).toFixed(1)} s)`);
    });
    await t(`arenaclosed: seed ${seed}: NOT OVER-CLOSED, the bowl states reached are the same with and without the cap, and the cap changes no capsule contact at any of them`, () => {
      const cap = capOf(m); let diff = 0, n = 0;
      for (const [, [x, y, z]] of on.S) { if (er(x, z) >= 43.2) continue; for (let k = 0; k < 9; k++) { const dx = k ? 0.25 * Math.cos(k * Math.PI / 4) : 0, dz = k ? 0.25 * Math.sin(k * Math.PI / 4) : 0; for (const h of H) { if (er(x + dx, z + dz) > 43.2) continue; const X = x + D[0] + dx, Y = y + D[1] + h, Z = z + D[2] + dz; sdfCap(0); const s0 = sdf(X, Y, Z) - R > -1e-3; sdfCap(cap); const s1 = sdf(X, Y, Z) - R > -1e-3; n++; if (s0 != s1) diff++; } } }
      sdfCap(cap); assert.equal(diff, 0, `${diff} of ${n} sphere tests differ with the cap`);
      if (!off) return;
      // coverage: every bowl state with the cap off (er below 43.2 - 0.8) has a cap-on state within 0.8 m (xz) and 0.5 m (y), and the other way round (the exact 0.4 m keys differ by path: a walker that did not take the rim excursion lands on a neighbouring cell)
      const cov = (A, B) => { const g = new Map(), c = (v) => Math.floor(v / 0.8); for (const [x, y, z] of B.S.values()) { const k = c(x) + ',' + c(z); (g.get(k) || g.set(k, []).get(k)).push([x, y, z]); } let miss = 0, n = 0, ex = ''; for (const [x, y, z] of A.S.values()) { if (er(x, z) >= ER_MAX - 0.8) continue; n++; let ok = 0; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [u, v, w] of g.get((c(x) + i) + ',' + (c(z) + j)) || []) if (Math.hypot(u - x, w - z) <= 0.8 && Math.abs(v - y) <= 0.5) ok = 1; if (!ok) { miss++; ex = ex || f1([x, y, z]); } } return { miss, n, ex }; };
      const c1 = cov(off, on), c2 = cov(on, off), a = bowl(off.S), b = bowl(on.S);
      console.log(`     seed ${seed}: bowl states ${a.size} (off) / ${b.size} (on); not covered within 0.8 m: ${c1.miss} of ${c1.n} (off states missing with the cap), ${c2.miss} of ${c2.n} (on states not seen without)`);
      assert.ok(a.size > 1500, 'the band flood covers the tiers'); assert.equal(c1.miss, 0, 'a tier state reachable without the cap has no counterpart with it, e.g. at ' + c1.ex); assert.equal(c2.miss, 0, 'with the cap a state appears that the walker without it never reached: ' + c2.ex);      // (measured with exact 0.4 m keys: 126 of 6,910 states differ, 1.8 %, all path-dependent neighbours or rim-adjacent rubble; none is a tier state without a neighbour within 0.8 m)
    });
    await t(`arenaclosed: seed ${seed}: the arena floor: runs in 16 headings (walk, run, jumping) from the centre never leave the bowl; the vomitorium stays open: mouth -> floor -> mouth -> ramp top`, () => {
      sdfCap(capOf(m)); const ra = respawnA(m); const clear = () => H.map((h) => sdf(ra.p[0], ra.p[1] + h, ra.p[2]) - R > -2e-3); assert.ok(ra, 'respawnA'); const c1 = clear(); sdfCap(0); const c0 = clear(); sdfCap(capOf(m)); assert.deepEqual(c1, c0, 'the arena respawn pose (rs) is clear of the cap exactly as without it'); assert.ok(c1.every(Boolean), 'the respawn pose is clear: ' + c1);
      for (const sp of [0, 1]) for (let h = 0; h < 16; h++) {
        P.fill(0); P[0] = D[0] + 108; P[1] = D[1] + FA + 3; P[2] = D[2]; for (let i = 0; i < 300 && !P[6]; i++) step(0, 0, 0, 0, 0, 1 / 60);
        for (let i = 0; i < 1200; i++) { step(1, 0, h * Math.PI / 8, i % 90 == 0, sp, 1 / 60); assert.notEqual(P[0], SENT, 'respawn'); assert.ok(er(P[0] - D[0], P[2] - D[2]) <= ER_MAX || !capped(P[0] - D[0], P[2] - D[2]), `left the bowl at ${f1([P[0] - D[0], P[1] - D[1], P[2] - D[2]])}`); }
      }
      P.fill(0); [P[0], P[1], P[2]] = [D[0] + 84.4, D[1] + FA, D[2] - 6.3]; P[11] = P[1] + EYE; for (let i = 0; i < 60; i++) step(0, 0, 0, 0, 0, 1 / 60);
      const r = walk(w, [[92, null, -6.3], [100, null, -3], [108, null, 0], [100, null, -3], [92, null, -6.3], [84.4, null, -6.3], [70, null, -6.3], [64, null, -6.3]], 40);
      assert.ok(r.ok, 'the vomitorium walk (mouth, floor, back, ramp top) failed: ' + r.at); assert.ok(r.end[0] < 65 && Math.abs(r.end[2] + 6.3) < 0.5, 'ended at the ramp top: ' + f1(r.end));
    });
  }
  await t('arenaclosed: src/main.js wires the cap beside the lid (sdfCap(capOf(maze)))', async () => { const { readFileSync } = await import('node:fs'); assert.match(readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), /sdfLid\(TOP, lidOf\(maze\)\); sdfCap\(capOf\(maze\)\);/); });
  await t('arenaclosed: the cap is switched off again for the suites that follow (sdf.js and player.js state are global)', async () => { const { gate } = await import('../src/stream.js'); const { sdfLid, sdfPlugs } = await import('../src/sdf.js'); const pl = await import('../src/player.js'); sdfCap(0); gate.a = 0; gate.u = 0; gate.hall = 0; sdfLid(0, 0); sdfPlugs([]); pl.setWorld([[-1e9, -1e9, -1e9], [1e9, 1e9, 1e9]], [0, 0, 0]); assert.equal(gate.u, 0); });
};
