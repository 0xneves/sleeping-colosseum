// Threshold sigil: the placement list in the stone shader (WGSL `SGP`: per placement vec4(position, size) + vec4(facing, seed)), its byte cost, and the two E poses that frame it.
import assert from 'node:assert/strict';
import { world, sectorPrims } from '../src/layout.js';
import { evalDensityCPU } from '../src/field.js';
import { SECTORS } from '../src/quality.js';
import { SOLID_WGSL } from '../src/shaders.js';
import { minifyWGSL } from '../build.mjs';

const W = minifyWGSL(SOLID_WGSL);
const SG = W.match(/const SGP=array<vec4<f32>,(\d+)>\(((?:vec4\([^)]*\),?)+)\);/);
const nums = SG && [...SG[2].matchAll(/vec4\(([^)]*)\)/g)].map((m) => m[1].split(',').map(Number));
const places = nums && Array.from({ length: nums.length / 2 }, (_, i) => ({ pos: nums[2 * i].slice(0, 3), size: nums[2 * i][3], face: nums[2 * i + 1].slice(0, 3), seed: nums[2 * i + 1][3] }));

export default async (t) => {
  const E = SECTORS[1], L = sectorPrims(world(1), E), d = (x, y, z) => evalDensityCPU(L.prims, L.count, x, y, z);
  await t('sigil: placement list has one entry on the doorway face (x -32.25, facing -x, inside z +-1.9 / y 6.3..9.4, chamber air in front, rock behind), distinct seeds', () => {
    assert.ok(SG, 'SG array missing'); assert.equal(+SG[1], 2 * places.length); assert.equal(places.length, 1);
    assert.equal(new Set(places.map((p) => p.seed)).size, places.length);
    for (const { pos: [x, y, z], size, face, seed } of places) {
      assert.deepEqual(face, [-1, 0, 0]); assert.equal(x, -32.25); assert.ok(Number.isFinite(seed));
      const h = size * 1.2; // glyph half extent (the shader clips at 1.2 sizes)
      assert.ok(Math.abs(z) + h <= 1.9 && y - h >= 6.3 && y + h <= 9.4, 'glyph box leaves the flat lintel face');
      for (const [a, b] of [[0, 0], [h, h], [-h, h], [h, -h], [-h, -h]]) { assert.ok(d(x - 0.15, y + b, z + a) < -0.01, 'air in front'); assert.ok(d(x + 0.1, y + b, z + a) > 0.01, 'rock behind'); }
    }
  });
  await t('sigil: WGSL (placements + glyph function + its three call lines) <= 1,050 B minified (build minifier)', () => {
    const fn = W.match(/\/\/[^]*?(?=const SG)/)?.[0] || '';
    const parts = [SG && SG[0], W.match(/fn sgl\([^]*?return d;\}/)?.[0], W.match(/let gs=[^]*?c\.a\);\}/)?.[0]];
    assert.ok(parts.every(Boolean), 'sigil pieces missing');
    const n = parts.join('').length + fn.length; console.log(`     sigil WGSL: ${n} B minified`);
    assert.ok(n <= 1050, 'sigil WGSL ' + n);
  });
  await t('sigil: every module-scope name and every function of the stone WGSL is declared once (a clash kills the whole page at pipeline creation)', () => {
    for (const [nm, w] of [['solid', W]]) {
      let depth = 0, top = ''; // module scope only: text at brace depth 0 (function bodies, struct bodies dropped)
      for (const ch of w) { if (ch === '{') depth++; if (!depth) top += ch; if (ch === '}' && !--depth) top += ';'; }
      const names = [...top.matchAll(/(?:^|[;}\s])(?:fn|const|struct|var(?:<[^>]*>)?)\s+(\w+)/g)].map((m) => m[1]);
      const dup = names.filter((n, i) => names.indexOf(n) !== i);
      assert.deepEqual(dup, [], nm + ' redeclares ' + dup);
    }
  });
  await t('sigil: a different seed gives a different glyph (every seed-driven hash term is keyed by the seed)', () => {
    const body = W.match(/fn sgl\([^]*?return d;\}/)[0];
    assert.equal((body.match(/hr\(s,/g) || []).length, (body.match(/hr\(/g) || []).length);
    assert.match(body, /let s=f\.w/);
  });
  await t('poses: corridor and threshold stand in walkable air inside E (field <= -0.3 m: capsule radius), threshold looks toward +x with the sigil in frame', () => {
    const P = Object.fromEntries(E.poses.map((p) => [p.name, p]));
    for (const p of [P.corridor, P.threshold]) {
      assert.ok(p.position.every((v, i) => v > E.box[0][i] && v < E.box[1][i]));
      assert.ok(d(...p.position) <= -0.3, p.name + ' field ' + d(...p.position));
    }
    assert.ok(Math.cos(P.threshold.yaw) > 0.9, 'threshold looks +x');
    const { position: c, yaw, pitch, fov } = P.threshold, [x, y, z] = places[0].pos, f = [Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch)], r = [-Math.sin(yaw), 0, Math.cos(yaw)];
    const u = [-Math.sin(pitch) * Math.cos(yaw), Math.cos(pitch), -Math.sin(pitch) * Math.sin(yaw)], v = [x - c[0], y - c[1], z - c[2]], dz = v[0] * f[0] + v[1] * f[1] + v[2] * f[2], tf = Math.tan(fov / 2);
    const sx = (v[0] * r[0] + v[2] * r[2]) / dz / tf / (16 / 9), sy = (v[0] * u[0] + v[1] * u[1] + v[2] * u[2]) / dz / tf;
    assert.ok(dz > 0 && Math.abs(sx) < 0.5 && sy > 0 && sy < 0.9, `sigil at NDC ${sx.toFixed(2)}, ${sy.toFixed(2)}`);
    // the whole glyph box (4 corners) lies inside the frustum and spans at least 0.29 rad (16.5 deg) across, at least 12% of the frame width
    const h = places[0].size * 1.2, K = [[h, h], [-h, h], [h, -h], [-h, -h]].map(([a, b]) => { const w = [x - c[0], y + b - c[1], z + a - c[2]], q = w[0] * f[0] + w[1] * f[1] + w[2] * f[2]; return [(w[0] * r[0] + w[2] * r[2]) / q / tf / (16 / 9), (w[0] * u[0] + w[1] * u[1] + w[2] * u[2]) / q / tf]; });
    assert.ok(K.every(([a, b]) => Math.abs(a) < 1 && Math.abs(b) < 1), 'glyph box leaves the frame ' + JSON.stringify(K));
    assert.ok(2 * Math.atan(h / dz) >= 0.29 && (K[0][0] - K[1][0]) / 2 >= 0.12, 'glyph too small: ' + 2 * Math.atan(h / dz) + ' rad');
  });
};
