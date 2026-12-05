import assert from 'node:assert/strict';
import { world, sectorPrims } from '../src/layout.js';
import { evalGridCPU, projectCPU } from '../src/field.js';
import { surfaceNets } from '../src/mesh.js';
import { SECTORS } from '../src/quality.js';
import { gen } from '../src/gen.js';
import { roomSector } from '../src/rooms.js';

// No sliver may reach across a sector: every triangle edge <= 3 voxels, every vertex inside the sector box + 0.5 voxel.
// Checks one mesh whose vertices are at f (16 B stride); returns the violations.
const audit = (f, idx, nv, vox, box) => {
  let long = 0, out = 0, mx = 0, bad = 0;
  for (let t = 0; t < idx.length; t += 3) for (let e = 0; e < 3; e++) {
    const a = idx[t + e], b = idx[t + (e + 1) % 3];
    if (a >= nv || b >= nv) { bad++; continue; }
    const l = Math.hypot(f[a * 4] - f[b * 4], f[a * 4 + 1] - f[b * 4 + 1], f[a * 4 + 2] - f[b * 4 + 2]) / vox;
    if (!(l <= 3)) long++; // NaN counts as long
    mx = Math.max(mx, l);
  }
  for (let v = 0; v < nv; v++) for (let a = 0; a < 3; a++) { const x = f[v * 4 + a]; if (!(x >= box[0][a] - 0.5 * vox && x <= box[1][a] + 0.5 * vox)) out++; }
  return { long, out, bad, mx };
};
// Real page path on one window: surfaceNets with a core range, then the CPU twin of `proj` per vertex, vox read from vertex byte 15 (as the GPU does).
const run = (P, grid, origin, vox, core) => {
  const m = surfaceNets(grid.D, grid.dims, origin, vox, 8, core), f = new Float32Array(m.vbuf), vx = new Int8Array(m.vbuf)[15] / 100;
  for (let v = 0; v < m.vcount; v++) { const r = projectCPU(P.prims, P.count, [f[v * 4], f[v * 4 + 1], f[v * 4 + 2]], true, vx); f[v * 4] = r.p[0]; f[v * 4 + 1] = r.p[1]; f[v * 4 + 2] = r.p[2]; }
  return { m, f, vx };
};

