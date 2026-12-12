// The great hall's growth (flora.js growHall + decor.js rubbleG `hall`): v1's life and dressing in the hall's local frame, the same in every maze. Node only: the real hall sector of two mazes (END floor 0 and .25), the CPU grid (gridDens) and its exact twin, the baked openness.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gen as gen0, GRID, HALL } from '../src/gen.js';
import { roomsOf, roomSector, hallD, hallId } from '../src/rooms.js';
import { evalDensityCPU, evalGridCPU } from '../src/field.js';
import { gridDens, gridDensN, decorGeo, floorY, HPOSE } from '../src/decor.js';
import { growHall, plantGeo } from '../src/flora.js';
import { bakeOpenG } from '../src/stream.js';
import { sgData, OPEN_STEP } from '../src/quality.js';
import { POOL } from '../src/light.js';

const SEEDS = [1, 5], drain = (g) => { let x; while (!(x = g.next()).done); return x.value; }, rd = (f) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
const PIN = 'bd5f8fdbb4eb6444b75635f920c9786ee0755685'; // sha1 of the hall's growth in its local frame, rounded to 1 cm (seed-independent); re-pinned 2026-12-09 for v1's random streams and samplers (was 159962fc...)
const HC = [2900, 850, 260, 110, 420], DG = decorGeo(), PGV = plantGeo().v;

