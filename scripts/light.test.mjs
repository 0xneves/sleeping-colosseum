import assert from 'node:assert/strict';
import { MOON, EL, lightMatrix, occ, bakeOpen, bakeGlow } from '../src/light.js';
import { fix } from './fixture.mjs';

export default async (t) => {
  const { s } = fix(); // a room of seed 1 (the frustum test)
  const deg = (r) => r * 180 / Math.PI;
  await t('light: moon is a unit vector, low and raking (28-40 deg)', () => {
    assert.ok(Math.abs(Math.hypot(...MOON) - 1) < 1e-12);
    assert.ok(Math.abs(deg(Math.asin(MOON[1])) - deg(EL)) < 1e-9);
    assert.ok(deg(EL) >= 28 && deg(EL) <= 40, 'elevation ' + deg(EL));
  });
  await t('light: the shadow frustum of a box contains all 8 corners in x,y and depth, and depth grows away from the moon', () => {
    const b = [s.origin, s.origin.map((o, a) => o + s.dims[a] * s.vox)], m = lightMatrix(MOON, b);
    for (let i = 0; i < 8; i++) {
      const p = [b[i & 1][0], b[i >> 1 & 1][1], b[i >> 2][2]];
      const c = [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
      assert.ok(Math.abs(c[0]) <= 1 + 1e-6 && Math.abs(c[1]) <= 1 + 1e-6 && c[2] >= -1e-6 && c[2] <= 1 + 1e-6, 'corner ' + i + ' ' + c);
    }
    const mid = b[0].map((v, a) => (v + b[1][a]) / 2), near = mid.map((v, a) => v + MOON[a] * 3), d = (p) => m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14];
    assert.ok(d(near) < d(mid), 'depth grows away from the moon');
  });
  // Synthetic, open-air density (negative = air): a floor at y 0, a roof slab (y > 2) over x > 1, a wall at z > 1.4; the rooms' own grids end below the sky, so open air needs a field that does not.
  const open = (x, y, z) => Math.max(-y, Math.min(y - 2, x - 1), z - 1.4);
  await t('light: openness is high in open air and low under a roof', () => {
    const a = occ(open, [-5, 0.05, 0], [0, 1, 0]), b = occ(open, [3, 0.05, 0], [0, 1, 0]);
    assert.ok(a[1] > b[1] + 0.15, `sky ${a[1]} vs ${b[1]}`);
    assert.ok(a[0] <= 1 && b[0] >= 0);
  });
  await t('light: baked openness is higher in open air than under a roof, and 0 in rock', () => {
    const sz = [3, 1.5, 3], st = 1.5, b = bakeOpen(open, [-6, 0.25, -1.5], sz, st), c = bakeOpen(open, [2, 0.25, -1.5], sz, st);
    const mx = (a, ch) => Math.max(...a.filter((_, i) => i % 4 === ch));
    assert.equal(b.length, 2 * 2 * 1 * 4);
    assert.ok(mx(b, 0) > mx(c, 0) + 40, `zenith ${mx(b, 0)} vs ${mx(c, 0)}`);
    assert.equal(bakeOpen(() => 1, [0, 0, 0], [1, 1, 1], 1).join(), '0,0,0,0');
  });
  await t('light: baked glow is brighter at a source than 5 m away, only in its own channel, and stops at rock', () => {
    const o = [-1.25, 0.25, -1.25], sz = [10, 2, 3], c = bakeGlow(bakeOpen(open, o, sz, 0.5), open, o, sz, 0.5, [[-3.2 + 6.4, 0.05, 0.25, 0, 1, 0, 0, 0.5]]), at = (x) => c[4 * (Math.floor((x - o[0]) / 0.5) + 20 * (1 + 6 * 2)) + 2];
    assert.ok(at(3.25) > 40 && at(3.25) > at(8.2) + 30, `glow ${at(3.25)} vs ${at(8.2)}`);
    assert.ok(c.every((v, i) => i % 4 != 3 || v == 0), 'violet channel untouched');
  });
};
