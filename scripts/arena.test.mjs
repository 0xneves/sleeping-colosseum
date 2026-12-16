// The undercroft U and the arena A (src/arena.js, ported from the v1 giant tree: area(), the two sector descriptors, sectorPrims over hall + area records). Node only, no field evaluation: record counts, the sector boxes, the list content by hash, the two v2-specific rules (no outer skin, hall apse 0.9), determinism, purity.
// The list pins are v1's own numbers: a scratch script imported the giant tree's layout.js and quality.js (testHall(1, 1) + area, its SECTORS U / A, its sectorPrims) and measured U 69 records (hash 4080933899: 4 hall-origin + 65 area-origin, area part 4184696530) and A 88 (hash 3690504675, all area-origin); the v2 list U is still bit-identical to its number; list A is no longer (it has 90 records since the shelf removal). The box numbers are derived below from the descriptor arithmetic, not from the output.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hallPrims, hallHash, sectorPrims, S1_ORIGIN, VOX } from '../src/hall.js';
import { area, arenaLists, SECTOR, FA } from '../src/arena.js';
import { MAXP, STRIDE, BOX, ZONE } from '../src/layout.js';

const TOPS = [3.25, 3]; // the hall's entrance top at END floor 0 / .25: both occur in the game
// v2 deviation from v1 (two records added to area(): the rock below the open-air box carved out and the arena's ellipse er <= 45 put back, so no rock shelf stands outside the wall on the open side; the west is as it was; U's list is v1's, untouched: arenaLists keeps the disc out of it): v1's own A numbers were 88 / 3690504675 / 3690504675 / 88, so A is 90 records and its hashes are new
const PIN = { count: { U: 69, A: 90 }, hash: { U: 4080933899, A: 2269321620 }, area: { U: 4184696530, A: 2269321620 }, areaN: { U: 65, A: 90 } };
const rec = (L, i) => Array.from(L.prims.subarray(i * STRIDE, i * STRIDE + STRIDE)), recs = (L) => Array.from({ length: L.count }, (_, i) => rec(L, i));
const isSkin = (r) => r[0] == BOX && r[11] < 0;
const pack = (rs) => ({ prims: Float32Array.from(rs.flat()), count: rs.length });
const H = (top) => hallPrims({ top, apse: 0.9 });
// the part of a list that area() made (records equal, float for float, to one of area()'s) and the rest (the hall's)
const split = (L) => { const a = area(1), ks = new Set([...a.L, ...a.Z].map((r) => [...Float32Array.from(r)].join())), rs = recs(L), f = (r) => ks.has(r.join()); return { area: pack(rs.filter(f)), hall: rs.filter((r) => !f(r)) }; };

