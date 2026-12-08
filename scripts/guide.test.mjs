// The GUIDE SIGIL (plan.md binding text): in every room ONE fixed-motif mark on the side of the door that is one step closer to the END (gen.js toEnd = BFS from the END, rooms.js placeGuide), at a random spot near that door.
// Sweeps: 10 x 10 (SWEEP mazes, at most 40; 12 by default) and, through the same W / H parameter, 7 x 7 and 20 x 20 (the seeds of the first 200 candidates that generate, at most GN each); level-ON mazes like the shipped page.
import assert from 'node:assert/strict';
import { gen, hash, CELL } from '../src/gen.js';
import { roomsOf, roomSector, placeSigil, placeGuide } from '../src/rooms.js';
import { evalDensityCPU } from '../src/field.js';
import { gridDens, rubbleG, decorGeo } from '../src/decor.js';
import { mkDens } from './rooms.test.mjs';

const SW = +process.env.SWEEP || 0, N10 = SW ? Math.min(SW, 40) : 12, GN = SW ? Math.min(SW, 12) : 6, seedOf = (i) => (Math.imul(i + 1, 2654435761) ^ (i * 40503)) >>> 0;
const G = decorGeo(), drain = (it) => { let r; while (!(r = it.next()).done); return r.value; };
const D3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// the page's coarse lattice density of a room (nearest-in-x/z grid read back from the field), samples computed on demand
const gridOf = (m, id) => {
  const sec = roomSector(m, id), [nx, ny] = sec.dims, C = new Map(), o = sec.origin, v = sec.vox;
  return gridDens(new Proxy({}, { get: (_, k) => { if (!C.has(k)) { const q = +k; C.set(k, evalDensityCPU(sec.prims, sec.n, o[0] + (q % nx) * v, o[1] + (Math.floor(q / nx) % ny) * v, o[2] + Math.floor(q / nx / ny) * v)); } return C.get(k); } }), sec.dims, o, v);
};
// every rubble instance of a room as blocker spheres [x, y, z, r] (a lying drum as a chain of spheres along its axis): props count as blockers of the line of sight
const blockers = (inst, draws) => {
  const out = [], [, , cnt, first] = draws[5];
  for (let k = 0; k < inst.length; k += 12) {
    const [x, y, z, , sx, sy, sz, , qx, qy, qz, qw] = inst.subarray(k, k + 12), drum = k / 12 >= first && k / 12 < first + cnt;
    if (!drum) { out.push([x, y + 0.2, z, 0.8 * Math.max(sx, sy, sz)]); continue; }
    const ax = [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qz + qw * qy)];
    for (const t of [-1, -0.5, 0, 0.5, 1]) out.push([x + ax[0] * sx * t, y + 0.2, z + ax[1] * sx * t, 0.8 * Math.max(sy, sz)]);
  }
  return out;
};
const segHit = (a, b, [x, y, z, r]) => { const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2], t = Math.max(0, Math.min(1, ((x - a[0]) * d[0] + (y - a[1]) * d[1] + (z - a[2]) * d[2]) / L2)); return Math.hypot(a[0] + d[0] * t - x, a[1] + d[1] * t - y, a[2] + d[2] * t - z) < r; };
const bfs = (m) => { const D = m.rooms.map(() => -1), q = [m.end]; D[m.end] = 0; for (let h = 0; h < q.length; h++) for (const d of m.rooms[q[h]].doors) if (D[d.to] < 0) D[d.to] = D[q[h]] + 1, q.push(d.to); return D; }; // the test's own breadth-first search
const prep = (m) => {
  const d = mkDens(m), c = roomsOf(m);
  return { m, hash: hash(m), rooms: m.rooms.map((o) => {
    const f = c.info[o.id], gd = gridOf(m, o.id), t0 = performance.now();
    placeSigil(f, gd); placeGuide(f, gd);
    const r = drain(rubbleG(f, gd, G, 1, d));
    return { o, f, g: f.gd, d, rub: blockers(r.inst, r.draws), ms: performance.now() - t0 };
  }) };
};
const mazes = (W, want, scan, base) => { const out = []; let tried = 0, ok = 0; for (let i = 0; out.length < want && i < scan; i++) { tried++; let m; try { m = gen(seedOf(i + base), W, W, 1); } catch { continue; } ok++; out.push(prep(m)); } return { W, out, tried, ok }; };
const SETS = [[7, GN, 200, 7000], [10, N10, N10 * 4, 1], [20, GN, 200, 20000]].map(([W, ...a]) => mazes(W, ...a));
const ALL = SETS.flatMap((s) => s.out), ROOMS = ALL.flatMap((z) => z.rooms.map((r) => ({ ...r, z })));
const fin = (z) => [z.m.fin.x, 0, z.m.fin.z];
const doorPts = (r) => [...r.f.doors.map((d) => [d.p[0], d.p[1] + 1.5, d.p[2]]), ...(r.o.end ? [[r.z.m.fin.x, r.f.fy + 1.5, r.z.m.fin.z]] : [])]; // door centres incl. the great-hall door (last, END only)

