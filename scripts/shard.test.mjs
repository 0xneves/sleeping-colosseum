import assert from 'node:assert/strict';
import { fix } from './fixture.mjs';
import { evalGridCPU, projectCPU } from '../src/field.js';
import { surfaceNets } from '../src/mesh.js';
import { gen } from '../src/gen.js';
import { roomSector, roomInfo } from '../src/rooms.js';
import { coreOf } from '../src/stream.js';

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

// END court mesh audit, the page's own path (surfaceNets over the room's own core box, then the CPU twin of `proj` on the vertices near the court): inside the ring disc + 1 m (R = 4.9 m round the ring centre) count the open (single-face) edges whose ends both lie within R - 0.5 m, the slivers (area < 5e-5 m2), the smallest area, and the inverted facets (face normal against the vertex normals).
// cut(idx, dist): negative control, returns a modified index list.
// extra: records spliced in before the ZONE records (the negative control); returns { open, sliver, inverted, tris, minArea }.
const court = (m, id, extra = [], cut = 0) => {
  const s = roomSector(m, id), i = roomInfo(m, id), o = m.rooms[id], { vox, dims, origin } = s, rc = [(i.cell[0] + i.cell[2]) / 2 - 2.2, (i.cell[1] + i.cell[3]) / 2];
  let z0 = 0; while (z0 < s.n && s.prims[z0 * 12] !== 5) z0++;
  const prims = extra.length ? Float32Array.from([...s.prims.subarray(0, z0 * 12), ...extra.flat(), ...s.prims.subarray(z0 * 12)]) : s.prims, n = prims.length / 12;
  const D = evalGridCPU(prims, n, dims, origin, vox), mesh = surfaceNets(D, dims, origin, vox, 8, coreOf(s, o)), f = new Float32Array(mesh.vbuf), vx = new Int8Array(mesh.vbuf)[15] / 100, dist = (v) => Math.hypot(f[v * 4] - rc[0], f[v * 4 + 2] - rc[1]);
  for (let v = 0; v < mesh.vcount; v++) if (dist(v) < 6.5) { const r = projectCPU(prims, n, [f[v * 4], f[v * 4 + 1], f[v * 4 + 2]], true, vx); f[v * 4] = r.p[0]; f[v * 4 + 1] = r.p[1]; f[v * 4 + 2] = r.p[2]; }
  const nb = new Int8Array(mesh.vbuf), idx = cut ? cut(mesh.idx, (v) => dist(v)) : mesh.idx, E = new Map(), R = 4.9; let inverted = 0, degenerate = 0, tris = 0, minArea = 1e9;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1], c = idx[t + 2];
    if (Math.hypot((f[a * 4] + f[b * 4] + f[c * 4]) / 3 - rc[0], (f[a * 4 + 2] + f[b * 4 + 2] + f[c * 4 + 2]) / 3 - rc[1]) > R) continue;
    const u = [1, 2, 3].map((k) => f[b * 4 + k - 1] - f[a * 4 + k - 1]), w = [1, 2, 3].map((k) => f[c * 4 + k - 1] - f[a * 4 + k - 1]), ar = Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
    { const fn = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], vn = [0, 1, 2].map((k) => nb[a * 16 + 12 + k] + nb[b * 16 + 12 + k] + nb[c * 16 + 12 + k]); if (ar >= 5e-5 && fn[0] * vn[0] + fn[1] * vn[1] + fn[2] * vn[2] < 0) inverted++; }
    tris++; minArea = Math.min(minArea, ar); if (!(ar >= 5e-5)) { degenerate++; }
    for (const [p, q] of [[a, b], [b, c], [c, a]]) { const k = Math.min(p, q) * 1048576 + Math.max(p, q); E.set(k, (E.get(k) || 0) + 1); }
  }
  let open = 0; for (const [k, c] of E) if (c == 1 && dist(Math.floor(k / 1048576)) <= R - 0.5 && dist(k % 1048576) <= R - 0.5) open++;
  return { open, sliver: degenerate, inverted, tris, minArea };
};

