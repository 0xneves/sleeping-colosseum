// THE UNDERCROFT (slice A3a): part 1 of the set piece (src/rooms.js uRec / roomSector, gate.u), in data and collision. Node only, no GPU.
// (a) the walk: the real player.step() carries a capsule from the hall centre through the open apse into the vaults (the route of the v1 arena test), 4 mazes (END floor 0 and .25); with gate.u off the same walker is stopped by the closed apse.
// (b) the seam: the walker's field (real collideG / collideAdd, hall grid then U grid, ownership by core) over x 26.5 .. 29.5 against the analytic field of the union of the records.
// (c) closed: a flood of the real walker from inside U never leaves U / the apse, the U grid's faces are solid, its east end (the future arena) is closed by the grid edge.
// The hall grid is a window of the real one (same lattice, same last sample plane x 27.62: the part the walk and the seam read); U is the whole grid.
import assert from 'node:assert/strict';
import { gen, CELL } from '../src/gen.js';
import { roomsOf, roomSector, hallD, hallId, uId, aId, worldBox, lidOf, capOf, TOP, VOX } from '../src/rooms.js';
import { S1_ORIGIN, hallPrims } from '../src/hall.js';
import { area, arenaLists, SECTOR, FU } from '../src/arena.js';
import { STRIDE, BOX, ZONE } from '../src/layout.js';
import { evalDensityCPU, evalGridCPU } from '../src/field.js';
import { gate } from '../src/stream.js';
import { collideG, collideAdd, sdf, sdfPlugs, sdfLid, sdfCap } from '../src/sdf.js';
import * as pl from '../src/player.js';
import { flood } from './closed.test.mjs';

const seedOf = (i) => (Math.imul(i + 1, 2654435761) ^ (i * 40503)) >>> 0, drain = (g) => { let r; while (!(r = g.next()).done); return r.value; };
const R = 0.3, SENT = 1e6, GC = new Map();
export const picks = () => { const o = [], need = new Set(); for (let i = 0; i < 60 && o.length < 4; i++) { const m = gen(seedOf(i)), fy = roomsOf(m).info[m.end].fy, k = fy + ':' + (m.fin.row % 2); if (!need.has(k)) { need.add(k); o.push({ m, fy }); } } return o; };

// The walker's world of a maze: the hall grid window (hall-local x >= wx0 .. the grid's end, y -1 .. 10, |z| <= 8) and, with gate.u, the whole U grid; registered as main.js does (hall first, U added), lid and respawn box as the page wires them. on = gate.u.
export const world = (m, on, wx0 = -4, ucore = 0) => {
  gate.hall = 1; gate.u = on ? 1 : 0; gate.a = on > 1 ? 1 : 0; // on = 2: the arena is part 2 too (U's core then ends at the U / A plane)
  const D = hallD(m), hs = roomSector(m, hallId(m)), us = on ? roomSector(m, uId(m)) : null, as = on > 1 ? roomSector(m, aId(m)) : null;
  const i0 = Math.floor((wx0 - S1_ORIGIN[0]) / VOX), j0 = Math.ceil((-1 - S1_ORIGIN[1]) / VOX), j1 = Math.floor((10 - S1_ORIGIN[1]) / VOX), k0 = Math.ceil((-8 - S1_ORIGIN[2]) / VOX), k1 = Math.floor((8 - S1_ORIGIN[2]) / VOX);
  const dims = [hs.dims[0] - i0, j1 - j0 + 1, k1 - k0 + 1], origin = [hs.origin[0] + i0 * VOX, hs.origin[1] + j0 * VOX, hs.origin[2] + k0 * VOX], SH = { dims, origin, vox: VOX, core: [[0, 0, 0], dims] };
  const key = m.seed + ':' + on + ':' + wx0, g =GC.get(key) || (GC.set(key, { H: drain(collideG(SH, evalGridCPU(hs.prims, hs.n, dims, origin, VOX, D))), A: as && drain(collideG(as, evalGridCPU(as.prims, as.n, as.dims, as.origin, as.vox, D))), U: us && drain(collideG(us, evalGridCPU(us.prims, us.n, us.dims, us.origin, us.vox, D))) }), GC.get(key));
  collideAdd(SH, g.H, false); if (us) collideAdd(ucore ? { ...us, core: ucore } : us, g.U, true); // ucore: a MUTATION of U's core (the control of the seam test)
  if (as) collideAdd(as, g.A, true);
  sdfPlugs([]); sdfLid(TOP, lidOf(m)); sdfCap(on > 1 ? capOf(m) : 0); pl.setWorld(worldBox(m), [SENT, SENT, SENT]);
  return { m, D, hs, us, as, SH, g };
};
const spawnAt = (D, x, y, z) => { pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [D[0] + x, D[1] + y, D[2] + z]; pl.P[11] = pl.P[1] + pl.EYE; for (let i = 0; i < 40; i++) pl.step(0, 0, 0, 0, 0, 1 / 60); };