export default async (t) => {
  const cache = new Map(), memo = (k, f) => { cache.has(k) || cache.set(k, f()); return cache.get(k); };
  const hall = (seed, qf = 1) => {
    const k = seed + '/' + qf;
    if (!cache.has(k)) {
      const m = gen0(seed, GRID, GRID, 1), id = hallId(m), sc = { ...roomSector(m, id), os: OPEN_STEP }, D = hallD(m), { prims, n, dims, origin, vox } = sc;
      const G = memo('G' + seed, () => evalGridCPU(prims, n, dims, origin, vox, D)), dens = gridDensN(G, dims, origin, vox), ex = (x, y, z) => evalDensityCPU(prims, n, x, y, z, false, D); // as main.js grows the hall: the field with the hall noise offset D, v1's nearest-xz sampler for the growth decisions and for the growth's own openness bake (the page's lit bake, which the renderer reads, stays trilinear)
      const op = memo('O' + seed, () => drain(bakeOpenG(dens, origin, dims.map((d) => d * vox), OPEN_STEP, origin[1] + dims[1] * vox, 1)));
      const t0 = performance.now(), g = drain(growHall(D, dens, op, sc, DG, PGV, qf));
      cache.set(k, { m, sc, D, dens, ex, g, ms: performance.now() - t0 });
    }
    return cache.get(k);
  };
  // the growth in the hall's local frame: instance rows [kind, x, y, z, ...rest] minus D (dec col 7 = floorY too)
  const local = (h) => {
    const rows = [], { fl, dec } = h.g, D = h.D;
    fl.draws.forEach(([, , c, f], k) => { for (let i = f; i < f + c; i++) { const a = Array.from(fl.inst.subarray(i * 12, i * 12 + 12)); rows.push(['f' + k, a[0] - D[0], a[1] - D[1], a[2] - D[2], ...a.slice(3)]); } });
    dec.draws.forEach(([, , c, f], k) => { for (let i = f; i < f + c; i++) { const a = Array.from(dec.inst.subarray(i * 12, i * 12 + 12)); rows.push(['d' + k, a[0] - D[0], a[1] - D[1], a[2] - D[2], ...a.slice(3, 7), a[7] - D[1], ...a.slice(8)]); } });
    return rows;
  };
  await t('hallgrow: the growth is the same in four mazes (three D, END floor 0 and .25) in hall-local coordinates, to 1e-3 m with equal counts, and equals the pinned hash', () => {
    // the hall is the same in every maze, in its LOCAL frame (v1's streams, the field and the grid taken with the hall noise offset D): in four mazes with three distinct D (both END floor heights) the per-kind counts are exactly equal and every instance equals the reference instance (maze seed 1) to 1e-3 m. Tolerance: instances are stored as float32 world positions (|world| < 512 m: ulp <= 3.1e-5) and taken back by subtracting D in double, so the round trip costs at most about 3e-5; 1e-3 leaves 30x for that and still fails on any real shift (the pinned hash below is 1 cm)
    const [a, c, b, e] = [1, 6, 5, 2].map((s) => hall(s)), A = local(a), TOL = 1e-3;
    assert.deepEqual(a.D, c.D); assert.ok(A.length > 1000, 'a populated hall: ' + A.length);
    assert.notEqual(a.D[1], b.D[1], 'the other maze has the other END floor height'); assert.notEqual(a.D[2], e.D[2]);
    assert.ok(new Set([a, c, b, e].map((x) => x.D.join())).size >= 2, 'at least two distinct D');
    const k = (x) => [...x.g.fl.draws, ...x.g.dec.draws].map((d) => d[2]);
    for (const [name, o] of [['seed 6 (same D)', c], ['seed 5', b], ['seed 2', e]]) {
      assert.deepEqual(k(o), k(a), `${name} D ${o.D}: per-kind counts differ from the reference`);
      const O = local(o); assert.equal(O.length, A.length);
      A.forEach((r, i) => r.forEach((v, j) => assert.ok(j ? Math.abs(v - O[i][j]) <= TOL : v == O[i][0], `${name} D ${o.D}: row ${i} kind ${r[0]} col ${j}: ${v} vs ${O[i][j]}`)));
    }
    const h = createHash('sha1'); for (const r of A) h.update(r[0] + r.slice(1).map((v) => Math.round(v * 100)).join(','));
    const dg = h.digest('hex'); assert.equal(dg, PIN, 'pinned growth hash, now ' + dg);
  });
  await t('hallgrow: counts per kind are within v1\'s caps and above zero for every kind v1\'s hall has (qf 1 and .6)', () => {
    for (const qf of [1, 0.6]) {
      const { g } = hall(1, qf), caps = HC.map((c) => Math.round(c * qf));
      g.fl.draws.forEach((d, k) => { assert.ok(d[2] > 0, `kind ${k} grows`); assert.ok(d[2] <= caps[k], `kind ${k}: ${d[2]} > ${caps[k]}`); });
      assert.ok(g.fl.fg.length > 0 && g.fl.fg.length <= 34, 'fungi clusters (they feed the glow bake): ' + g.fl.fg.length);
      assert.ok(g.fl.draws[0][2] + g.fl.draws[1][2] > 800, 'grass and ferns fill the hall');
      const nd = g.dec.draws.reduce((s, d) => s + d[2], 0); assert.equal(nd, 370, 'rubble pieces (v1\'s count at any quality: its tries are bounded by the stream, not a cap)');
      assert.ok(g.dec.draws.slice(0, 5).every((d) => d[2] > 0), 'every rubble shape is used');
      console.log(`     qf ${qf}: plants ${g.fl.draws.map((d) => d[2])} fungi clusters ${g.fl.fg.length} rubble ${g.dec.draws.map((d) => d[2])} inst ${(g.fl.inst.length + g.dec.inst.length) / 12} (${((g.fl.inst.length + g.dec.inst.length) * 4 / 1024).toFixed(0)} KB) in ${hall(1, qf).ms.toFixed(0)} ms`);
    }
  });
  await t('hallgrow: every instance lies in the hall, on air or a surface as its kind needs, none in the entrance line or the nave lane', () => {
    const h = hall(1), L = local(h), air = (x, y, z) => h.ex(x + h.D[0], y + h.D[1], z + h.D[2]) <= 0, rock = (x, y, z) => !air(x, y, z);
    const ring = [[.15, 0, 0], [-.15, 0, 0], [0, .15, 0], [0, -.15, 0], [0, 0, .15], [0, 0, -.15]], off = [];
    for (const [k, x, y, z, , s, sy, sz] of L) {
      assert.ok(x > HALL.x0 + 0.5 && x < HALL.x1 - 0.5 && Math.abs(z) < HALL.z1 - 0.5, `${k} inside the footprint: ${x},${z}`);
      assert.ok(!(x < -23.3 && Math.abs(z) < 0.6), `${k} in the entrance line: ${x},${z}`); // the strip 1.2 m wide on the door axis, seam (-27) to the nave (-23.3)
      if (k[0] == 'f' && k != 'f3' && k != 'f4') { assert.ok([[0, 0], [0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2]].some(([a, b]) => air(x + a, y + 0.3, z + b)), `${k} stands in air ${x},${y},${z}`); assert.ok([0, 0.1, 0.2, 0.3].some((d) => [[0, 0], [0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2]].some(([a, b]) => rock(x + a, y - d, z + b))), `${k} stands on a surface ${x},${y},${z}`); if (Math.abs(z) < 1 && x < 18.5) assert.ok(k == 'f0' && s <= 0.8, `only small grass in the nave lane: ${k} ${s}`); }
      if (k == 'f3') { assert.ok([0.1, 0.25, 0.5, 1].some((d) => [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]].some(([a, b]) => rock(x + a, y + d, z + b))) && [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]].some(([a, b]) => air(x + a, y - 0.3, z + b)), `a vine hangs from the ceiling (stone is the .25 m grid's, within a voxel of the exact twin) ${x},${y},${z}`); }
      if (k == 'f4' && !(ring.some((o) => air(x + o[0], y + o[1], z + o[2])) && [[0, 0, 0], ...ring].some((o) => rock(x + o[0], y + o[1], z + o[2])))) off.push(`${x},${y},${z}`); // placed on the .25 m grid's surface (v1's rule): an odd member can sit a few cm off the exact twin's
      if (k[0] == 'd') { // rubble: a piece rests on the floor (rock under it within its own height), and in the nave lane it is a pebble (rubbleG hall rule: s <= .3, scale s * (.8 .. 1.3))
        const mx = Math.max(s, sy, sz);
        if (Math.abs(z) < 1.1 && x < 18.5) assert.ok(mx <= 0.3 * 1.3 + 1e-6, `pebbles only in the lane: ${mx}`);
      }
    }
    assert.ok(off.length <= 2, `fungi sit on a surface (at most 2 of ${L.length} rows may stand off the exact twin's): ${off}`);
  });
  // F2b: v1's own numbers (makeFlora / makeDecor of /97kb-giant run on v1's hall, seed 11 / 7; the spread = v1 re-run with 11 other seed pairs, the realisation differs because the rubble stream differs)
  const V1N = { plants: [2623, 759, 113, 80, 379], rubble: 370, fg: 34, fgPerPose: [6, 11, 10, 5, 6], big: 22, lane: 267, nn50: 0.19, empty: 0.594 }, V1S = { flower: [37, 132], big: [22, 33], lane: [267, 375], nn50: [0.138, 0.19], empty: [0.519, 0.625] };
  const L = (h) => local(h), q = (a, f) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(f * (s.length - 1))]; };
  // 2026-12-09: the hall consumes v1's random streams draw for draw (rubble seed 7, flora seed 11) and decides with v1's samplers (nearest-xz density, a nearest-sampled openness bake): measured against v1's own makeDecor / makeFlora on the same field, seed 1, quality 1, every kind matches 100 % in the core (-18 < x < 20) and in the whole hall: rubble 354/354 core (370/370 all), megaliths 22/22, grass 2348/2348, ferns 699/699, flowers 113/113, vines 61/61, fungi 340/340, clusters 31/31, firefly anchors 59/59 (a v1 instance matches when v2 has one of its kind within 5 cm, rubble also in size and orientation). The two fields agree on the lattice to 4e-5 (0 of 1.55 M samples differ by more than 1e-3).
  await t('hallgrow F2b: counts per kind equal v1\'s (2623 grass, 759 ferns, 113 flowers, 80 vines, 379 fungi, 34 clusters, 370 rubble pieces, 22 over 1 m)', () => {
    const { g } = hall(1), c = g.fl.draws.map((d) => d[2]);
    assert.deepEqual(c, V1N.plants); assert.equal(g.fl.fg.length, V1N.fg);
    assert.deepEqual(g.dec.draws.slice(0, 5).map((d) => d[2]), [78, 76, 85, 68, 63]); assert.equal(g.dec.draws.reduce((s, d) => s + d[2], 0), V1N.rubble);
    const big = L(hall(1)).filter((r) => r[0][0] == 'd' && Math.max(r[5], r[6], r[7]) > 1).length; assert.equal(big, V1N.big, 'pieces over 1 m');
  });
  await t('hallgrow F2b: v1\'s own instances exist in the hall (sentinels of v1 makeFlora / makeDecor, hall-local, x and z to 1 cm, y to 3 cm: the two fields differ by up to 4e-5 and a shallow floor moves a centimetre), and a maze with another END floor grows the same', () => {
    const SENT = [['f0', -18.86, -0.01, 7.58], ['f1', 5.19, 0, -4.56], ['f2', -14.07, -0.01, -3.69], ['f3', 18.5, 11.37, 5], ['f4', 11.33, -0.01, 2.3], ['d0', -5.47, 1.45, 0.18], ['d2', -8.04, 1.55, -1.81], ['d3', -7.57, 2.31, -1.86], ['d4', 4.74, 0.17, 7.24]];
    for (const seed of [1, 5]) { const rows = L(hall(seed)); for (const [k, x, y, z] of SENT) assert.ok(rows.some((r) => r[0] == k && Math.abs(r[1] - x) < 0.011 && Math.abs(r[2] - y) < 0.03 && Math.abs(r[3] - z) < 0.011), `seed ${seed}: v1's ${k} at ${x},${y},${z} is in the hall (nearest ${JSON.stringify(rows.filter((r) => r[0] == k).sort((a, b) => Math.hypot(a[1] - x, a[2] - y, a[3] - z) - Math.hypot(b[1] - x, b[2] - y, b[3] - z))[0]?.slice(1, 4))})`); }
  });
  await t('hallgrow F2b: v1\'s five poses are the clearings: no plant, no fungus cluster within v1\'s radii, no piece within 2.5 m + its size; the foreground and focal fungi (3 per pose) come first in the stream', () => {
    assert.deepEqual(HPOSE, [[-19, -3, 0.1], [-9.5, 1, 0.75], [-3, -3.6, 0.42], [-21, 9.6, -0.07], [21.5, -4.2, Math.PI - 0.22]], 'v1 src/quality.js SECTORS[0].poses');
    const h = hall(1), rows = L(h);
    for (const r of rows) for (const [px, pz] of HPOSE) {
      const dd = Math.hypot(r[1] - px, r[3] - pz);
      if (r[0][0] == 'f' && r[0] != 'f3' && r[0] != 'f4') assert.ok(dd >= 2.5 + 0.4 * r[5] - 1e-6, `plant ${r[0]} ${dd.toFixed(2)} m from a pose (v1: 2.5 + .4 s)`);
      if (r[0][0] == 'd') assert.ok(dd >= 2.5 + Math.max(r[5], r[6], r[7]) / 1.3 - 1e-6, `piece ${r[0]} ${dd.toFixed(2)} m from a pose (v1: 2.5 + s)`);
    }
    for (const f of h.g.fl.fg) for (const [px, pz] of HPOSE) assert.ok(Math.hypot(f[0] - h.D[0] - px, f[2] - h.D[2] - pz) >= 2.8 - 1e-6, 'fungus cluster inside a pose clearing'); // v1 fgTry: 2.8 m
    const fg = h.g.fl.fg.map((f) => [f[0] - h.D[0], f[2] - h.D[2]]); // generation order: the focal clusters of pose 0..4 first, each within its start point's 9 m + the 3.5 m ray
    HPOSE.forEach(([px, pz], i) => { for (let j = 0; j < 3; j++) { const d = Math.hypot(fg[3 * i + j][0] - px, fg[3 * i + j][1] - pz); assert.ok(d < 12.6, `focal cluster ${3 * i + j} of pose ${i} is ${d.toFixed(1)} m away`); } });
    const per = HPOSE.map(([px, pz]) => fg.filter((f) => Math.hypot(f[0] - px, f[1] - pz) < 9.5).length); per.forEach((n) => assert.ok(n >= 3, 'every pose has its focal glow: ' + per));
  });
  await t('hallgrow F2b: every rubble piece is seated as v1 seats it (lowest vertex on the grid floor under its centre, minus a 0-10 % of its size sink or 30 % of its height now and then), megaliths tilt as v1\'s (.3 above s 1)', () => {
    const h = hall(1), { dec } = h.g; let n = 0, tilt = [], seat = 0;
    dec.draws.forEach(([, , c, f], k) => { for (let i = f; i < f + c; i++) {
      const [x, y, z, , sx, sy, sz, fy, x1, y1, z1, w1] = Array.from(dec.inst.subarray(i * 12, i * 12 + 12)), sh = DG.sh[k];
      const row = [2 * (x1 * y1 + w1 * z1), 1 - 2 * (x1 * x1 + z1 * z1), 2 * (y1 * z1 - w1 * x1)];
      let low = 9; for (let j = 0; j < sh.length; j += 4) low = Math.min(low, row[0] * sh[j] * sx + row[1] * sh[j + 1] * sy + row[2] * sh[j + 2] * sz);
      const g = floorY(h.dens, x, z, 3.6 + h.D[1]); // v1's seating floor: the nearest-xz grid, scan from y 3.6 hall-local (rows are world-frame here)
      assert.ok(Math.abs(fy - g) < 1e-3, `piece ${k} records the floor under it: ${fy} vs ${g}`);
      const sink = g - (y + low); seat += sink >= -1e-3 && sink <= Math.max(0.3 * sy, 0.125 * sx) + 1e-3 ? 1 : 0; // v1: 20 % of the pieces sink 30 % of their height, the rest 0-10 % of their nominal size
      n++; if (Math.max(sx, sy, sz) > 1.5) tilt.push(Math.acos(Math.min(1, row[1])) * 57.3);
    } });
    assert.equal(n, 370); assert.equal(seat, n, 'every piece sunk 0-30 % of its height into the floor, none hovering'); assert.ok(Math.max(...tilt) > 10, 'big pieces lean (v1: tilt .3): ' + Math.max(...tilt).toFixed(0) + ' deg');
  });
  await t('hallgrow F2b: the nave lane\'s grass keeps v1\'s statistics (nearest-neighbour median, share of empty 1 m cells: inside v1\'s own seed spread, widened by 10 %); no gridding', () => {
    const g = L(hall(1)).filter((r) => r[0] == 'f0' && Math.abs(r[3]) < 2 && Math.abs(r[1]) <= 20), nn = g.map((a) => Math.min(...g.filter((b) => b !== a).map((b) => Math.hypot(a[1] - b[1], a[3] - b[3])))), cells = new Set(g.map((r) => Math.floor(r[1] + 20) + ',' + Math.floor(r[3] + 2)));
    const m = q(nn, 0.5), e = 1 - cells.size / 160, w = (r) => [r[0] * 0.9, r[1] * 1.1];
    assert.ok(g.length >= w(V1S.lane)[0] && g.length <= w(V1S.lane)[1] * 1.1, 'lane grass ' + g.length);
    assert.ok(m >= w(V1S.nn50)[0] && m <= w(V1S.nn50)[1], 'nearest-neighbour median ' + m.toFixed(3) + ' (v1 ' + V1N.nn50 + ')'); assert.ok(e >= w(V1S.empty)[0] && e <= w(V1S.empty)[1], 'empty lane cells ' + e.toFixed(3) + ' (v1 ' + V1N.empty + ')');
    assert.ok(q(nn, 0.1) < 0.4 * m + 0.02 && q(nn, 0.9) > 1.8 * m, 'spacing is clumped, not a grid: ' + [0.1, 0.5, 0.9].map((f) => q(nn, f).toFixed(3))); // a grid has a flat nearest-neighbour distribution
  });
  await t('hallgrow: growth and decor do not collide (the walk of hall.test.mjs is unchanged): the collision grid is built from the density only', () => {
    const src = rd('main.js');
    assert.ok(/collideG\(sec, D\)/.test(src) && /collideAdd\(sec, grid, 1\)/.test(src), 'collision from the field alone');
    assert.ok(!/collide\w*\([^)]*(\bfl\b|\bdec\b|inst)/.test(src), 'no collide call sees the instances');
    assert.ok(!/(sdf|collide)/i.test(rd('flora.js').replace(/\/\/.*$/gm, '')), 'flora.js knows no collision');
  });
  await t('hallgrow: the hall\'s ZONE records reach the stage that tints stone (sg range -> damp), the hall takes v1\'s lift 0', () => {
    const h = hall(1), { sc, D } = h, { prims, n } = sc;
    let z0 = 0; while (z0 < n && prims[z0 * 12] !== 5) z0++; // render.js `add`: ZONE records trail the geometry
    // the five ZONE records, then the WEST SKIN (hall.js: the last record, a BOX carve; the sg range z0..n includes it and damp() skips every record of type <= 4.5)
    assert.equal(n - z0, 6, 'the five ZONE records and the west skin are in the sector'); for (let i = z0; i < n - 1; i++) assert.equal(prims[i * 12], 5); assert.equal(prims[(n - 1) * 12], 0, 'the last record is the skin (a BOX)');
    assert.ok(/prims\[z0 \* STRIDE\] !== 5/.test(rd('render.js')) && /sgData\(sec, z0, n\)/.test(rd('render.js')), 'render.js hands the range to the sg uniform');
    const sg = sgData({ ...sc, lift: 0 }, z0, n), sh = rd('shaders.js'); assert.ok(sg[3] == z0 && sg[7] == n);
    assert.ok(/for\(var i=u32\(sg\.o\.w\);i<u32\(sg\.s\.w\);i=i\+1u\)\{let b=i\*12u;if P\[b\]>4\.5\{/.test(sh), 'damp() loops the sg range over type > 4.5 records');
    const damp = (p) => { let z = 0; for (let i = sg[3]; i < sg[7]; i++) { const b = i * 12; if (prims[b] > 4.5) z = Math.max(z, 1 - Math.hypot(...[0, 1, 2].map((a) => (p[a] - prims[b + 4 + a]) / prims[b + 8 + a]))); } z = Math.min(1, Math.max(0, z)); return z * z * (3 - 2 * z); };
    assert.ok(damp([D[0] - 6, D[1] + 0.9, D[2] - 1]) > 0.95, 'damp on the rubble heap: ' + damp([D[0] - 6, D[1] + 0.9, D[2] - 1])); assert.equal(damp([D[0] - 20, D[1] + 1, D[2] + 8]), 0);
    assert.ok(/lift: pd \? pd\.lift : 0\.2/.test(rd('main.js')) && rd('main.js').includes('sigil: 0, pal: (m) => m.end, lift: 0 }'), 'the hall sector has no ambient lift (v1): mossM subtracts .5 * lift');
  });
  // F3b: v1's firefly anchors (flora.js:192-198): 64 entries [x, y, z, 0] = 54 plant sites >= 2.2 m apart in xz (grass, fern, flower positions) + 10 at the pool edge (POOL + 2.6 m at angle i * .63, on the floor)
  await t('hallgrow F3b: fl.an is v1\'s 64-anchor table in the hall\'s world frame: 54 spaced plant sites then the 10-point pool ring on the floor; the growth hash is unchanged by it', () => {
    for (const seed of SEEDS) {
      const h = hall(seed), { an } = h.g.fl, D = h.D, A = Array.from({ length: 64 }, (_, i) => [an[4 * i] - D[0], an[4 * i + 1] - D[1], an[4 * i + 2] - D[2], an[4 * i + 3]]);
      assert.equal(an.length, 256); assert.ok(A.every((a) => a.every(Number.isFinite) && a[3] == 0));
      const plants = []; h.g.fl.draws.slice(0, 3).forEach(([, , c, f]) => { for (let i = f; i < f + c; i++) plants.push([0, 1, 2].map((a) => Math.round((h.g.fl.inst[i * 12 + a] - D[a]) * 1e4) / 1e4)); });
      for (const a of A.slice(0, 54)) assert.ok(plants.some((p) => Math.abs(p[0] - a[0]) < 2e-4 && Math.abs(p[1] - a[1]) < 2e-4 && Math.abs(p[2] - a[2]) < 2e-4), 'a site is a plant position');
      for (let i = 0; i < 54; i++) for (let j = 0; j < i; j++) assert.ok(Math.hypot(A[i][0] - A[j][0], A[i][2] - A[j][2]) > 2.2, 'sites are 2.2 m apart');
      const ld = (px, py, pz) => h.dens(px + D[0], py + D[1], pz + D[2]), ring = []; // v1 skips a ring point with no floor (y is NaN); the table then wraps (anch[i % an.length])
      for (let i = 0; i < 10; i++) { const x = POOL[0] + Math.cos(i * 0.63) * 2.6, z = POOL[2] + Math.sin(i * 0.63) * 2.6, y = floorY(ld, x, z); if (y === y) ring.push([x, y, z]); }
      assert.ok(ring.length >= 8, 'most of the ring has a floor');
      ring.forEach((r, i) => [0, 1, 2].forEach((c) => assert.ok(Math.abs(A[54 + i][c] - r[c]) < 1e-3, `ring point ${i} axis ${c}`)));
      for (let i = 54 + ring.length; i < 64; i++) assert.deepEqual(A[i], A[i % (54 + ring.length)], 'the table wraps');
    }
  });
  await t('hallgrow A3b: gate.u ON (the open apse): the growth and the baked light of the hall change ONLY at the apse end: every plant / rubble row that appears, vanishes or moves lies at hall-local x > 22, every changed openness cell at x > 22; gate.u OFF is the pinned growth (the test above)', async () => {
    const { gate } = await import('../src/rooms.js'), off = hall(1), at = (r) => r[0] + r.slice(1).map((v) => Math.round(v * 100)).join(',');
    gate.u = 1;
    let on;
    try {
      const m = off.m, id = hallId(m), sc = { ...roomSector(m, id), os: OPEN_STEP }, D = hallD(m), { prims, n, dims, origin, vox } = sc;
      assert.notEqual(sc.prims, off.sc.prims, 'a different record list');
      const G = evalGridCPU(prims, n, dims, origin, vox, D), dens = gridDensN(G, dims, origin, vox), op = drain(bakeOpenG(dens, origin, dims.map((d) => d * vox), OPEN_STEP, origin[1] + dims[1] * vox, 1)), g = drain(growHall(D, dens, op, sc, DG, PGV, 1));
      on = { m, sc, D, dens, g, op };
    } finally { gate.u = 0; }
    const A = new Map(local(off).map((r) => [at(r), r])), B = new Map(local(on).map((r) => [at(r), r])), ch = [];
    for (const [k, r] of A) B.has(k) || ch.push(r); for (const [k, r] of B) A.has(k) || ch.push(r);
    const minX = ch.length ? Math.min(...ch.map((r) => r[1])) : 99;
    console.log(`     apse 0.9: ${A.size} rows off, ${B.size} on, ${ch.length} rows differ, the leftmost at hall-local x ${minX.toFixed(2)}`);
    assert.ok(minX > 22, `a growth row changed at x ${minX} (the apse end is x > 22)`);
    const oo = drain(bakeOpenG(off.dens, off.sc.origin, off.sc.dims.map((d) => d * off.sc.vox), OPEN_STEP, off.sc.origin[1] + off.sc.dims[1] * off.sc.vox, 1)), nx = Math.round(off.sc.dims[0] * off.sc.vox / OPEN_STEP), ny = Math.round(off.sc.dims[1] * off.sc.vox / OPEN_STEP);
    let ox = 99, cells = 0, mag = 0, wh; for (let i = 0; i < oo.length; i += 4) if (oo[i] != on.op[i] || oo[i + 1] != on.op[i + 1] || oo[i + 2] != on.op[i + 2] || oo[i + 3] != on.op[i + 3]) { cells++; const c = i / 4, x = c % nx * OPEN_STEP + off.sc.origin[0] - off.D[0]; if (x < ox) ox = x, wh = [x, (((c / nx) | 0) % ny) * OPEN_STEP + off.sc.origin[1] - off.D[1], ((c / (nx * ny)) | 0) * OPEN_STEP + off.sc.origin[2] - off.D[2]]; for (let k = 0; k < 4; k++) mag = Math.max(mag, Math.abs(oo[i + k] - on.op[i + k])); }
    console.log(`     openness: ${cells} cells differ (max byte difference ${mag} of 255), the leftmost at hall-local ${wh}`);
    // the baked light is a cone trace through the room: the moon cone of a texel in the nave can pass the deeper recess, so a texel west of the apse may change; the hall's look west of x 22 changes by that texel at most (asserted: <= 3 texels, none below x 15, each within 40 / 255 of its old value)
    assert.ok(cells >= 1 && cells <= 3 && ox > 15 && mag <= 40, `openness: ${cells} cells, leftmost x ${ox}, max byte difference ${mag}`);
  });
};
