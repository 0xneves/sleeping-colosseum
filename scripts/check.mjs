import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rng } from '../src/util.js';
import { STRIDE, BOX, CYL, CARVE, ADD } from '../src/layout.js';
import { evalDensityCPU, evalGridCPU, projectCPU, primAt } from '../src/field.js';
import { surfaceNets } from '../src/mesh.js';
import { DENS_WGSL, SOLID_WGSL, TEX_WGSL } from '../src/shaders.js';
import { minifyWGSL } from '../build.mjs';
import { fix } from './fixture.mjs';
import { TOP } from '../src/rooms.js';

let pass = 0, fail = 0, soft = 0;
const failed = [], softFailed = [];
// a test whose name ends in "soft)" is a wall-clock budget: it reports SOFT-FAIL when it misses and never changes the exit status
const t = async (name, fn) => {
  try { await fn(); pass++; console.log('ok   ' + name); }
  catch (e) {
    const first = String(e && e.message).split('\n')[0].slice(0, 300);
    if (/soft\)$/.test(name)) { soft++; softFailed.push(name + '\n    ' + first); console.log('SOFT-FAIL ' + name + '\n' + (e && e.message)); }
    else { fail++; failed.push(name + '\n    ' + first); console.log('FAIL ' + name + '\n' + (e && e.message)); }
  }
};
// a suite file that throws while loading or running counts as one failure; the remaining files still run
const suite = async (file) => { try { await (await import(file)).default(t); } catch (e) { fail++; failed.push('[suite crashed] ' + file + '\n    ' + String(e && e.message).split('\n')[0].slice(0, 300)); console.log('FAIL suite ' + file + ' crashed\n' + (e && e.stack)); } };
const build = (...x) => spawnSync(process.execPath, ['build.mjs', '--out', 'dist/.check.html', ...x], { encoding: 'utf8' });

await t('util.rng is deterministic per seed', () => {
  const a = rng(42), b = rng(42), c = rng(43);
  const sa = Array.from({ length: 8 }, a), sb = Array.from({ length: 8 }, b);
  assert.deepEqual(sa, sb);
  assert.notDeepEqual(sa, Array.from({ length: 8 }, c));
  assert.ok(sa.every((x) => x >= 0 && x < 1));
});
await t('release build over the 160,000 B soft target warns with its byte total and still exits 0', () => {
  const r = build('--pad', '100000');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /WARNING: \d+ bytes is over the 160000 B soft target/);
  const m = r.stdout.match(/total \S+: (\d+) bytes/);
  assert.ok(m && +m[1] > 160000, r.stdout);
});
await t('dev build over the soft target exits 0, prints its size and does not warn', () => {
  const r = build('--dev', '--pad', '100000');
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /WARNING/);
  const m = r.stdout.match(/total \S+: (\d+) bytes/);
  assert.ok(m && +m[1] > 160000, r.stdout);
});
await t('normal build passes the gate', () => {
  const r = build();
  assert.equal(r.status, 0, r.stderr);
});

