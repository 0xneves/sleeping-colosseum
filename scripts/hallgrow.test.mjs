// The great hall's growth (flora.js growHall + decor.js rubbleG `hall`): v1's life and dressing in the hall's local frame, the same in every maze. Node only: the real hall sector of two mazes (END floor 0 and .25), the CPU grid (gridDens) and its exact twin, the baked openness.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gen as gen0, GRID, HALL } from '../src/gen.js';
import { roomsOf, roomSector, hallD, hallId } from '../src/rooms.js';
import { evalDensityCPU, evalGridCPU } from '../src/field.js';
import { gridDens, decorGeo } from '../src/decor.js';
import { growHall, plantGeo } from '../src/flora.js';
import { bakeOpenG } from '../src/stream.js';
import { sgData, OPEN_STEP } from '../src/quality.js';

const SEEDS = [1, 5], drain = (g) => { let x; while (!(x = g.next()).done); return x.value; }, rd = (f) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
const PIN = '59bef68a50c512afde779b87348797e3579d5ef5'; // sha1 of the hall's growth in its local frame, rounded to 1 cm (seed-independent)
const HC = [2900, 850, 260, 110, 420], DG = decorGeo(), PGV = plantGeo().v;

export default async (t) => {
  const cache = new Map(), memo = (k, f) => { cache.has(k) || cache.set(k, f()); return cache.get(k); };
  const hall = (seed, qf = 1) => {
    const k = seed + '/' + qf;
    if (!cache.has(k)) {
      const m = gen0(seed, GRID, GRID, 1), id = hallId(m), sc = { ...roomSector(m, id), os: OPEN_STEP }, D = hallD(m), { prims, n, dims, origin, vox } = sc;
      const G = memo('G' + seed, () => evalGridCPU(prims, n, dims, origin, vox)), dens = gridDens(G, dims, origin, vox), ex = (x, y, z) => evalDensityCPU(prims, n, x, y, z);
      const op = memo('O' + seed, () => drain(bakeOpenG(dens, origin, dims.map((d) => d * vox), OPEN_STEP, origin[1] + dims[1] * vox, 1)));
      const t0 = performance.now(), g = drain(growHall(D, dens, ex, op, sc, DG, PGV, qf));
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
  await t('hallgrow: the growth is the same in two mazes (END floor 0 and .25) apart from the offset, and equals the pinned hash', () => {
    // same offset D, different maze: identical. Another offset (z 20 -> 12, or the END floor .25 -> 0): the field's stone detail is keyed to the WORLD position (weathering hash, field.js), so a surface differs by millimetres and some accept tests flip: the same rules and seed, kinds within 30 % (flowers live on a narrow band of baked openness)
    const [a, c, b, e] = [1, 6, 5, 2].map((s) => hall(s)), A = local(a), C = local(c);
    assert.deepEqual(a.D, c.D); assert.equal(A.length, C.length); assert.ok(A.length > 1000, 'a populated hall: ' + A.length);
    A.forEach((r, i) => r.forEach((v, j) => assert.ok(j ? Math.abs(v - C[i][j]) < 5e-3 : v == C[i][0], `row ${i} col ${j}: ${v} vs ${C[i][j]}`)));
    assert.notEqual(a.D[1], b.D[1], 'the other maze has the other END floor height'); assert.notEqual(a.D[2], e.D[2]);
    for (const o of [b, e]) {
      const k = (x) => [...x.g.fl.draws, ...x.g.dec.draws].map((d) => d[2]);
      k(a).forEach((v, i) => assert.ok(Math.abs(v - k(o)[i]) <= 0.3 * v + 2, `kind ${i}: ${v} vs ${k(o)[i]}`));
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
      const nd = g.dec.draws.reduce((s, d) => s + d[2], 0); assert.ok(nd > 150 && nd <= Math.round(56 * (0.5 + 0.5 * qf)) * 7, 'rubble pieces: ' + nd);
      assert.ok(g.dec.draws.slice(0, 5).every((d) => d[2] > 0), 'every rubble shape is used');
      console.log(`     qf ${qf}: plants ${g.fl.draws.map((d) => d[2])} fungi clusters ${g.fl.fg.length} rubble ${g.dec.draws.map((d) => d[2])} inst ${(g.fl.inst.length + g.dec.inst.length) / 12} (${((g.fl.inst.length + g.dec.inst.length) * 4 / 1024).toFixed(0)} KB) in ${hall(1, qf).ms.toFixed(0)} ms`);
    }
  });
  await t('hallgrow: every instance lies in the hall, on air or a surface as its kind needs, none in the entrance line or the nave lane', () => {
    const h = hall(1), L = local(h), air = (x, y, z) => h.ex(x + h.D[0], y + h.D[1], z + h.D[2]) <= 0, rock = (x, y, z) => !air(x, y, z);
    const ring = [[.15, 0, 0], [-.15, 0, 0], [0, .15, 0], [0, -.15, 0], [0, 0, .15], [0, 0, -.15]];
    for (const [k, x, y, z, , s, sy, sz] of L) {
      assert.ok(x > HALL.x0 + 0.5 && x < HALL.x1 - 0.5 && Math.abs(z) < HALL.z1 - 0.5, `${k} inside the footprint: ${x},${z}`);
      assert.ok(!(x < -23.3 && Math.abs(z) < 0.6), `${k} in the entrance line: ${x},${z}`); // the strip 1.2 m wide on the door axis, seam (-27) to the nave (-23.3)
      if (k[0] == 'f' && k != 'f3' && k != 'f4') { assert.ok([[0, 0], [0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2]].some(([a, b]) => air(x + a, y + 0.3, z + b)), `${k} stands in air ${x},${y},${z}`); assert.ok([0, 0.1, 0.2, 0.3].some((d) => [[0, 0], [0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2]].some(([a, b]) => rock(x + a, y - d, z + b))), `${k} stands on a surface ${x},${y},${z}`); if (Math.abs(z) < 1 && x < 18.5) assert.ok(k == 'f0' && s <= 0.8, `only small grass in the nave lane: ${k} ${s}`); }
      if (k == 'f3') { assert.ok([0.1, 0.25, 0.5, 1].some((d) => [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]].some(([a, b]) => rock(x + a, y + d, z + b))) && [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]].some(([a, b]) => air(x + a, y - 0.3, z + b)), `a vine hangs from the ceiling (stone is the .25 m grid's, within a voxel of the exact twin) ${x},${y},${z}`); }
      if (k == 'f4') assert.ok(ring.some((o) => air(x + o[0], y + o[1], z + o[2])) && [[0, 0, 0], ...ring].some((o) => rock(x + o[0], y + o[1], z + o[2])), `fungi sit on a surface ${x},${y},${z}`);
      if (k[0] == 'd') { // rubble: a piece rests on the floor (rock under it within its own height), and in the nave lane it is a pebble (rubbleG hall rule: s <= .3, scale s * (.8 .. 1.3))
        const mx = Math.max(s, sy, sz);
        assert.ok([0, 0.25, 0.5, 0.75, 1, 1.5, 2].some((d) => rock(x, y - d * mx - 0.05, z)), `${k} rests on the floor ${x},${y},${z}`);
        if (Math.abs(z) < 1.1 && x < 18.5) assert.ok(mx <= 0.3 * 1.3 + 1e-6, `pebbles only in the lane: ${mx}`);
      }
    }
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
    assert.equal(n - z0, 5, 'the five ZONE records are in the sector'); for (let i = z0; i < n; i++) assert.equal(prims[i * 12], 5);
    assert.ok(/prims\[z0 \* STRIDE\] !== 5/.test(rd('render.js')) && /sgData\(sec, z0, n\)/.test(rd('render.js')), 'render.js hands the range to the sg uniform');
    const sg = sgData({ ...sc, lift: 0 }, z0, n), sh = rd('shaders.js'); assert.ok(sg[3] == z0 && sg[7] == n);
    assert.ok(/for\(var i=u32\(sg\.o\.w\);i<u32\(sg\.s\.w\);i=i\+1u\)\{let b=i\*12u;if P\[b\]>4\.5\{/.test(sh), 'damp() loops the sg range over type > 4.5 records');
    const damp = (p) => { let z = 0; for (let i = sg[3]; i < sg[7]; i++) { const b = i * 12; if (prims[b] > 4.5) z = Math.max(z, 1 - Math.hypot(...[0, 1, 2].map((a) => (p[a] - prims[b + 4 + a]) / prims[b + 8 + a]))); } z = Math.min(1, Math.max(0, z)); return z * z * (3 - 2 * z); };
    assert.ok(damp([D[0] - 6, D[1] + 0.9, D[2] - 1]) > 0.95, 'damp on the rubble heap: ' + damp([D[0] - 6, D[1] + 0.9, D[2] - 1])); assert.equal(damp([D[0] - 20, D[1] + 1, D[2] + 8]), 0);
    assert.ok(/lift: hall \? 0 : 0\.2/.test(rd('main.js')), 'the hall sector has no ambient lift (v1): mossM subtracts .5 * lift');
  });
};
