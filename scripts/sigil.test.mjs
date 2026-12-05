// Corridor sigil: the placement list in the stone shader (WGSL `SGP`: per placement vec4(position, size) + vec4(facing, seed)), its byte cost, its shading path (carved relief in the normal and occlusion, plus a sheen scaled by the direct moon: no colour of its own), the face-likeness rejection of its glyph, whether the moon reaches it, and the poses that frame it.
import assert from 'node:assert/strict';
import { world, sectorPrims } from '../src/layout.js';
import { evalDensityCPU } from '../src/field.js';
import { SECTORS } from '../src/quality.js';
import { MOON } from '../src/light.js';
import { SOLID_WGSL } from '../src/shaders.js';
import { minifyWGSL } from '../build.mjs';

const W = minifyWGSL(SOLID_WGSL);
const SG = W.match(/const SGP=array<V4,(\d+)>\(((?:vec4\([^)]*\),?)+)\);/);
const nums = SG && [...SG[2].matchAll(/vec4\(([^)]*)\)/g)].map((m) => m[1].split(',').map(Number));
const places = nums && Array.from({ length: nums.length / 2 }, (_, i) => ({ pos: nums[2 * i].slice(0, 3), size: nums[2 * i][3], face: nums[2 * i + 1].slice(0, 3), seed: nums[2 * i + 1][3] }));