// the v1 route (97kb-giant arena.test.mjs:369): hall-local waypoints (x, floor y, z); FU = the undercroft floor. A walker chases each one with the real step(); returns { ok, at } (ok = reached all)
export const ROUTE = [[26, 2.1, 0], [34, FU, 0], [40, FU, 0], [40, FU, -6], [52, FU, -6]];
export const walk = (w, route = ROUTE, secs = 40) => {
  const { D } = w, P = pl.P, r = { ok: 1, at: null, minC: 1e9, minW: 1e9, maxErr: 0, minY: 1e9, maxX: -1e9, floors: [], frames: 0 };
  const span = (yaw) => { let s = 0; for (const d of [1, -1]) { let u = 0; while (u < 3 && sdf(P[0] - Math.sin(yaw) * d * u, P[1] + 0.9, P[2] + Math.cos(yaw) * d * u) > 0.02) u += 0.05; s += u; } return s; };
  const ceil = () => { let u = 0.5; while (u < 6 && sdf(P[0], P[1] + u, P[2]) > 0.02) u += 0.05; return u; };
  for (const [x, fl, z] of route) {
    const wx = D[0] + x, wz = D[2] + z; let n = 0, ok = 0, best = 1e9, stall = 0;
    for (; n < secs * 60; n++) {
      const yaw = Math.atan2(wz - P[2], wx - P[0]), px = P[0]; pl.step(1, 0, yaw, 0, 0, 1 / 60); r.frames++;
      if (P[0] === SENT || P[1] - D[1] < -2.2 || Math.abs(P[0] - px) > 0.3) { r.ok = 0; r.at = `respawn / fell / jumped at ${[P[0], P[1] - D[1], P[2] - D[2]].map((v) => v.toFixed(2))}`; return r; }
      r.minY = Math.min(r.minY, P[1] - D[1]); r.top = Math.max(r.top ?? -1e9, P[1] - D[1]); r.maxX = Math.max(r.maxX, P[0] - D[0]);
      if (r.frames % 6 == 0) { r.minC = Math.min(r.minC, ceil()); r.minW = Math.min(r.minW, span(yaw)); }
      const dist = Math.hypot(wx - P[0], wz - P[2]);
      if (dist < 0.3) { ok = 1; break; }
      if (dist < best - 0.01) { best = dist; stall = 0; } else if (++stall > 240) break;
    }
    if (!ok) { r.ok = 0; r.at = `stopped ${Math.hypot(wx - P[0], wz - P[2]).toFixed(2)} m short of ${[x, fl, z]} at ${[P[0] - D[0], P[1] - D[1], P[2] - D[2]].map((v) => v.toFixed(2))}`; return r; }
    r.end = [P[0] - D[0], P[1] - D[1], P[2] - D[2]]; if (fl == null) continue; // fl null: no floor expectation (the tiers)
    r.floors.push(P[1] - D[1] - fl); r.maxErr = Math.max(r.maxErr, Math.abs(P[1] - D[1] - fl));
  }
  return r;
};

