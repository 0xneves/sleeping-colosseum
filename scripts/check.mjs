import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rng } from '../src/util.js';
import { testHall, STRIDE, CYL } from '../src/layout.js';
import { evalDensityCPU, evalGridCPU } from '../src/field.js';
import { surfaceNets } from '../src/mesh.js';
import { VOX, S1_DIMS, S1_ORIGIN, WORLD_DIMS } from '../src/quality.js';
import { DENS_WGSL, SOLID_WGSL } from '../src/shaders.js';
import { POSES, getPose } from '../src/poses.js';
import { minifyWGSL } from '../build.mjs';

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
await t('size gate fails when padded over budget', () => {
  const r = build('--pad', '100000');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /SIZE GATE FAILED/);
});
await t('normal build passes the gate', () => {
  const r = build();
  assert.equal(r.status, 0, r.stderr);
});

const hall = testHall(1);
const ms = (fn) => { const t0 = performance.now(); const r = fn(); return [r, performance.now() - t0]; };
const [field, tField] = ms(() => evalGridCPU(hall.prims, hall.count, S1_DIMS, S1_ORIGIN, VOX));
const [mesh, tMesh] = ms(() => surfaceNets(field, S1_DIMS, S1_ORIGIN, VOX));
const nt = mesh.idx.length / 3;
await t('layout is deterministic per seed', () => {
  const b = (x) => Buffer.from(x.prims.buffer);
  assert.equal(hall.count * STRIDE, hall.prims.length);
  assert.ok(b(testHall(1)).equals(b(hall)));
  assert.ok(!b(testHall(2)).equals(b(hall)));
});
await t('density sign: hall air, wall rock, column rock', () => {
  const d = (x, y, z) => evalDensityCPU(hall.prims, hall.count, x, y, z);
  const c = Array.from({ length: hall.count }, (_, i) => hall.prims.subarray(i * STRIDE, i * STRIDE + STRIDE)).find((r) => r[0] === CYL && r[3] === 1 && r[1] === 0);
  assert.ok(d(0, 2, 0) < -1, 'hall air'); assert.ok(d(0, 8, 0) < -1, 'vault air'); assert.ok(d(-18, 1.2, 0) < 0, 'corridor air');
  assert.ok(d(0, 2, 10) > 1, 'wall rock'); assert.ok(d(0, 14, 0) > 1, 'roof rock'); assert.ok(d(c[4], 3, c[6]) > 0.5, 'column rock');
  assert.ok(d(11.85, 1, -3) > 0 && d(-5, -0.5, 0) > 0, 'stairs and floor rock');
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
await t('field boundary is solid rock', () => {
  const [nx, ny, nz] = S1_DIMS;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++)
    if (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1) assert.ok(field[i + nx * (j + ny * k)] > 0);
});
await t('mesh is closed (every edge shared by exactly 2 triangles) and consistently wound', () => {
  const und = new Map(), dir = new Set();
  let badDir = 0;
  for (let n = 0; n < nt; n++) for (let e = 0; e < 3; e++) {
    const a = mesh.idx[n * 3 + e], b = mesh.idx[n * 3 + (e + 1) % 3];
    const ku = Math.min(a, b) * 4294967296 + Math.max(a, b), kd = a * 4294967296 + b;
    und.set(ku, (und.get(ku) || 0) + 1);
    if (dir.has(kd)) badDir++; dir.add(kd);
  }
  let bnd = 0, nm = 0;
  for (const c of und.values()) { if (c === 1) bnd++; else if (c !== 2) nm++; }
  console.log(`     mesh: ${mesh.vcount} vertices, ${nt} triangles, ${bnd} boundary edges, ${nm} non-manifold edges, ${mesh.cells.length} cull cells`);
  assert.ok(nt > 1000);
  assert.equal(bnd, 0); assert.equal(nm, 0); assert.equal(badDir, 0);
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
await t('poses: 5 unique finite named poses', () => {
  assert.equal(POSES.length, 5);
  assert.equal(new Set(POSES.map((p) => p.name)).size, 5);
  for (const p of POSES) {
    assert.ok(p.name && p.position.length === 3);
    assert.ok([...p.position, p.yaw, p.pitch, p.fov].every(Number.isFinite));
  }
});
await t('poses: lookup by name, by 1-5 index, unknown falls back', () => {
  POSES.forEach((p, i) => { assert.equal(getPose(p.name), p); assert.equal(getPose(i + 1), p); assert.equal(getPose(String(i + 1)), p); });
  for (const q of ['nope', null, undefined, '', 0, 6, '9', '-1']) assert.equal(getPose(q), POSES[0]);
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
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail || !pass ? 1 : 0);
