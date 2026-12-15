// THE ARENA (slice A4, gate.a): part 2 of the set piece in data and collision. Node only. The undercroft test's world() builds the grids (hall window + U + A, cached per seed), walk() is its real-step() chaser.
// (a) the lists and records, (b) the WALK (v1's route on from the undercroft: up the ramp onto the arena floor, a circle, the tiers), (c) the U / A seam numbers, (d) the closed space (flood + the grid faces), (e) the respawn rule.
import assert from 'node:assert/strict';
import { gen } from '../src/gen.js';
import { roomSector, hallD, hallId, uId, aId, uRec, aRec, worldBox, lidOf, respawnA, UA, AS, VOX } from '../src/rooms.js';
import { hallPrims } from '../src/hall.js';
import { arenaLists, SECTOR, FU, FA } from '../src/arena.js';
import { BOX } from '../src/layout.js';
import { gate, unit, roomAt, nbrs, partBox } from '../src/stream.js';
import { sdf, sdfLid, sdfCap, sdfPlugs } from '../src/sdf.js';
import * as pl from '../src/player.js';
import { flood } from './closed.test.mjs';
import { world, picks, walk } from './undercroft.test.mjs';

const R = 0.3, CX = 108, E = 45 / 35, th = 135 * Math.PI / 180, rad = (r) => [CX + r * Math.cos(th), r * Math.sin(th) / E], Pw = (x, z) => Math.hypot(x - CX, z * E);
const tp = (r) => { const [x, z] = rad(r); return [x, null, z]; }; // a tier waypoint (no floor expectation)
const ROUTE_A =[[52, FU, -6], [60, 3.1, -6], [66, 5.3, -6], [96, FA, -6]]; // v1 arena.test.mjs:369, from the undercroft's last waypoint
const place = (D, x, y, z) => { pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [D[0] + x, D[1] + y, D[2] + z]; pl.P[11] = pl.P[1] + pl.EYE; for (let i = 0; i < 40; i++) pl.step(0, 0, 0, 0, 0, 1 / 60); };

