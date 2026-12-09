// The great hall (src/hall.js, FINALE S2b): the v1 hall's primitives in the hall's local frame, joined to the labyrinth's END door seam (x = W*CELL). Node only: prim count and pinned content, the shared .25 lattice, the seam fields (END sector vs hall sector),
// the core planes, a capsule walk (the real player.step) from the END court through the door to the hall centre, the hall as a unit of rooms.js (roomSector with the records translated by D), the two-grid collision handover (real sdf with both grids), and the source's purity. Every bound is derived from a named constant (the blend radius k of the tunnel record, VOX, the door geometry).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { gen as gen0, HALL, CELL } from '../src/gen.js';
const gen = (s, W, H, lv = 1) => gen0(s, W, H, lv); // the shipped configuration (src/main.js: gen(seed, GRID, GRID, 1)), as scripts/rooms.test.mjs
import { roomsOf, roomSector, hallD, hallId, hallRec, worldBox, VOX, ORG, WR, OVR, CORE_OFF } from '../src/rooms.js';
import { coreOf } from '../src/stream.js';
import { evalDensityCPU, evalGridCPU } from '../src/field.js';
import { collideG, collideAdd, sdfPlugs, sdfInit, sdf } from '../src/sdf.js';
import * as pl from '../src/player.js';
import { MAXP } from '../src/layout.js';
import { SOLID_WGSL } from '../src/shaders.js';
import { hallPrims, hallSector, hallHash, entrance, ENTRANCE_X, S1_ORIGIN, S1_DIMS, CORE_X0, VOX as HVOX } from '../src/hall.js';

const seedOf = (i) => (Math.imul(i + 1, 2654435761) ^ (i * 40503)) >>> 0;
const tm = {}, T = (k, f) => { const t0 = performance.now(), r = f(); tm[k] = (tm[k] || 0) + performance.now() - t0; return r; };
// pinned content hash (FNV-1a over the record bits) of hallPrims for (entrance top in the hall frame: 3.25 = END floor 0, 3.0 = END floor .25) x (apse depth: 0.9 = the finale's deepened apse, 0 = the closed v1 apse)
const PIN = { '3.25/0.9': 3709687743, '3.25/0': 4188796265, '3/0.9': 2410502079, '3/0': 2870736233 };
// the list without its last record, the OUTER SKIN (scripts/hallskin.test.mjs): the seam checks below compare the hall's ENTRANCE against the END's tunnel on the layers straddling the seam, and the skin is a signed distance to its air (base top + 0.5): rock just under the base (y 3.62 vs base 3.75) reads the distance to the base where the END reads its own deep-rock value (tried with the full list: value difference 0.84 at x 79.62, y 3.62; signs and surfaces agree). So they read the list without it
const noSkin = (L) => ({ prims: L.prims.subarray(0, (L.count - 1) * 12), count: L.count - 1 });
const FY_TOP ={ 0: 3.25, 0.25: 3 }; // fin.h (3.25) - the hall's y offset (the END court floor: 0 or .25)
// the tunnel carve box of the END's east door in a field's prim list (world frame for the END sector, hall frame for the hall): the BOX carve whose z extent is the door's, nearest to the seam
const tunnelRec = (P, n, zc, w, x0, x1) => { for (let i = 0; i < n; i++) { const r = P.subarray(i * 12, i * 12 + 12); if (r[0] == 0 && r[1] == 1 && Math.abs(r[6] - zc) < 1e-3 && Math.abs(r[10] - w / 2) < 1e-3 && r[4] > x0 && r[4] < x1) return r; } throw Error('tunnel record not found'); };
// the seeds of the sweep: the first four, then until both END floor heights occur at the north edge door row (0), the south edge row (H-1) and an inner row, twice each
const pick = () => {
  const out = [], need = new Map();
  for (let i = 0; i < 4000; i++) {
    const m = gen(seedOf(i)), kind = m.fin.row == 0 ? 'N' : m.fin.row == m.H - 1 ? 'S' : 'M'; // door row on the north edge (0), the south edge (H-1) or inside
    if (i >= 4 && kind == 'M') continue;
    const fy = roomsOf(m).info[m.end].fy, key = kind + fy;
    if (i < 4 || !need.get(key)) { out.push({ i, m, fy, kind }); need.set(key, 1); }
    if (i >= 4 && ['N0', 'N0.25', 'S0', 'S0.25'].every((k) => need.get(k))) break;
  }
  return out;
};

