import assert from 'node:assert/strict';
import { testHall, world, entry, ELL, CARVE } from '../src/layout.js';
import { evalDensityCPU } from '../src/field.js';
import { MOON, EL, BREACH, RUBBLE, BOUNDS, lightMatrix, occ, bakeOpen, bakeGlow } from '../src/light.js';
import { POSES } from '../src/poses.js';
import { VOX, S1_DIMS, S1_ORIGIN, SECTORS } from '../src/quality.js';

export default async (t) => {
  const hall = testHall(1), dens = (x, y, z) => evalDensityCPU(hall.prims, hall.count, x, y, z);
  const lit = (x, y, z) => { for (let s = 0.3; s < 60 && y + MOON[1] * s < 24; s += 0.35) if (dens(x + MOON[0] * s, y + MOON[1] * s, z + MOON[2] * s) > 0) return false; return true; };
  const deg = (r) => r * 180 / Math.PI;
  await t('light: moon is a unit vector, low and raking (28-40 deg)', () => {
    assert.ok(Math.abs(Math.hypot(...MOON) - 1) < 1e-12);
    assert.ok(Math.abs(deg(Math.asin(MOON[1])) - deg(EL)) < 1e-9);
    assert.ok(deg(EL) >= 28 && deg(EL) <= 40, 'elevation ' + deg(EL));
  });
  await t('light: the shadow frustum contains every casting surface (field grid box) in x,y and depth', () => {
    const m = lightMatrix(), g = [0, 1, 2].map((a) => [S1_ORIGIN[a], S1_ORIGIN[a] + S1_DIMS[a] * VOX]);
    for (const [lo, hi] of g.map((r, a) => [r[0], BOUNDS[0][a]])) assert.ok(hi <= lo + 1e-9, 'BOUNDS cover the grid');
    g.forEach((r, a) => assert.ok(BOUNDS[1][a] >= r[1] - 1e-9));
    for (let i = 0; i < 8; i++) {
      const p = [BOUNDS[i & 1][0], BOUNDS[i >> 1 & 1][1], BOUNDS[i >> 2][2]];
      const c = [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
      assert.ok(Math.abs(c[0]) <= 1 + 1e-6 && Math.abs(c[1]) <= 1 + 1e-6 && c[2] >= -1e-6 && c[2] <= 1 + 1e-6, 'corner ' + i + ' ' + c);
    }
    const near = [5, 17, 0.5], far = [-20, 0, 0], d = (p) => m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14];
    assert.ok(d(near) < d(far), 'depth grows away from the moon');
  });
  await t('light: moonlight lands on the nave floor and rubble, enters through the breach, and is seen from the breach pose', () => {
    let n = 0, tot = 0;
    for (let x = -22; x <= 22; x += 1) for (let z = -5; z <= 5; z += 1) if (dens(x, 0.1, z) <= 0) { tot++; n += lit(x, 0.1, z); }
    assert.ok(n >= 0.08 * tot && n <= 0.5 * tot, 'nave floor lit fraction ' + n / tot);
    assert.ok(lit(-12, 0.1, -4), 'pool west of the rubble'); assert.ok(!lit(-12, 0.1, 5), 'the sealed side stays in shadow');
    assert.ok(lit(RUBBLE[0], 2.2, RUBBLE[1] - 0.3), 'rubble crest is in the pool');
    assert.ok(BREACH[0] > RUBBLE[0] && dens(BREACH[0], 18.5, BREACH[1]) < -1);
    const p = POSES.find((q) => q.name === 'breach').position;
    assert.ok(lit(...p), 'the moon is visible from the breach pose');
  });
  await t('light: openness is high under the breach and low in a sealed corner', () => {
    const a = occ(dens, [BREACH[0] - 4, 0.05, BREACH[1]], [0, 1, 0]), b = occ(dens, [-12, 0.05, 11.52], [0, 1, 0]);
    assert.ok(a[1] > b[1] + 0.15, `sky ${a[1]} vs ${b[1]}`);
    assert.ok(a[0] > b[0] + 0.1, `contact ${a[0]} vs ${b[0]}`);
    assert.ok(a[0] <= 1 && b[0] >= 0);
  });
  await t('light: baked openness is higher under the breach than in a sealed corner, and 0 in rock', () => {
    const o = [BREACH[0] - 4.5, 0.25, BREACH[1] - 1.5], sz = [3, 1.5, 3], st = 1.5, b = bakeOpen(dens, o, sz, st), c = bakeOpen(dens, [-13.5, 0.25, 10], sz, st);
    const mx = (a, ch) => Math.max(...a.filter((_, i) => i % 4 === ch));
    assert.equal(b.length, 2 * 2 * 1 * 4);
    assert.ok(mx(b, 0) > mx(c, 0) + 40, `zenith ${mx(b, 0)} vs ${mx(c, 0)}`);
    assert.equal(bakeOpen(() => 1, [0, 0, 0], [1, 1, 1], 1).join(), '0,0,0,0');
  });
  await t('light: baked glow is brighter at a source than 5 m away, only in its own channel, and stops at rock', () => {
    const o = [-1.25, 0.25, -1.25], sz = [10, 2, 3], c = bakeGlow(bakeOpen(dens, o, sz, 0.5), dens, o, sz, 0.5, [[3.2, 0.05, 0.25, 0, 1, 0, 0, 0.5]]), at = (x) => c[4 * (Math.floor((x - o[0]) / 0.5) + 20 * (1 + 6 * 2)) + 2];
    assert.ok(at(3.25) > 40 && at(3.25) > at(8.2) + 30, `glow ${at(3.25)} vs ${at(8.2)}`);
    assert.ok(c.every((v, i) => i % 4 != 3 || v == 0), 'violet channel untouched');
  });
  // ---- cinema-night rule, reusable per sector: every area has an authored moonlight event (rays toward the FIXED moon through the density twin of the whole world)
  const W = world(1), dW = (x, y, z) => evalDensityCPU(W.prims, W.count, x, y, z), POSE = Object.fromEntries(POSES.map((p) => [p.name, p]));
  const sees = (c, p) => { const v = p.map((q, i) => q - c[i]), n = Math.hypot(...v); for (let s = 0.1; s < n - 0.1; s += 0.1) if (dW(...c.map((q, i) => q + v[i] * s / n)) > 0) return false; return true; };
  // honest moon ray: free only if the segment toward the moon meets no rock in ANY sector's density (the hall's west mass included, up to its grid top) until it leaves the union of the sector boxes
  const inBoxes = (x, y, z) => SECTORS.some((s) => [x, y, z].every((v, a) => v >= s.box[0][a] && v <= s.box[1][a]));
  const reach = (p) => { for (let s = 0.05; s < 90; s += 0.05) { const x = p[0] + MOON[0] * s, y = p[1] + MOON[1] * s, z = p[2] + MOON[2] * s; if (!inBoxes(x, y, z)) return true; if (dW(x, y, z) > 0) return false; } return true; };
  // area of lit floor cells (0.25 m grid over box [x0, x1, z0, z1], floor found between y1 and y0) and the largest 4-connected lit patch, plus the cells the pose sees
  const patches = (sec, box, [y1, y0], pose) => {
    const cells = new Map(), K = (i, k) => i + ',' + k;
    for (let x = box[0]; x < box[1]; x += 0.25) for (let z = box[2]; z < box[3]; z += 0.25) {
      let y = y1; while (y > y0 && dW(x, y, z) <= 0) y -= 0.05;
      if (y > y0 && dW(x, y + 0.08, z) <= 0 && reach([x, y + 0.08, z])) cells.set(K(Math.round(x / 0.25), Math.round(z / 0.25)), [x, y + 0.08, z]);
    }
    let best = 0, seen = new Set(), vis = 0;
    for (const [k, c] of cells) {
      if (sees(POSE[pose].position, c)) vis++;
      if (seen.has(k)) continue;
      const st = [k]; seen.add(k); let n = 0;
      while (st.length) { const [i, j] = st.pop().split(',').map(Number); n++; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const q = K(i + a, j + b); if (cells.has(q) && !seen.has(q)) { seen.add(q); st.push(q); } } }
      best = Math.max(best, n);
    }
    return { all: cells.size * 0.0625, patch: best * 0.0625, vis: vis * 0.0625 };
  };
  await t('light: every sector has an authored moonlight event: a contiguous lit floor patch >= 3 m2 (rays toward the moon reach the sky), part of it in view of the sector\'s pose', () => {
    for (const [i, box, ys, pose] of [[0, [-9, -3, -5.5, -0.5], [1.2, -0.5], 'breach'], [1, [-62.2, -57.2, -1.4, 1.4], [1.4, -1.2], 'corridor']]) {
      const r = patches(SECTORS[i], box, ys, pose);
      console.log(`     sector ${i}: lit floor ${r.all.toFixed(1)} m2, largest patch ${r.patch.toFixed(1)} m2, ${r.vis.toFixed(1)} m2 seen from '${pose}'`);
      assert.ok(r.patch >= 3, `sector ${i} patch ${r.patch}`); assert.ok(r.vis >= 1.5, `sector ${i} sees ${r.vis}`);
    }
  });
  await t('light: the corridor collapse is authored inside the shadow frustum and the field grid (the moon is not let in by accident), and the shaft lands on the end wall (seen from the corridor pose); the hall mass keeps the east stretch dark', () => {
    const E = SECTORS[1], br = entry(1).L.filter((r) => r[0] === ELL && r[1] === CARVE);
    assert.ok(br.length >= 3, 'breach records ' + br.length);
    for (const r of br) for (let a = 0; a < 3; a++) {
      assert.ok(r[4 + a] - r[8 + a] > BOUNDS[0][a] && r[4 + a] + r[8 + a] < BOUNDS[1][a], 'breach inside BOUNDS axis ' + a);
      assert.ok(r[4 + a] - r[8 + a] > E.box[0][a] && r[4 + a] + r[8 + a] < E.box[1][a], 'breach inside the E grid axis ' + a);
    }
    assert.ok(!reach([-52, -0.7, 0]) && !reach([-45, -0.7, 0]), 'the east stretch gets no moon: the hall mass shadows it (the ray helper counts the hall)');
    let n = 0, v = 0;
    for (let y = -0.8; y < 2.4; y += 0.1) for (let z = -1; z < 0.9; z += 0.1) {
      const p = [-62.1, y, z]; if (dW(...p) > 0 || !reach(p)) continue;
      n++; v += sees(POSE.corridor.position, p);
    }
    console.log(`     end wall: ${(n * 0.01).toFixed(2)} m2 lit, ${(v * 0.01).toFixed(2)} m2 seen from corridor`);
    assert.ok(n * 0.01 >= 1.5 && v * 0.01 >= 1.5);
  });
};
