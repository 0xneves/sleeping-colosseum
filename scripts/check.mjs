import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rng } from '../src/util.js';
import { testHall, world, sectorPrims, STRIDE, BOX, CYL, CARVE, ADD } from '../src/layout.js';
import { evalDensityCPU, evalGridCPU, projectCPU, primAt } from '../src/field.js';
import { surfaceNets } from '../src/mesh.js';
import { VOX, S1_DIMS, S1_ORIGIN, WORLD_DIMS, SECTORS } from '../src/quality.js';
import { DENS_WGSL, SOLID_WGSL, TEX_WGSL } from '../src/shaders.js';
import { POSES, getPose } from '../src/poses.js';
import { minifyWGSL } from '../build.mjs';
import { BREACH } from '../src/light.js';

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fail++; console.log('FAIL ' + name + '\n' + e.message); }
};
const build = (...x) => spawnSync(process.execPath, ['build.mjs', '--out', 'dist/.check.html', ...x], { encoding: 'utf8' });

await t('util.rng is deterministic per seed', () => {
  const a = rng(42), b = rng(42), c = rng(43);
  const sa = Array.from({ length: 8 }, a), sb = Array.from({ length: 8 }, b);
  assert.deepEqual(sa, sb);
  assert.notDeepEqual(sa, Array.from({ length: 8 }, c));
  assert.ok(sa.every((x) => x >= 0 && x < 1));
});
await t('size gate never fails: a release padded over 160000 B exits 0, reports its bytes and prints a WARN line', () => {
  const r = build('--pad', '100000');
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /SIZE GATE FAILED/);
  const m = r.stdout.match(/total \S+: (\d+) bytes/);
  assert.ok(m && +m[1] > 160000, r.stdout);
  assert.match(r.stderr, /WARN: release \d+ bytes is above 160000/);
});
await t('dev build over 160000 B exits 0, reports its size and does not warn', () => {
  const r = build('--dev', '--pad', '100000');
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /SIZE GATE FAILED|WARN/);
  const m = r.stdout.match(/total \S+: (\d+) bytes/);
  assert.ok(m && +m[1] > 160000, r.stdout);
});
await t('normal build passes the gate without a WARN', () => {
  const r = build();
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /WARN/);
});