export default async (t) => {
  const E = SECTORS[1], L = sectorPrims(world(1), E), d = (x, y, z) => evalDensityCPU(L.prims, L.count, x, y, z);
  const W1 = world(1), dW = (x, y, z) => evalDensityCPU(W1.prims, W1.count, x, y, z); // both sectors' records: rays that cross the doorway
  await t('sigil: placement list has one entry on the corridor south wall (facing +z, glyph box inside one flat wall segment, air in front, rock behind), seed not used by another placement', () => {
    assert.ok(SG, 'SG array missing'); assert.equal(+SG[1], 2 * places.length); assert.equal(places.length, 1);
    assert.equal(new Set(places.map((p) => p.seed)).size, places.length);
    for (const { pos: [x, y, z], size, face, seed } of places) {
      assert.deepEqual(face, [0, 0, 1]); assert.ok(z < -1 && z > -1.5 && x > -62 && x < -33); assert.ok(Number.isFinite(seed));
      const h = size * 1.2, wall = (px, py) => { let q = -0.5; while (q > -2.5 && d(px, py, q) < 0) q -= 0.01; return q; }, ws = []; // glyph half extent (the shader clips at 1.2 sizes)
      for (const [a, b] of [[0, 0], [h, h], [-h, h], [h, -h], [-h, -h]]) { assert.ok(d(x + a, y + b, z + 0.15) < -0.01, 'air in front'); assert.ok(d(x + a, y + b, z - 0.1) > 0.01, 'rock behind'); ws.push(wall(x + a, y + b)); }
      assert.ok(Math.max(...ws) - Math.min(...ws) < 0.05, 'the glyph box lies on one flat wall: ' + ws);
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
    const ret = tail.match(/return vec4\((.*),c\.a\);\}$/)[1].replace(/^mix\((.*),(?:vec3\([\d.,]+\)|mix\(.*\)),fe\)$/, '$1'); // the arena plain's horizon fade (dark when seen from above, horizon haze when grazing) wraps the sum (fe is 0 off the plain)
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
  const sglOld = (qx, qy, s, dots = 0) => { // the previous glyphs (seed 7: three strokes and two dots; seed 186: a gapped ring, a chevron and side lobes, mirrored) kept as negative controls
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
  const sgl = (qx, qy, s) => { // the WGSL glyph: five open spiral arms (radius grows with the angle inside a 72 degree wedge), no ring, no mirror axis, no centre mark
    let d = 9;
    if (Math.max(Math.abs(qx), Math.abs(qy)) < 1.2) { const w = 1.2566, g0 = Math.atan2(qy, qx), g = g0 - w * Math.floor(g0 / w), b = 0.3 + 0.2 * hr(s, 0, 0); d = Math.abs(Math.hypot(qx, qy) - b - (1 - b) * 0.8 * g / w); }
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
  const mirrorIoU = (fn) => { let a = 0, b = 0; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const p = fn((i + 0.5) / N * 2.4 - 1.2, 1.2 - (j + 0.5) / N * 2.4) < 0.1, q = fn(-((i + 0.5) / N * 2.4 - 1.2), 1.2 - (j + 0.5) / N * 2.4) < 0.1; a += p && q; b += p || q; } return a / b; };
  const rotIoU = (fn, k) => { let a = 0, b = 0, c = Math.cos(k * 1.2566), n = Math.sin(k * 1.2566); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = (i + 0.5) / N * 2.4 - 1.2, y = 1.2 - (j + 0.5) / N * 2.4, p = fn(x, y) < 0.1, q = fn(x * c - y * n, x * n + y * c) < 0.1; a += p && q; b += p || q; } return a / b; };
  const holes = (fn) => { // enclosed background regions (a closed ring, a loop) of at least 6 cells: flood the background from the box edge
    const g = raster(fn), seen = g.map((r) => r.map(() => 0)), fill = (i, j) => { const st = [[i, j]]; let n = 0; seen[j][i] = 1; while (st.length) { const [x, y] = st.pop(); n++; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < N && Y < N && !g[Y][X] && !seen[Y][X]) { seen[Y][X] = 1; st.push([X, Y]); } } } return n; };
    for (let i = 0; i < N; i++) for (const j of [0, N - 1]) { if (!g[j][i] && !seen[j][i]) fill(i, j); if (!g[i][j] && !seen[i][j]) fill(j, i); }
    let c = 0; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (!g[j][i] && !seen[j][i] && fill(i, j) >= 6) c++; return c;
  };
  const centreMark = (fn) => { for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = (i + 0.5) / N * 2.4 - 1.2, y = 1.2 - (j + 0.5) / N * 2.4; if (Math.hypot(x, y) < 0.2 && fn(x, y) < 0.1) return true; } return false; };
  const bad = (fn) => faceLike(comps(raster(fn))) || mirrorIoU(fn) >= 0.85 || holes(fn) > 0 || centreMark(fn); // face / helmet-like: two blobs over a curve, a mirror-symmetric figure, a closed ring, a mark at the centre
  await t('sigil: face / helmet rejection: the heuristic flags a synthetic face, the seed-7 glyph (two dots over a curve) and the seed-186 glyph (ring with a central chevron and side lobes, mirrored), and passes the chosen glyph (open, five-fold rotational, no mirror axis, no ring, no centre mark)', () => {
    const face = (x, y) => Math.min(Math.hypot(Math.abs(x) - 0.4, y - 0.4) - 0.12 + 0.1, Math.abs(Math.hypot(x, y + 0.1) - 0.6) * (y < -0.1 ? 1 : 9));
    assert.ok(bad(face), 'synthetic face must be rejected');
    assert.ok(bad((x, y) => sglOld(x, y, 7, 1)), 'the old seed-7 glyph must be rejected');
    assert.ok(bad((x, y) => sglOld(x, y, 186)), 'the old seed-186 glyph (ring + central mark, mirrored) must be rejected: mirror ' + mirrorIoU((x, y) => sglOld(x, y, 186)).toFixed(2) + ' holes ' + holes((x, y) => sglOld(x, y, 186)));
    for (const { seed } of places) {
      const f = (x, y) => sgl(x, y, seed), cs = comps(raster(f));
      console.log(`     glyph seed ${seed}: ${cs.length} marks, mirror overlap ${mirrorIoU(f).toFixed(2)}, 5-fold overlap ${rotIoU(f, 1).toFixed(2)}, enclosed holes ${holes(f)}`);
      assert.ok(!bad(f), 'chosen seed ' + seed + ' reads as a face / helmet');
      assert.ok(mirrorIoU(f) < 0.7, 'no mirror axis');
      assert.ok(rotIoU(f, 1) > 0.9 && rotIoU(f, 2) > 0.9, 'five-fold rotational symmetry');
      assert.ok(cs.length >= 3 && cs.length <= 8, 'marks ' + cs.length);
    }
  });
  // ---- does the moon reach the sigil? A ray is blocked by any rock sample inside a meshed grid (the corridor's, the hall's: the shadow map sees the hall's mass west of the nave, a roof opening east of x -52.9 is never lit)
  const inGrid = (x, y, z) => SECTORS.some((q) => [x, y, z].every((v, i) => v > q.box[0][i] && v < q.box[1][i]));
  const lit = (p) => { for (let t = 0.05; t < 60; t += 0.05) { const x = p[0] + MOON[0] * t, y = p[1] + MOON[1] * t, z = p[2] + MOON[2] * t; if (y > 22) return 1; if (inGrid(x, y, z) && dW(x, y, z) > 0) return 0; } return 1; };
  const sheen = (p, n) => (lit(p) ? Math.max(n[0] * MOON[0] + n[1] * MOON[1] + n[2] * MOON[2], 0) : 0) * 0.06; // JS twin of the shader's sheen strength x the shadow map (CPU: a ray)
  await t('sigil: the sigil wall faces +z (n.L = the moon z component, a grazing 9 degrees) just beside the west-end moon pool: at least 30% of the glyph box is really lit (honest ray, hall mass included); the sheen there is faint (cap 0.06) and zero in shadow and on a west-facing surface', () => {
    const { pos: [x, y, z], size } = places[0], n = [0, 0, 1], h = size * 1.2; let nl = 0, tot = 0;
    for (let a = -h; a <= h + 1e-9; a += h / 4) for (let b = -h; b <= h + 1e-9; b += h / 4) { tot++; nl += lit([x + a, y + b, z + 0.03]); }
    console.log(`     sigil: n.L on the wall ${MOON[2].toFixed(2)}, ${nl}/${tot} of the glyph box lit, centre sheen ${sheen([x, y, z + 0.03], n).toFixed(3)} (cap 0.06)`);
    assert.ok(MOON[2] > 0.1 && MOON[2] < 0.25, 'grazing');
    assert.ok(nl >= 0.3 * tot, 'lit share of the glyph box ' + nl / tot);
    assert.ok(sheen([x, y, z + 0.03], n) <= 0.06);
    assert.equal(sheen([-45, 0.5, -1.2], n), 0, 'the same wall further east is in the hall shadow: no sheen');
    assert.equal(sheen([x, y, z + 0.03], [-1, 0, 0]), 0, 'a west-facing surface never sees the eastern moon');
  });
  await t('poses: corridor looks west (down the corridor to the collapse, the shaft and the lit lunette), threshold looks east through the doorway into the hall, doorback looks back at the doorway; the sigil close-up frames the whole glyph box unoccluded; every pose stands in walkable air', () => {
    const P = Object.fromEntries(SECTORS.flatMap((s) => s.poses).map((p) => [p.name, p]));
    for (const p of [P.corridor, P.threshold, P.sigil]) {
      assert.ok(p.position.every((v, i) => v > E.box[0][i] && v < E.box[1][i]));
      assert.ok(d(...p.position) <= -0.3, p.name + ' field ' + d(...p.position));
    }
    assert.ok(dW(...P.doorback.position) <= -0.3, 'doorback stands in the hall');
    assert.ok(Math.cos(P.corridor.yaw) < -0.9 && Math.cos(P.threshold.yaw) > 0.9 && Math.cos(P.doorback.yaw) < -0.9, 'corridor west, threshold east, doorback west');
    const ndc = ({ position: c, yaw, pitch, fov }, [x, y, z]) => { // the renderer: half-angle fov vertical (render.js t = 1 / tan fov), 16:9
      const f = [Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch)], r = [-Math.sin(yaw), 0, Math.cos(yaw)], u = [-Math.sin(pitch) * Math.cos(yaw), Math.cos(pitch), -Math.sin(pitch) * Math.sin(yaw)], v = [x - c[0], y - c[1], z - c[2]], q = v[0] * f[0] + v[1] * f[1] + v[2] * f[2], tf = Math.tan(fov);
      return [(v[0] * r[0] + v[2] * r[2]) / q / tf / (16 / 9), (v[0] * u[0] + v[1] * u[1] + v[2] * u[2]) / q / tf, q];
    };
    const los = (c, p) => { const v = p.map((q, i) => q - c[i]), n = Math.hypot(...v); for (let t = 0.1; t < n - 0.1; t += 0.1) if (dW(...c.map((q, i) => q + v[i] * t / n)) > 0) return 0; return 1; };
    const inF = (q, m = 0.95) => q[2] > 0 && Math.abs(q[0]) < m && Math.abs(q[1]) < m;
    const col = [[-56, 2.3, 0.5], [-62.1, 1.5, -0.3], [-58, 1.9, 0.2]].map((p) => ndc(P.corridor, p));
    assert.ok(col.every((q) => inF(q)), 'the collapse, the lit end wall and the beam are in the corridor frame ' + JSON.stringify(col));
    assert.ok(los(P.corridor.position, [-62.1, 1.5, -0.3]), 'the lit end wall is in line of sight from the corridor pose');
    const hall = ndc(P.threshold, [-10, 3, 0]);
    assert.ok(inF(hall, 0.5) && los(P.threshold.position, [-10, 3, 0]), 'the hall is down the axis from the threshold ' + hall);
    const [x, y, z] = places[0].pos, h = places[0].size * 1.2, cb = [[0, 0], [h, h], [-h, h], [h, -h], [-h, -h]].map(([a, b]) => ndc(P.sigil, [x + a, y + b, z + 0.03]));
    assert.ok(cb.every((q) => inF(q)) && los(P.sigil.position, [x, y, z + 0.1]), 'the sigil close-up frames the whole glyph box, unoccluded ' + JSON.stringify(cb));
    const ang = 2 * Math.atan(h / cb[0][2]) * 57.3, cc = ndc(P.corridor, [x, y, z + 0.03]);
    console.log(`     sigil close-up: glyph ${ang.toFixed(0)} deg across at ${cb[0][2].toFixed(1)} m; corridor frame: lunette NDC ${col[1][0].toFixed(2)}, ${col[1][1].toFixed(2)}, sigil NDC ${cc[0].toFixed(2)}, ${cc[1].toFixed(2)}`);
    assert.ok(ang >= 15, 'the close-up glyph is large enough to judge');
  });
};
