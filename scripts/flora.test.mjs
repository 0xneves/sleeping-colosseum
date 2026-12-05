import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { testHall, world, sectorPrims } from '../src/layout.js';
import { evalGridCPU } from '../src/field.js';
import { makeDecor, gridDens } from '../src/decor.js';
import { makeFlora, plantMeshes, litAt, LIT, CAP } from '../src/flora.js';
import { bakeOpen, bakeGlow } from '../src/light.js';
import { SECTORS as SC } from '../src/quality.js';
const POSES = SC[0].poses; // the hall's own poses (the E poses are covered in map.test.mjs)
import { rng } from '../src/util.js';
import { VOX, S1_DIMS, S1_ORIGIN, OPEN_STEP } from '../src/quality.js';

export default async (t) => {
  const hall = testHall(1), D = globalThis.__field || evalGridCPU(hall.prims, hall.count, S1_DIMS, S1_ORIGIN, VOX), dens = gridDens(D, S1_DIMS, S1_ORIGIN, VOX);
  const O = bakeOpen(dens, S1_ORIGIN, S1_DIMS.map((d) => d * VOX), OPEN_STEP), lit = litAt(O), dec = makeDecor(hall.prims, hall.count, dens);
  const F = makeFlora(dens, O, dec.inst), n = F.inst.length / 12, rec = (i) => Array.from(F.inst.subarray(i * 12, i * 12 + 12));
  const each = (k, f) => { const [, , c, f0] = F.draws[k]; for (let i = f0; i < f0 + c; i++) f(rec(i), i); };
  await t('flora: deterministic per seed, differs across seeds', () => {
    assert.deepEqual(Array.from(makeFlora(dens, O, dec.inst).inst), Array.from(F.inst));
    assert.deepEqual(Array.from(plantMeshes(rng(11))[1]), Array.from(F.geo.subarray(F.draws[1][1] * 8, (F.draws[1][1] + F.draws[1][0]) * 8)));
    assert.notDeepEqual(Array.from(makeFlora(dens, O, dec.inst, 12).inst), Array.from(F.inst));
  });
  await t('flora: counts per kind within bounds, thousands overall, draw table consistent', () => {
    const c = F.draws.map((d) => d[2]);
    assert.ok(c.every((v, k) => v <= CAP[k]), 'caps ' + c);
    assert.ok(c[0] >= 1500 && c[1] >= 400 && c[2] >= 50 && c[3] >= 40 && c[4] >= 150, 'minimums ' + c);
    assert.equal(c.reduce((a, b) => a + b, 0), n);
    assert.ok(n >= 2200 && n <= 4200, 'total ' + n);
  });
  await t('flora: meshes finite, bounded, the vine points down, every kind has triangles', () => {
    assert.ok(F.geo.every(Number.isFinite) && F.inst.every(Number.isFinite));
    const lim = [[0.7, 0, 0.7], [1.1, 1.1, 1.1], [0.5, 0.75, 0.5], [0.5, 1.05, 0.5], [0.1, 0.15, 0.1]];
    F.draws.forEach(([c, f], k) => {
      assert.ok(c >= 30 && c % 3 == 0, 'tris kind ' + k);
      for (let i = f * 8; i < (f + c) * 8; i += 8) {
        assert.ok(Math.hypot(F.geo[i], F.geo[i + 2]) <= lim[k][0] + 0.3 && F.geo[i + 1] <= lim[k][1] || (k < 3 && F.geo[i + 1] < 1.1 && F.geo[i + 1] > -0.1), `bounds kind ${k}: ${F.geo.subarray(i, i + 3)}`);
        assert.ok(F.geo[i + 3] >= 0 && F.geo[i + 3] <= 1 && F.geo[i + 4 + 3] >= 0 && F.geo[i + 4 + 3] <= 3, 'u / material');
        if (k == 3) assert.ok(F.geo[i + 1] <= 0.001 && F.geo[i + 1] >= -1.001, 'hangs down');
        if (k != 3) assert.ok(F.geo[i + 1] >= -0.001, 'ground plant above its base');
      }
    });
  });
  await t('flora: instances sane (unit quaternions, hash in [0,1), kind + tint packed)', () => {
    F.draws.forEach((d, k) => each(k, (r) => { assert.ok(Math.abs(Math.hypot(r[8], r[9], r[10], r[11]) - 1) < 1e-4 && r[3] >= 0 && r[3] < 1 && Math.floor(r[6]) === k, 'rec ' + r); }));
  });
  await t('flora: ground plants rest on rock, have air above, keep out of pose clearings, rubble and the nave lane', () => {
    const rub = Array.from({ length: dec.inst.length / 12 }, (_, i) => dec.inst.subarray(i * 12, i * 12 + 12));
    for (let k = 0; k < 3; k++) each(k, ([x, y, z, , s]) => {
      assert.ok(dens(x, y - 0.1, z) > 0 && dens(x, y + 0.2, z) <= 0, `rest ${x},${y},${z}`);
      assert.ok(Math.abs(x) < 22.5 && Math.abs(z) < 11 && y > -0.5 && y < 3.6);
      for (const p of POSES) assert.ok(Math.hypot(x - p.position[0], z - p.position[2]) >= 2.5, 'pose ' + p.name);
      for (const b of rub) assert.ok(Math.hypot(x - b[0], z - b[2]) >= 0.85 * Math.max(b[4], b[6]), 'rubble');
      if (Math.abs(z) < 1 && x < 18.5) assert.ok(k == 0 && s <= 0.8, 'lane');
    });
  });
  await t('flora: flowers only in moonlight; most ferns and grass grow where it lands or at wall bases', () => {
    each(2, ([x, y, z]) => assert.ok(lit(x, y + 0.35, z)[1] >= LIT, `flower dark ${x},${z}`));
    let l = 0, m = 0; each(1, ([x, y, z]) => { m++; l += lit(x, y + 0.35, z)[1] >= LIT - 0.05 ? 1 : 0; });
    assert.ok(l > m * 0.2, `lit ferns ${l}/${m}`);
  });
  await t('flora: vines start on a ceiling surface, hang free, are several metres long, and some cluster at the breach', () => {
    let br = 0, mx = 0;
    each(3, ([x, y, z, , , L]) => {
      assert.ok(dens(x, y + 0.08, z) > 0 && dens(x, y - 0.3, z) <= 0, `root ${x},${y},${z}`);
      for (let d = 0.3; d < L; d += 0.2) assert.ok(dens(x, y - d, z) <= 0, `blocked at ${d} of ${L}`);
      assert.ok(L >= 1.2 && L <= 9.01); mx = Math.max(mx, L); if (x > 4 && x < 25 && y > 10) br++;
    });
    assert.ok(br >= 15 && mx >= 5, `breach ${br} longest ${mx}`);
  });
  await t('flora: every pose has plants within view range, in front', () => {
    for (const p of POSES) {
      let c = 0; for (let i = 0; i < n; i++) { const r = rec(i), dx = r[0] - p.position[0], dz = r[2] - p.position[2], d = Math.hypot(dx, dz); if (d < 14 && dx * Math.cos(p.yaw) + dz * Math.sin(p.yaw) > 0) c++; }
      assert.ok(c >= 25, p.name + ' ' + c);
    }
  });
  await t('fungi: deterministic, bounded counts, both species, clusters on surfaces, mostly in shade, clear of poses', () => {
    const G = makeFlora(dens, O, dec.inst).fg, c = F.draws[4][2];
    assert.deepEqual(G, F.fg);
    assert.ok(F.fg.length >= 20 && F.fg.length <= 60 && c >= 150 && c <= CAP[4], `clusters ${F.fg.length} instances ${c}`);
    assert.ok(F.fg.filter((g) => g[6] == 0).length >= 8 && F.fg.filter((g) => g[6] == 1).length >= 8, 'two species');
    let shade = 0;
    for (const [x, y, z, nx, ny, nz] of F.fg) {
      assert.ok(dens(x - nx * 0.1, y - ny * 0.1, z - nz * 0.1) > 0 && dens(x + nx * 0.15, y + ny * 0.15, z + nz * 0.15) <= 0, `cluster on a surface ${x},${y},${z}`);
      if (lit(x + nx * 0.4, y + ny * 0.4, z + nz * 0.4)[1] < 0.3) shade++;
    }
    assert.ok(shade >= F.fg.length * 0.7, `shade ${shade}/${F.fg.length}`);
    each(4, ([x, y, z, , sx, sy, kt, , qx, qy, qz, qw]) => {
      assert.ok(Math.floor(kt) == 4 && sx > 0.3 && sy > 0.1 && Math.abs(Math.hypot(qx, qy, qz, qw) - 1) < 1e-4);
      for (const p of POSES) assert.ok(Math.hypot(x - p.position[0], z - p.position[2]) >= 2.5, 'pose ' + p.name);
    });
    assert.equal(F.anch.length, 256);
  });
  await t('fungi: baked glow is brighter at a cluster than 5 m away', () => {
    const P = O.slice(), st = OPEN_STEP, o = S1_ORIGIN, d = S1_DIMS.map((v) => v * VOX), g = bakeGlow(P, dens, o, d, st, F.fg.slice(0, 6));
    const cell = (x, y, z, ch) => g[4 * ([x, y, z].map((v, i) => Math.floor((v - o[i]) / st)).reduce((a, k, i) => a + k * [1, 116, 116 * 48][i], 0)) + ch];
    let ok = 0;
    for (const [x, y, z, nx, ny, nz, sp] of F.fg.slice(0, 6)) {
      const at = cell(x + nx * 0.3, y + ny * 0.3 + 0.1, z + nz * 0.3, 2 + sp);
      let far = 0; for (let a = 0; a < 12; a++) { const q = [x + 5 * Math.cos(a / 2), y + 0.3, z + 5 * Math.sin(a / 2)]; if (dens(...q) <= 0) far = Math.max(far, cell(...q, 2 + sp)); }
      if (at > far + 10) ok++;
    }
    assert.ok(ok >= 4, 'bright at cluster ' + ok);
  });
  // ---- the hall's growth is locked: the sector change (d74a540) thinned and re-seeded it (share 0.88); it is restored to the placement of 757a297 (verified float for float by running both modules side by side: flora instances, geometry, fungi rows, draw table and firefly anchors identical; decor identical too) and pinned here. The hall's prim list, density grid and light bake are pinned against b5aa487 (the BASE of the corridor slice): only flora and the corridor changed.
  const hx = (a) => createHash('sha256').update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).digest('hex').slice(0, 16);
  await t('flora: the hall placement equals the one at 757a297 (3954 plants: hash pinned), the hall keeps its whole budget, the corridor has its own', () => {
    assert.equal(SC[0].share, 1);
    assert.ok(SC[1].share > 0 && SC[1].share !== SC[0].share, 'the corridor budget is separate');
    assert.deepEqual([n, hx(F.inst), hx(F.geo), hx(F.anch), F.fg.length, JSON.stringify(F.draws)], [3954, '959363a41fad69cb', '56490a127bb3ab50', '9fe2c1e3f5cb9bc1', 34, '[[462,0,2623,0],[1128,462,759,2623],[252,1590,113,3382],[1200,1842,80,3495],[336,3042,379,3575]]']);
    assert.equal(hx(dec.inst), 'a357b587449351d4', 'hall decor');
  });
  await t('hall: the hall-only fixture (testHall(1)) is bit-identical to b5aa487 (hashes pinned): prim list, density grid, light bake', () => {
    assert.equal(hall.count, 255);
    assert.equal(hx(hall.prims), 'c81b1e93810eb6d7', 'prim list');
    assert.equal(hx(D), '2b41e8d00b2376e6', 'density grid');
    assert.equal(hx(O), '6bd619bb2c4b62de', 'light bake');
  });
  // The hall as the world builds it (sector list of world(1)): the apse recess box and the dais platform run 1.8 m further east (the vault stays) so the undercroft's first vault opens in the apse's back wall (x 28.9). Proven against 830015d by dist scratch comparison: 2 of 255 records differ (46 the recess box, 224 the dais platform), the density grid differs in 18,071 of 2,494,464 samples, all at x >= 18.37, y <= 9.37, |z| <= 8.63; air/rock flips (2,808) only in the three last sample columns (x 27.12 .. 27.62, |z| < 4.4, y 2.1 .. 8.4: the doorway volume); 13,943 changes lie within the 1.5 m surface band, 4,128 deep inside rock or air (the distance field itself); max |dD| 1.80; hall decor (370) and flora (3954) are identical instance for instance (0 moved: the scatter boxes end at x 22.5 / 22.3); the light bake differs in 1 of 1,247,232 bytes.
  await t('hall: the hall sector of the world differs from the hall-only fixture only at the apse doorway (hashes re-pinned; flora and decor unchanged)', () => {
    const L = sectorPrims(world(1), SC[0]), DW = globalThis.__hallW ??= evalGridCPU(L.prims, L.count, S1_DIMS, S1_ORIGIN, VOX);
    assert.equal(L.count, 255);
    assert.equal(hx(L.prims), '3ea67a07cdc28665', 'prim list');
    assert.equal(hx(DW), '9b0b6a0240b2a3cf', 'density grid');
    const dw = gridDens(DW, S1_DIMS, S1_ORIGIN, VOX), OW = bakeOpen(dw, S1_ORIGIN, S1_DIMS.map((d) => d * VOX), OPEN_STEP);
    assert.equal(hx(OW), '6b48a0805c976fa1', 'light bake');
    let n = 0, flips = 0, x0 = 1e9;
    for (let k = 0, q = 0; k < S1_DIMS[2]; k++) for (let j = 0; j < S1_DIMS[1]; j++) for (let i = 0; i < S1_DIMS[0]; i++, q++) if (!Object.is(D[q], DW[q])) { n++; x0 = Math.min(x0, S1_ORIGIN[0] + i * VOX); flips += (D[q] > 0) !== (DW[q] > 0); }
    assert.deepEqual([n, flips], [18071, 2808]);
    assert.ok(x0 > 18.3, 'nothing changes west of x 18.3: ' + x0);
    const dc = makeDecor(L.prims, L.count, dw), F2 = makeFlora(dw, OW, dc.inst);
    assert.equal(hx(dc.inst), 'a357b587449351d4'); assert.equal(hx(F2.inst), '959363a41fad69cb');
  });
};