const run = async (t) => {
  await t('guide: sweeps ran at 7 x 7, 10 x 10 and 20 x 20 through the W / H parameter (a size whose seeds never generate is reported, not asserted)', () => {
    for (const s of SETS) console.log(`     ${s.W}x${s.W}: ${s.out.length} mazes tested (${s.ok} of the first ${s.tried} candidate seeds generated; gen throws 'gen <seed>' after 99 attempts otherwise), ${ROOMS.filter((r) => r.z.m.W == s.W).length} rooms`);
    assert.ok(SETS[1].out.length >= Math.min(8, N10), 'the 10 x 10 sweep');
  });
  await t('guide: BFS from the END (gen.js toEnd), against an independent BFS: every room reaches the END, dist matches, the next door is exactly one step closer, the END has none (-1: its next door is the east door fin)', () => {
    for (const z of ALL) {
      const D = bfs(z.m);
      for (const o of z.m.rooms) {
        assert.equal(o.dist, D[o.id], `room ${o.id} dist`);
        assert.ok(D[o.id] >= 0, 'every room reaches the END');
        if (o.end) { assert.equal(o.nx, -1); assert.equal(D[o.id], 0); continue; }
        assert.ok(o.nx >= 0 && o.nx < o.doors.length);
        assert.equal(D[o.doors[o.nx].to], D[o.id] - 1, `room ${o.id}: next door is one step closer`);
        assert.equal(o.doors.findIndex((d) => D[d.to] == D[o.id] - 1), o.nx, 'the lowest-index tie');
      }
    }
  });
  await t('guide: the BFS and the placement change no maze: gen is the same twice, hash(m) ignores the new fields, the new fields stay out of the rooms list the hash walks', () => {
    for (const z of ALL.slice(0, 6)) { assert.equal(hash(gen(z.m.seed, z.m.W, z.m.H, 1)), z.hash); assert.equal(hash(gen(z.m.seed, z.m.W, z.m.H, 0)), hash(gen(z.m.seed, z.m.W, z.m.H, 0))); }
  });
  await t('guide: exactly one guide sigil per room (one gd per room, a unit normal, a position, a size), the END court too', () => {
    for (const z of ALL) { assert.equal(roomsOf(z.m).info.length, z.m.rooms.length); assert.equal(new Set(z.rooms.map((r) => r.g)).size, z.m.rooms.length); }
    for (const r of ROOMS) { assert.ok(r.g.size > 0 && r.g.pos.every(Number.isFinite), `seed ${r.z.m.seed} room ${r.o.id}: guide sigil missing`); assert.ok(Math.abs(Math.hypot(...r.g.n) - 1) < 1e-9); }
    assert.ok(ROOMS.some((r) => r.o.end));
    console.log(`     ${ROOMS.length} rooms, ${ROOMS.length} guide sigils, slowest placement + rubble ${Math.max(...ROOMS.map((r) => r.ms)).toFixed(0)} ms`);
  });
  await t('guide: the nearest door is the BFS-next door, strictly (>= 0.75 m nearer than every other door, 3D to the door centres at +1.5 m); a dead end: its only door; the END: the great-hall door in the east wall', () => {
    let multi = 0, dead = 0, end = 0, worst = 9;
    for (const r of ROOMS) {
      const P = doorPts(r), want = r.o.end ? P.length - 1 : r.o.nx, dd = P.map((p) => D3(r.g.pos, p)), others = dd.filter((_, k) => k != want);
      multi += P.length > 2; dead += r.o.dead && P.length == 1; end += r.o.end;
      assert.ok(r.o.end || P.length == r.o.doors.length);
      for (const v of others) { assert.ok(dd[want] < v, `seed ${r.z.m.seed} room ${r.o.id} (${r.o.arch}): the guide is not nearest to the BFS-next door`); worst = Math.min(worst, v - dd[want]); }
      assert.equal(dd.indexOf(Math.min(...dd)), want);
      assert.ok(dd[want] <= 4.6, 'near the door');
      if (r.o.end) assert.ok(r.g.pos[0] > r.f.cell[2] - 5 && Math.abs(r.g.pos[2] - r.z.m.fin.z) < 4.6, 'END: by the east door');
    }
    console.log(`     ${multi} rooms with >= 3 doors (END included), ${dead} dead ends, ${end} ENDs; smallest margin ${worst.toFixed(2)} m`);
    assert.ok(multi > 0 && dead > 0 && end > 0 && worst >= 0.75 - 1e-9);
  });
  await t('guide: carved into a real face: air in front, rock behind, within 0.15 m (centre) / 0.3 m (glyph corners) of the true rock face, never in the floor-less void; at least one clear standing line of sight to it counting rubble as blockers; seen from >= 1 standing eye on the room floor', () => {
    let minClear = 1e9, sumClear = 0, floor = 0, worst = 0;
    const hidden = [];
    for (const r of ROOMS) {
      const { pos: q, n, size } = r.g, d = r.d, fl = n[1] == 1, h = 1.2 * size, tu = fl ? [1, 0, 0] : [-n[2], 0, n[0]], tv = fl ? [0, 0, 1] : [0, 1, 0], tag = `seed ${r.z.m.seed} room ${r.o.id} (${r.o.arch})`;
      floor += fl;
      assert.ok(d(q[0] + n[0] * 0.15, q[1] + n[1] * 0.15, q[2] + n[2] * 0.15) < 0, tag + ': air in front');
      const depth = (p) => { let u = -0.3; while (u < 1 && d(p[0] - n[0] * u, p[1] - n[1] * u, p[2] - n[2] * u) < 0) u += 0.01; return u; };
      assert.ok(Math.abs(depth(q)) <= 0.15, tag + ': centre on the face ' + depth(q));
      for (const [a, b] of [[h, h], [-h, h], [h, -h], [-h, -h]]) { const u = depth(q.map((v, k) => v + tu[k] * a + tv[k] * b)); worst = Math.max(worst, Math.abs(u)); assert.ok(Math.abs(u) <= 0.3, tag + ': corner on the face ' + u); }
      const [X, Z, E, S] = r.f.cell, fy = r.f.fy, eyes = [];
      for (let x = X + 0.5; x < E; x++) for (let z = Z + 0.5; z < S; z++) if (d(x, fy - 0.1, z) > 0 && [0.3, 0.9, 1.5].every((a) => d(x, fy + a, z) <= -0.25)) eyes.push([x, fy + 1.6, z]);
      const tp = [q[0] + n[0] * 0.05, q[1] + n[1] * 0.05, q[2] + n[2] * 0.05];
      const clear = eyes.filter((e) => {
        const v = [tp[0] - e[0], tp[1] - e[1], tp[2] - e[2]], L = Math.hypot(...v);
        if (-(v[0] * n[0] + v[1] * n[1] + v[2] * n[2]) / L <= 0.1) return false;
        for (let s = 0.1; s < L - 0.1; s += 0.1) if (d(e[0] + v[0] * s / L, e[1] + v[1] * s / L, e[2] + v[2] * s / L) > 0) return false;
        return !r.rub.some((b) => segHit(e, tp, b));
      }).length;
      minClear = Math.min(minClear, clear); sumClear += clear;
      if (clear < 1) hidden.push(`${tag}${fl ? ' floor' : ''}: ${eyes.length} positions, ${r.rub.length} rubble blockers`);
    }
    assert.ok(!hidden.length, `${hidden.length} of ${ROOMS.length} rooms: no standing position on the floor sees the guide sigil (rubble counted as blockers): ${hidden.slice(0, 5).join(' | ')}`);
    console.log(`     ${ROOMS.length} rooms: fewest clear standing positions ${minClear}, mean ${(sumClear / ROOMS.length).toFixed(1)}; ${floor} on the floor slab; worst glyph corner ${worst.toFixed(2)} m from the face`);
  });
  await t('guide: the spot is random: it differs between rooms (offset from its door pairwise distinct) and between seeds (the heights and the surface kinds are spread: floor slab, low wall, lintel height)', () => {
    const offs = (rs) => rs.map((r) => { const p = doorPts(r)[r.o.end ? doorPts(r).length - 1 : r.o.nx]; return [r.g.pos[0] - p[0], r.g.pos[1] - p[1], r.g.pos[2] - p[2]].map((v) => v.toFixed(1)).join(); });
    const uniq = ALL.reduce((s, z) => s + new Set(offs(z.rooms.map((r) => ({ ...r, z })))).size / z.rooms.length, 0) / ALL.length; // per maze (a whole-sweep share falls with the sample size: pairs of rooms of 1800 meet by chance), averaged
    for (const z of ALL) { const k = z.rooms.map((r) => r.g.pos.map((v) => v.toFixed(1)).join()); assert.equal(new Set(k).size, k.length, 'two rooms of one maze share a spot'); }
    const hs = ROOMS.filter((r) => r.g.n[1] != 1).map((r) => r.g.pos[1] - r.f.fy), fl = ROOMS.filter((r) => r.g.n[1] == 1).length;
    console.log(`     distinct offsets ${(uniq * 100).toFixed(1)}%, wall heights ${Math.min(...hs).toFixed(2)} .. ${Math.max(...hs).toFixed(2)} m, ${fl} floor slabs of ${ROOMS.length}`);
    assert.ok(uniq > 0.9, 'offsets distinct ' + uniq);
    assert.ok(Math.min(...hs) < 1.5 && Math.max(...hs) > 2.4 && fl > 0 && fl < ROOMS.length * 0.5, 'heights and kinds are spread');
    const A = new Set(ALL[0].rooms.map((r) => r.g.pos.map((v) => v.toFixed(1)).join())), B = ALL[ALL.length - 1].rooms.map((r) => r.g.pos.map((v) => v.toFixed(1)).join());
    assert.ok(B.filter((k) => A.has(k)).length <= 1, 'two seeds share spots');
  });
  await t('guide: deterministic per seed: a regenerated maze with the same seed (fresh caches, fresh lattice) places every guide sigil at the identical position and normal; the stream is keyed by seed and room (distinct per room)', () => {
    for (const z of ALL.slice(0, 3)) {
      const m = gen(z.m.seed, z.m.W, z.m.H, 1), c = roomsOf(m);
      for (const r of z.rooms) { const f = c.info[r.o.id], gd = gridOf(m, r.o.id); placeSigil(f, gd); placeGuide(f, gd); assert.deepEqual([f.gd.pos, f.gd.n, f.gd.s], [r.g.pos, r.g.n, r.g.s]); }
      assert.equal(new Set(z.rooms.map((r) => r.g.s)).size, z.rooms.length, 'distinct stream per room');
    }
  });
};
export default run;

if (process.argv[1] && process.argv[1].endsWith('guide.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 110)); } catch (x) { f++; console.log('FAIL', n.slice(0, 110), x.message.slice(0, 600)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