export default async (t) => {
  const W = world(1), WIN = 28, T = 8;
  let tested = 0, tris = 0;
  await t('shard: every v1 sector, all 6 faces (thin slab at each face, the 28 x 28 window richest in surface): no triangle edge > 3 voxels, no vertex outside box + 0.5 voxel, no bad index', () => {
    for (const [si, s] of SECTORS.entries()) {
      const P = sectorPrims(W, s), { vox } = s;
      for (let a = 0; a < 3; a++) for (const hi of [0, 1]) {
        const u = (a + 1) % 3, w = (a + 2) % 3, dims = [...s.dims], origin = [...s.origin];
        dims[a] = T; if (hi) origin[a] += (s.dims[a] - T) * vox;
        const D = evalGridCPU(P.prims, P.count, dims, origin, vox), grid = { D, dims };
        // pick the window with most raw vertices (the face slab alone is cheap; projection is not)
        const raw = surfaceNets(D, dims, origin, vox), rf = new Float32Array(raw.vbuf), bins = new Map();
        for (let v = 0; v < raw.vcount; v++) { const ia = (rf[v * 4 + a] - origin[a]) / vox, iu = (rf[v * 4 + u] - origin[u]) / vox, iw = (rf[v * 4 + w] - origin[w]) / vox; if (ia < (hi ? 2 : 0) || ia >= (hi ? T : T - 2) || iu < 2 || iu >= dims[u] - 2 || iw < 2 || iw >= dims[w] - 2) continue; const k = Math.floor((rf[v * 4 + u] - origin[u]) / vox / WIN) + ',' + Math.floor((rf[v * 4 + w] - origin[w]) / vox / WIN); bins.set(k, (bins.get(k) || 0) + 1); }
        const best = [...bins].sort((x, y) => y[1] - x[1])[0];
        if (!best) continue; // a face with no surface in its slab has nothing to sliver
        const [bu, bw] = best[0].split(',').map(Number), lo = [0, 0, 0], hh = [dims[0], dims[1], dims[2]];
        lo[a] = hi ? 2 : 0; hh[a] = hi ? T : T - 2;
        lo[u] = Math.max(bu * WIN, 2); hh[u] = Math.min(bu * WIN + WIN, dims[u] - 2);
        lo[w] = Math.max(bw * WIN, 2); hh[w] = Math.min(bw * WIN + WIN, dims[w] - 2);
        const { m, f, vx } = run(P, grid, origin, vox, [lo, hh]);
        assert.ok(m.vcount > 0 && Math.abs(vx - vox) < 1e-9, 'vertex byte 15 carries the voxel size; window vertices ' + m.vcount + ' ' + JSON.stringify([si, a, hi, lo, hh, best]));
        const r = audit(f, m.idx, m.vcount, vox, s.box);
        assert.deepEqual([r.long, r.out, r.bad], [0, 0, 0], `sector ${si} axis ${a} ${hi ? 'max' : 'min'}: ${JSON.stringify(r)}`);
        tested++; tris += m.idx.length / 3;
      }
    }
    assert.ok(tested >= 20, 'faces with surface: ' + tested);
    console.log(`     ${tested} face windows, ${tris} triangles audited`);
  });
  await t('shard: room mini-sectors (4 seeds x spawn / middle / END rooms, whole sector meshed, every vertex within 3 voxels of a side face projected as the page does): no triangle edge > 3 voxels, no vertex outside the box + 0.5 voxel', () => {
    let rooms = 0, tris = 0, verts = 0;
    for (const seed of [1, 12345, 777, 4242]) {
      const m = gen(seed);
      for (const id of [m.spawn, m.path[m.path.length >> 1], m.end]) {
        const s = roomSector(m, id), P = { prims: s.prims, count: s.n }, { vox, dims, origin } = s, box = [origin, origin.map((o, a) => o + dims[a] * vox)];
        const D = evalGridCPU(P.prims, P.count, dims, origin, vox), mesh = surfaceNets(D, dims, origin, vox), f = new Float32Array(mesh.vbuf), vx = new Int8Array(mesh.vbuf)[15] / 100;
        assert.ok(mesh.vcount > 500 && Math.abs(vx - vox) < 1e-9, 'vertex byte 15 carries the voxel size');
        const near = (v) => [0, 2].some((a) => f[v * 4 + a] < origin[a] + 3 * vox || f[v * 4 + a] > box[1][a] - 3 * vox), pick = new Set(), keep = [];
        for (let t = 0; t < mesh.idx.length; t += 3) if ([0, 1, 2].some((e) => near(mesh.idx[t + e]))) { keep.push(mesh.idx[t], mesh.idx[t + 1], mesh.idx[t + 2]); for (let e = 0; e < 3; e++) pick.add(mesh.idx[t + e]); }
        assert.ok(pick.size > 50, 'a sector face must carry surface');
        for (const v of pick) { const r = projectCPU(P.prims, P.count, [f[v * 4], f[v * 4 + 1], f[v * 4 + 2]], true, vx); f[v * 4] = r.p[0]; f[v * 4 + 1] = r.p[1]; f[v * 4 + 2] = r.p[2]; }
        const r = audit(f, Uint32Array.from(keep), mesh.vcount, vox, box), all = audit(f, mesh.idx, mesh.vcount, vox, box);
        assert.deepEqual([r.long, r.out, r.bad, all.out], [0, 0, 0, 0], `seed ${seed} room ${id}: ${JSON.stringify(r)}`);
        rooms++; tris += keep.length / 3; verts += pick.size;
      }
    }
    console.log(`     ${rooms} room sectors, ${tris} triangles / ${verts} projected vertices audited`);
  });
  await t('shard: negative control, the audit flags a 5-voxel spike, a vertex outside the box, a bad index and a NaN vertex (synthetic; the pre-fix path itself stays under 3 voxels on v1)', () => {
    const s = SECTORS[1], P = sectorPrims(W, s), dims = [24, 24, 24], origin = [-60, -2, 2], vox = s.vox;
    const D = evalGridCPU(P.prims, P.count, dims, origin, vox), m = surfaceNets(D, dims, origin, vox), box = [origin, origin.map((o, a) => o + dims[a] * vox)];
    assert.ok(m.vcount > 20);
    const mk = () => new Float32Array(m.vbuf.slice(0)), ok = audit(mk(), m.idx, m.vcount, vox, box);
    assert.deepEqual([ok.long, ok.out, ok.bad], [0, 0, 0]);
    const spike = mk(); spike[m.idx[0] * 4 + 1] += 5 * vox;
    assert.ok(audit(spike, m.idx, m.vcount, vox, box).long > 0, 'spike');
    const away = mk(); away[m.idx[0] * 4] = box[1][0] + 2 * vox;
    assert.ok(audit(away, m.idx, m.vcount, vox, box).out > 0, 'outside box');
    assert.ok(audit(mk(), Uint32Array.from([0, 1, m.vcount]), m.vcount, vox, box).bad > 0, 'bad index');
    const nan = mk(); nan[m.idx[0] * 4] = NaN;
    assert.ok(audit(nan, m.idx, m.vcount, vox, box).long > 0, 'NaN');
  });
  await t('shard: projection travel is capped at 0.65 voxel (the structural bound: 1.66 raw edge + 2 x 0.65 < 3 voxels)', () => {
    const s = SECTORS[1], P = sectorPrims(W, s), [x, y, z] = [-57.1, 0.07, 0.3];
    for (const p of [[x, y, z], [-44.3, 3.9, 2.2], [-37.4, 2.2, -3.1]]) {
      const r = projectCPU(P.prims, P.count, p, true, 0.25), l = Math.hypot(r.p[0] - p[0], r.p[1] - p[1], r.p[2] - p[2]);
      assert.ok(l <= 0.65 * 0.25 + 1e-9, String(l));
    }
    const wide = projectCPU(P.prims, P.count, [-44.3, 3.9, 2.2], true, 99);
    assert.ok(Number.isFinite(wide.p[0]));
  });
};