export default async (t) => {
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
  await t('shard: END court (5 seeds), page path (surfaceNets core + CPU proj): no open edge, no zero-area triangle, few slivers, few inverted facets inside the ring disc + 1 m; negative controls: deleted triangles open edges, the old one-voxel dais inverts 3x more facets', () => {
    const seeds = [1, 42, 7, 12345, 777], tot = { tris: 0, minArea: 1e9, slivers: 0, inv: 0 }, old = [], cutN = [];
    for (const seed of seeds) {
      const m = gen(seed), r = court(m, m.end), i = roomInfo(m, m.end), rc = [(i.cell[0] + i.cell[2]) / 2 - 2.2, (i.cell[1] + i.cell[3]) / 2];
      assert.ok(r.tris > 800, `seed ${seed}: the court has surface (${r.tris} triangles)`);
      assert.ok(r.open == 0 && r.minArea >= 1e-6 && r.sliver <= 5 && r.inverted <= 20, `seed ${seed}: ${JSON.stringify(r)}`);
      tot.tris += r.tris; tot.minArea = Math.min(tot.minArea, r.minArea); tot.slivers += r.sliver; tot.inv = Math.max(tot.inv, r.inverted);
      old.push(court(m, m.end, [[1, 0, 0.1, 1, rc[0], i.fy + 0.125, rc[1], 0, 3.9, 0, 0.125, 0.1]]).inverted); // the dais the old recipe had: cylinder r 3.9, top fy + 0.25 (one voxel)
      cutN.push(court(m, m.end, [], (idx, d) => { const o = []; let k = 0; for (let t = 0; t < idx.length; t += 3) { if ([0, 1, 2].every((e) => d(idx[t + e]) < 2) && k++ % 40 == 0) continue; o.push(idx[t], idx[t + 1], idx[t + 2]); } return Uint32Array.from(o); }).open); // a mesh with holes
    }
    console.log(`     END courts: ${tot.tris} triangles over ${seeds.length} seeds, 0 open edges, smallest area ${tot.minArea.toExponential(2)} m2, ${tot.slivers} sliver triangles (< 5e-5 m2, one stone-base crevice), max ${tot.inv} inverted facets; controls: old dais inverted ${old.join('/')}, holed meshes open edges ${cutN.join('/')}`);
    assert.ok(old.every((v) => v >= 25), 'negative control: the old dais inverts >= 25 facets on every seed ' + old);
    assert.ok(cutN.every((v) => v > 0), 'negative control: deleted triangles are open edges ' + cutN);
  });
  await t('shard: negative control, the audit flags a 5-voxel spike, a vertex outside the box, a bad index and a NaN vertex (synthetic spikes on a real room block)', () => {
    const { s, prims, count } = fix(), P = { prims, count }, dims = [24, 24, 24], origin = [s.origin[0] + 1.5, s.origin[1], s.origin[2] + 1.5], vox = s.vox;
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
    const { s, info, prims, count } = fix(), P = { prims, count }, [cx, cz] = [(info.cell[0] + info.cell[2]) / 2, (info.cell[1] + info.cell[3]) / 2];
    for (const p of [[cx, info.fy + 0.07, cz], [cx + 1.1, info.fy + 0.05, cz - 0.7], [cx - 1.3, info.fy + 0.1, cz + 0.9]]) {
      const r = projectCPU(P.prims, P.count, p, true, 0.25), l = Math.hypot(r.p[0] - p[0], r.p[1] - p[1], r.p[2] - p[2]);
      assert.ok(l <= 0.65 * 0.25 + 1e-9, String(l));
    }
    const wide = projectCPU(P.prims, P.count, [cx, info.fy + 0.07, cz], true, 99);
    assert.ok(Number.isFinite(wide.p[0]));
  });
};