// The real-geometry fixture: one room of seed 1 as a mini-sector (rooms.js roomSector), its CPU density grid and surface-nets mesh. Rooms carry no weathering ZONE records.
// The room: the first two-door room of the main path after the spawn's neighbour (a plain bend / pass / straight, the kind the boundary test was written for; the neighbour has two wide doors and vaulted bays, which open 31% of its side planes).
const F = fix(1, (m) => m.path.slice(2).find((i) => m.rooms[i].doors.length == 2)), room = { prims: F.prims, count: F.count }, DIMS = F.dims, ORIGIN = F.origin, VOX = F.vox, field = F.D;
const ms = (fn) => { const t0 = performance.now(); const r = fn(); return [r, performance.now() - t0]; };
globalThis.__field = field;
const [mesh, tMesh] = ms(() => surfaceNets(field, DIMS, ORIGIN, VOX));
const nt = mesh.idx.length / 3;
await t('CPU density: AABB skip equals brute force', () => {
  const r = rng(7);
  for (let n = 0; n < 4000; n++) {
    const p = ORIGIN.map((o, a) => o + r() * DIMS[a] * VOX);
    assert.equal(evalDensityCPU(room.prims, room.count, ...p), evalDensityCPU(room.prims, room.count, ...p, true));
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
await t('field boundary: the bottom plane is rock; below the rock top the side planes are mostly rock (only door corridors open), above it sky', () => {
  const [nx, ny, nz] = DIMS; let side = 0, air = 0;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx; i++) {
    const d = field[i + nx * (j + ny * k)];
    if (j === 0) assert.ok(d > 0, 'open bottom sample ' + [i, k]);
    else if ((i === 0 || k === 0 || i === nx - 1 || k === nz - 1) && ORIGIN[1] + j * VOX < TOP) { side++; if (d <= 0) air++; }
  }
  assert.ok(side > 500 && air / side < 0.3, `side-plane air below the rock top: ${air}/${side}`);
});
await t('mesh: manifold, consistently wound; open edges only on the box boundary (door corridors, the sky plane)', () => {
  const und = new Map(), dir = new Set(), fv = new Float32Array(mesh.vbuf);
  let badDir = 0;
  for (let n = 0; n < nt; n++) for (let e = 0; e < 3; e++) {
    const a = mesh.idx[n * 3 + e], b = mesh.idx[n * 3 + (e + 1) % 3];
    const ku = Math.min(a, b) * 4294967296 + Math.max(a, b), kd = a * 4294967296 + b;
    und.set(ku, (und.get(ku) || 0) + 1);
    if (dir.has(kd)) badDir++; dir.add(kd);
  }
  let bnd = 0, nm = 0, inner = 0;
  const lo = ORIGIN, hi = ORIGIN.map((o, a) => o + (DIMS[a] - 1) * VOX), onBox = (v) => Math.min(fv[v * 4] - lo[0], hi[0] - fv[v * 4], fv[v * 4 + 2] - lo[2], hi[2] - fv[v * 4 + 2], fv[v * 4 + 1] - lo[1], hi[1] - fv[v * 4 + 1]) <= 2 * VOX;
  for (const [k, c] of und) {
    if (c === 1) { bnd++; if (!(onBox(Math.floor(k / 4294967296)) && onBox(k % 4294967296))) inner++; }
    else if (c !== 2) nm++;
  }
  console.log(`     mesh: ${mesh.vcount} vertices, ${nt} triangles, ${bnd} open edges (${inner} away from the box boundary), ${nm} non-manifold edges, ${mesh.cells.length} cull cells`);
  assert.ok(nt > 1000);
  assert.equal(inner, 0, 'open edges inside the box'); assert.ok(nm <= 2, 'non-manifold edges ' + nm); assert.ok(badDir <= 2 * nm, 'winding breaks only at non-manifold edges: ' + badDir);
});
await t('vertex projection: |field| ~ 0 after Newton, unit gradient normals toward air', () => {
  const fv = new Float32Array(mesh.vbuf), r = rng(3), d = (p) => evalDensityCPU(room.prims, room.count, ...p);
  let worst = 0, good = 0, n = 0; const res = [];
  for (let c = 0; c < 600; c++) {
    const v = Math.floor(r() * mesh.vcount), x = [fv[v * 4], fv[v * 4 + 1], fv[v * 4 + 2]], q = projectCPU(room.prims, room.count, x);
    assert.ok(Math.abs(Math.hypot(...q.n) - 1) < 1e-6);
    worst = Math.max(worst, Math.abs(d(q.p))); res.push(Math.abs(d(q.p)));
    const e = 0.02, g = [0, 1, 2].map((a) => { const hi = [...q.p], lo = [...q.p]; hi[a] += e; lo[a] -= e; return d(hi) - d(lo); }), gl = Math.hypot(...g);
    if (-(g[0] * q.n[0] + g[1] * q.n[1] + g[2] * q.n[2]) / gl > 0.85) good++; n++;
  }
  console.log(`     projection: ${n} vertices, median |field| ${res.sort((a, b) => a - b)[res.length >> 1].toExponential(1)}, worst ${worst.toExponential(1)} m, normals within ~30 deg of the fine gradient ${good}/${n}`);
  // feature points sit on the virtual sharp arris, up to ~(round + fillet) off the rounded zero set; flat and curved faces stay on it
  assert.ok(n > 300 && worst < 0.2 && res[res.length >> 1] < 5e-3 && res[Math.floor(res.length * 0.9)] < 0.03, 'projected vertices near the zero set: ' + worst); assert.ok(good / n > 0.8, 'normals agree with gradient');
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
    const q = (s) => evalDensityCPU(room.prims, room.count, m[0] + s * nn[0] / l, m[1] + s * nn[1] / l, m[2] + s * nn[2] / l);
    if (q(e) > q(-e)) bad++;
    if (n > 4000) break;
  }
  assert.ok(bad < 40, 'misoriented ' + bad);
  let at = 0;
  for (const c of mesh.cells) { assert.equal(c.first, at); at += c.count; assert.ok(c.min[0] <= c.max[0]); }
  assert.equal(at, mesh.idx.length);
});
await t('material tag: prim ids fit the vertex byte', () => {
  assert.ok(room.count <= 255, 'ids are u8: ' + room.count);
});
// Synthetic pair: a carve box (floor y 0, face z 5.35) and a later column cylinder whose shaft crosses that face (r 1.3 at z 6).
const TAG = new Float32Array([BOX, CARVE, 0, 0, 0, 2, 0, 0, 10, 2, 5.35, 0, CYL, ADD, 0, 1, 0, 2, 6, 0, 1.3, 0, 2, 0]);
await t('material tag: primAt names the primitive whose surface it is on', () => {
  assert.equal(primAt(TAG, 2, 3, 0, 0), 0, 'floor belongs to the carve box');
  assert.equal(primAt(TAG, 2, 1.3, 2, 6), 1, 'column shaft belongs to the cylinder');
  assert.equal(primAt(TAG, 2, 3, 0, 0), primAt(TAG, 2, 3, 0, 0), 'deterministic');
  const rec = (i) => TAG.slice(i * STRIDE, (i + 1) * STRIDE);
  assert.deepEqual([rec(0)[0], rec(0)[1], rec(1)[0], rec(1)[1]], [BOX, CARVE, CYL, ADD]);
});
await t('material tag: a carve box whose face crosses a column shaft does not steal the drum tag (ties go to the latest record)', () => {
  const r = 1.3, dz = 0.65, x = Math.sqrt(r * r - dz * dz), z = 6 - dz; // on the shaft, on the box face z = 5.35
  assert.equal(primAt(TAG, 2, x, 2, z), 1);
});
await t('material tag: projectCPU carries the id of the projected point', () => {
  const fv = new Float32Array(mesh.vbuf);
  for (const v of [0, mesh.vcount >> 1, mesh.vcount - 1]) {
    const r = projectCPU(room.prims, room.count, [fv[v * 4], fv[v * 4 + 1], fv[v * 4 + 2]]);
    assert.equal(r.id, primAt(room.prims, room.count, ...r.p));
  }
});
await t('bake + solid WGSL: no stray template markers, entry points present', () => {
  assert.match(TEX_WGSL, /fn g\(/);
  assert.match(SOLID_WGSL, /fn mossM\(/); assert.match(SOLID_WGSL, /fn wetM\(/);
  for (const w of [TEX_WGSL, SOLID_WGSL]) assert.ok(!w.includes('${'));
});
await t('timing (informational)', () => {
  const SW = [320, 64, 320], [, tw] = ms(() => {
    const [nx, ny, nz] = SW, D = new Float32Array(nx * ny * nz);
    for (let k = 0, n = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, n++) D[n] = Math.sin(j * 0.35 + 0.3 * Math.sin(i * 0.2)) + 0.2 * Math.sin(k * 0.17) + (j < 2 || j > ny - 3 ? 5 : 0);
    globalThis.__w = D;
  });
  const [wm, tws] = ms(() => surfaceNets(globalThis.__w, SW, [0, 0, 0], VOX));
  console.log(`     room ${DIMS.join('x')} cpu field + surface nets ${tMesh.toFixed(0)} ms (${mesh.vcount} v, ${nt} t)`);
  console.log(`     synthetic ${SW.join('x')}: field build ${tw.toFixed(0)} ms, surface nets ${tws.toFixed(0)} ms (${wm.vcount} v, ${wm.idx.length / 3} t)`);
});
await suite('./tools.test.mjs');
await suite('./args.test.mjs');
await suite('./lvviews.test.mjs');
await suite('./measure.test.mjs');
await suite('./decor.test.mjs');
await suite('./light.test.mjs');
await suite('./flora.test.mjs');
await suite('./walk.test.mjs');
await suite('./menu.test.mjs');
await suite('./sigil.test.mjs');
await suite('./guide.test.mjs');
await suite('./gpu.test.mjs');
await suite('./gov.test.mjs');
await suite('./shard.test.mjs');
await suite('./gen.test.mjs');
await suite('./rooms.test.mjs');
await suite('./hall.test.mjs');
await suite('./arena.test.mjs');
await suite('./arenaout.test.mjs');
await suite('./hallgrow.test.mjs');
await suite('./partgrow.test.mjs');
await suite('./hallskin.test.mjs');
await suite('./halllight.test.mjs');
await suite('./stream.test.mjs');
await suite('./setpiece.test.mjs');
await suite('./closed.test.mjs');
await suite('./undercroft.test.mjs');
await suite('./arena-walk.test.mjs');
await suite('./arenaclosed.test.mjs');
await suite('./giant.test.mjs');
await suite('./giantgfx.test.mjs');
await suite('./giantcost.test.mjs');
await suite('./giantw.test.mjs');
await suite('./giantend.test.mjs');
await suite('./giantwalk.test.mjs');
await suite('./giantflow.test.mjs');
await suite('./giantpage.test.mjs');
await suite('./arenadraw.test.mjs');
await suite('./windows.test.mjs');
await suite('./boot.test.mjs');
await suite('./sector.test.mjs');
await suite('./audio.test.mjs');
console.log(`${pass} passed, ${fail} failed, ${soft} soft-failed`);
if (failed.length) console.log(`\nFAILED TESTS (${failed.length}):\n` + failed.map((n) => '  - ' + n).join('\n'));
if (softFailed.length) console.log(`\nSOFT-FAILED TESTS (${softFailed.length}, load-sensitive timing budgets, exit status unaffected):\n` + softFailed.map((n) => '  - ' + n).join('\n'));
if (!pass) console.log('NO TESTS PASSED');
process.exitCode = fail || !pass ? 1 : 0;
process.exit();