const hall = testHall(1);
// Weathering ZONEs (breach rims, rubble) are deliberately rough and non-metric; everything else must be clean.
const zones = Array.from({ length: hall.count }, (_, i) => hall.prims.subarray(i * STRIDE, i * STRIDE + STRIDE)).filter((r) => r[0] === 5);
const inZone = (x, y, z) => zones.some((r) => Math.hypot((x - r[4]) / r[8], (y - r[5]) / r[9], (z - r[6]) / r[10]) < 1);
const ms = (fn) => { const t0 = performance.now(); const r = fn(); return [r, performance.now() - t0]; };
const [field, tField] = ms(() => evalGridCPU(hall.prims, hall.count, S1_DIMS, S1_ORIGIN, VOX));
globalThis.__field = field; // shared with the flora tests
const [mesh, tMesh] = ms(() => surfaceNets(field, S1_DIMS, S1_ORIGIN, VOX));
const nt = mesh.idx.length / 3;
await t('layout is deterministic per seed', () => {
  const b = (x) => Buffer.from(x.prims.buffer);
  assert.equal(hall.count * STRIDE, hall.prims.length);
  assert.ok(b(testHall(1)).equals(b(hall)));
  assert.ok(!b(testHall(2)).equals(b(hall)));
});
await t('density sign: nave/aisle/corridor air, walls/roof/columns/stairs rock, sky and breach air', () => {
  const d = (x, y, z) => evalDensityCPU(hall.prims, hall.count, x, y, z);
  assert.ok(d(0, 3, 0) < -1, 'nave air'); assert.ok(d(-12, 15, 0) < -1, 'vault air'); assert.ok(d(-3.5, 3, 9) < -1, 'aisle air');
  assert.ok(d(-25.8, 1, 0) < -0.5, 'corridor air'); assert.ok(d(24, 3, 0) < -0.5, 'apse air');
  assert.ok(d(0, 3, 13.2) > 0.5, 'wall rock'); assert.ok(d(-12, 18, 0) > 0.8, 'roof rock'); assert.ok(d(-7, 3, 6) > 0.1 && d(7, 3, -6) > 0.1, 'column rock');
  assert.ok(d(15.6, 0.2, 0) > 0 && d(22, 1, 0) > 0 && d(0, -1.8, 0) > 1, 'steps, dais and floor rock');
  assert.ok(d(BREACH[0], 18.5, BREACH[1]) < -1, 'breach open through the roof'); assert.ok(d(0, 21, 0) < -1, 'open sky above the slab');
});
await t('CPU density: AABB skip equals brute force', () => {
  const r = rng(7);
  for (let n = 0; n < 4000; n++) {
    const p = [S1_ORIGIN[0] + r() * 57, S1_ORIGIN[1] + r() * 23, S1_ORIGIN[2] + r() * 27];
    assert.equal(evalDensityCPU(hall.prims, hall.count, ...p), evalDensityCPU(hall.prims, hall.count, ...p, true));
  }
});
await t('density WGSL string looks sane', () => assert.match(DENS_WGSL, /@workgroup_size\(4,4,4\)/));
await t('wgsl minifier shortens and keeps attributes and fn names', () => {
  for (const w of [DENS_WGSL, SOLID_WGSL]) {
    const m = minifyWGSL(w);
    assert.ok(m.length < w.length);
    for (const x of w.match(/@\w+/g)) assert.ok(m.includes(x), x);
    for (const x of w.match(/fn \w+/g)) assert.ok(m.includes(x), x);
    assert.ok(!m.includes('\n') && !m.includes('//'));
  }
  assert.equal(minifyWGSL('a // c\nb  =  1;'), 'a b=1;');
});
await t('field boundary is solid rock (except the open sky on the top plane)', () => {
  const [nx, ny, nz] = S1_DIMS;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx; i++)
    if (i === 0 || j === 0 || k === 0 || i === nx - 1 || k === nz - 1) assert.ok(field[i + nx * (j + ny * k)] > 0 || (i === 0 && Math.abs(S1_ORIGIN[2] + k * VOX) < 2.2 && S1_ORIGIN[1] + j * VOX < 6.4), 'open boundary sample ' + [i, j, k]); // except the doorway window: the vestibule is open to the entry corridor sector
});
await t('mesh: manifold outside the weathering zones, consistently wound; open edges only on the top (sky) plane', () => {
  const und = new Map(), dir = new Set(), fv = new Float32Array(mesh.vbuf);
  let badDir = 0;
  for (let n = 0; n < nt; n++) for (let e = 0; e < 3; e++) {
    const a = mesh.idx[n * 3 + e], b = mesh.idx[n * 3 + (e + 1) % 3];
    const ku = Math.min(a, b) * 4294967296 + Math.max(a, b), kd = a * 4294967296 + b;
    und.set(ku, (und.get(ku) || 0) + 1);
    if (dir.has(kd)) badDir++; dir.add(kd);
  }
  let bnd = 0, nm = 0, nmZone = 0, bndLow = 0, mouth = 0;
  const ytop = S1_ORIGIN[1] + (S1_DIMS[1] - 1) * VOX;
  for (const [k, c] of und) {
    if (c === 1) { bnd++; const a = Math.floor(k / 4294967296), b = k % 4294967296; if (Math.min(fv[a * 4 + 1], fv[b * 4 + 1]) < ytop - 2 * VOX) { if (Math.max(fv[a * 4], fv[b * 4]) < S1_ORIGIN[0] + 2 * VOX && Math.abs(fv[a * 4 + 2]) < 2.6) mouth++; else bndLow++; } }
    else if (c !== 2) { const a = Math.floor(k / 4294967296); if (inZone(fv[a * 4], fv[a * 4 + 1], fv[a * 4 + 2])) nmZone++; else nm++; }
  }
  console.log(`     mesh: ${mesh.vcount} vertices, ${nt} triangles, ${bnd} open edges (${bndLow} below the top plane), ${nm} non-manifold edges outside weathering zones (${nmZone} inside), ${mesh.cells.length} cull cells`);
  assert.ok(nt > 1000);
  assert.equal(bndLow, 0); assert.ok(mouth > 40 && mouth < 120, 'open edges at the doorway mouth (the seam to sector E): ' + mouth); assert.equal(nm, 0); assert.ok(badDir <= 2 * nmZone, 'winding breaks only at in-zone non-manifold edges: ' + badDir);
});
await t('vertex projection: |field| ~ 0 after Newton, unit gradient normals toward air', () => {
  const fv = new Float32Array(mesh.vbuf), r = rng(3), d = (p) => evalDensityCPU(hall.prims, hall.count, ...p);
  let worst = 0, good = 0, n = 0, zoneBad = 0, zoneN = 0; const res = [];
  for (let c = 0; c < 600; c++) {
    const v = Math.floor(r() * mesh.vcount), x = [fv[v * 4], fv[v * 4 + 1], fv[v * 4 + 2]], q = projectCPU(hall.prims, hall.count, x);
    assert.ok(Math.abs(Math.hypot(...q.n) - 1) < 1e-6);
    if (inZone(...x)) { zoneN++; if (Math.abs(d(q.p)) > 2e-3) zoneBad++; continue; }
    worst = Math.max(worst, Math.abs(d(q.p))); res.push(Math.abs(d(q.p)));
    const e = 0.02, g = [0, 1, 2].map((a) => { const hi = [...q.p], lo = [...q.p]; hi[a] += e; lo[a] -= e; return d(hi) - d(lo); }), gl = Math.hypot(...g);
    if (-(g[0] * q.n[0] + g[1] * q.n[1] + g[2] * q.n[2]) / gl > 0.85) good++; n++;
  }
  console.log(`     projection: ${n} clean-zone vertices, median |field| ${res.sort((a, b) => a - b)[res.length >> 1].toExponential(1)}, worst ${worst.toExponential(1)} m, normals within ~30 deg of the fine gradient ${good}/${n}; weathering zones: ${zoneBad}/${zoneN} unconverged (informational)`);
  // feature points sit on the virtual sharp arris, up to ~(round + fillet) off the rounded zero set; flat and curved faces stay on it
  assert.ok(n > 300 && worst < 0.2 && res[res.length >> 1] < 2e-3 && res[Math.floor(res.length * 0.9)] < 0.03, 'projected vertices near the zero set: ' + worst); assert.ok(good / n > 0.8, 'normals agree with gradient');
});
await t('feature points: vertices at a box arris land on the true edge line (Newton alone chamfers it)', () => {
  const P = new Float32Array([0, 1, 0, 0, 0.13, 0.07, 0.11, 0.02, 2.02, 1.52, 1.27, 0]), c = 1, dims = [28, 24, 24], org = [-3.3, -3.1, -3.07];
  const D = evalGridCPU(P, c, dims, org, 0.25), M = surfaceNets(D, dims, org, 0.25), fv = new Float32Array(M.vbuf);
  const bx0 = 0.13, by0 = 0.07, hx = 2.02, hy = 1.52; // the four edges parallel to z
  const dist = (p) => Math.min(...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([sx, sy]) => Math.hypot(p[0] - (bx0 + sx * hx), p[1] - (by0 + sy * hy))));
  let nf = 0, wf = 0, wn = 0;
  for (let v = 0; v < M.vcount; v++) {
    const x = [fv[v * 4], fv[v * 4 + 1], fv[v * 4 + 2]];
    if (dist(x) > 0.3 || Math.abs(x[2]) > 0.9) continue;
    nf++; wf = Math.max(wf, dist(projectCPU(P, c, x).p)); wn = Math.max(wn, dist(projectCPU(P, c, x, false).p));
  }
  console.log(`     arris: ${nf} edge-cell vertices, worst distance to the edge line ${wf.toFixed(3)} m with feature points, ${wn.toFixed(3)} m Newton only`);
  assert.ok(nf >= 8 && wf < 0.05 && wf < wn, 'edge line placement: ' + wf + ' vs ' + wn);
});
await t('triangle normals face the air; cull ranges tile the index buffer', () => {
  const fv = new Float32Array(mesh.vbuf), P = (i) => [fv[i * 4], fv[i * 4 + 1], fv[i * 4 + 2]];
  let bad = 0;
  for (let n = 0; n < nt; n++) {
    const [a, b, c] = [0, 1, 2].map((e) => P(mesh.idx[n * 3 + e]));
    const u = b.map((x, i) => x - a[i]), w = c.map((x, i) => x - a[i]);
    const nn = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(...nn) || 1, m = a.map((x, i) => (x + b[i] + c[i]) / 3), e = 0.1;
    const q = (s) => evalDensityCPU(hall.prims, hall.count, m[0] + s * nn[0] / l, m[1] + s * nn[1] / l, m[2] + s * nn[2] / l);
    if (q(e) > q(-e)) bad++;
    if (n > 4000) break;
  }
  assert.ok(bad < 40, 'misoriented ' + bad);
  let at = 0;
  for (const c of mesh.cells) { assert.equal(c.first, at); at += c.count; assert.ok(c.min[0] <= c.max[0]); }
  assert.equal(at, mesh.idx.length);
});
await t('poses: 13 unique finite named poses (five hall, corridor, threshold, doorback, sigil, rampmouth, arenafloor, toptier, undercroft)', () => {
  assert.equal(POSES.length, 13);
  assert.equal(new Set(POSES.map((p) => p.name)).size, 13);
  for (const p of POSES) {
    assert.ok(p.name && p.position.length === 3);
    assert.ok([...p.position, p.yaw, p.pitch, p.fov].every(Number.isFinite));
  }
});
await t('poses: camera sits in free space (field air, 0.5 m clear)', () => {
  const W = world(1);
  for (const p of POSES) { // each pose is checked in the sector whose box holds it (doorback is listed with E but stands in the hall)
    const s = SECTORS.find((s) => p.position.every((v, a) => v > s.box[0][a] + 1 && v < s.box[1][a] - 1)), L = sectorPrims(W, s);
    for (const [dx, dy, dz] of [[0, 0, 0], [0.5, 0, 0], [-0.5, 0, 0], [0, 0.5, 0], [0, -0.5, 0], [0, 0, 0.5], [0, 0, -0.5]])
      assert.ok(evalDensityCPU(L.prims, L.count, p.position[0] + dx, p.position[1] + dy, p.position[2] + dz) < -0.05, p.name + ' blocked at ' + [dx, dy, dz]);
  }
});
await t('poses: lookup by name, by 1-13 index, unknown falls back', () => {
  POSES.forEach((p, i) => { assert.equal(getPose(p.name), p); assert.equal(getPose(i + 1), p); assert.equal(getPose(String(i + 1)), p); });
  for (const q of ['nope', null, undefined, '', 0, 14, '15', '-1']) assert.equal(getPose(q), POSES[0]);
});
await t('material tag: prim ids fit the vertex byte, zones trail the geometry', () => {
  assert.ok(hall.count <= 255, 'ids are u8: ' + hall.count);
  const ty = Array.from({ length: hall.count }, (_, i) => hall.prims[i * STRIDE]);
  const z0 = ty.indexOf(5);
  assert.ok(z0 > 0 && ty.slice(z0).every((x) => x === 5), 'ZONE records must be the trailing records (the fragment shader loops z0..count)');
});
await t('material tag: primAt names the primitive whose surface it is on', () => {
  const P = hall.prims, rec = (i) => P.slice(i * STRIDE, (i + 1) * STRIDE);
  const floor = rec(primAt(P, hall.count, 12, 0, -2));
  assert.deepEqual([floor[0], floor[1]], [BOX, CARVE], 'floor belongs to the nave box');
  const vault = rec(primAt(P, hall.count, 12, 11.5 + 5.35, 0.1));
  assert.deepEqual([vault[0], vault[1], vault[3]], [CYL, CARVE, 0], 'vault crown belongs to the barrel vault');
  const drums = [...Array(hall.count).keys()].filter((i) => P[i * STRIDE] === CYL && P[i * STRIDE + 1] === ADD && P[i * STRIDE + 3] === 1 && P[i * STRIDE + 10] > 0.6 && P[i * STRIDE + 10] < 0.7);
  assert.equal(drums.length, 4 * 14, 'four drums per column');
  for (const i of drums) {
    const o = i * STRIDE, r = P[o + 8], id = primAt(P, hall.count, P[o + 4] + r, P[o + 5], P[o + 6]);
    assert.ok(P[id * STRIDE] === CYL && P[id * STRIDE + 3] === 1, 'drum surface tags a column cylinder, got prim ' + id);
  }
  assert.equal(primAt(P, hall.count, 12, 0, -2), primAt(P, hall.count, 12, 0, -2), 'deterministic');
});
await t('material tag: a carve box whose face crosses a column shaft does not steal the drum tag (ties go to the latest record)', () => {
  const P = hall.prims;
  let n = 0;
  for (let i = 0; i < hall.count; i++) {
    const o = i * STRIDE;
    if (P[o] !== CYL || P[o + 3] !== 1 || P[o + 1] !== 0 || P[o + 6] < 5 || P[o + 6] > 7 || Math.abs(P[o + 4]) > 20 || P[o + 10] < 0.6 || P[o + 10] > 0.7) continue;
    const r = P[o + 8], dz = 0.65, x = P[o + 4] + Math.sqrt(r * r - dz * dz), z = P[o + 6] - dz; // on the shaft, on the arcade-opening box face z = 5.35
    assert.equal(primAt(P, hall.count, x, P[o + 5], z), i, 'drum ' + i);
    n++;
  }
  assert.ok(n >= 7, 'checked ' + n + ' drums');
});
await t('material tag: projectCPU carries the id of the projected point', () => {
  const r = projectCPU(hall.prims, hall.count, [10, 0.1, -2]);
  assert.equal(r.id, primAt(hall.prims, hall.count, ...r.p));
});
await t('bake + solid WGSL: no stray template markers, entry points present', () => {
  assert.match(TEX_WGSL, /fn g\(/);
  assert.match(SOLID_WGSL, /fn mossM\(/); assert.match(SOLID_WGSL, /fn wetM\(/);
  for (const w of [TEX_WGSL, SOLID_WGSL]) assert.ok(!w.includes('${'));
});
await t('timing (informational)', () => {
  const [, tw] = ms(() => {
    const [nx, ny, nz] = WORLD_DIMS, D = new Float32Array(nx * ny * nz);
    for (let k = 0, n = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, n++) D[n] = Math.sin(j * 0.35 + 0.3 * Math.sin(i * 0.2)) + 0.2 * Math.sin(k * 0.17) + (j < 2 || j > ny - 3 ? 5 : 0);
    globalThis.__w = D;
  });
  const [wm, tws] = ms(() => surfaceNets(globalThis.__w, WORLD_DIMS, [0, 0, 0], VOX));
  console.log(`     S1 ${S1_DIMS.join('x')} cpu field ${tField.toFixed(0)} ms, surface nets ${tMesh.toFixed(0)} ms (${mesh.vcount} v, ${nt} t)`);
  console.log(`     world ${WORLD_DIMS.join('x')} synthetic: field build ${tw.toFixed(0)} ms, surface nets ${tws.toFixed(0)} ms (${wm.vcount} v, ${wm.idx.length / 3} t)`);
});
await (await import('./tools.test.mjs')).default(t);
await (await import('./decor.test.mjs')).default(t);
await (await import('./light.test.mjs')).default(t);
await (await import('./flora.test.mjs')).default(t);
await (await import('./walk.test.mjs')).default(t);
await (await import('./hall.test.mjs')).default(t);
await (await import('./menu.test.mjs')).default(t);
await (await import('./sector.test.mjs')).default(t);
await (await import('./map.test.mjs')).default(t);
await (await import('./sigil.test.mjs')).default(t);
await (await import('./gpu.test.mjs')).default(t);
await (await import('./arena.test.mjs')).default(t);
await (await import('./gov.test.mjs')).default(t);
await (await import('./giant.test.mjs')).default(t);
await (await import('./giantflow.test.mjs')).default(t);
await (await import('./giantwalk.test.mjs')).default(t);
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail || !pass ? 1 : 0);
