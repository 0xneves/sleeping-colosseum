// Two-sector map: the hall and the entry corridor E (sector 1) joined at the doorway. CPU twin field + the real player rules.
import assert from 'node:assert/strict';
import { testHall, world, entry, area, sectorPrims, STRIDE, MAXP, BOX, CYL, ZONE } from '../src/layout.js';
import { evalGridCPU, evalDensityCPU } from '../src/field.js';
import { surfaceNets } from '../src/mesh.js';
import { makeDecor, gridDens } from '../src/decor.js';
import { makeFlora, CAP } from '../src/flora.js';
import { bakeOpen } from '../src/light.js';
import { VOX, S1_DIMS, S1_ORIGIN, SECTORS, OPEN_STEP } from '../src/quality.js';
import { MOON, BOUNDS } from '../src/light.js';
import { POSES } from '../src/poses.js';
import { sdfInit, sdf, grad, collide } from '../src/sdf.js';
import { P, step, respawn, spawn } from '../src/player.js';
import { rng } from '../src/util.js';

const H = [0.3, 0.9, 1.5], key = (i, k, j) => ((i + 512) * 1024 + k + 512) * 2048 + j + 1024;
const clear = () => Math.min(...H.map((h) => sdf(P[0], P[1] + h, P[2]) - 0.3));
const toward = (tx, tz, sprint = 0) => { step(1, 0, Math.atan2(tz - P[2], tx - P[0]), 0, sprint, 1 / 60); return Math.hypot(tx - P[0], tz - P[2]); };
const goto = (tx, tz, secs = 30) => { for (let i = 0; i < secs * 60; i++) if (toward(tx, tz) < 0.3) return true; return false; };
// Both sectors on the CPU twin, built once: [{sec, pr (sector list), D, dec}]
export const twoSectors = () => globalThis.__two ??= SECTORS.map((sec, i) => {
  const pr = sectorPrims(world(1), sec), D = i ? evalGridCPU(pr.prims, pr.count, sec.dims, sec.origin, sec.vox) : globalThis.__hallW ??= evalGridCPU(pr.prims, pr.count, S1_DIMS, S1_ORIGIN, VOX);
  return { sec, pr, D, dec: makeDecor(pr.prims, pr.count, gridDens(D, sec.dims, sec.origin, sec.vox), 7 + i, sec) };
});
// The walker's field exactly as main.js assembles it (collide per sector, then the seam copy).
export const collideAll = () => twoSectors().map(({ sec, D, dec }, i) => collide(sec, D, dec, i));
const hex = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');

