// Corridor sigil: the placement list in the stone shader (WGSL `SGP`: per placement vec4(position, size) + vec4(facing, seed)), its byte cost, its shading path (carved relief in the normal and occlusion, plus a sheen scaled by the direct moon: no colour of its own), the face-likeness rejection of its glyph, whether the moon reaches it, and the poses that frame it.
import assert from 'node:assert/strict';
import { world, sectorPrims } from '../src/layout.js';
import { evalDensityCPU } from '../src/field.js';
import { SECTORS } from '../src/quality.js';
import { MOON } from '../src/light.js';
import { SOLID_WGSL } from '../src/shaders.js';
import { minifyWGSL } from '../build.mjs';

const W = minifyWGSL(SOLID_WGSL);
const SG = W.match(/const SGP=array<vec4<f32>,(\d+)>\(((?:vec4\([^)]*\),?)+)\);/);
const nums = SG && [...SG[2].matchAll(/vec4\(([^)]*)\)/g)].map((m) => m[1].split(',').map(Number));
const places = nums && Array.from({ length: nums.length / 2 }, (_, i) => ({ pos: nums[2 * i].slice(0, 3), size: nums[2 * i][3], face: nums[2 * i + 1].slice(0, 3), seed: nums[2 * i + 1][3] }));

export default async (t) => {
  const E = SECTORS[1], L = sectorPrims(world(1), E), d = (x, y, z) => evalDensityCPU(L.prims, L.count, x, y, z);
  const W1 = world(1), dW = (x, y, z) => evalDensityCPU(W1.prims, W1.count, x, y, z); // both sectors' records: rays that cross the doorway
  await t('sigil: placement list has one entry on the corridor end wall (x -56.3, facing +x, glyph box inside the flat wall, air in front, rock behind), seed not used by another placement', () => {
    assert.ok(SG, 'SG array missing'); assert.equal(+SG[1], 2 * places.length); assert.equal(places.length, 1);
    assert.equal(new Set(places.map((p) => p.seed)).size, places.length);
    for (const { pos: [x, y, z], size, face, seed } of places) {
      assert.deepEqual(face, [1, 0, 0]); assert.equal(x, -56.3); assert.ok(Number.isFinite(seed));
      const h = size * 1.2; // glyph half extent (the shader clips at 1.2 sizes)
      for (const [a, b] of [[0, 0], [h, h], [-h, h], [h, -h], [-h, -h]]) { assert.ok(d(x + 0.15, y + b, z + a) < -0.01, 'air in front'); assert.ok(d(x - 0.1, y + b, z + a) > 0.01, 'rock behind'); }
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
  // ---- the shading path: no colour of its own
  const FS = W.match(/@fragment fn fs\([^]*?\n\}/)?.[0] || W.slice(W.indexOf('fn fs(') - 20, W.indexOf('fn shade(')), tail = W.match(/let gs=[^]*?c\.a\);\}/)[0];
  await t('sigil: the glyph adds no emissive or colour term: it feeds only the normal (bump), the albedo occlusion argument of shade() and a sheen multiplied by the direct-moon term (shadow map x n.L), zero where gs is zero', () => {
    const uses = tail.match(/gs/g).length;
    assert.equal(uses, 6, 'gs appears in the mask, bump, occlusion, sheen guard and sheen only: ' + tail);
    assert.match(tail, /n=bump\(n,p,vec2\(dpdx\(gs\),dpdy\(gs\)\)\*-?\.\d+\)/);
    assert.match(tail, /shade\(p,n,d,fw,bd,one,seam,dm,1\.-\.\d+\*gs,/);
    assert.match(tail, /if gs>\.01\{sw=msh\(p\+n\*\.\d+\)\*max\(dot\(n,u\.moon\.xyz\),0\.\);\}/);
    const ret = tail.match(/return vec4\((.*),c\.a\);\}$/)[1];
    assert.match(ret, /^c\.rgb\+u\.mc\.rgb\*vec3\([\d.,]+\)\*gs\*sw\*\.\d+$/, 'sheen = moon colour x gs x direct-moon term x small factor: ' + ret);
    assert.ok(+ret.match(/\*(\.\d+)$/)[1] <= 0.08, 'faint sheen');
    assert.doesNotMatch(tail.replace(ret, ''), /vec3\(\.1,\.3,\.36\)/, 'the old flat cyan is gone');
    // every colour constant in the glyph lines multiplies sw (the direct moon); none is added bare
    assert.equal((ret.match(/vec3\(/g) || []).length, 1);
  });
  // JS twin of the WGSL hash + glyph distance (same constants), rasterised to a mask for the face test
  const u32 = (x) => x >>> 0, dv = new DataView(new ArrayBuffer(4)), bits = (f) => { dv.setFloat32(0, f); return dv.getUint32(0); };
  const hu = (x) => { let h = u32(Math.imul(x, 747796405) + 2891336453); h = u32(Math.imul(((h >>> ((h >>> 28) + 4)) ^ h) >>> 0, 277803737)); return u32((h >>> 22) ^ h); };
  const hr = (a, b, c) => (hu(u32(hu(u32(hu(bits(a + 0)) ^ bits(b + 0)) + bits(c + 0)))) >>> 8) / 16777216, fr = (x) => x - Math.floor(x);
  const sgl = (qx, qy, s, dots = 0) => { // dots: the previous glyph (three strokes and two dots) kept as a negative control
    let d = 9; const m = [Math.abs(qx), qy];
    if (Math.max(Math.abs(qx), Math.abs(qy)) < 1.2) {
      if (fr(Math.atan2(m[1], m[0]) * 0.32 * (2 + Math.floor(hr(s, 0, 0) * 3)) + hr(s, 1, 0)) < 0.6) d = Math.abs(Math.hypot(...m) - 0.7 - 0.2 * hr(s, 2, 0));
      for (let k = 0; k < (dots ? 5 : 4); k++) {
        const A = [hr(s, k, 3) * 0.6 * 1.4, (hr(s, k, 4) - 0.5) * 1.4], B = dots && k > 2 ? [0.001, 0.001] : [(hr(s, k, 5) - 0.5) * 0.8 + 0.001, (hr(s, k, 6) - 0.5) * 0.8 + 0.001];
        const dx = m[0] - A[0], dy = m[1] - A[1], h = Math.min(Math.max((dx * B[0] + dy * B[1]) / (B[0] ** 2 + B[1] ** 2), 0), 1);
        d = Math.min(d, Math.hypot(dx - B[0] * h, dy - B[1] * h));
      }
    }
    return d;
  };
  const N = 48, raster = (fn) => Array.from({ length: N }, (_, j) => Array.from({ length: N }, (_, i) => +(fn((i + 0.5) / N * 2.4 - 1.2, 1.2 - (j + 0.5) / N * 2.4) < 0.1))); // mask where the carved line is (gs > 0.5)
  const comps = (g) => { // 8-connected components: area (fraction of the box), centroid, bbox size, in glyph units
    const seen = g.map((r) => r.map(() => 0)), out = [], k = 2.4 / N;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (g[j][i] && !seen[j][i]) {
      const st = [[i, j]]; seen[j][i] = 1; let a = 0, sx = 0, sy = 0, x0 = N, x1 = 0, y0 = N, y1 = 0;
      while (st.length) { const [x, y] = st.pop(); a++; sx += x; sy += y; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < N && Y < N && g[Y][X] && !seen[Y][X]) { seen[Y][X] = 1; st.push([X, Y]); } } }
      out.push({ a: a / N / N, cx: (sx / a + 0.5) * k - 1.2, cy: 1.2 - (sy / a + 0.5) * k, w: (x1 - x0 + 1) * k, h: (y1 - y0 + 1) * k });
    }
    return out;
  };
  // face heuristic: two compact blobs in the upper half at the same height and mirrored about the axis, over one wide low curve ("two blobs above a curve")
  const faceLike = (cs) => {
    const B = cs.filter((c) => c.a < 0.06 && c.w < 0.8 && c.h < 0.8 && c.cy > 0.05);
    for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) { const p = B[i], q = B[j];
      if (Math.abs(p.cy - q.cy) < 0.2 && Math.abs(p.cx + q.cx) < 0.25 && Math.abs(p.cx - q.cx) > 0.3 && cs.some((c) => c.cy < Math.min(p.cy, q.cy) - 0.3 && c.w >= 0.6 && c.h <= 0.6 * c.w)) return true; }
    return false;
  };
  await t('sigil: face-likeness rejection: the heuristic flags a synthetic face and the previous seed-7 glyph (two dots over a curve) and passes the chosen seed; the glyph has several separate marks, none face-like', () => {
    const face = (x, y) => Math.min(Math.hypot(Math.abs(x) - 0.4, y - 0.4) - 0.12 + 0.1, Math.abs(Math.hypot(x, y + 0.1) - 0.6) * (y < -0.1 ? 1 : 9));
    assert.ok(faceLike(comps(raster(face))), 'synthetic face must be rejected');
    assert.ok(faceLike(comps(raster((x, y) => sgl(x, y, 7, 1)))), 'the old seed-7 glyph must be rejected');
    for (const { seed } of places) {
      const cs = comps(raster((x, y) => sgl(x, y, seed)));
      assert.ok(!faceLike(cs), 'chosen seed ' + seed + ' reads as a face');
      assert.ok(cs.length >= 3 && cs.length <= 8, 'marks ' + cs.length);
      assert.ok(cs.some((c) => Math.abs(c.cx) < 0.15) || cs.length >= 4, 'mirrored about the vertical axis');
    }
    const free = Array.from({ length: 60 }, (_, i) => i + 1).filter((s) => !faceLike(comps(raster((x, y) => sgl(x, y, s)))));
    console.log(`     seeds 1-60: ${free.length} pass the face heuristic, ${60 - free.length} rejected`);
    assert.ok(free.length > 20 && free.length < 60, 'the heuristic is neither empty nor total');
  });
  // ---- does the moon reach the sigil?
  const lit = (p) => { for (let t = 0.05; t < 24; t += 0.05) { const y = p[1] + MOON[1] * t; if (y > 9.6) return 1; if (dW(p[0] + MOON[0] * t, y, p[2] + MOON[2] * t) > 0) return 0; } return 1; };
  const sheen = (p, n) => (lit(p) ? Math.max(n[0] * MOON[0] + n[1] * MOON[1] + n[2] * MOON[2], 0) : 0) * 0.06; // JS twin of the shader's sheen strength x the shadow map (CPU: a ray)
  await t('sigil: the sigil location gets direct moon (ray through the slot breach: lit centre, most of the glyph box lit); sheen is zero where the moon does not reach (shadowed wall, a west-facing surface, the old lintel position)', () => {
    const { pos: [x, y, z], size } = places[0], n = [1, 0, 0], p = [x + 0.03, y, z];
    assert.ok(lit(p), 'sigil centre is moonlit');
    let n1 = 0, n2 = 0;
    for (let a = -size; a <= size; a += size / 4) for (let b = -size; b <= size; b += size / 4) { n2++; n1 += lit([x + 0.03, y + b, z + a]); }
    console.log(`     sigil: centre lit, ${n1} of ${n2} glyph-box samples lit; n.L on the wall ${MOON[0].toFixed(2)}, sheen ${sheen(p, n).toFixed(3)} (cap 0.06)`);
    assert.ok(n1 / n2 >= 0.6, 'lit fraction ' + n1 / n2);
    assert.ok(sheen(p, n) > 0.03 && sheen(p, n) <= 0.06);
    assert.equal(sheen([x + 0.03, y + 1.4, z + 1.0], n), 0, 'above the blade: shadowed, no sheen');
    assert.equal(sheen(p, [-1, 0, 0]), 0, 'a west-facing surface never sees the eastern moon');
    assert.equal(sheen([-32.25 - 0.03, 7.7, 0], [-1, 0, 0]), 0, 'the old lintel place: no sheen');
  });
  await t('poses: corridor / threshold / doorback face the right way from walkable air; the threshold frame holds the moonlit sigil (unoccluded, spans >= 3 deg), the corridor frame holds the collapse, the close-up frames the whole glyph; doorback sees down the axis to the lit end wall', () => {
    const P = Object.fromEntries(SECTORS.flatMap((s) => s.poses).map((p) => [p.name, p]));
    for (const p of [P.corridor, P.threshold]) {
      assert.ok(p.position.every((v, i) => v > E.box[0][i] && v < E.box[1][i]));
      assert.ok(d(...p.position) <= -0.3, p.name + ' field ' + d(...p.position));
    }
    assert.ok(dW(...P.doorback.position) <= -0.3, 'doorback stands in the hall');
    assert.ok([P.threshold, P.doorback, P.sigil].every((q) => Math.cos(q.yaw) < -0.9) && Math.cos(P.corridor.yaw) > 0.9, 'threshold, doorback and the sigil close-up look -x (the glyph, the lit end wall); the corridor pose stands west of the collapse and looks +x at its floor patch and shaft: moonlight lands west of its opening');
    assert.ok(d(...P.sigil.position) <= -0.3, 'sigil close-up stands in the corridor air');
    const ndc = ({ position: c, yaw, pitch, fov }, [x, y, z]) => { // the renderer: half-angle fov vertical (render.js t = 1 / tan fov), 16:9
      const f = [Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch)], r = [-Math.sin(yaw), 0, Math.cos(yaw)], u = [-Math.sin(pitch) * Math.cos(yaw), Math.cos(pitch), -Math.sin(pitch) * Math.sin(yaw)], v = [x - c[0], y - c[1], z - c[2]], q = v[0] * f[0] + v[1] * f[1] + v[2] * f[2], tf = Math.tan(fov);
      return [(v[0] * r[0] + v[2] * r[2]) / q / tf / (16 / 9), (v[0] * u[0] + v[1] * u[1] + v[2] * u[2]) / q / tf, q];
    };
    const [x, y, z] = places[0].pos, h = places[0].size * 1.2, los = (c, p) => { const v = p.map((q, i) => q - c[i]), n = Math.hypot(...v); for (let t = 0.1; t < n - 0.1; t += 0.1) if (dW(...c.map((q, i) => q + v[i] * t / n)) > 0) return 0; return 1; };
    const K = [[0, 0], [h, h], [-h, h], [h, -h], [-h, -h]].map(([a, b]) => ndc(P.threshold, [x + 0.05, y + b, z + a]));
    assert.ok(K.every(([a, b, q]) => q > 0 && Math.abs(a) < 0.9 && Math.abs(b) < 0.9), 'glyph box leaves the threshold frame ' + JSON.stringify(K));
    const ang = 2 * Math.atan(h / K[0][2]);
    console.log(`     threshold frame: sigil at NDC ${K[0][0].toFixed(2)}, ${K[0][1].toFixed(2)}, ${(ang * 57.3).toFixed(1)} deg across, ${Math.abs(K[1][0] - K[2][0]) / 2 * 100 | 0}% of the frame width`);
    assert.ok(ang * 57.3 >= 3, 'glyph spans ' + ang * 57.3 + ' deg');
    assert.ok(los(P.threshold.position, [x + 0.05, y, z]) && los(P.doorback.position, [x + 0.05, y, z]), 'unoccluded line of sight to the sigil from threshold and doorback');
    const breach = ndc(P.corridor, [-45.3, 3.4, 1]);
    assert.ok(breach[2] > 0 && Math.abs(breach[0]) < 0.9 && breach[1] > 0 && breach[1] < 1, 'the collapse is in the corridor frame ' + breach);
    const th = ndc(P.threshold, [x + 0.05, y, z]), cl = ndc(P.sigil, [x + 0.05, y, z]), cb = [[h, h], [-h, -h]].map(([a, b]) => ndc(P.sigil, [x + 0.05, y + b, z + a]));
    assert.ok(th[2] > 20 && Math.abs(th[0]) < 0.3 && Math.abs(th[1]) < 0.5, 'the end wall (sigil) is down the axis from threshold ' + th);
    assert.ok(cb.every(([a, b, q]) => q > 0 && Math.abs(a) < 0.95 && Math.abs(b) < 0.95) && los(P.sigil.position, [x + 0.05, y, z]), 'the sigil close-up frames the whole glyph box, unoccluded');
    console.log(`     sigil close-up: glyph ${(2 * Math.atan(h / cl[2]) * 57.3).toFixed(0)} deg across, ${(cl[2]).toFixed(1)} m away`);
    assert.ok(2 * Math.atan(h / cl[2]) * 57.3 >= 15, 'the close-up glyph is large enough to judge');
  });
};