const run = async (t) => {
  await t('arena: U and A lists: counts within the cap and pinned, no outer skin in either, ZONEs trail, control: the plain sector rule would keep the skin in A', () => {
    for (const top of TOPS) {
      const h = H(top), { U, A } = arenaLists(h);
      assert.ok(isSkin(rec(h, h.count - 1)), 'the hall list ends with the outer skin');
      for (const [n, L] of [['U', U], ['A', A]]) {
        assert.ok(L.count <= MAXP && L.prims.length == L.count * STRIDE, `${top} ${n}: ${L.count} within the cap ${MAXP}`);
        assert.equal(L.count, PIN.count[n], `${top} ${n}: record count`);
        assert.ok(!recs(L).some(isSkin), `${top} ${n}: the outer skin is not in the list`);
        const z = recs(L).findIndex((r) => r[0] == ZONE); assert.ok(z > 0 && recs(L).slice(z).every((r) => r[0] == ZONE), `${top} ${n}: ZONEs trail`);
      }
      assert.ok(recs(sectorPrims(h, { box: SECTOR.A.box })).some(isSkin), `${top}: control: the plain rule over the whole hall list keeps the skin in A's list`);
    }
  });
  await t('arena: sector boxes equal the descriptor arithmetic (hall grid origin + whole .25 cells k, dims x vox), vox / os / lift', () => {
    const lat = [-30.13, -2.13, -14.13], want = { U: [[27.12, 0.37, -12.13], [63.62, 8.87, 11.87]], A: [[61.87, 2.12, -40.13], [156.87, 22.12, 40.87]] };
    assert.deepEqual(S1_ORIGIN, lat); assert.equal(VOX, 0.25);
    for (const [n, k, dims, vox] of [['U', [229, 10, 8], [146, 34, 96], 0.25], ['A', [368, 17, -104], [190, 40, 162], 0.5]]) {
      const S = SECTOR[n];
      assert.deepEqual([S.k, S.dims, S.vox], [k, dims, vox]);
      assert.deepEqual(S.origin, lat.map((v, a) => v + k[a] * 0.25));
      for (let b = 0; b < 2; b++) S.box[b].forEach((v, a) => assert.ok(Math.abs(v - want[n][b][a]) < 1e-9, `${n} box ${b} axis ${a}: ${v} vs ${want[n][b][a]}`));
      S.box[1].forEach((v, a) => assert.ok(Math.abs(v - (S.origin[a] + dims[a] * vox)) < 1e-12));
    }
    assert.deepEqual([SECTOR.U.os, SECTOR.U.lift, SECTOR.A.os], [0.5, 0.45, 1]); assert.equal(SECTOR.A.lift, undefined);
    assert.ok(Math.abs(SECTOR.A.box[0][0] - SECTOR.U.box[1][0] + 1.75) < 1e-9, 'A meets U by 1.75 m (x 61.87 .. 63.62)');
  });
  await t('arena: the respawn pose of A lies inside its box, on or above its floor (the arena floor level FA)', () => {
    const rs = SECTOR.A.rs, [lo, hi] = SECTOR.A.box;
    assert.ok(rs.every((v, a) => v > lo[a] && v < hi[a]), `rs ${rs} inside ${lo} .. ${hi}`);
    assert.ok(rs[1] >= FA && rs[1] - FA < 1, `rs y ${rs[1]} vs the arena floor ${FA}`);
  });
  await t('arena: pinned content hashes of the U and A lists for both hall tops (the entrance and the skin are the only top-dependent hall records and neither reaches U / A: both tops give the same lists); the hall-origin part is the hall list without its skin cut by the sector rule, in order', () => {
    for (const top of TOPS) {
      const h = H(top), L = arenaLists(h), noSkin = pack(recs(h).filter((r) => !isSkin(r)));
      for (const n of ['U', 'A']) {
        assert.equal(hallHash(L[n]), PIN.hash[n], `${top} ${n}: list hash`);
        const s = split(L[n]);
        assert.deepEqual(s.hall, recs(sectorPrims(noSkin, { box: SECTOR[n].box })), `${top} ${n}: hall-origin records = the hall's, cut by the box, same order`);
        assert.equal(s.hall.length + s.area.count, L[n].count, `${top} ${n}: every record is hall- or area-origin`);
      }
    }
  });
  await t('arena: the area()-origin part of each list pinned by its own hash and count (a later hall change cannot hide an area change)', () => {
    for (const top of TOPS) {
      const L = arenaLists(H(top));
      for (const n of ['U', 'A']) { const P = split(L[n]).area; assert.equal(P.count, PIN.areaN[n], `${top} ${n}: area-origin count`); assert.equal(hallHash(P), PIN.area[n], `${top} ${n}: area-origin hash`); }
    }
    const a = area(1); assert.equal(a.L.length + a.Z.length, 145, 'area(1): 144 carve / rock records + 1 ZONE (v1: 142 + 1; the two records of the empty outside)');
  });
  await t('arena: deterministic (two builds give identical bytes), the seed changes area()', () => {
    const x = arenaLists(H(3.25)), y = arenaLists(H(3.25));
    for (const n of ['U', 'A']) assert.ok(Buffer.from(x[n].prims.buffer).equals(Buffer.from(y[n].prims.buffer)), n);
    assert.notDeepEqual(area(2).L, area(1).L);
    assert.deepEqual(area(1), area(1));
  });
  await t('arena: source purity: imports only util.js and layout.js (not the hall module: a hall test lists its importers), no DOM / Math.random', () => {
    const src = readFileSync(new URL('../src/arena.js', import.meta.url), 'utf8');
    assert.deepEqual([...src.matchAll(/^import .* from '(.*)'/gm)].map((q) => q[1]), ['./util.js', './layout.js']);
    assert.ok(!/Math\.random|document\.|window\.|navigator\./.test(src));
  });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('arena.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 90)); } catch (x) { f++; console.log('FAIL', n.slice(0, 90), x.message.slice(0, 500)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