const run = async (t) => {
  const stats = {};
  let SEL;
  T('pick', () => { SEL = pick(); });
  // F5c: the masonry seed (shaders.js pk) of a hall fragment is v1's prim index. v1's list (97kb-giant/src/layout.js testHall, world(1)) has the two vestibule prims (box, cylinder) at 44, 45 where v2 has the one entrance prim at 44: aligned by (type, op, axis, centre, half sizes), v2 prims 0..43 have v1's index, 45..248 have v1's + 1 (measured with a scratch script importing both lists), and the last five v2 prims are ZONEs (no surface, never a fragment's prim)
  await t('hall: v1 prim-index parity: the entrance is prim 44, the shader adds 1 to the seed of every later hall prim, the tail is ZONEs', () => {
    const L = hallPrims({ top: 3.25, apse: 0.9 }), rec = (i) => Array.from(L.prims.slice(i * 12, i * 12 + 12)), ent = entrance(3.25);
    assert.equal(L.count, 255);
    const at = []; for (let i = 0; i < L.count; i++) if (rec(i).every((v, k) => Math.abs(v - ent[k]) < 1e-6)) at.push(i);
    assert.deepEqual(at, [44], 'the entrance prim index');
    assert.deepEqual([249, 250, 251, 252, 253].map((i) => rec(i)[0]), [5, 5, 5, 5, 5], 'the last five prims are ZONEs');
    assert.deepEqual(rec(43).slice(0, 2), [1, 1], 'prim 43, the last wall niche arch (a CYL carve), is v1\'s 43'); assert.deepEqual(rec(45).slice(0, 2), [0, 1], 'prim 45, the apse recess box, is v1\'s 46');
    assert.ok(SOLID_WGSL.includes('let pk=f32(bi)+select(0.,select(0.,1.,bi>44u),hl);'), 'one index up for every hall prim after the entrance (ZONEs never shade)');
  });
  await t('hall: prim count 255 (= cap 255, the last is the outer skin), pinned content hash for each of the 4 combinations (entrance top 3.25 / 3.0) x (apse 0.9 / 0), the four differ, sector list within the cap', () => {
    const hs = [], got = {};
    for (const [top, ap] of [[3.25, 0.9], [3.25, 0], [3, 0.9], [3, 0]]) {
      const L = hallPrims({ top, apse: ap }), key = `${top}/${ap}`, h = hallHash(L);
      assert.equal(L.count, 255, `${key}: prim count`);
      assert.ok(L.count <= MAXP && L.prims.length == L.count * 12, `${key}: cap ${MAXP}`);
      got[key] = h;
      hs.push(h);
      const S = hallSector(L); assert.ok(S.n <= MAXP && S.n > 200, `${key}: sector list ${S.n}`);
      assert.equal(S.n, L.count, `${key}: the sector list keeps every record`); assert.deepEqual(S.prims, L.prims, `${key}: ... in order (a dropped record before 44 would shift every masonry seed)`);
    }
    assert.ok(JSON.stringify(got) == JSON.stringify(PIN), `pinned content hashes: got ${JSON.stringify(got)}`);
    assert.equal(new Set(hs).size, 4, 'the four combinations are four different lists');
    assert.deepEqual(hallPrims({ top: 3.25, apse: 0.9 }).prims, hallPrims({ top: 3.25, apse: 0.9 }).prims, 'deterministic');
    // the entrance is the ONLY difference between two tops, the apse depth moves only the apse records: nothing else of the list depends on either
    const a = hallPrims({ top: 3.25, apse: 0 }), b = hallPrims({ top: 3, apse: 0 }), diff = [];
    for (let i = 0; i < a.count; i++) if (a.prims.subarray(i * 12, i * 12 + 12).some((v, q) => v != b.prims[i * 12 + q])) diff.push(i);
    assert.deepEqual(diff, [44, 254], `top changes the entrance and the skin's base only, changed ${diff}`);
    assert.deepEqual([...a.prims.subarray(44 * 12, 45 * 12)], [...Float32Array.from(entrance(3.25))], 'it is the entrance record');
    assert.ok([...a.prims.subarray(254 * 12, 255 * 12)].every((v, q) => q == 5 ? Math.abs(v - 3.75) < 1e-6 && Math.abs(b.prims[254 * 12 + 5] - 3.5) < 1e-6 : v == b.prims[254 * 12 + q]), 'the skin differs between the two tops only in its base height (top + 0.5)');
    const c = hallPrims({ top: 3.25, apse: 0.9 }), dd = [];
    for (let i = 0; i < a.count; i++) if (a.prims.subarray(i * 12, i * 12 + 12).some((v, q) => v != c.prims[i * 12 + q])) dd.push(i);
    assert.equal(dd.length, 2, `the apse depth changes the apse recess and the dais platform only, changed ${dd}`);
    stats.cnt = `255 prims, sector list ${hallSector(a).n}, hashes ${hs.join(' ')}`;
  });
  await t(`hall: the lattice, ${SEL.length} seeds (END floor 0 and .25): (hall sector origin + D - ORG) / VOX is an integer vector`, () => {
    assert.equal(HVOX, VOX);
    const fys = new Set();
    for (const { m, fy } of SEL) {
      const D = hallD(m); fys.add(D[1]);
      S1_ORIGIN.forEach((o, a) => { const k = (o + D[a] - ORG[a]) / VOX; assert.ok(Math.abs(k - Math.round(k)) < 1e-9, `seed ${m.seed}: axis ${a}: ${k}`); });
      assert.equal(D[1], fy);
    }
    assert.deepEqual([...fys].sort(), [0, 0.25], 'both END floor heights seen');
    assert.deepEqual(S1_DIMS, [232, 96, 112]);
  });
  let SEAM = '';
  await t(`hall: the seam, ${SEL.length} seeds: END sector field vs hall field on the sample layers straddling x = W*CELL inside the socket window: same sign everywhere, same value (within k/4) wherever |d| <= VOX; the entrance record is the END's tunnel record`, () => {
    let nS = 0, nV = 0, worst = 0, tolS = 0;
    for (const { m, fy, kind } of SEL) T('seam', () => {
      const D = hallD(m), F = m.fin, E = F.x, o = m.rooms[m.end], s = roomSector(m, o.id), dE = (x, y, z) => evalDensityCPU(s.prims, s.n, x, y, z), at = `seed ${m.seed} (row ${F.row}, ${kind}, fy ${fy})`;
      const top = F.h - D[1], L = hallPrims({ top, apse: 0 }), H = hallSector(noSkin(L)), dH =(x, y, z) => evalDensityCPU(H.prims, H.n, x - D[0], y - D[1], z - D[2]);
      assert.equal(top, FY_TOP[fy], `${at}: the entrance top`);
      // the same record kind and parameters (world frame): kind, op, blend k, axis, corner round, floor, top, width, centre line; x runs further west in the hall (it starts inside the END socket)
      const rE = tunnelRec(s.prims, s.n, F.z, F.w, E - 2, E), rH = tunnelRec(L.prims, L.count, 0, F.w, -27, -24);
      assert.ok([0, 1, 2, 3, 7, 11].every((q) => rE[q] == rH[q]) && Math.abs(rE[5] - (rH[5] + D[1])) < 1e-6 && Math.abs(rE[9] - rH[9]) < 1e-6 && rE[6] == rH[6] + D[2] && rE[10] == rH[10], `${at}: the entrance is not the END's tunnel record: ${[...rE]} vs ${[...rH]}`);
      assert.ok(Math.abs(rE[5] + rE[9] - F.h) < 1e-6 && Math.abs(rE[5] - rE[9] - fy) < 1e-6, `${at}: tunnel floor / top ${rE[5] - rE[9]} / ${rE[5] + rE[9]} (END fy ${fy}, fin.h ${F.h})`);
      // TOL = k / 4, the largest shift of the zero level of the polynomial smooth min of blend radius k (the weathering noise, <= 2 x 0.006 m in the two fields' different coordinates, is inside it)
      const TOL = rE[2] / 4; tolS = TOL; assert.equal(rH[2] / 4, TOL);
      const kx = Math.floor((E - ORG[0]) / VOX + 1e-9), xl = ORG[0] + kx * VOX, xs = [xl - VOX, xl, xl + VOX];
      assert.ok(xl < E && xl + VOX > E, `${at}: layers ${xl} / ${xl + VOX} straddle the plane ${E}`);
      const j0 = Math.ceil((fy - 1 - ORG[1]) / VOX - 1e-9), j1 = Math.floor((F.h + 1 - ORG[1]) / VOX + 1e-9), k0 = Math.ceil((F.z - F.w / 2 - 1 - ORG[2]) / VOX - 1e-9), k1 = Math.floor((F.z + F.w / 2 + 1 - ORG[2]) / VOX + 1e-9);
      for (const x of xs) for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) {
        const y = ORG[1] + j * VOX, z = ORG[2] + k * VOX, a = dE(x, y, z), b = dH(x, y, z);
        nS++;
        assert.ok((a < 0) == (b < 0), `${at}: sign differs at ${[x, y, z]}: END ${a}, hall ${b}`);
        if (Math.abs(a) <= VOX || Math.abs(b) <= VOX) { const e = Math.abs(a - b); nV++; worst = Math.max(worst, e); assert.ok(e <= TOL, `${at}: value differs by ${e} (> ${TOL}) at ${[x, y, z]}: END ${a}, hall ${b}`); }
      }
    });
    assert.ok(nV > 500, `value comparisons: ${nV}`);
    SEAM = `${SEL.length} seeds (rows ${[...new Set(SEL.map((q) => q.m.fin.row))].sort((a, b) => a - b)}), ${nS} samples compared in sign, ${nV} (|d| <= ${VOX}) in value, worst value difference ${worst.toExponential(2)} m, tolerance k/4 = ${tolS} m`;
    stats.seam = SEAM;
  });
  await t('hall: the core planes: the END core hi plane equals the hall core lo plane (no gap, no overlap), on the shared lattice, the first sample plane at or past the seam', () => {
    for (const { m } of SEL) {
      const D = hallD(m), o = m.rooms[m.end], s = roomSector(m, o.id), c = coreOf(s, o), hi = s.origin[0] + c[1][0] * VOX, H = hallSector(hallPrims({ top: m.fin.h - D[1], apse: 0 })), lo = D[0] + H.origin[0] + H.core[0][0] * VOX;
      assert.equal(H.core[0][0], CORE_X0);
      assert.ok(Math.abs(hi - lo) < 1e-9, `seed ${m.seed}: END core hi ${hi} vs hall core lo ${lo}`);
      assert.ok(lo >= m.fin.x - 1e-9 && lo < m.fin.x + VOX && Math.abs(D[0] + HALL.x0 - m.fin.x) < 1e-9, `seed ${m.seed}: core plane ${lo}, seam ${m.fin.x}`);
      assert.ok(H.core[1].every((v, a) => v == S1_DIMS[a]) && H.core[0][1] == 0 && H.core[0][2] == 0, 'the rest of the core is the whole grid');
    }
  });
  let WALK = '';
  await t('hall: a capsule (the real player.step) walks from the END court through the door to the hall centre on a sub-box of the field (x < W*CELL from the END sector, x >= W*CELL from the hall): arrives, never respawned, never stuck, floor flat', () => {
    const picks = [...SEL.filter((q) => q.fy == 0).slice(0, 2), ...SEL.filter((q) => q.fy == 0.25).slice(0, 2)];
    let steps = 0, maxDy = 0, nSamp = 0, step = [];
    for (const { m, fy } of picks) T('walk', () => {
      const D = hallD(m), F = m.fin, E = F.x, o = m.rooms[m.end], s = roomSector(m, o.id), at = `seed ${m.seed} (fy ${fy})`;
      const L = hallPrims({ top: F.h - D[1], apse: 0 }), H = hallSector(L);
      const i0 = Math.ceil((E - 5 - ORG[0]) / VOX), i1 = Math.floor((D[0] + 2 - ORG[0]) / VOX), j0 = Math.ceil((fy - 1 - ORG[1]) / VOX), j1 = Math.floor((fy + 4 - ORG[1]) / VOX), k0 = Math.ceil((F.z - 5 - ORG[2]) / VOX), k1 = Math.floor((F.z + 5 - ORG[2]) / VOX);
      const dims = [i1 - i0 + 1, j1 - j0 + 1, k1 - k0 + 1], origin = [ORG[0] + i0 * VOX, ORG[1] + j0 * VOX, ORG[2] + k0 * VOX], G = new Float32Array(dims[0] * dims[1] * dims[2]);
      for (let k = 0, n = 0; k < dims[2]; k++) for (let j = 0; j < dims[1]; j++) for (let i = 0; i < dims[0]; i++, n++) {
        const x = origin[0] + i * VOX, y = origin[1] + j * VOX, z = origin[2] + k * VOX;
        G[n] = x < E ? evalDensityCPU(s.prims, s.n, x, y, z) : evalDensityCPU(H.prims, H.n, x - D[0], y - D[1], z - D[2]);
      }
      nSamp += G.length;
      const SB = { dims, origin, vox: VOX }, g = collideG(SB, G); let r; while (!(r = g.next()).done); collideAdd(SB, r.value, false); sdfPlugs([]);
      pl.setWorld(worldBox(m), [0, -100, 0]); // the page's own respawn box (src/main.js); a respawn would put the feet at y -100
      pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [E - 4.5, fy + 0.02, F.z]; pl.P[11] = pl.P[1] + 1.7;
      for (let it = 0; it < 30; it++) pl.step(0, 0, 0, 0, 0, 1 / 60);
      assert.ok(pl.P[6] == 1 && Math.abs(pl.P[1] - fy) < 0.1, `${at}: settled on the END floor (y ${pl.P[1]})`);
      const way = [[-25, 0], [-21, 0], [-14, 3.8], [-4, 3.8], [0, 0]].map(([x, z]) => [D[0] + x, D[2] + z]); // door, nave west end, round the rubble heap on the +z side (it fills z -3.8 .. 1.8 near x -6), hall centre
      let crossed = null;
      for (const w of way) {
        let best = 1e9, stall = 0, px = pl.P[0], n = 0;
        for (; n < 60 * 30; n++) {
          const dx = w[0] - pl.P[0], dz = w[1] - pl.P[2], dist = Math.hypot(dx, dz);
          if (dist < 0.45) break;
          px = pl.P[0]; pl.step(1, 0, Math.atan2(dz, dx), 0, 0, 1 / 60); steps++;
          assert.ok(pl.P[1] > -50 && Math.abs(pl.P[0] - px) < 0.2 && Math.abs(pl.P[1] - fy) < 0.6, `${at}: respawned / fell / jumped at ${[pl.P[0], pl.P[1], pl.P[2]]}`);
          maxDy = Math.max(maxDy, Math.abs(pl.P[1] - fy));
          if (crossed == null && pl.P[0] > E) crossed = pl.P[1] - fy;
          if (dist < best - 0.01) { best = dist; stall = 0; } else if (++stall > 180) assert.fail(`${at}: stuck ${dist.toFixed(2)} m from the waypoint ${w} at ${[pl.P[0], pl.P[1], pl.P[2]]}`);
        }
        assert.ok(n < 60 * 30, `${at}: did not reach ${w}`);
      }
      step.push(crossed);
      assert.ok(Math.hypot(pl.P[0] - D[0], pl.P[2] - D[2]) < 0.5 && pl.P[6] == 1, `${at}: not at the hall centre: ${[pl.P[0], pl.P[2]]}`);
    });
    assert.ok(picks.length >= 2 && new Set(picks.map((q) => q.fy)).size == 2 && maxDy < 0.12, `${picks.length} seeds walked, floor deviation ${maxDy}`);
    WALK = `${picks.length} seeds (END fy ${picks.map((q) => q.fy)}), sub-box ${(nSamp / picks.length / 1000).toFixed(0)}k samples, ${steps} steps (${(steps / 60).toFixed(0)} s of walking), max floor deviation ${maxDy.toFixed(3)} m (y above the END floor when the feet pass the plane: ${step.map((v) => v.toFixed(3))}): the 0.25 floor step is absent (hall floor = D y = END fy)`;
    stats.walk = WALK;
  });
  await t(`hall: the unit in rooms.js, ${SEL.length} seeds (END floor 0 and .25): roomSector(m, hallId) = the hall sector translated by D (dims, origin on the lattice, core from the seam plane, records = hallPrims with only the centres moved by D, <= MAXP), the END <-> hall core planes agree, the seam fields agree with the translated records at world p`, () => {
    let nV = 0, worst = 0, worstF = 0;
    for (const { m, fy } of SEL) {
      const D = hallD(m), F = m.fin, id = hallId(m), s = roomSector(m, id), at = `seed ${m.seed} (fy ${fy})`, top = F.h - D[1], L = hallPrims({ top, apse: 0 }), H = hallSector(L);
      assert.equal(id, m.rooms.length, 'the hall id is one past the last room');
      assert.equal(roomSector(m, id), s, 'cached');
      assert.deepEqual(s.dims, S1_DIMS); assert.equal(s.vox, VOX);
      S1_ORIGIN.forEach((o, a) => assert.ok(Math.abs(s.origin[a] - (o + D[a])) < 1e-9, `${at}: origin axis ${a}`));
      assert.deepEqual(s.core, H.core); assert.ok(s.n == H.n && s.own == H.n && s.n <= MAXP && s.prims.length == s.n * 12, `${at}: ${s.n} records`);
      for (let i = 0; i < s.n; i++) for (let q = 0; q < 12; q++) assert.ok(Math.abs(s.prims[i * 12 + q] - (H.prims[i * 12 + q] + (q >= 4 && q < 7 ? D[q - 4] : 0))) < 1e-4, `${at}: record ${i} field ${q}`); // only the centre (fields 4-6) moves by D
      const o = m.rooms[m.end], se = roomSector(m, o.id), hr = hallRec(m);
      assert.equal(coreOf(s, hr), s.core);
      assert.ok(Math.abs(se.origin[0] + coreOf(se, o)[1][0] * VOX - (s.origin[0] + s.core[0][0] * VOX)) < 1e-9, `${at}: END core hi plane = hall core lo plane`);
      assert.ok([hr.x * CELL - F.x, (hr.x + hr.w) * CELL - (D[0] + HALL.x1), hr.z * CELL - (F.z + HALL.z0), (hr.z + hr.d) * CELL - (F.z + HALL.z1)].every((v) => Math.abs(v) < 1e-9), `${at}: footprint ${hr.x},${hr.w},${hr.z},${hr.d}`);
      // the seam at world p: END sector vs the translated hall records (and vs the same records at p - D): within k/4 of the tunnel record's blend radius, as the untranslated check above
      const rE = tunnelRec(se.prims, se.n, F.z, F.w, F.x - 2, F.x), TOL = rE[2] / 4, kx = Math.floor((F.x - ORG[0]) / VOX + 1e-9), xl = ORG[0] + kx * VOX;
      const j0 = Math.ceil((fy - 1 - ORG[1]) / VOX - 1e-9), j1 = Math.floor((F.h + 1 - ORG[1]) / VOX + 1e-9), k0 = Math.ceil((F.z - F.w / 2 - 1 - ORG[2]) / VOX - 1e-9), k1 = Math.floor((F.z + F.w / 2 + 1 - ORG[2]) / VOX + 1e-9);
      for (const x of [xl - VOX, xl, xl + VOX]) for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) {
        const y = ORG[1] + j * VOX, z = ORG[2] + k * VOX, a = evalDensityCPU(se.prims, se.n, x, y, z), b = evalDensityCPU(s.prims, s.n - 1, x, y, z, false, D), c = evalDensityCPU(H.prims, H.n - 1, x - D[0], y - D[1], z - D[2]); // n - 1: without the skin (its last record). With the full list the check still fails at the layers just below the skin's base (y 3.62 vs base 3.75): the skin is a signed distance to its air, so rock there reads the distance to the base (0.13) where the END reads its own (0.97) - a capped deep-rock value, the sign and the surface agree
        assert.ok((a < 0) == (b < 0), `${at}: sign differs at ${[x, y, z]}: END ${a}, hall ${b}`);
        if (Math.abs(a) <= VOX || Math.abs(b) <= VOX) { nV++; worst = Math.max(worst, Math.abs(a - b)); assert.ok(Math.abs(a - b) <= TOL, `${at}: value differs by ${Math.abs(a - b)} (> ${TOL}) at ${[x, y, z]}`); }
        if (Math.abs(b) <= VOX) { worstF = Math.max(worstF, Math.abs(b - c)); assert.ok(Math.abs(b - c) <= TOL, `${at}: translated records at world p vs the hall frame at p - D differ by ${Math.abs(b - c)} at ${[x, y, z]}`); }
      }
    }
    assert.ok(nV > 500, `value comparisons ${nV}`);
    stats.unit = `${SEL.length} seeds, END vs translated hall at world p: ${nV} values, worst ${worst.toExponential(2)} m; world p vs p - D: worst ${worstF.toExponential(2)} m (k/4 = 0.025)`;
  });
  // P2 (fidelity F4): the hall's weathering noise is evaluated in the hall's LOCAL frame (field.js `off` = D): the same field in every maze. Local points away from the entrance (x > -18, where the entrance prim lives), near the surface, compared across mazes with different door rows and both END floor heights.
  await t('hall: the field at local points is the same in every maze (noise frame = the hall\'s, off = D), and differs from the world-frame noise', () => {
    let s = 777; const rnd = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296, pts = Array.from({ length: 3000 }, () => [-18 + 40 * rnd(), 12 * rnd(), -11 + 22 * rnd()]);
    const run = SEL.map(({ m }) => { const D = hallD(m), sc = roomSector(m, hallId(m)); return { row: m.fin.row, fy: D[1], v: pts.map(([x, y, z]) => evalDensityCPU(sc.prims, sc.n, x + D[0], y + D[1], z + D[2], false, D)), w: pts.map(([x, y, z]) => evalDensityCPU(sc.prims, sc.n, x + D[0], y + D[1], z + D[2])) }; });
    assert.ok(new Set(run.map((r) => r.row)).size >= 2 && new Set(run.map((r) => r.fy)).size >= 2, 'the seeds differ in door row and END floor height');
    let worst = 0, n = 0, wd = 0;
    for (const r of run.slice(1)) pts.forEach((p, i) => { const a = run[0].v[i], b = r.v[i]; if (Math.abs(a) > 3 && Math.abs(b) > 3) return; n++; worst = Math.max(worst, Math.abs(a - b)); wd = Math.max(wd, Math.abs(r.w[i] - run[0].w[i])); });
    assert.ok(n > 1000 && worst < 2e-3, `hall field across ${run.length} mazes: ${n} values, worst ${worst}`);
    assert.ok(wd > 0.01, `the world-frame noise would differ between mazes (worst ${wd}): the check can fail`);
    stats.same = `${run.length} mazes, ${n} local values, worst ${worst.toExponential(2)} m (world-frame noise: ${wd.toExponential(2)} m)`;
  });
  let HAND = '';
  await t('hall: TWO-GRID COLLISION HANDOVER: the END grid and the hall grid (real collideG / collideAdd, both registered, in both orders, overlapping about 4 m round the seam) - the hall grid owns x past its core plane, so the END grid\'s closed plug (tunnel ends .5 m past the seam) is never read: clearance at the door, and the real player.step walks END court -> door -> hall centre and back; a grid registered WITHOUT a core is the negative control (plug read, walker blocked); the clearance at the ownership plane (x = seam + CORE_OFF) is >= 2 walker radii - k/4 at 0.05 / 0.10 / 0.12 / 0.14 / 0.25 m past the seam, and the walker hugs each side wall of the passage both ways', () => {
    const R = +/const R = ([\d.]+)/.exec(readFileSync(new URL('../src/player.js', import.meta.url), 'utf8'))[1], picks = [...SEL.filter((q) => q.fy == 0).slice(0, 2), ...SEL.filter((q) => q.fy == 0.25).slice(0, 2)];
    let steps = 0, maxDy = 0, nSamp = 0, ov = 0, plug = 0, minC = 1e9, hugs = 0;
    const reg = (m, fy, order, cored) => { // END sector grid + the hall sector (a window of it round the route: same origin x, same lattice, the sector's own core) as the engine registers them
      const D = hallD(m), F = m.fin, o = m.rooms[m.end], se = roomSector(m, o.id), hs = roomSector(m, hallId(m));
      const j0 = Math.ceil((fy - 1 - hs.origin[1]) / VOX - 1e-9), j1 = Math.floor((fy + 4.5 - hs.origin[1]) / VOX), k0 = Math.ceil((F.z - 5.5 - hs.origin[2]) / VOX - 1e-9), k1 = Math.floor((F.z + 5.5 - hs.origin[2]) / VOX), i1 = Math.floor((D[0] + 3 - hs.origin[0]) / VOX),
        dims = [i1 + 1, j1 - j0 + 1, k1 - k0 + 1], origin = [hs.origin[0], hs.origin[1] + j0 * VOX, hs.origin[2] + k0 * VOX], SH = { dims, origin, vox: VOX, ...cored && { core: [[hs.core[0][0], 0, 0], dims] } };
      const mkG = (S, prims, n) => { const g = collideG(S, evalGridCPU(prims, n, S.dims, S.origin, S.vox)); let r; while (!(r = g.next()).done); return r.value; };
      const gE = mkG(se, se.prims, se.n), gH = mkG(SH, hs.prims, hs.n);
      nSamp += gE.length + gH.length;
      if (order == 'END first') { collideAdd(se, gE, false); collideAdd(SH, gH, true); } else { collideAdd(SH, gH, false); collideAdd(se, gE, true); }
      sdfPlugs([]);
      ov = Math.min(se.origin[0] + (se.dims[0] - 1) * VOX, SH.origin[0] + (SH.dims[0] - 1) * VOX) - Math.max(se.origin[0], SH.origin[0]);
      return { D, F, E: F.x, SH };
    };
    // negative control: no core on the hall grid = the first containing grid wins (END first), the END's plug is read inside the tunnel mouth
    for (const { m, fy } of picks.slice(0, 2)) { const { E, F } = reg(m, fy, 'END first', false); const c = sdf(E + OVR - 0.02, fy + 0.9, F.z); plug = Math.min(plug || 9, c); assert.ok(c < R, `seed ${m.seed}: no-core control reads clearance ${c} at the tunnel mouth (expected the plug, < ${R})`);
      pl.setWorld(worldBox(m), [0, -100, 0]); pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [E - 4.5, fy + 0.02, F.z]; pl.P[11] = pl.P[1] + 1.7;
      let far = -1e9; for (let it = 0; it < 60 * 8; it++) { pl.step(1, 0, 0, 0, 0, 1 / 60); far = Math.max(far, pl.P[0]); }
      assert.ok(far < E + OVR, `seed ${m.seed}: the control walker reached x ${far - E} m past the seam (the END's tunnel ends ${OVR} m past it, closed)`); }
    for (const order of ['END first', 'hall first']) for (const { m, fy } of picks.slice(0, order == 'END first' ? 4 : 2)) {
      const { D, F, E, SH } = reg(m, fy, order, true), at = `seed ${m.seed} (fy ${fy}, ${order})`;
      assert.ok(ov > 3.5 && ov < 4.5, `${at}: the two grids overlap by ${ov} m`);
      for (let x = E - 1; x <= E + 3; x += 0.25) assert.ok(sdf(x, fy + 0.9, F.z) > R, `${at}: clearance ${sdf(x, fy + 0.9, F.z)} at x ${x - E} m from the seam, door centre line, belt height`); // a 0.3 m capsule fits through the door, no plug
      // THE OWNERSHIP PLANE: west of seam + CORE_OFF the END grid answers, with its closed end OVR past the seam. Bound: >= 2 R - k/4 (the radius itself, one more for the grad probe / weathering / blend slack; k/4 = the blend's largest zero-level shift); read at belt and head height, on the door axis and 1 m either side
      { const se = roomSector(m, m.rooms[m.end].id), TOL = tunnelRec(se.prims, se.n, F.z, F.w, E - 2, E)[2] / 4, lim = 2 * R - TOL;
        assert.ok(R == WR && Math.abs(CORE_OFF - (SH.origin[0] + SH.core[0][0] * VOX - E)) < 1e-9, `${at}: the plane offset ${CORE_OFF} / radius ${WR}`);
        for (const dx of [0.05, 0.1, 0.12, 0.14, 0.25]) for (const dz of [0, 1, -1]) for (const dy of [0.9, 1.5]) { const c = sdf(E + dx, fy + dy, F.z + dz); minC = Math.min(minC, c); assert.ok(c >= lim, `${at}: clearance ${c} < ${lim} (2 R - k/4) at ${dx} m past the seam, dz ${dz}, dy ${dy}`); } }
      // the real walker hugs each side wall of the 4 m passage (centre 1.65 m off the axis = R + .05 from the wall), hall -> END court and END court -> hall: never respawned, never stuck, the lateral line held
      for (const [x0, x1, yaw, nm] of [[E + 3, E - 4.5, Math.PI, 'hall -> court'], [E - 4.5, E + 3, 0, 'court -> hall']]) for (const side of [1, -1]) {
        const z0 = F.z + side * (F.w / 2 - R - 0.05); pl.setWorld(worldBox(m), [0, -100, 0]); pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [x0, fy + 0.02, z0]; pl.P[11] = pl.P[1] + 1.7;
        for (let it = 0; it < 30; it++) pl.step(0, 0, 0, 0, 0, 1 / 60);
        let n = 0; for (; n < 60 * 20 && (x1 - pl.P[0]) * Math.sign(x1 - x0) > 0.3; n++) { pl.step(1, 0, yaw, 0, 0, 1 / 60); assert.ok(pl.P[1] > -50 && Math.abs(pl.P[1] - fy) < 0.6 && Math.abs(pl.P[2] - z0) < 0.2, `${at}: ${nm}, side ${side}: respawned / fell / left the wall line at ${[pl.P[0], pl.P[1], pl.P[2]]}`); }
        assert.ok(n < 60 * 20 && pl.P[6] == 1, `${at}: ${nm}, side ${side}: stuck at x ${pl.P[0] - E} after ${n} steps`); hugs++;
      }
      pl.setWorld(worldBox(m), [0, -100, 0]);
      pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [E - 4.5, fy + 0.02, F.z]; pl.P[11] = pl.P[1] + 1.7;
      for (let it = 0; it < 30; it++) pl.step(0, 0, 0, 0, 0, 1 / 60);
      assert.ok(pl.P[6] == 1 && Math.abs(pl.P[1] - fy) < 0.1, `${at}: settled on the END floor (y ${pl.P[1]})`);
      const out = [[-25, 0], [-21, 0], [-14, 3.8], [-4, 3.8], [0, 0]].map(([x, z]) => [D[0] + x, D[2] + z]), way = [...out, ...out.slice(0, -1).reverse(), [E - 4.5, F.z]]; // there: door, nave west end, round the rubble heap, hall centre; and back to the END court
      let crossed = 0, back = 0;
      for (const w of way) {
        let best = 1e9, stall = 0, px = pl.P[0], n = 0;
        for (; n < 60 * 30; n++) {
          const dx = w[0] - pl.P[0], dz = w[1] - pl.P[2], dist = Math.hypot(dx, dz);
          if (dist < 0.45) break;
          px = pl.P[0]; pl.step(1, 0, Math.atan2(dz, dx), 0, 0, 1 / 60); steps++;
          assert.ok(pl.P[1] > -50 && Math.abs(pl.P[0] - px) < 0.2 && Math.abs(pl.P[1] - fy) < 0.6, `${at}: respawned / fell / jumped at ${[pl.P[0], pl.P[1], pl.P[2]]}`);
          maxDy = Math.max(maxDy, Math.abs(pl.P[1] - fy));
          if (pl.P[0] > E + 0.7) crossed = 1;
          if (crossed && pl.P[0] < E - 0.5) back = 1;
          if (dist < best - 0.01) { best = dist; stall = 0; } else if (++stall > 180) assert.fail(`${at}: stuck ${dist.toFixed(2)} m from the waypoint ${w} at ${[pl.P[0], pl.P[1], pl.P[2]]}`);
        }
        assert.ok(n < 60 * 30, `${at}: did not reach ${w}`);
      }
      assert.ok(crossed && back && Math.hypot(pl.P[0] - (E - 4.5), pl.P[2] - F.z) < 0.5 && pl.P[6] == 1, `${at}: crossed ${crossed}, back ${back}, ends at ${[pl.P[0], pl.P[2]]}`);
    }
    assert.ok(maxDy < 0.12, `floor deviation ${maxDy}`);
    sdfInit(new Float32Array(8), [2, 2, 2], [0, 0, 0], 1, false); sdfPlugs([]); // leave a neutral grid behind
    assert.equal(hugs, 4 * 4 + 2 * 4, 'wall-hugging walks: 4 seeds END first + 2 hall first, 2 directions x 2 sides');
    HAND = `${picks.length} seeds, both orders, ownership-plane clearance min ${minC.toFixed(3)} m (bound 2 R - k/4 = ${(2 * R - 0.025).toFixed(3)}, R ${R}), ${hugs} wall-hugging walks, grids ${(nSamp / 1000).toFixed(0)}k samples in all, overlap ${ov.toFixed(2)} m, ${steps} steps there and back, max floor deviation ${maxDy.toFixed(3)} m; no-core control: clearance ${plug.toFixed(2)} m at the tunnel mouth (the plug)`;
    stats.hand = HAND;
  });
  await t('hall: source purity: imports only util.js and layout.js, no DOM / Math.random, and only rooms.js imports it (the page builds the hall since ce343b8, but through rooms.js: stream.js and main.js never import hall.js)', () => {
    const src = readFileSync(new URL('../src/hall.js', import.meta.url), 'utf8');
    assert.deepEqual([...src.matchAll(/^import .* from '(.*)'/gm)].map((q) => q[1]), ['./util.js', './layout.js']);
    assert.ok(!/Math\.random|document\.|window\.|navigator\./.test(src));
    const by = readdirSync(new URL('../src/', import.meta.url)).filter((f) => f.endsWith('.js') && f != 'hall.js' && /hall\.js/.test(readFileSync(new URL('../src/' + f, import.meta.url), 'utf8')));
    assert.deepEqual(by, ['rooms.js'], `importers ${by}`);
  });
  console.log(`     hall: ${stats.cnt}\n     hall: seam ${stats.seam}\n     hall: walk ${stats.walk}\n     hall: unit ${stats.unit}\n     hall: handover ${stats.hand}\n     hall time ms: ` + Object.entries(tm).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(', '));
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('hall.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 90)); } catch (x) { f++; console.log('FAIL', n.slice(0, 90), x.message.slice(0, 500)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