const run = async (t) => {
  const S = picks(), stats = {};
  await t('undercroft: the lists: U = arenaLists(open-apse hall list).U (no skin, <= 255), roomSector(m, uId) = it moved by D, origin on the lattice, core from column 2, the hall sector with gate.u is the apse-0.9 hall (hash pinned in hall.test), gate.u off = today', () => {
    assert.ok(S.length >= 3 && new Set(S.map((q) => q.fy)).size == 2, 'seeds cover both END floor heights');
    for (const { m, fy } of S) {
      gate.hall = 1; gate.u = 0; const off = roomSector(m, hallId(m)); gate.u = 1;
      const D = hallD(m), hs = roomSector(m, hallId(m)), us = roomSector(m, uId(m)), L = arenaLists(hallPrims({ top: m.fin.h - D[1], apse: 0.9, w: m.fin.w })).U;
      assert.notEqual(hs, off, 'a separate sector for the open apse'); assert.deepEqual(hs.dims, off.dims); assert.deepEqual(hs.core, off.core); assert.equal(hs.n, off.n);
      let dif = 0; for (let i = 0; i < hs.n; i++) dif += hs.prims.subarray(i * 12, i * 12 + 12).some((v, q) => v != off.prims[i * 12 + q]) ? 1 : 0; assert.equal(dif, 2, 'the open apse changes exactly two records (recess, dais)');
      assert.equal(us.n, L.count); assert.ok(us.n <= 255 && us.n > 60); assert.equal(us.prims.length, us.n * 12);
      for (let i = 0; i < us.n; i++) { assert.ok(!(us.prims[i * 12] == BOX && us.prims[i * 12 + 11] < 0), 'the hall skin (a BOX with field 11 < 0) is not in U'); for (let a = 0; a < 3; a++) assert.ok(Math.abs(us.prims[i * 12 + 4 + a] - (L.prims[i * 12 + 4 + a] + D[a])) < 1e-3, `record ${i} axis ${a}`); }
      SECTOR.U.origin.forEach((o, a) => assert.ok(Math.abs(us.origin[a] - (o + D[a])) < 1e-9)); assert.deepEqual(us.dims, SECTOR.U.dims); assert.equal(us.vox, VOX); assert.equal(us.os, 0.5); assert.equal(us.lift, 0.45);
      assert.deepEqual(us.core, [[2, 0, 0], SECTOR.U.dims]); assert.ok(Math.abs(us.origin[0] + 2 * VOX - (hs.origin[0] + (hs.dims[0] - 1) * VOX)) < 1e-9, 'U core lo plane = the hall grid\'s last sample plane (hall-local 27.62)');
      assert.equal(roomSector(m, uId(m)), us, 'cached'); assert.equal(fy, D[1]);
      gate.u = 0; assert.equal(roomSector(m, hallId(m)), off, 'gate.u off: the closed-apse hall again, the same object');
    }
    gate.u = 0;
  });
  await t('undercroft: WALK: the real step() carries a capsule hall centre -> (26,2.1,0) -> (34,FU,0) -> (40,FU,0) -> (40,FU,-6) -> (52,FU,-6) through the open apse, 4 seeds (END floor 0 / .25): never falls, floor within 0.1 at every waypoint, ceiling >= 2.2, width >= 1.6', () => {
    const o = [];
    for (const { m, fy } of S) {
      const w = world(m, 1); spawnAt(w.D, 0, 0, 0); assert.ok(pl.P[6] == 1 && Math.abs(pl.P[1] - w.D[1]) < 0.1, `seed ${m.seed}: hall floor at the centre`);
      const r = walk(w); assert.ok(r.ok, `seed ${m.seed} (fy ${fy}): ${r.at}`);
      assert.ok(r.minY > -2.2 && r.maxErr < 0.1, `seed ${m.seed}: floor error ${r.maxErr}, lowest ${r.minY}`); assert.ok(r.minC >= 2.2, `seed ${m.seed}: ceiling ${r.minC}`); assert.ok(r.minW >= 1.6, `seed ${m.seed}: width ${r.minW}`);
      assert.ok(r.maxX > 52 - 0.5, 'reached the far waypoint');
      o.push(`seed ${m.seed} fy ${fy}: ${r.frames} frames, floor err ${r.maxErr.toFixed(3)} (${r.floors.map((v) => v.toFixed(2))}), min ceiling ${r.minC.toFixed(2)}, min width ${r.minW.toFixed(2)}, lowest y ${r.minY.toFixed(2)}`);
    }
    stats.walk = o; o.forEach((s) => console.log('     ' + s));
  });
  await t('undercroft: NEGATIVE: gate.u off, the same walker: the closed apse (its back wall at hall-local x 27.1) stops it at the first waypoint region, it never gets past x 27.1', () => {
    for (const { m, fy } of S.slice(0, 2)) {
      const w = world(m, 0); spawnAt(w.D, 0, 0, 0); const r = walk(w, ROUTE, 25);
      assert.ok(!r.ok, `seed ${m.seed}: the closed apse let the walker through`); assert.ok(r.maxX < 27.1 - R + 0.05, `seed ${m.seed}: reached x ${r.maxX}`);
      console.log(`     off, seed ${m.seed}: ${r.at}, max x ${r.maxX.toFixed(2)}`);
    }
    gate.u = 0;
  });
  await t('undercroft: SEAM hall / U (x 26.5 .. 29.5, y 0.4 .. 6, |z| <= 6): the walker\'s field against the analytic field of the union of the records (sign wherever the reference is clear, no gap, no wall), the two grids\' shared nodes (hall cols 229..231 = U cols 0..2) and the real sdf() across the ownership plane x 27.62', () => {
    for (const { m, fy } of S.slice(0, 2)) {
      const w = world(m, 1), { D } = w, top = m.fin.h - D[1], H = hallPrims({ top, apse: 0.9, w: m.fin.w }), a = area(1), h = [], hz = [];
      for (let i = 0; i < H.count; i++) { const r = [...H.prims.subarray(i * STRIDE, i * STRIDE + STRIDE)]; r[0] == ZONE ? hz.push(r) : r[0] == BOX && r[11] < 0 || h.push(r); }
      const all = [...h, ...a.L, ...hz, ...a.Z].map((r) => r.map((v, q) => v + (q >= 4 && q < 7 ? D[q - 4] : 0))), G = new Float32Array(all.flat()), n = all.length;
      let cnt = 0, clear = 0, sg = 0, under = 0, mem = 0;
      for (let x = 26.5; x <= 29.5; x += 0.1) for (let y = 0; y <= 6; y += 0.2) for (let z = -6; z <= 6; z += 0.2) {
        const px = D[0] + x, py = D[1] + y, pz = D[2] + z, d = -evalDensityCPU(G, n, px, py, pz, false, D), s = sdf(px, py, pz);
        if (x > 27.62 && y < 0.37) { assert.ok(d < 0.02, `seed ${m.seed}: below the U grid (y < 0.37) past the hall grid the union is rock, ref ${d} at ${[x, y, z]}`); under++; continue; } // outside both grids = solid (-9)
        cnt++;
        if (Math.abs(d) > 0.3) { clear++; if ((d > 0) != (s > 0)) sg++; } else if (d > -0.05 && s > R) mem++; // a thin membrane (the abutting carves: recess back wall x 28.9 / first barrel) is opened by the walker's own eikonal repair: counted, not an error
      }
      assert.equal(sg, 0, `seed ${m.seed}: ${sg} samples where the walker's field and the union of the records disagree in sign (a gap or a wall)`); assert.ok(clear > 10000 && under > 100);
      stats.sign = `${cnt} points, ${clear} with |ref| > 0.3: 0 sign differences; ${mem} membrane points opened by the repair`;
      { const { SH, us, g } = w; let wm = 0, wa, nn = 0, bigs = 0, wn = 0, wna; const [nx, ny] = SH.dims, [ux, uy] = us.dims;
        for (let c = 0; c < 3; c++) for (let j = 0; j < us.dims[1]; j++) for (let k = 0; k < us.dims[2]; k++) {
          const hi = (229 + c) - Math.round((SH.origin[0] - w.hs.origin[0]) / VOX), hj = j + 10 - Math.round((SH.origin[1] - w.hs.origin[1]) / VOX), hk = k + 8 - Math.round((SH.origin[2] - w.hs.origin[2]) / VOX);
          if (hj < 0 || hk < 0 || hj >= SH.dims[1] || hk >= SH.dims[2]) continue;
          const a = g.H[hi + nx * (hj + ny * hk)], b = g.U[c + ux * (j + uy * k)]; if (Math.abs(a) > 1.5 && Math.abs(b) > 1.5) continue; nn++;
          const e = Math.abs(a - b); if (e > 0.1) bigs++; if (e > wm) { wm = e; wa = [c, j, k, a, b]; }
          if (Math.min(Math.abs(a), Math.abs(b)) < 0.6 && e > wn) { wn = e; wna = [c, j, k, a, b]; } }
        // BOUND: both grids hold the same analytic samples (the same records within the blend radius of the plane); the only difference is the collision repair (sdf.js eikG), which raises AIR values the raw field under-reads (|grad| < 1) up to the true eikonal distance, once per grid and its outermost layer is never repaired. So the step is 0 wherever either grid is within 0.6 m
        // of a surface (the capsule radius 0.3 x 2: all the walker ever reads), and elsewhere at most two trilinear errors of a 1-Lipschitz field, 2 x sqrt(3)/2 x vox = sqrt(3) vox = 0.433 m (measured 0.42 at clearance 1.3 .. 1.7 m, mid-air).
        assert.ok(nn > 3000 && bigs > 0 && wn < 1e-6, `seed ${m.seed}: ${nn} shared nodes, step near a surface ${wn} at ${wna}`); assert.ok(wm <= Math.sqrt(3) * VOX, `seed ${m.seed}: step ${wm} at ${wa}`);
        // the real sdf() across the ownership plane (hall-local x 27.62 +- 0.01): the combined field has no jump but the repaired deep air above
        let jm = 0, jc = 0; for (let y = 0.4; y <= 8.6; y += 0.05) for (let z = -11; z <= 11; z += 0.05) { const a = sdf(D[0] + 27.61, D[1] + y, D[2] + z), b = sdf(D[0] + 27.63, D[1] + y, D[2] + z); if (Math.min(Math.abs(a), Math.abs(b)) < 0.6) { jc++; jm = Math.max(jm, Math.abs(a - b)); } }
        assert.ok(jc > 3000 && jm <= 0.02 * 1.3 + 0.01, `seed ${m.seed}: jump ${jm} across the plane (${jc} samples within 0.6 m of a surface)`);
        stats.seam = `${nn} shared nodes, step within 0.6 m of a surface ${wn} (exact), worst deep-air step ${wm.toFixed(3)} m (bound ${(Math.sqrt(3) * VOX).toFixed(3)}); real sdf jump across x 27.62 +- 0.01: ${jm.toFixed(4)} m over ${jc} samples; ${stats.sign}`; }
    }
    console.log('     ' + stats.seam);
  });
  await t('undercroft: SEAM control (mutation): U\'s core one column late (from x 27.87) leaves a 0.25 m SOLID slab between the grids in the apse: the walker\'s field is a wall there (the test above fails on it, and so does the walk)', () => {
    const { m } = S[0], w0 = world(m, 1), D = w0.D; assert.ok(sdf(D[0] + 27.75, D[1] + 3.0, D[2]) > R, 'unmutated: open');
    world(m, 1, -4, [[3, 0, 0], w0.us.dims]); assert.ok(sdf(D[0] + 27.75, D[1] + 3.0, D[2]) < 0, 'mutated: the slab is solid');
    spawnAt(D, 20, 2.1, 0); const r = walk({ D }, [[26, 2.1, 0], [34, FU, 0]], 20); assert.ok(!r.ok, 'the walker is stopped by it: ' + r.at); console.log('     mutation: ' + r.at);
  });
  await t('undercroft: CLOSED: a flood of the real walker (8 headings x walk / jump / hop-sprint) from inside U never respawns, stays inside U + the apse mouth (|z| <= 4.6 at the grid cut), goes no further east than the grid edge; the U grid\'s north / south / bottom faces are solid, the top face is open only over the light court, the east face only at the ramp', () => {
    const { m } = S[0], w = world(m, 1, 14), { D, us } = w, rec = { n: 0, x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9, y0: 1e9, y1: -1e9, hall: 0, cut: 0, cutZ: 0, uy0: 1e9 };
    const f = { n: 0, resp: null, capped: '' }, cb = { ms: 25000, cap: 1500, onState:({ x, y, z }) => { const lx = x - D[0], ly = y - D[1], lz = z - D[2]; rec.n++; rec.x0 = Math.min(rec.x0, lx); rec.x1 = Math.max(rec.x1, lx); rec.z0 = Math.min(rec.z0, lz); rec.z1 = Math.max(rec.z1, lz); rec.y0 = Math.min(rec.y0, ly); rec.y1 = Math.max(rec.y1, ly); if (lx > 29) rec.uy0 = Math.min(rec.uy0, ly); if (lx < 27.6) rec.hall++; if (lx > 27.7 && lx < 29) { rec.cut++; rec.cutZ = Math.max(rec.cutZ, Math.abs(lz)); } return 0; } };
    for (const [x, z] of [[30.5, 0], [54, -6.3], [40, 0]]) { const r = flood(w, [D[0] + x, D[1] + FU, D[2] + z], cb); f.n += r.n; f.resp ||= r.resp; f.capped += ' ' + r.capped; } // three starts: the apse side, the ramp side, the middle: a capped flood is a sample of the reachable set
    console.log(`     flood: ${f.n} states (${f.capped}), x ${rec.x0.toFixed(2)} .. ${rec.x1.toFixed(2)}, z ${rec.z0.toFixed(2)} .. ${rec.z1.toFixed(2)}, y ${rec.y0.toFixed(2)} .. ${rec.y1.toFixed(2)}, ${rec.hall} states in the hall, ${rec.cut} in the cut (max |z| ${rec.cutZ.toFixed(2)})`);
    assert.ok(!f.resp, 'the walker was respawned: it left the world box'); assert.ok(f.n > 500 && rec.hall > 0, 'the flood reached the hall through the apse');
    assert.ok(rec.x1 <= us.dims[0] * VOX + 27.12 - VOX - R + 0.3 && rec.z0 > -11.87 && rec.z1 < 11.87 && rec.y0 > -0.05 && rec.uy0 > 1.1 && rec.y1 < 8.87, 'inside the hall / U boxes (the hall floor 0, the vault floors 1.5, the puddle hollows 1.17)'); assert.ok(rec.cutZ <= 4.6, `the cut is passed inside the apse mouth: |z| ${rec.cutZ}`);
    // the static faces: free sphere centres (sdf > R) on the outermost sample planes of the U grid
    const free = { top: [], bot: [], N: [], S: [], E: [] }, X0 = us.origin[0], Y0 = us.origin[1], Z0 = us.origin[2], X1 = X0 + (us.dims[0] - 1) * VOX, Y1 = Y0 + (us.dims[1] - 1) * VOX, Z1 = Z0 + (us.dims[2] - 1) * VOX;
    for (let i = 3; i < us.dims[0]; i++) for (let j = 0; j < us.dims[1]; j++) for (let k = 0; k < us.dims[2]; k++) {
      const x = X0 + i * VOX, y = Y0 + j * VOX, z = Z0 + k * VOX, p = [x - D[0], y - D[1], z - D[2]];
      if (j == us.dims[1] - 1 && sdf(x, y, z) > R) free.top.push(p); if (j == 0 && sdf(x, y, z) > R) free.bot.push(p);
      if (k == 0 && sdf(x, y, z) > R) free.N.push(p); if (k == us.dims[2] - 1 && sdf(x, y, z) > R) free.S.push(p); if (i == us.dims[0] - 1 && sdf(x - 1e-4, y, z) > R) free.E.push(p);
    }
    assert.equal(free.bot.length + free.N.length + free.S.length, 0, 'bottom / north / south faces are solid'); assert.ok(free.top.every(([x, , z]) => x > 33 && x < 57.6 && Math.abs(z) < 10), 'top face: free only over the light court (x 33.5 .. 57, |z| < 9.5)'); assert.equal(free.E.length, 0, 'east face: no free capsule centre on the last sample plane (the ramp mouth is closed there)');
    // WHAT CLOSES THE EAST END: the grid edge. The ramp tunnel (z -6.3 +- 1.3) runs on past x 63.37 in the records, but the field ends there: outside every core the walker's field is solid (sdf.js), a wall one sample past the last plane, and the field reads
    // only 0.18 m of clearance on that plane (the grid's unrepaired outer layer: the tunnel is a bare slot there), so a 0.3 m sphere stops about 0.15 m earlier (the flood's x max). No plug record is needed until the arena part registers its own grid (A4).
    assert.ok(sdf(X1 + 0.01, D[1] + 5, D[2] - 6.3) < 0 && sdf(X1 - 0.3, D[1] + 5, D[2] - 6.3) > 0 && sdf(X1 - 0.001, D[1] + 5, D[2] - 6.3) < R, 'ramp mouth: open (0.33 m of clearance) up to x ' + (X1 - D[0] - 0.3) + ', 0.18 m on the last plane, a wall past it');
    console.log(`     faces: top free ${free.top.length} (light court), east free 0 (ramp mouth closed at x ${(X1 - D[0]).toFixed(2)}), bottom / north / south 0`);
  });
  await t('undercroft: the switches and the walker\'s world are put back for the suites that follow (sdf.js and player.js state is global)', () => { gate.u = 0; gate.hall = 0; sdfLid(0, 0); sdfCap(0); sdfPlugs([]); pl.setWorld([[-1e9, -1e9, -1e9], [1e9, 1e9, 1e9]], [0, 0, 0]); assert.equal(gate.u, 0); });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('undercroft.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { const t0 = performance.now(); try { await fn(); p++; console.log('ok', n.slice(0, 90), ((performance.now() - t0) / 1000).toFixed(1) + 's'); } catch (x) { f++; console.log('FAIL', n.slice(0, 90), x.stack.split('\n').slice(0, 3).join(' | ').slice(0, 600)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
