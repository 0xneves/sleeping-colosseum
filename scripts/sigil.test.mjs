// Room sigils: the glyph function and its shading path in the stone shader (WGSL `sgl` / `sgr`, per-room data read from RP), its byte cost, the placement on a real wall (rooms.js placeSigil) and the END ring (8 standing slabs around the ring centre). No colour of its own: carved relief faintly lit where the moon grazes.
import assert from 'node:assert/strict';
import { gen } from '../src/gen.js';
import { roomsOf, roomSector, placeSigil } from '../src/rooms.js';
import { evalDensityCPU } from '../src/field.js';
import { gridDens } from '../src/decor.js';
import { mkDens } from './rooms.test.mjs';
import { SOLID_WGSL } from '../src/shaders.js';
import { minifyWGSL } from '../build.mjs';

const W = minifyWGSL(SOLID_WGSL);
const seedOf = (i) => (Math.imul(i + 1, 2654435761) ^ (i * 40503)) >>> 0;
const MZ = [...Array(process.env.SWEEP ? 40 : 8).keys()].map((i) => gen(seedOf(i + 1))); // any sample will do: the glyph seeds asserted below are the ones roomsOf places in these mazes
const places = MZ.flatMap((m) => roomsOf(m).info).flatMap((f) => f.sigil.ring ? f.sigil.ring.map((r) => r[3]) : [f.sigil.seed % 65521]); // folded like the RP block (light.js roomBlock); END stones as placed