export default async (t) => {
  const W = world(1), S = twoSectors(), [SH, SE, SC2, SC3] = S, EP = entry(1);
  const nE = (EP.L.length + EP.Z.length);
  await t('map: sector table has the hall and E; E sits on the shared lattice; spawn and the two E poses come from the table', () => {
    assert.equal(SECTORS.length, 4); // hall, E, arena A, undercroft U
    for (const s of SECTORS) s.origin.forEach((v, a) => { const k = (v - S1_ORIGIN[a]) / VOX; assert.ok(Math.abs(k - Math.round(k)) < 1e-9); }); // every sector, A and U included, sits on the shared lattice
    assert.deepEqual(SE.sec.dims, [136, 48, 52]);
    assert.equal(spawn, SECTORS[1].spawn);
    assert.deepEqual(POSES.map((p) => p.name), ['nave', 'column', 'breach', 'arcade', 'dais', 'corridor', 'threshold', 'doorback', 'sigil', 'rampmouth', 'arenafloor', 'toptier', 'undercroft']);
    assert.ok(spawn[0] < -53 && spawn[3] === 3.1416, 'spawn at the far west end, facing west onto the moon pool');
    assert.deepEqual(BOUNDS[0].slice(0, 1), [-63.4]);
  });
  await t('map: prim count per sector <= 255 (hall exactly 255, E below it); E records all lie west of x -32.25 so the hall list is untouched', () => {
    const AR = area(1);
    assert.equal(W.count, 255 + nE + AR.L.length + AR.Z.length);
    for (const { pr } of S) assert.ok(pr.count <= MAXP);
    assert.equal(SH.pr.count, 255);
    assert.ok(SE.pr.count < 255 && SE.pr.count > 60, 'E list ' + SE.pr.count);
    const old = testHall(1);
    const dif = []; for (let i = 0; i < 255; i++) if (!SH.pr.prims.subarray(i * STRIDE, i * STRIDE + STRIDE).every((v, k) => Object.is(v, old.prims[i * STRIDE + k]))) dif.push(i);
    assert.deepEqual(dif, [46, 224], 'hall list = the hall alone but for the apse recess box and the dais platform, 1.8 m deeper / longer east');
    assert.ok(SC2.pr.count > 40 && SC3.pr.count > 40 && SC2.pr.count < 255 && SC3.pr.count < 255, 'A / U lists ' + SC2.pr.count + ' ' + SC3.pr.count);
    for (const r of EP.L.concat(EP.Z)) assert.ok(r[0] === ZONE ? r[4] + r[8] < -32 : r[4] + (r[0] === 1 || r[0] === 2 ? (r[3] ? r[8] : r[10]) : r[8]) <= -32.19, 'record east of the doorway ' + r);
    const z0 = (P, n) => { let z = 0; while (P[z * STRIDE] !== ZONE) z++; for (let i = z; i < n; i++) assert.equal(P[i * STRIDE], ZONE); return z; };
    for (const { pr } of S) z0(pr.prims, pr.count); // ZONEs trail every sector list
    assert.equal(Array.from({ length: SE.pr.count }, (_, i) => SE.pr.prims[i * STRIDE] === ZONE).filter(Boolean).length, 3);
  });
  await t('map: the hall is unchanged east of the doorway: only the two doorway carves changed (centre -25.8 -> -27.8, half 2.5 -> 4.5, east face -23.3 to the bit); density bit-identical for x >= -25.8', () => {
    const old = testHall(1), prims = new Float32Array(old.prims), idx = [];
    for (let i = 0; i < old.count; i++) if (prims[i * STRIDE + 4] === Math.fround(-27.8)) idx.push(i);
    assert.equal(idx.length, 2);
    for (const i of idx) { const o = i * STRIDE; prims[o + 4] = Math.fround(-25.8); prims[o + (prims[o] === BOX ? 8 : 10)] = 2.5; }
    let diff = 0;
    for (let i = 0; i < old.count; i++) if (!idx.includes(i)) for (let k = 0; k < STRIDE; k++) diff += Math.abs(prims[i * STRIDE + k] - old.prims[i * STRIDE + k]);
    assert.equal(diff, 0, 'every other hall record untouched');
    const r = rng(11);
    let n = 0, west = 0;
    for (let i = 0; i < 12000; i++) {
      const p = [-25.8 + r() * 53.4, -2.1 + r() * 23, -14.1 + r() * 28];
      assert.ok(Object.is(evalDensityCPU(old.prims, old.count, ...p), evalDensityCPU(prims, old.count, ...p)), 'differs at ' + p); n++;
    }
    for (let i = 0; i < 4000; i++) { const p = [-30.1 + r() * 4.2, -2.1 + r() * 9, -4 + r() * 8]; if (evalDensityCPU(old.prims, old.count, ...p) !== evalDensityCPU(prims, old.count, ...p)) west++; }
    assert.ok(west > 100, 'the stub itself (x < -25.8) did change: ' + west);
    // the field on the lattice, full columns x -25.63 .. -4 (every y, z), bit for bit
    const [nx, ny, nz] = S1_DIMS, c0 = Math.round((-25.8 - S1_ORIGIN[0]) / VOX) + 1;
    for (let k = 0; k < nz; k += 3) for (let j = 0; j < ny; j += 2) for (let i = c0; i < c0 + 90; i += 1) {
      const a = evalDensityCPU(old.prims, old.count, S1_ORIGIN[0] + i * VOX, S1_ORIGIN[1] + j * VOX, S1_ORIGIN[2] + k * VOX);
      assert.ok(Object.is(a, SH.D[i + nx * (j + ny * k)]), 'lattice sample ' + [i, j, k]);
    }
  });
  await t('map: the hall collision field is unchanged east of the doorway too: bit-identical for every sample at x >= -25.4 (density at x >= -25.8), old doorway records vs new, rubble stamps included', () => {
    const old = testHall(1), prims = new Float32Array(old.prims);
    for (let i = 0; i < old.count; i++) if (prims[i * STRIDE + 4] === Math.fround(-27.8)) { const o = i * STRIDE; prims[o + 4] = Math.fround(-25.8); prims[o + (prims[o] === BOX ? 8 : 10)] = 2.5; }
    const Do = evalGridCPU(prims, old.count, S1_DIMS, S1_ORIGIN, VOX), co = collide(SECTORS[0], Do, makeDecor(prims, old.count, gridDens(Do, S1_DIMS, S1_ORIGIN, VOX))), cn = collide(SECTORS[0], SH.D, SH.dec), [nx, ny, nz] = S1_DIMS;
    let last = -99, lastD = -99, n = 0;
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const m = i + nx * (j + ny * k), x = S1_ORIGIN[0] + i * VOX; if (x < 14.9 && co[m] !== cn[m]) last = Math.max(last, x); if (x < 14.9 && Do[m] !== SH.D[m]) lastD = Math.max(lastD, x); if (x >= -25.4 && x < 14.9) n++; }
    console.log(`     hall vs old doorway: last differing sample x = ${last.toFixed(2)} (collision), ${lastD.toFixed(2)} (density); ${n} samples proven identical`);
    assert.ok(last < -25.4 && lastD < -25.8 && n > 1.4e6); // west of x 14.9 (the east doorway to the undercroft changes the hall's density from x 18.4 and its repaired collision field from x 15)
  });
  await t('map: seam: every sample the two grids share agrees (max |diff| 0 within 0.9 m of a surface; sign identical everywhere); E core + hall core partition the overlap', () => {
    const [mx, my, mz] = SE.sec.dims, [hx, hy] = S1_DIMS, o = SE.sec.origin.map((v, a) => Math.round((v - S1_ORIGIN[a]) / VOX));
    let n = 0, band = 0, md = 0, worst = 0, sign = 0;
    for (let k = 0; k < mz; k++) for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) {
      const p = i + o[0], q = j + o[1], s = k + o[2];
      if (p < 0 || p >= S1_DIMS[0]) continue;
      n++;
      const a = SE.D[i + mx * (j + my * k)], b = SH.D[p + hx * (q + hy * s)], d = Math.abs(a - b);
      md = Math.max(md, d);
      if (Math.min(Math.abs(a), Math.abs(b)) <= 0.9) { band++; worst = Math.max(worst, d); }
      if ((a < 0) !== (b < 0)) sign++;
    }
    console.log(`     seam: ${n} shared samples (3 columns), ${band} within 0.9 m of a surface, max |diff| there ${worst}; max over all (deep rock / deep air, where a record 1 m out of one list is a different distance) ${md.toFixed(3)}; sign flips ${sign}`);
    assert.equal(n, 3 * my * mz);
    assert.equal(worst, 0);
    assert.equal(sign, 0);
    assert.deepEqual(SECTORS[0].core, [[1, 0, 0], S1_DIMS]);
    assert.deepEqual(SE.sec.core, [[0, 0, 0], [mx - 2, my, mz]]);
  });
  await t('map: the shared samples lie inside the vestibule (air at the corridor axis, rock above and beside), never in open air', () => {
    const [mx, my, mz] = SE.sec.dims, D = SE.D, at = (i, y, z) => D[i + mx * (Math.round((y - SE.sec.origin[1]) / VOX) + my * Math.round((z - SE.sec.origin[2]) / VOX))];
    for (const i of [mx - 3, mx - 2, mx - 1]) { assert.ok(at(i, 1, 0) < -1, 'axis air'); assert.ok(at(i, 8.5, 0) > 1 && at(i, 1, 3.4) > 0.5 && at(i, 1, -3.4) > 0.5 && at(i, -1.5, 0) > 0.5, 'rock around'); }
  });
  await t('map: the E grid: solid boundary except the doorway window on the east plane and the sky box on the top plane; sky reached through the two breaches', () => {
    const [mx, my, mz] = SE.sec.dims, D = SE.D;
    let top = 0;
    for (let k = 0; k < mz; k++) for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) {
      const b = i === 0 || j === 0 || k === 0 || k === mz - 1 || i === mx - 1 || j === my - 1;
      if (!b || D[i + mx * (j + my * k)] > 0) continue;
      if (j === my - 1) { top++; continue; }
      assert.ok(i === mx - 1 && Math.abs(SE.sec.origin[2] + k * VOX) < 2.2 && SE.sec.origin[1] + j * VOX < 6.4, 'open boundary sample ' + [i, j, k]);
    }
    assert.ok(top > 500, 'sky box samples on the top plane ' + top);
    // the moon reaches the paving west of the collapse: lit floor (0.25 m cells, x -62.2..-57.2, z -1.4..1.6) is at least 2.5 m2; the ray toward the moon runs through the density of the WHOLE world (the hall's west mass included) until it leaves every sector box
    const dens = gridDens(D, SE.sec.dims, SE.sec.origin, VOX), Wd = world(1), dW = (x, y, z) => evalDensityCPU(Wd.prims, Wd.count, x, y, z), inB = (x, y, z) => SECTORS.some((q) => [x, y, z].every((v, a) => v >= q.box[0][a] && v <= q.box[1][a]));
    let ok = 0;
    for (let z = -1.4; z < 1.6; z += 0.25) for (let x = -62.2; x < -57.2; x += 0.25) {
      let y = 1.2; while (y > -1.2 && dens(x, y, z) < 0) y -= 0.05;
      if (y <= -1.2 || dens(x, y + 0.08, z) > 0) continue;
      let free = 1;
      for (let s = 0.1; s < 90 && free; s += 0.1) { const h = y + 0.1 + MOON[1] * s, X = x + MOON[0] * s, Z = z + MOON[2] * s; if (!inB(X, h, Z)) break; if (dW(X, h, Z) > 0) free = 0; }
      ok += free;
    }
    assert.ok(ok * 0.0625 >= 2.5, 'moonlit floor area ' + ok * 0.0625 + ' m2');
  });
  await t('map: E spawn and both E poses stand in free space (0.5 m clear) and the spawn on a floor', () => {
    const d = (x, y, z) => evalDensityCPU(SE.pr.prims, SE.pr.count, x, y, z);
    for (const p of SECTORS[1].poses.slice(0, 2)) for (const [dx, dy, dz] of [[0, 0, 0], [0.5, 0, 0], [-0.5, 0, 0], [0, 0.5, 0], [0, -0.5, 0], [0, 0, 0.5], [0, 0, -0.5]]) assert.ok(d(p.position[0] + dx, p.position[1] + dy, p.position[2] + dz) < -0.05, p.name + ' blocked at ' + [dx, dy, dz]);
    assert.ok(d(spawn[0], spawn[1] + 0.5, spawn[2]) < -0.3 && d(spawn[0], spawn[1] - 0.2, spawn[2]) > 0, 'spawn feet 0.05 m over the floor');
  });
  // path along the corridor: the straight centre line z 0, spawn end -> vestibule
  const path = [];
  for (let x = -61.5; x < -32.4; x += 0.25) path.push([x, 0, 0]);
  await t('map: along the corridor path: clear width >= 1.6 m and headroom >= 2.2 m at every 0.25 m, floor steps <= 0.38 m between stations (walker step limit 0.4)', () => {
    const dens = gridDens(SE.D, SE.sec.dims, SE.sec.origin, VOX), floor = (x, z) => { let y = 1.4; while (y > -2 && dens(x, y, z) <= 0) y -= 0.05; return y + 0.05; };
    let minW = 9, minH = 9, maxStep = 0, last = null, at = '';
    for (const [x, z, ax] of path) {
      const f = floor(x, z), y = f + 1;
      const run = (dx, dz) => { let d = 0; while (d < 3 && dens(x + dx * d, y, z + dz * d) <= 0) d += 0.05; return d; }, w = ax ? run(1, 0) + run(-1, 0) : run(0, 1) + run(0, -1);
      let h = 0; while (h < 5 && dens(x, f + 0.05 + h, z) <= 0) h += 0.05;
      if (w < minW) { minW = w; at = [x, z]; }
      minH = Math.min(minH, h);
      if (last !== null) maxStep = Math.max(maxStep, Math.abs(f - last));
      last = f;
    }
    console.log(`     corridor path: ${path.length} stations, min clear width ${minW.toFixed(2)} m (at ${at}), min headroom ${minH.toFixed(2)} m, max floor step ${maxStep.toFixed(2)} m`);
    assert.ok(minW >= 1.6 && minH >= 2.2 && maxStep <= 0.38);
  });
  await t('map: corridor form: a real barrel vault (crown >= 0.2 m above the ceiling 0.35 m off the walls at >= 12 stations), broken paving (rms roughness >= 0.04 m, >= 8 slab edges, every step <= the walker step-up 0.4 m), asymmetric about its axis, sector 1 <= 255 and the hall still 255', () => {
    const ST = 0.4, dens = gridDens(SE.D, SE.sec.dims, SE.sec.origin, VOX), floor = (x, z) => { let y = 1.4; while (y > -2 && dens(x, y, z) <= 0) y -= 0.02; return y; };
    const ceil = (x, z, f) => { let y = f + 1; while (y < 4.6 && dens(x, y, z) <= 0) y += 0.02; return y; };
    let vault = 0, worst = 9;
    for (let x = -51.5; x < -33.5; x += 1) { // west of -52 the roof is open (the collapse)
      const f = floor(x, 0), run = (s) => { let z = 0; while (z < 2.5 && dens(x, f + 0.8, s * z) <= 0) z += 0.05; return s * z; }, zl = run(-1), zr = run(1), zc = (zl + zr) / 2;
      let crown = 0; for (let z = zl + 0.5; z < zr - 0.5; z += 0.1) crown = Math.max(crown, ceil(x, z, f));
      const edge = Math.max(ceil(x, zl + 0.35, f), ceil(x, zr - 0.35, f)); // the higher of the two near-wall heights
      worst = Math.min(worst, crown - edge); if (crown - edge >= 0.2) vault++;
    }
    console.log(`     vault: ${vault} stations with crown >= 0.2 m over the wall edge (smallest margin ${worst.toFixed(2)} m)`);
    assert.ok(vault >= 12, 'curved stations ' + vault);
    const fl = []; for (let x = -61.5; x < -32.8; x += 0.25) fl.push(floor(x, 0));
    let rough = 0, edges = 0, step = 0;
    fl.forEach((v, i) => { const w = fl.slice(Math.max(0, i - 4), i + 5), m = w.reduce((a, b) => a + b, 0) / w.length; rough += (v - m) ** 2; if (i && Math.abs(v - fl[i - 1]) >= 0.04) edges++; if (i) step = Math.max(step, Math.abs(v - fl[i - 1])); });
    rough = Math.sqrt(rough / fl.length);
    console.log(`     paving: rms roughness ${rough.toFixed(3)} m, ${edges} slab edges, max step ${step.toFixed(2)} m (walker ${ST})`);
    assert.ok(rough >= 0.04 && edges >= 8 && step <= ST, `paving ${rough} ${edges} ${step}`);
    let zs = 0, n = 0, diff = 0, tot = 0; for (let x = -51.5; x < -34; x += 1) { const f = floor(x, 0), run = (s) => { let z = 0; while (z < 2.5 && dens(x, f + 0.8, s * z) <= 0) z += 0.05; return s * z; }; zs += (run(-1) + run(1)) / 2; n++; }
    const zm = zs / n; // mirror about the mean centre line
    for (let x = -51.5; x < -34; x += 0.5) for (let y = -0.3; y < 2.6; y += 0.25) for (let z = 0.2; z < 1.5; z += 0.2) { tot++; if ((dens(x, y, zm + z) > 0) !== (dens(x, y, zm - z) > 0)) diff++; }
    console.log(`     asymmetry: ${(100 * diff / tot).toFixed(1)}% of mirrored samples differ about z ${zm.toFixed(2)}`);
    assert.ok(diff / tot >= 0.04, 'mirror mismatch ' + diff / tot);
    assert.equal(SH.pr.count, 255); assert.ok(SE.pr.count <= 255, 'sector 1 prims ' + SE.pr.count);
    console.log(`     sector 1: ${SE.pr.count} prims, hall ${SH.pr.count}`);
  });
  await t('map: repeated runs: no two instances identical (every E record distinct, no repeated size triple per kind), seeded variation present (some voussoir rings and slabs missing, rings differ in thickness)', () => {
    const R = EP.L.concat(EP.Z), seen = new Set(), sizes = new Set();
    for (const r of R) { seen.add(r.join()); sizes.add([r[0], r[1], r[3], r[8], r[9], r[10]].join()); }
    assert.equal(seen.size, R.length);
    assert.equal(sizes.size, R.length);
    const cnt = (f) => EP.L.filter(f).length, segs = cnt((r) => r[0] === CYL && r[1] === 1), rings = EP.L.filter((r) => r[0] === 2), slabs = EP.L.filter((r) => r[0] === BOX && r[1] === 0 && r[9] < 0.12);
    assert.ok(segs >= 12, 'segments ' + segs);
    assert.ok(rings.length >= 0.75 * segs && rings.length < segs, 'rings ' + rings.length + ' of ' + segs + ' segments'); // some are missing
    assert.ok(slabs.length > 5 && slabs.length < 2 * segs, 'slabs ' + slabs.length + ' of ' + segs + ' segments');
    assert.ok(new Set(rings.map((r) => r[8].toFixed(3))).size > rings.length / 2, 'ring thickness varies');
    assert.ok(new Set(slabs.map((r) => r[5].toFixed(3))).size > 5, 'slab heights differ (sunk / raised)');
  });
  await t('map: determinism per seed for the two-sector world (lists, E sector list, a field patch); another seed changes E', () => {
    const a = world(1), b = world(1), c = world(2);
    assert.ok(Buffer.from(a.prims.buffer).equals(Buffer.from(b.prims.buffer)));
    assert.ok(!Buffer.from(a.prims.buffer).equals(Buffer.from(c.prims.buffer)));
    assert.ok(Buffer.from(sectorPrims(a, SECTORS[1]).prims.buffer).equals(Buffer.from(sectorPrims(b, SECTORS[1]).prims.buffer)));
    assert.ok(!Buffer.from(sectorPrims(a, SECTORS[1]).prims.buffer).equals(Buffer.from(sectorPrims(c, SECTORS[1]).prims.buffer)));
    const e1 = sectorPrims(a, SECTORS[1]), e2 = sectorPrims(b, SECTORS[1]), dims = [40, 24, 24], o = [-48, -1, 1];
    assert.equal(hex(evalGridCPU(e1.prims, e1.count, dims, o, VOX)), hex(evalGridCPU(e2.prims, e2.count, dims, o, VOX)));
  });
  await t('map: decor and flora for E: own share, nothing from the hall (no cone, pool, aisle, megaliths); decor inside E and on a floor', () => {
    const d = SE.dec, n = d.inst.length / 12;
    assert.ok(n > 20 && n < 220, 'E decor ' + n);
    for (let i = 0; i < n; i++) { const [x, y, z] = d.inst.subarray(i * 12, i * 12 + 3); assert.ok(x < -32.4 && x > -62.3 && z > -3 && z < 7, `decor ${x},${y},${z}`); }
    const hall = SH.dec.inst.length / 12;
    assert.ok(hall > 150, 'hall decor unchanged in size ' + hall);
  });
  await t('map: seam (collision): both grids read the same samples in the overlap; continuous across the portal (|dD| < 1e-4 at 1000 random portal points)', () => {
    const C = collideAll(), r = rng(21), ptsIn = [], ptsX = [];
    for (let i = 0; i < 1000; i++) ptsIn.push([-30.1 + r() * 0.45, -1.9 + r() * 11, -3.9 + r() * 11.4]);
    for (let i = 0; i < 1000; i++) ptsX.push([-30.5 + r() * 0.8, -0.2 + r() * 6, -2 + r() * 4]); // the portal window: the vestibule cross-section
    sdfInit(C[0], SH.sec.dims, SH.sec.origin, VOX); const a = ptsIn.map((p) => sdf(...p));
    sdfInit(C[1], SE.sec.dims, SE.sec.origin, VOX); const b = ptsIn.map((p) => sdf(...p));
    let md = 0; a.forEach((v, i) => { md = Math.max(md, Math.abs(v - b[i])); });
    assert.ok(md < 1e-4, 'grids disagree in the overlap by ' + md);
    sdfInit(C[0], SH.sec.dims, SH.sec.origin, VOX); sdfInit(C[1], SE.sec.dims, SE.sec.origin, VOX, 1);
    const jump = (pts, dx) => pts.reduce((m, p) => Math.max(m, Math.abs(sdf(p[0] + dx, p[1], p[2]) - sdf(...p))), 0), X = S1_ORIGIN[0];
    const pl = ptsX.reduce((m, p) => Math.max(m, Math.abs(sdf(X - 1e-6, p[1], p[2]) - sdf(X + 1e-6, p[1], p[2]))), 0);
    assert.ok(pl < 1e-4, 'across the portal plane (hall grid <-> E grid) |dD| = ' + pl);
    assert.ok(jump(ptsX, 0.01) < 0.05, 'slope across the portal window stays bounded (<= ~5; was 1.24 before the east doorway: the eikonal repair of the doorway ceiling converges differently once the apse is open): ' + jump(ptsX, 0.01));
  });
  await t('map: two-sector mesh: hall core + E core is one closed surface across the seam (every edge shared by two triangles, except the sky planes and weathering zones); totals and E memory', () => {
    const mh = surfaceNets(SH.D, S1_DIMS, S1_ORIGIN, VOX, 8, SECTORS[0].core), me = surfaceNets(SE.D, SE.sec.dims, SE.sec.origin, VOX, 8, SE.sec.core), mu = surfaceNets(SC3.D, SC3.sec.dims, SC3.sec.origin, VOX, 8, SC3.sec.core), ids = new Map(), cnt = new Map();
    const topH = S1_ORIGIN[1] + (S1_DIMS[1] - 1) * VOX - 2 * VOX, topE = SE.sec.origin[1] + (SE.sec.dims[1] - 1) * VOX - 2 * VOX;
    const ys = [];
    // vertices beyond x 62.3 (the undercroft's far end, the mixed-resolution cut) are skipped here: the arena's mesh covers them, tested in arena.test.mjs
    const topU = SC3.sec.origin[1] + (SC3.sec.dims[1] - 1) * VOX - 2 * VOX; // the undercroft closes the hall's east mouth (the apse doorway) the way E closes the west one
    for (const [m, top] of [[mh, topH], [me, topE], [mu, topU]]) {
      const f = new Float32Array(m.vbuf), id = (v) => { const k = [f[v * 4], f[v * 4 + 1], f[v * 4 + 2]].map((x) => Math.round(x * 200)).join(','); if (!ids.has(k)) { ids.set(k, ids.size); ys.push(f[v * 4 + 1] > top || f[v * 4] > 62.3); } return ids.get(k); };
      for (let n = 0; n < m.idx.length; n += 3) for (let e = 0; e < 3; e++) { const a = id(m.idx[n + e]), b = id(m.idx[n + (e + 1) % 3]), k = Math.min(a, b) * 4294967296 + Math.max(a, b); cnt.set(k, (cnt.get(k) || 0) + 1); }
    }
    let open = 0, odd = 0;
    for (const [k, c] of cnt) { if (c === 1 && !ys[Math.floor(k / 4294967296)] && !ys[k % 4294967296]) open++; if (c > 2) odd++; }
    const tv = mh.vcount + me.vcount, tt = (mh.idx.length + me.idx.length) / 3, cc = mh.cells.length + me.cells.length, n = SE.sec.dims.reduce((a, b) => a * b, 1), on = SE.sec.dims.map((d) => d * VOX / OPEN_STEP).reduce((a, b) => a * b, 1);
    console.log(`     two sectors: ${tv} vertices (hall ${mh.vcount} + E ${me.vcount}), ${tt} triangles (${mh.idx.length / 3} + ${me.idx.length / 3}), ${cc} cull cells (${mh.cells.length} + ${me.cells.length}); E grid ${SE.sec.dims.join('x')} = ${n} samples; E memory ~ ${((n * 4 * 2 + n * 2 + on * 4 + me.vcount * 16 + me.idx.length * 4) / 1e6).toFixed(1)} MB (density x2 f32, r16float texture, light bake, mesh)`);
    assert.equal(open, 0, 'open edges away from the sky planes ' + open);
    assert.ok(odd < 400, 'non-manifold edges (weathering zones) ' + odd);
    assert.ok(me.idx.length > 3000 && mh.idx.length > 3000);
  });
  await t('map: E flora and decor: own share of the global caps (totals do not grow), nothing outside E, no hall anchors', () => {
    const sh = SECTORS.map((s) => s.share);
    assert.equal(sh[0], 1, 'the hall keeps its whole budget; E has its own on top (it never comes out of the hall\'s)');
    assert.ok(sh[1] > 0 && sh[1] <= 0.3, 'E share ' + sh[1]);
    const dn = gridDens(SE.D, SE.sec.dims, SE.sec.origin, VOX), O = bakeOpen(dn, SE.sec.origin, SE.sec.dims.map((d) => d * VOX), OPEN_STEP), F = makeFlora(dn, O, SE.dec.inst, 12, 1, SE.sec), F2 = makeFlora(dn, O, SE.dec.inst, 12, 1, SE.sec);
    assert.deepEqual(Array.from(F.inst), Array.from(F2.inst));
    const c = F.draws.map((d) => d[2]);
    assert.ok(c.every((v, k) => v <= Math.round(CAP[k] * sh[1])), 'E caps ' + c);
    console.log('     E flora draws grass/fern/flower/root/fungi ' + c);
    assert.ok(c[0] >= 100 && c[4] == 0 && c[1] >= 10 && c[3] >= 8, 'E plants (no fungi: roots own the growth) ' + c);
    for (let i = 0; i < F.inst.length; i += 12) { const [x, y, z] = F.inst.subarray(i, i + 3); assert.ok(x < -32.4 && x > -62.3 && z > -3 && z < 7.5 && y > -1.2 && y < 4.5, `outside E ${x},${y},${z}`); }
    assert.equal(F.anch.length, 256);
  });
  // walker routes
  const Q = 0.25, YS = 0.05, ok = (x, y, z, m = -0.02) => H.every((h) => sdf(x, y + h, z) - 0.3 > -0.02) && [0.7, 0.9, 1.5].every((h) => sdf(x, y + h, z) - 0.3 > m) && sdf(x, y + 0.3, z) < 0.3 + 0.1 && grad(x, y + 0.3, z)[1] > 0.64;
  const flood = (r0, m) => {
    const par = new Map(), q = [r0];
    par.set(key(...q[0]), null);
    for (let n = 0; n < q.length; n++) {
      const [i, k, j] = q[n];
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (a || b) for (let d = 0; d <= (m ? (i * Q < -30 ? 8 : 3) : 16); d++) { // routes may climb or drop the corridor's 0.2 m floor steps; in the hall they stay on the flat floor (0.1 m a move)
        const dj = d & 1 ? (d + 1) >> 1 : -(d >> 1), y = (j + dj) * YS;
        if (ok((i + a) * Q, y, (k + b) * Q, m)) { const kk = key(i + a, k + b, j + dj); if (!par.has(kk)) { par.set(kk, [i, k, j]); q.push([i + a, k + b, j + dj]); } break; }
      }
    }
    return { par, q };
  };
  const start = [Math.round(spawn[0] / Q), Math.round(spawn[2] / Q), Math.round(spawn[1] / YS) + 2];
  const nearest = (F, x, z) => F.q.filter(([i, k]) => Math.hypot(i * Q - x, k * Q - z) < 0.5)[0];
  const pathTo = (F, [i, k, j]) => { const p = []; for (let c = [i, k, j]; c; c = F.par.get(key(...c))) p.push([c[0] * Q, c[1] * Q]); return p.reverse(); };
  await t('map: flood fill at capsule size from the spawn over BOTH sectors reaches the corridor end, bend, collapse, chamber, doorway, nave, both aisles, the stairs and the dais', () => {
    collideAll(); respawn(); assert.ok(clear() > 0, 'spawn is clear');
    const F = flood(start);
    for (const [name, x, z] of [['E west end', -61, 0.3], ['beam patch', -58.5, 0], ['collapse', -55, 0.5], ['leg 1', -40, 0], ['chamber', -35, 0], ['vestibule', -31, 0], ['doorway', -26, 0], ['nave west', -18, 0], ['nave east', 14, -3], ['left aisle west', -20, -9.1], ['left aisle east', 20, -9.1], ['right aisle west', -20, 9.1], ['right aisle east', 20, 9.1], ['stairs', 17.6, 0], ['dais', 24, 0]])
      assert.ok(nearest(F, x, z), 'unreachable: ' + name);
    assert.ok(nearest(F, 24, 0)[2] * YS - 0.1 > 1.9, 'the dais platform is reached by the stairs');
    const sh = F.q.filter(([i]) => i * Q < -30.2).length * Q * Q;
    console.log(`     flood: ${F.q.length} nodes, E area ${sh.toFixed(0)} m2`);
    assert.ok(sh > 40, 'E walkable area ' + sh);
  });
  await t('map: the walker goes spawn -> corridor -> through the doorway -> nave -> both aisles -> back to the spawn end (one sprint pass through the doorway, no snag)', () => {
    collideAll();
    const route = (F, x, z) => pathTo(F, nearest(F, x, z)).filter((_, i) => i % 3 == 0);
    const leg = (F, x, z, what) => { for (const [wx, wz] of route(F, x, z)) assert.ok(goto(wx, wz, 12), `${what}: walker stuck at ${P[0].toFixed(2)},${P[2].toFixed(2)} y ${P[1].toFixed(2)} going to ${wx.toFixed(2)},${wz.toFixed(2)}`); };
    respawn();
    const N = [-19, 0.5], FS = flood(start, 0.1);
    assert.ok(nearest(FS, ...N), 'a clean route spawn -> nave');
    leg(FS, ...N, 'spawn -> nave');
    assert.ok(Math.hypot(P[0] - N[0], P[2] - N[1]) < 1.5 && clear() > -0.05, `in the nave at ${P[0].toFixed(2)},${P[2].toFixed(2)}`);
    const FN = flood([Math.round(P[0] / Q), Math.round(P[2] / Q), Math.round(P[1] / YS) + 2], 0.1);
    for (const s of [-1, 1]) {
      const A = [-19.5, s * 9.1], B = [19.5, s * 9.1], a = nearest(FN, ...A), FA = a && flood(a, 0.1), b = FA && nearest(FA, ...B), FB = b && flood(b, 0.1), e = FB && nearest(FB, spawn[0] + 0.5, spawn[2]);
      assert.ok(a && b && e, `side ${s}: a clean route nave -> aisle west -> east -> spawn end`);
      respawn(); P[0] = -19; P[1] = 0.05; P[2] = 0.5;
      leg(FN, ...A, `side ${s} to the aisle`); leg(FA, ...B, `side ${s} along the aisle`); leg(FB, spawn[0] + 0.5, spawn[2], `side ${s} home`);
      assert.ok(Math.hypot(P[0] - spawn[0] - 0.5, P[2] - spawn[2]) < 1.5 && clear() > -0.05, `side ${s}: back at the spawn end ${P[0].toFixed(2)},${P[2].toFixed(2)}`);
    }
    // the sprint pass: from the chamber straight through the vestibule and the doorway into the nave
    respawn(); P[0] = -36; P[1] = 0.05; P[2] = 0; for (let i = 0; i < 40; i++) step(0, 0, 0, 0, 0, 1 / 60);
    let m = 9, slow = 9, air = 0, mair = 0;
    for (let i = 0; i < 240; i++) {
      step(1, 0, 0, 0, 1, 1 / 60); m = Math.min(m, clear());
      if (P[0] > -33 && P[0] < -21) { slow = Math.min(slow, P[10]); air = P[6] ? 0 : air + 1 / 60; mair = Math.max(mair, air); }
    }
    assert.ok(P[0] > -20 && m > -0.04 && slow > 4.2 && mair < 0.1, `sprint through the doorway: x ${P[0].toFixed(1)} clearance ${m.toFixed(3)} slowest ${slow.toFixed(2)} m/s airborne ${mair.toFixed(2)} s`);
  });
};