const run = async (t) => {
  const S = picks(), stats = {};
  await t('arena: the lists and records (gate.a): A = arenaLists(open-apse hall list).A moved by D (no hall skin, <= 255), .5 m voxels, U / A cores meet on one plane, footprints / doors / ring 1, world box, lid, respawn; gate.a off = exactly as with U alone', () => {
    for (const { m, fy } of S) {
      gate.hall = 1; gate.u = 1; gate.a = 0;
      const N = hallId(m), D = hallD(m), us0 = roomSector(m, uId(m)), u0 = uRec(m), wb0 = worldBox(m), n0 = unit.parts(m).length;
      assert.equal(n0, 2); assert.deepEqual(us0.core, [[2, 0, 0], SECTOR.U.dims]); assert.equal(respawnA(m), null);
      gate.a = 1;
      const as = roomSector(m, aId(m)), us = roomSector(m, uId(m)), L = arenaLists(hallPrims({ top: m.fin.h - D[1], apse: 0.9, w: m.fin.w })).A, S_ = SECTOR.A;
      assert.equal(aId(m), N + 2); assert.equal(as.n, L.count); assert.ok(as.n <= 255 && as.n > 60, `A has ${as.n} records`);
      for (let i = 0; i < as.n; i++) { assert.ok(!(as.prims[i * 12] == BOX && as.prims[i * 12 + 11] < 0), 'no hall skin in A'); for (let a = 0; a < 3; a++) assert.ok(Math.abs(as.prims[i * 12 + 4 + a] - (L.prims[i * 12 + 4 + a] + D[a])) < 1e-3); }
      S_.origin.forEach((o, a) => assert.ok(Math.abs(as.origin[a] - (o + D[a])) < 1e-9)); assert.deepEqual(as.dims, S_.dims); assert.equal(as.vox, 0.5); assert.equal(as.os, 1); assert.equal(as.part, 2); assert.ok(as.hall);
      assert.deepEqual(as.core, [[AS, 0, 0], S_.dims]); assert.deepEqual(us.core, [[2, 0, 0], [UA, SECTOR.U.dims[1], SECTOR.U.dims[2]]]);
      assert.ok(Math.abs(as.origin[0] + AS * as.vox - (us.origin[0] + UA * us.vox)) < 1e-9, 'U core hi plane = A core lo plane (exactly one grid owns every point)'); assert.ok(Math.abs(as.origin[0] + AS * as.vox - D[0] - 62.37) < 1e-9);
      assert.deepEqual(unit.parts(m).map((p) => p.id), [N, N + 1, N + 2]); const u = uRec(m), a = aRec(m);
      assert.ok(Math.abs(u.box[1] - a.box[0]) < 1e-9 && Math.abs(u.box[1] - (D[0] + 62.37)) < 1e-9, 'U ends where A begins'); assert.ok(Math.abs(a.box[1] - (D[0] + 156.87)) < 1e-6);
      for (const y of [0, 9]) { assert.equal(roomAt(m, D[0] + 62.3, D[2] - 6.3, y), N + 1); assert.equal(roomAt(m, D[0] + 62.4, D[2] - 6.3, y), N + 2); assert.equal(roomAt(m, D[0] + 100, D[2] + 30, y), N + 2); assert.equal(roomAt(m, D[0] + 157, D[2], y), -1); assert.equal(roomAt(m, D[0] + 100, D[2] + 41, y), -1); }
      assert.deepEqual(nbrs(m, N + 1), [N, N + 2]); assert.deepEqual(nbrs(m, N + 2), [N + 1]); assert.deepEqual(nbrs(m, N), [m.end, N + 1], 'the hall does not see A');
      const wb = worldBox(m), B = SECTOR.A.box; assert.ok(wb[1][0] >= D[0] + B[1][0] + 2 - 1e-9 && wb[0][2] <= D[2] + B[0][2] - 2 + 1e-9 && wb[1][2] >= D[2] + B[1][2] + 2 - 1e-9 && wb[1][1] >= D[1] + B[1][1] - 1e-9, `world box ${JSON.stringify(wb)}`); assert.deepEqual(wb[0].slice(0, 2), wb0[0].slice(0, 2));
      assert.ok(!lidOf(m)(D[0] + 62.4) && !lidOf(m)(D[0] + 100), 'the lid does not touch A'); const rs = respawnA(m); assert.deepEqual(rs.p.map((v, i) => +(v - D[i]).toFixed(6)), SECTOR.A.rs); assert.equal(rs.x, D[0] + 60);
      assert.ok(partBox(m, N + 2)[0][0] < D[0] + 62, 'the part box'); assert.equal(fy, D[1]);
      gate.a = 0; assert.equal(roomSector(m, uId(m)), us0, 'gate.a off: the same U sector'); assert.deepEqual(worldBox(m), wb0); assert.equal(uRec(m), u0); assert.equal(unit.parts(m).length, 2);
    }
    gate.u = 0; gate.hall = 0;
  });
  const WS = new Map();
  await t('arena: WALK: the real step() from the undercroft (52,FU,-6) -> (60,3.1,-6) -> (66,5.3,-6) -> (96,FA,-6): never falls, floor within 0.1 at each waypoint, ceiling >= 2.2, width >= 1.6; then a circle of radius 15 on the arena floor, then the tiers (v1: top tier y > 11 at radius > 41) and back down; 4 seeds (END floor 0 and .25)', () => {
    const o = [];
    for (const { m, fy } of S) {
      const w = world(m, 2); place(w.D, 50, FU + 0.02, -6); assert.ok(pl.P[6] == 1 && Math.abs(pl.P[1] - w.D[1] - FU) < 0.1, 'standing on the undercroft floor');
      let r = walk(w, ROUTE_A, 60); assert.ok(r.ok, `seed ${m.seed} (fy ${fy}): ${r.at}`); assert.ok(r.minY > -2.2 && r.maxErr <= 0.1, `floor error ${r.maxErr}`); assert.ok(r.minC >= 2.2, `ceiling ${r.minC}`); assert.ok(r.minW >= 1.6, `width ${r.minW}`);
      const c = Array.from({ length: 13 }, (_, i) => [CX + 15 * Math.cos(i * Math.PI / 6), FA, 15 * Math.sin(i * Math.PI / 6)]), rc = walk(w, c, 30); assert.ok(rc.ok, `circle: ${rc.at}`); assert.ok(rc.maxErr <= 0.1 && rc.minY > FA - 0.2, `circle floor error ${rc.maxErr}`);
      const f0 = rad(23.5), ra = walk(w, [[CX, FA, 0], [f0[0], FA, f0[1]], ...Array.from({ length: 19 }, (_, i) => tp(24 + i))], 20); assert.ok(ra.ok, `tiers: ${ra.at}`);
      const top = ra.top, last = ra.end; assert.ok(top > 11 && Pw(last[0], last[2]) > 41, `top tier y ${top} at radius ${Pw(last[0], last[2])}`);
      const rb = walk(w, Array.from({ length: 18 }, (_, i) => tp(41 - i)), 20); assert.ok(rb.ok, `back down: ${rb.at}`); assert.ok(Math.abs(pl.P[1] - w.D[1] - FA) < 0.15, 'back on the floor ' + (pl.P[1] - w.D[1]));
      o.push(`seed ${m.seed} fy ${fy}: ramp+floor ${r.frames} frames, floor err ${r.maxErr.toFixed(3)} (${r.floors.map((v) => v.toFixed(2))}), min ceiling ${r.minC.toFixed(2)}, min width ${r.minW.toFixed(2)}; circle err ${rc.maxErr.toFixed(3)}; top tier y ${top.toFixed(2)} at radius ${Pw(last[0], last[2]).toFixed(1)}`);
    }
    stats.walk = o; o.forEach((s) => console.log('     ' + s));
  });
  await t('arena: NEGATIVE: with gate.a off the same walker stops at the end of U (the grid edge closes the ramp): it never gets past hall-local x 63.3', () => {
    const { m } = S[0], w = world(m, 1); place(w.D, 50, FU + 0.02, -6); const r = walk(w, ROUTE_A, 40); assert.ok(!r.ok && r.maxX < 63.3, `${r.at} max x ${r.maxX}`); console.log('     off: ' + r.at);
  });
  await t('arena: SEAM U / A (hall-local x 62.37, U .25 m vs A .5 m): the shared plane\'s nodes, the floor profile along the ramp centre line, and the field the walker reads across the plane', () => {
    for (const { m } of S.slice(0, 2)) {
      const w = world(m, 2), { D, us, as, g } = w, dU = (c, j, k) => g.U[c + us.dims[0] * (j + us.dims[1] * k)], dA = (c, j, k) => g.A[c + as.dims[0] * (j + as.dims[1] * k)];
      // shared nodes of the plane: A column AS, every A row / layer that is also a U row / layer (A origin y 2.12, z -40.13 on U's lattice: A j -> U j' = (2.12 + .5 j - .37) / .25)
      let nn = 0, worst = 0, wn = 0, wa;
      for (let j = 1; j < as.dims[1] - 1; j++) for (let k = 1; k < as.dims[2] - 1; k++) {
        const y = as.origin[1] + j * 0.5, z = as.origin[2] + k * 0.5, uj = Math.round((y - us.origin[1]) / VOX), uk = Math.round((z - us.origin[2]) / VOX);
        if (uj < 1 || uk < 1 || uj >= us.dims[1] - 1 || uk >= us.dims[2] - 1) continue;
        const a = dA(AS, j, k), b = dU(UA, uj, uk); if (Math.abs(a) > 1.5 && Math.abs(b) > 1.5) continue; nn++; const e = Math.abs(a - b); worst = Math.max(worst, e); if (Math.min(Math.abs(a), Math.abs(b)) < 0.6 && e > wn) { wn = e; wa = [y - D[1], z - D[2], a, b]; }
      }
      const fl = (x) => { for (let y = 2.5; y < 9; y += 0.02) if (sdf(D[0] + x, D[1] + y, D[2] - 6.3) > R && sdf(D[0] + x, D[1] + y + 0.9, D[2] - 6.3) > R) return y - R - D[1] + D[1]; return NaN; };
      let step = 0, at = 0; for (let x = 61.5; x < 63.5; x += 0.05) { const d = Math.abs(fl(x + 0.05) - fl(x)); if (d > step) step = d, at = x; }
      let jump = 0, jc = 0; for (let y = 3.5; y < 7.5; y += 0.05) for (let z = -7.4; z <= -5.2; z += 0.05) { const a = sdf(D[0] + 62.36, D[1] + y, D[2] + z), b = sdf(D[0] + 62.38, D[1] + y, D[2] + z); if (Math.min(Math.abs(a), Math.abs(b)) < 0.6) { jc++; jump = Math.max(jump, Math.abs(a - b)); } }
      console.log(`     seam seed ${m.seed}: ${nn} shared nodes, worst difference ${worst.toFixed(3)} (within 0.6 m of a surface: ${wn.toFixed(3)} at ${wa?.map((v) => v.toFixed(2))}); ramp floor step per 0.05 m <= ${step.toFixed(3)} (at x ${at.toFixed(2)}); sdf jump across the plane ${jump.toFixed(3)} over ${jc} samples`);
      // BOUND: the A grid reads the field at 0.5 m: its trilinear error on a 1-Lipschitz clearance is <= sqrt(3)/2 x 0.5 = 0.433 m (U's own is 0.2165), so the two fields may differ by that plus U's: 0.65 m worst case, and only where a corner of the coarse cell has a surface (<= 0.5 m: within one cell). The walker climbs 0.42 m (step ST 0.4) reliably: the ramp floor step must stay below it.
      assert.ok(nn > 100 && wn <= (Math.sqrt(3) / 2) * 0.5 + (Math.sqrt(3) / 2) * VOX + 1e-6, `shared nodes ${nn}, near-surface difference ${wn}`); assert.ok(step <= 0.42, `floor step ${step} at ${at}`); assert.ok(jump <= 0.5, `sdf jump ${jump}`);
      stats.seam = { nn, worst, wn, step, jump };
    }
  });
  await t('arena: the seam MUTATION: A\'s core starting one column late (a 0.5 m solid slab across the ramp) stops the walker', () => {
    const { m } = S[0], w0 = world(m, 2), D = w0.D, [, ny, nz] = w0.us.dims;
    assert.ok(sdf(D[0] + 61.9, D[1] + 4.4, D[2] - 6.3) > 0, 'unmutated: the ramp is open at x 61.9');
    const w = world(m, 2, -4, [[2, 0, 0], [UA - 4, ny, nz]]); // U's core ends 1 m early: x 61.37 .. 62.37 is owned by nobody
    assert.ok(sdf(D[0] + 61.9, D[1] + 4.4, D[2] - 6.3) < 0, 'mutated: a solid slab'); place(D, 50, FU + 0.02, -6); const r = walk(w, ROUTE_A, 30); assert.ok(!r.ok && r.maxX < 61.4, `${r.at}`); console.log('     mutation: ' + r.at);
  });
  await t('arena: CLOSED: a flood of the real walker from the arena floor never respawns and stays in the world box; the A grid\'s faces: the sides and bottom are walls of the sdf rule (solid one sample past them), the top is open sky; the walker is stopped by the grid edge, not by a hole', () => {
    const { m } = S[0], w = world(m, 2), { D, as } = w, rec = { n: 0, x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9, y1: -1e9 };
    const f = { n: 0, resp: null, capped: '' };
    for (const [x, z] of [[96, -6], [CX, 30], [150, 0]]) { const r = flood(w, [D[0] + x, D[1] + FA, D[2] + z], { ms: 25000, cap: 900, onState: ({ x, y, z }) => { const lx = x - D[0], ly = y - D[1], lz = z - D[2]; rec.n++; rec.x0 = Math.min(rec.x0, lx); rec.x1 = Math.max(rec.x1, lx); rec.z0 = Math.min(rec.z0, lz); rec.z1 = Math.max(rec.z1, lz); rec.y1 = Math.max(rec.y1, ly); return 0; } }); f.n += r.n; f.resp ||= r.resp; f.capped += ' ' + r.capped; }
    const B = SECTOR.A.box; console.log(`     flood: ${f.n} states (${f.capped}), x ${rec.x0.toFixed(1)} .. ${rec.x1.toFixed(1)}, z ${rec.z0.toFixed(1)} .. ${rec.z1.toFixed(1)}, highest feet y ${rec.y1.toFixed(2)}`);
    assert.ok(!f.resp, 'respawned: left the world box'); assert.ok(rec.x1 < B[1][0] && rec.z0 > B[0][2] && rec.z1 < B[1][2] && rec.y1 < B[1][1], 'inside the A box'); assert.ok(f.n > 300);
    const X0 = as.origin[0], Y0 = as.origin[1], Z0 = as.origin[2], X1 = X0 + (as.dims[0] - 1) * 0.5, Y1 = Y0 + (as.dims[1] - 1) * 0.5, Z1 = Z0 + (as.dims[2] - 1) * 0.5;
    let free = { E: 0, N: 0, S: 0, bot: 0, top: 0 }, out = 0;
    for (let j = 0; j < as.dims[1]; j++) for (let k = 0; k < as.dims[2]; k++) { const y = Y0 + j * 0.5, z = Z0 + k * 0.5; if (sdf(X1 - 1e-4, y, z) > R) { free.E++; out += sdf(X1 + 0.01, y, z) < 0 ? 0 : 1; } }
    for (let i = AS + 1; i < as.dims[0]; i++) for (let j = 0; j < as.dims[1]; j++) { const x = X0 + i * 0.5 - (i == as.dims[0] - 1 ? 1e-4 : 0), y = Y0 + j * 0.5; if (sdf(x, y, Z0) > R) { free.N++; out += sdf(x, y, Z0 - 0.01) < 0 ? 0 : 1; } if (sdf(x, y, Z1) > R) { free.S++; out += sdf(x, y, Z1 + 0.01) < 0 ? 0 : 1; } }
    for (let i = AS + 1; i < as.dims[0]; i++) for (let k = 0; k < as.dims[2]; k++) { const x = X0 + i * 0.5, z = Z0 + k * 0.5; if (sdf(x, Y0, z) > R) { free.bot++; out += sdf(x, Y0 - 0.01, z) < 0 ? 0 : 1; } if (sdf(x, Y1, z) > R) free.top++; }
    console.log(`     A faces with a free sphere centre on the last plane: east ${free.E}, north ${free.N}, south ${free.S}, bottom ${free.bot}, top ${free.top} (open sky); every free side cell has a wall 1 cm past it: ${out == 0}`);
    assert.equal(out, 0, 'solid one hair past every free side and bottom cell (the bottom outside the wall is air now: nothing stands there, the sdf rule closes it);'); assert.ok(free.top > 1000, 'the top is the open sky');
  });
  await t('arena: RESPAWN (v1 player.js:10): a walker leaving the world box beyond hall-local x 60 lands on the arena pose (SECTOR.A.rs), one leaving at x < 60 on the maze spawn; one-point worlds (setWorld with 2 args) unchanged', () => {
    const { m } = S[0], w = world(m, 2), D = w.D, rs = respawnA(m), SP = [3, 1, 4];
    pl.setWorld(worldBox(m), SP, rs.p, rs.x);
    pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [D[0] + 100, 99, D[2]]; pl.step(0, 0, 0, 0, 0, 1 / 60); assert.deepEqual([pl.P[0], pl.P[1], pl.P[2]].map((v, i) => +(v - D[i]).toFixed(3)), SECTOR.A.rs, 'above the box at x 100: the arena pose');
    pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [D[0] + 10, 99, D[2]]; pl.step(0, 0, 0, 0, 0, 1 / 60); assert.deepEqual([pl.P[0], pl.P[1], pl.P[2]], SP, 'at x 10: the maze spawn');
    pl.setWorld(worldBox(m), SP); pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [D[0] + 100, 99, D[2]]; pl.step(0, 0, 0, 0, 0, 1 / 60); assert.deepEqual([pl.P[0], pl.P[1], pl.P[2]], SP, 'one respawn point: unchanged');
  });
  await t('arena: the switches and the walker\'s world are put back for the suites that follow', () => { gate.a = 0; gate.u = 0; gate.hall = 0; sdfLid(0, 0); sdfCap(0); sdfPlugs([]); pl.setWorld([[-1e9, -1e9, -1e9], [1e9, 1e9, 1e9]], [0, 0, 0]); assert.equal(gate.a, 0); });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('arena-walk.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { const t0 = performance.now(); try { await fn(); p++; console.log('ok', n.slice(0, 90), ((performance.now() - t0) / 1000).toFixed(1) + 's'); } catch (x) { f++; console.log('FAIL', n.slice(0, 90), x.stack.split('\n').slice(0, 3).join(' | ').slice(0, 700)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