export default async (t) => {
  await t('sigil: every sigil position (placed with the page\'s coarse grid density: nearest in x/z at 0.25 m) sits within ~0.15 m of the true rock face with air on its facing side, the glyph box corners within 0.3 m of the face (the decal band); none is missing; END rings are 8 at radius 3 on the dais', () => {
    let n = 0, big = 0, worst = 0;
    for (let i = 0; i < 10; i++) {
      const m = gen(seedOf(i)), d = mkDens(m);
      for (const f of roomsOf(m).info) {
        if (f.sigil.ring) { const g = placeSigil(f, d); assert.equal(g.ring.length, 8); g.ring.forEach(([x, y, z, s], k) => { const a = (k + (k & 1 ? 3 : 4)) * Math.PI / 4, nx = Math.round(Math.cos(a)), nz = Math.round(Math.sin(a)); assert.equal(s, g.seed % 65521 + k); assert.ok(d(x + nx * 0.1, y, z + nz * 0.1) < 0 && d(x - nx * 0.1, y, z - nz * 0.1) > 0, `ring glyph ${k} on a stone face (air toward the centre, rock behind)`); assert.ok(Math.hypot(x - f.lit[0], z - f.lit[2]) > 2 && Math.hypot(x - f.lit[0], z - f.lit[2]) < 3.5); }); continue; }
        const sec = roomSector(m, f.id), [nx, ny] = sec.dims, C = new Map(), o = sec.origin, v = sec.vox;
        const D = new Proxy({}, { get: (_, k) => { if (!C.has(k)) { const q = +k; C.set(k, evalDensityCPU(sec.prims, sec.n, o[0] + (q % nx) * v, o[1] + (Math.floor(q / nx) % ny) * v, o[2] + Math.floor(q / nx / ny) * v)); } return C.get(k); } }); // the lattice samples the page reads back from the GPU, computed on demand
        const g = placeSigil(f, gridDens(D, sec.dims, o, v));
        n++; big += g.size == 0.5;
        const [x, y, z] = g.pos, [wx, , wz] = g.n, h = 1.2 * g.size, depth = (px, py, pz) => { let u = -0.3; while (u < 1 && d(px - wx * u, py, pz - wz * u) < 0) u += 0.01; return u; };
        assert.ok(g.size > 0 && Math.abs(Math.hypot(wx, wz) - 1) < 1e-9, `seed ${i} room ${f.id}: sigil missing`);
        assert.ok(d(x + wx * 0.15, y, z + wz * 0.15) < 0, 'air in front');
        assert.ok(depth(x, y, z) <= 0.15, 'centre within 0.15 m of the face: ' + depth(x, y, z));
        for (const [a, b] of [[h, h], [-h, h], [h, -h], [-h, -h]]) { const u = depth(x - wz * a, y + b, z + wx * a); worst = Math.max(worst, Math.abs(u)); assert.ok(Math.abs(u) <= 0.3, 'corner within 0.3 m of the face: ' + u); }
      }
    }
    console.log(`     sigils placed: ${n} rooms, ${big} at full size, worst corner ${worst.toFixed(2)} m from the face`);
    assert.ok(n > 100 && big > n * 0.4);
  });
  await t('sigil: WGSL (glyph function + room lookup + the call line) <= 2,400 B minified (build minifier)', () => {
    const parts = [W.match(/fn sar\([^]*?fn sgl\(/)?.[0].slice(0, -7), W.match(/fn sgl\([^]*?return d;\}/)?.[0], W.match(/fn sgr\([^]*?return d;\}/)?.[0], W.match(/let gs=[^]*?c\.a\);\}/)?.[0]];
    assert.ok(parts.every(Boolean), 'sigil pieces missing');
    const n = parts.join('').length; console.log(`     sigil WGSL: ${n} B minified`);
    assert.ok(n <= 2400, 'sigil WGSL ' + n);
    assert.ok(!W.includes('SGP'));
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
    assert.equal(uses, 8, 'gs appears in the mask, bump, occlusion, sheen guard and sheen only: ' + tail);
    assert.match(tail, /n=bump\(n,p,vec2\(dpdx\(gs\),dpdy\(gs\)\)\*-?\.\d+\)/);
    assert.match(tail, /shade\(p,n,d,fw,bd,one,seam,dm,1\.-\.\d+\*gs,/);
    assert.match(tail, /if gs>\.01\{sw=msh\(p\+n\*\.\d+\)\*max\(dot\(n,u\.moon\.xyz\),0\.\);\}/);
    const ret = tail.match(/return vec4\((.*),c\.a\);\}$/)[1].replace(/^mix\((.*),(?:vec3\([\d.,]+\)|mix\(.*\)),fe\)$/, '$1'); // the arena plain's horizon fade (dark when seen from above, horizon haze when grazing) wraps the sum (fe is 0 off the plain)
    assert.match(ret, /^c\.rgb\+u\.mc\.rgb\*vec3\([\d.,]+\)\*\(gs\*[\d.]+\+gs\*\(1\.-gs\)\*[\d.]+\)\*sw\*\.\d+$/, 'sheen = moon colour x (gs + carved-edge rim) x direct-moon term x factor: ' + ret);
    assert.ok(+ret.match(/\*(\.\d+)$/)[1] <= 0.5, 'sheen (legible against the lit floor, still only where the moon grazes)');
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
  const kindOf = (s) => Math.floor(hr(s, 9, 1) * 4); // construction = a seed hash (WGSL sgl), so every END ring differs
  const sar = (x, y, r, a, w) => { const g = Math.abs(fr((Math.atan2(y, x) - a) / 6.2832 + 0.5) - 0.5) * 6.2832, k = Math.max(g, w), e = Math.hypot(x, y); return Math.hypot(e * Math.cos(g) - r * Math.cos(k), e * Math.sin(g) - r * Math.sin(k)); };
  const sgm = (px, py, ax, ay, bx, by) => { const lx = bx - ax, ly = by - ay, h = Math.min(Math.max(((px - ax) * lx + (py - ay) * ly) / (lx * lx + ly * ly), 0), 1); return Math.hypot(px - ax - lx * h, py - ay - ly * h); };
  const cp = (s, k) => { const a = 6.283 * (k * 0.22 + 0.1 * hr(s, k, 6) + hr(s, 7, 6)), r = 0.35 + 0.55 * hr(s, k, 7); return [r * Math.cos(a), r * Math.sin(a)]; };
  const sgl = (qx, qy, s) => { // the WGSL glyph: a seed hash picks the construction (spiral arms; crescent + dot; a leaning-branch stem; a chain of four dots), seeded parameters inside each
    let d = 9;
    if (Math.max(Math.abs(qx), Math.abs(qy)) < 1.2) {
      const w = kindOf(s), e = Math.hypot(qx, qy), g = Math.atan2(qy, qx);
      if (w < 1) { const a = g / 1.2566 + hr(s, 3, 3), k = Math.floor(a), h = hr(s, k, 1); d = h < 0.25 ? 9 : Math.abs(e - 0.4 - 0.2 * hr(s, 0, 0) - 0.45 * Math.pow(a - k, 0.7 + 0.8 * hr(s, 2, 2)) + 0.07 * h); }
      else if (w < 2) { const r = 0.35 + 0.55 * hr(s, 1, 2), a = 6.283 * hr(s, 2, 2), t = 0.2 + 0.5 * hr(s, 4, 2); d = Math.min(sar(qx, qy, r, a, 0.6 + 1.2 * hr(s, 3, 2)), Math.hypot(qx - Math.cos(a) * r * t, qy - Math.sin(a) * r * t) - 0.1); }
      else if (w < 3) { const o = hr(s, 1, 4) - 0.5, a = qx - o - 0.3 * Math.sign(o), u = Math.abs(a), L = a < 0 ? 0.5 : 0, v = (qy - u * (0.5 + L)) / 0.46 + L, k = Math.floor(v + 0.5); d = Math.min(u < 0.2 + 0.9 * hr(s, k, 5 + L) ? Math.abs(v - k) * 0.35 : 9, qy < hr(s, 3, 5) ? u : 9); }
      else { const P = [0, 1, 2, 3].map((k) => cp(s, k)); d = Math.min(sgm(qx, qy, ...P[0], ...P[1]), sgm(qx, qy, ...P[1], ...P[2]), sgm(qx, qy, ...P[2], ...P[3]), Math.min(...P.map((p) => Math.hypot(qx - p[0], qy - p[1]))) - 0.1); }
      d = Math.max(d, 0.32 - e);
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
  const mirrorIoU = (fn) => { let a = 0, b = 0; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const p = fn((i + 0.5) / N * 2.4 - 1.2, 1.2 - (j + 0.5) / N * 2.4) < 0.1, q = fn(-((i + 0.5) / N * 2.4 - 1.2), 1.2 - (j + 0.5) / N * 2.4) < 0.1; a += p && q; b += p || q; } return a / b; };
  const rotIoU = (fn, k, w = 1.2566) => { let a = 0, b = 0, c = Math.cos(k * w), n = Math.sin(k * w); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = (i + 0.5) / N * 2.4 - 1.2, y = 1.2 - (j + 0.5) / N * 2.4, p = fn(x, y) < 0.1, q = fn(x * c - y * n, x * n + y * c) < 0.1; a += p && q; b += p || q; } return a / b; };
  const holes = (fn) => { // enclosed background regions (a closed ring, a loop) of at least 6 cells: flood the background from the box edge
    const g = raster(fn), seen = g.map((r) => r.map(() => 0)), fill = (i, j) => { const st = [[i, j]]; let n = 0; seen[j][i] = 1; while (st.length) { const [x, y] = st.pop(); n++; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < N && Y < N && !g[Y][X] && !seen[Y][X]) { seen[Y][X] = 1; st.push([X, Y]); } } } return n; };
    for (let i = 0; i < N; i++) for (const j of [0, N - 1]) { if (!g[j][i] && !seen[j][i]) fill(i, j); if (!g[i][j] && !seen[i][j]) fill(j, i); }
    let c = 0; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (!g[j][i] && !seen[j][i] && fill(i, j) >= 6) c++; return c;
  };
  const centreMark = (fn) => { for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = (i + 0.5) / N * 2.4 - 1.2, y = 1.2 - (j + 0.5) / N * 2.4; if (Math.hypot(x, y) < 0.2 && fn(x, y) < 0.1) return true; } return false; };
  const bad = (fn) => faceLike(comps(raster(fn))) || mirrorIoU(fn) >= 0.85 || holes(fn) > 0 || centreMark(fn); // face / helmet-like: two blobs over a curve, a mirror-symmetric figure, a closed ring, a mark at the centre
  await t('sigil: face / helmet rejection: the heuristic flags a synthetic face, the seed-7 glyph (two dots over a curve) and the seed-186 glyph (ring with a central chevron and side lobes, mirrored), and passes the chosen glyph (open, no mirror axis, no ring, no centre mark)', () => {
    const face = (x, y) => Math.min(Math.hypot(Math.abs(x) - 0.4, y - 0.4) - 0.12 + 0.1, Math.abs(Math.hypot(x, y + 0.1) - 0.6) * (y < -0.1 ? 1 : 9));
    assert.ok(bad(face), 'synthetic face must be rejected');
    assert.ok(bad((x, y) => sglOld(x, y, 7, 1)), 'the old seed-7 glyph must be rejected');
    assert.ok(bad((x, y) => sglOld(x, y, 186)), 'the old seed-186 glyph (ring + central mark, mirrored) must be rejected: mirror ' + mirrorIoU((x, y) => sglOld(x, y, 186)).toFixed(2) + ' holes ' + holes((x, y) => sglOld(x, y, 186)));
    let worst = 0;
    for (const seed of places) { // every glyph seed the mazes really place (wall sigils and the 8 END stones), not an arbitrary sample
      const f = (x, y) => sgl(x, y, seed), cs = comps(raster(f)); worst = Math.max(worst, mirrorIoU(f));
      assert.ok(!bad(f), 'chosen seed ' + seed + ' reads as a face / helmet: face ' + faceLike(cs) + ' mirror ' + mirrorIoU(f).toFixed(2) + ' holes ' + holes(f) + ' centre ' + centreMark(f));
      assert.ok(mirrorIoU(f) < 0.7, 'no mirror axis');
      assert.ok(cs.length >= 1 && cs.length <= 8, 'marks ' + cs.length);
    }
    console.log(`     ${places.length} placed glyph seeds, worst mirror overlap ${worst.toFixed(2)}`);
  });
  // The product draws sigil seeds only from two pre-verified arithmetic progressions (rooms.js, constants mirrored here): wall rooms (47406 + 7971 k) % 65521, k < 256; the END ring 8 consecutive seeds from (25530 + 13104 k) % 65521, k < 128.
  const WALL = Array.from({ length: 256 }, (_, k) => (47406 + 7971 * k) % 65521), ENDB = Array.from({ length: 128 }, (_, k) => (25530 + 13104 * k) % 65521);
  const pass = (s) => { const f = (x, y) => sgl(x, y, s), c = comps(raster(f)).length; return !bad(f) && mirrorIoU(f) < 0.7 && c >= 1 && c <= 8; };
  await t('sigil: every seed of both progressions (256 wall seeds, 128 x 8 END stones) passes the full criterion (not face-like, mirror < 0.7, no hole, 1-8 marks); the wall progression covers all four constructions', () => {
    const bad8 = [...WALL, ...ENDB.flatMap((b) => [...Array(8).keys()].map((i) => b + i))].filter((s) => !pass(s));
    assert.deepEqual(bad8, [], 'failing progression seeds');
    assert.equal(new Set(WALL).size, 256); assert.ok(ENDB.every((b) => b + 7 < 65521));
    const kc = [0, 0, 0, 0]; WALL.forEach((s) => kc[kindOf(s)]++); console.log('     wall progression kinds', kc.join('/')); assert.ok(kc.every((c) => c >= 38), 'every construction at >= 15%');
  });
  await t('sigil: every sigil seed the mazes place is a member of a progression, distinct within its maze; the known bad seed 2258 fails the criterion and is in neither', () => {
    const wall = new Set(WALL), endb = new Set(ENDB);
    for (const m of MZ) {
      const info = roomsOf(m).info, ws = info.filter((f) => !f.sigil.ring).map((f) => f.sigil.seed), rg = info.find((f) => f.sigil.ring).sigil;
      assert.ok(ws.every((s) => wall.has(s)), 'wall seeds in the progression'); assert.equal(new Set(ws).size, ws.length, 'distinct wall slots in a maze');
      assert.ok(endb.has(rg.seed) && rg.ring.every((r, i) => r[3] == rg.seed + i), 'END stones = base + i, base in the progression');
      assert.equal(new Set([...ws, ...rg.ring.map((r) => r[3])]).size, ws.length + 8, 'no placed seed shared in a maze');
    }
    assert.ok(places.every(pass), 'all placed seeds pass'); assert.ok(!pass(2258), '2258 fails'); assert.ok(!wall.has(2258) && !ENDB.some((b) => b <= 2258 && 2258 <= b + 7));
  });
  await t('sigil: every wall sigil of a maze and all eight END stones get a different glyph (pairwise raster overlap < 0.85, 3 mazes)', () => {
    let worst = 0;
    for (const m of MZ.slice(0, 3)) {
      const ent = [];
      for (const f of roomsOf(m).info) { if (f.sigil.ring) f.sigil.ring.forEach((r, i) => ent.push([`room ${f.id} stone ${i}`, r[3]])); else ent.push([`room ${f.id}`, f.sigil.seed % 65521]); }
      assert.ok(ent.length >= m.rooms.length + 7, 'ring + walls');
      const kinds = (l) => new Set(l.map(([, sd]) => kindOf(sd))).size; // construction = seed hash (WGSL sgl)
      assert.ok(kinds(ent.filter(([n]) => / stone /.test(n))) >= 3, 'END stones use at least three constructions');
      assert.ok(kinds(ent.filter(([n]) => !/ stone /.test(n))) >= 3, 'wall sigils use at least three constructions');
      const R = ent.map(([, sd]) => raster((x, y) => sgl(x, y, sd)).flat());
      for (let a = 0; a < R.length; a++) for (let b = a + 1; b < R.length; b++) { let i = 0, u = 0; for (let q = 0; q < R[a].length; q++) { i += R[a][q] & R[b][q]; u += R[a][q] | R[b][q]; } worst = Math.max(worst, i / u); assert.ok(i / u < 0.85, `${ent[a][0]} and ${ent[b][0]} share a glyph (overlap ${(i / u).toFixed(2)})`); }
    }
    console.log(`     worst pairwise glyph overlap ${worst.toFixed(2)}`);
  });
  await t('sigil: four constructions, none is the old notched stripe bar (no run of parallel bars); crescents differ from seed to seed (radius, opening, rotation, dot); the END ring shows a different mix per room seed', () => {
    const body = W.match(/fn sgl\([^]*?return d;\}/)[0];
    assert.doesNotMatch(body, /floor\(v\/\.7\)/, 'old stripe bar gone');
    assert.equal((body.match(/else if w<|if w<1/g) || []).length, 3, 'three tested branches + the chain else = four constructions');
    const kinds = new Set(Array.from({ length: 200 }, (_, i) => kindOf(i))); assert.equal(kinds.size, 4);
    const cr = []; for (let sd = 0; cr.length < 14; sd++) if (kindOf(sd) == 1) cr.push(sd);
    const R = cr.map((sd) => raster((x, y) => sgl(x, y, sd)).flat()); let worst = 0;
    for (let a = 0; a < R.length; a++) for (let b = a + 1; b < R.length; b++) { let i = 0, u = 0; for (let q = 0; q < R[a].length; q++) { i += R[a][q] & R[b][q]; u += R[a][q] | R[b][q]; } worst = Math.max(worst, i / u); }
    console.log(`     14 crescents, worst pairwise overlap ${worst.toFixed(2)}`); assert.ok(worst < 0.75, 'two crescents look alike ' + worst);
    const mix = (b) => Array.from({ length: 8 }, (_, k) => kindOf(b + k)).join(''), M = new Set(Array.from({ length: 12 }, (_, i) => mix(seedOf(i) % 65521)));
    assert.ok(M.size >= 10, 'END rings differ between seeds: ' + [...M]);
  });
};
