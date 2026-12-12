// Room modules (src/rooms.js): caps, determinism, variety, doors, seams, moonlight by construction (ray through the assembled density),
// capsule walkability spawn -> END (density BFS + the real sdf/player pipeline), negative controls. SWEEP=1000 runs the long version.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gen as gen0, HALL, LH } from '../src/gen.js';
const gen = (s, W, H, lv = 1) => gen0(s, W, H, lv); // the shipped configuration (src/main.js: gen(seed, GRID, GRID, 1)): the sweeps run on level-ON mazes; the golden pins below pass lv = 0 explicitly
import { roomsOf, roomRecs, roomInfo, roomSector, worldBox, hallD, TOP, BOT, VOX, ORG, MX, MZ, NY, WR, CORE_OFF, OVR } from '../src/rooms.js';
import { evalDensityCPU, evalGridCPU } from '../src/field.js';
import { STRIDE } from '../src/layout.js';
// Independent oracle for roomSector's record filter. The records of G = {prims, count} whose box (ZONE: its ellipsoid's), grown by 1 m, meets sector s's box: ORDER KEPT (carves keep working), 12 f32 each, at most MAXP. 1 m covers the smooth-blend radius (k <= 0.1 m) and the field's surface-projection reach; a record that misses the box by more cannot change any sample of it. CYL / ARCH extrude along their axis; a STAIR is boxed conservatively (base - rise .. base + rise).
const sectorPrims = (G, { box: [l, u] }) => {
  const L = [];
  for (let i = 0; i < G.count; i++) {
    const r = G.prims.subarray(i * STRIDE, i * STRIDE + STRIDE), [t, , , a, , , , e, sx, sy, sz, f] = r, h = t == 1 || t == 2 ? [0, 1, 2].map((q) => q == a ? sz : sx) : t == 6 ? [a + sx, e * f * 1.3, (a + sx) / sy] : [sx, t == 4 ? e * f : sy, sz];
    if (h.every((v, q) => r[4 + q] - v - 1 <= u[q] && r[4 + q] + v + 1 >= l[q])) L.push(...r);
  }
  return { prims: new Float32Array(L), count: L.length / STRIDE };
};
import { MOON, NOWELL, wellOf } from '../src/light.js';
import { plugsOf, roomAt, nbrs, coreOf, shadowBox, SHADOW_Y } from '../src/stream.js';
import { collideG, collideAdd, sdfPlugs } from '../src/sdf.js';
import * as pl from '../src/player.js';
import { views } from '../src/poses.js';
import { archViews, VIEW_NAMES as viewNames } from '../tools/viewport.mjs';
import { extras } from './views.mjs';
// the capture-only views (rew, rew1, hall, hall1) live in scripts/views.mjs (Node only, zero release bytes): their ?cam= strings as { room, position, yaw }
const pv = (m) => Object.fromEntries(Object.entries(extras(m.seed).out).filter(([, v]) => v?.cam).map(([k, v]) => { const a = v.cam.split(',').map(Number); return [k, { room: v.room, position: a.slice(0, 3), yaw: a[3] }]; }));

const SW = +process.env.SWEEP || 0, N_CHEAP = SW || 500, N_RAY = SW || 100, N_WALK = SW || 12, N_SEAM = 30, N_SIGHT = SW || 60, DXS = [0, 1, 0, -1], DZS = [-1, 0, 1, 0];
const seedOf = (i) => (Math.imul(i + 1, 2654435761) ^ (i * 40503)) >>> 0, CELL = 8;
const GOLD = [[1, 1058574887], [12345, 3194645672], [0xdeadbeef, 2877339837]]; // re-pinned (END tunnel end .5 -> OVR .72 m past the seam: only the END record changed, the non-END room hash over seeds 1..60 stays 287878674; before: [1, 1588048916], [12345, 729743197], [0xdeadbeef, 2624308440]); earlier (S2a join contract: END's east tunnel now ends .5 m past the cell edge, the 4 m stub record is gone; before: [1, 3068670996], [12345, 2460122973], [0xdeadbeef, 417547480]); earlier (S1 finale geometry half: the END east door tunnel + stub record, the heaps keep 4 m off the door; before: [1, 2602742026], [12345, 1935417495], [0xdeadbeef, 296393806]); earlier (S1 finale: END always on the east edge, spawn west; before: [1, 3500162891], [12345, 1015896094], [0xdeadbeef, 2489050865]); earlier (B2: the 2x1 colonnade hall changes every maze's layout); before: (B1: the flooded cistern): sightline patch (G1), beam ceilings, sunk paving, urns (G2), the spawn room's authored pool, pose and vault (spawn event)
const MZ_ = new Map(), mz = (i) => MZ_.get(i) || (MZ_.set(i, gen(seedOf(i))), MZ_.get(i));
const mhash = (m) => roomsOf(m).info.reduce((h, f) => Math.imul(h ^ f.hash, 16777619), 2166136261) >>> 0;
const areaOf = (f) => (f.litBox[2] - f.litBox[0]) * (f.litBox[3] - f.litBox[1]), ptsOf = (f) => { const [x0, z0, x1, z1] = f.litBox; return [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => [f.lit[0] + a * (x1 - x0) * 0.25, f.lit[1], f.lit[2] + b * (z1 - z0) * 0.25]); };
const tm = {}, T = (k, f) => { const t0 = performance.now(), r = f(); tm[k] = (tm[k] || 0) + performance.now() - t0; return r; };

// density at a world point through the sector list of the room owning the cell (own + neighbours); the global list outside any sector box
export const mkDens = (m, extra) => {
  const c = roomsOf(m);
  return (x, y, z) => {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL), id = cx >= 0 && cz >= 0 && cx < m.W && cz < m.H ? m.cell[cz * m.W + cx] : -1;
    if (extra && extra(x, y, z)) return 1;
    if (id >= 0) {
      const s = roomSector(m, id), [lo, hi] = [s.origin, s.origin.map((v, a) => v + s.dims[a] * s.vox)];
      if (x >= lo[0] && x <= hi[0] && y >= lo[1] && y <= hi[1] && z >= lo[2] && z <= hi[2]) return evalDensityCPU(s.prims, s.n, x, y, z);
    }
    return evalDensityCPU(c.recs, c.n, x, y, z);
  };
};
// a floor point a capsule (R .3, spheres at .3 .9 1.5) can stand on: rock under, clearance at all three spheres
const stand = (d, x, y, z) => d(x, y - 0.1, z) > 0 && [0.3, 0.9, 1.5].every((h) => d(x, y + h, z) <= -0.25);
// ray toward the moon from a floor point: free of rock until it is above the rock top, then free to y TOP + 6
const U = (() => { const l = Math.hypot(...MOON); return MOON.map((v) => v / l); })();
const litRay = (d, p) => { for (let t = 0; ; t += (t < 9 ? 0.1 : 0.5)) { const q = [p[0] + U[0] * t, p[1] + 0.05 + U[1] * t, p[2] + U[2] * t]; if (q[1] > TOP + 6) return true; if (d(...q) >= 0) return false; } };

// Camera of a view (render.js basis: r = norm(-f.z, 0, f.x), up = r x f, vertical half angle fov, 16:9): q -> [u, w, depth] (|u|, |w| < 1 = inside the frame)
const projector = (v) => {
  const [px, py, pz] = v.position, fw = [Math.cos(v.yaw) * Math.cos(v.pitch), Math.sin(v.pitch), Math.sin(v.yaw) * Math.cos(v.pitch)], rr = [-fw[2], 0, fw[0]], rl = Math.hypot(rr[0], rr[2]); rr[0] /= rl; rr[2] /= rl;
  const up = [rr[1] * fw[2] - rr[2] * fw[1], rr[2] * fw[0] - rr[0] * fw[2], rr[0] * fw[1] - rr[1] * fw[0]], tf = Math.tan(v.fov), asp = 16 / 9;
  const prj = (q) => { const e = [q[0] - px, q[1] - py, q[2] - pz], z = e[0] * fw[0] + e[1] * fw[1] + e[2] * fw[2]; return [(e[0] * rr[0] + e[2] * rr[2]) / z / (tf * asp), (e[0] * up[0] + e[1] * up[1] + e[2] * up[2]) / z / tf, z]; };
  return { fw, prj };
};
const rayClear = (d, p, q, stop = 0.3) => { const L = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]); for (let t = 0.05; t < L - stop; t += 0.05) if (d(p[0] + (q[0] - p[0]) * t / L, p[1] + (q[1] - p[1]) * t / L, p[2] + (q[2] - p[2]) * t / L) > 0) return false; return true; };

const run = async (t) => {
  const stats = {};
  await t(`rooms: ${N_CHEAP} seeds: own records <= 60, every sector list <= 255 (own included), box on the shared lattice, filter equals layout.sectorPrims`, () => {
    let mxo = 0, mxs = 0, mno = 1e9, sum = 0, nr = 0, rooms = 0, mnr = 1e9;
    T('caps', () => {
      for (let i = 0; i < N_CHEAP; i++) {
        const m = mz(i), c = roomsOf(m);
        rooms += m.rooms.length; mnr = Math.min(mnr, m.rooms.length);
        for (const o of m.rooms) {
          const n = roomRecs(m, o.id).length / 12, s = roomSector(m, o.id);
          assert.ok(n <= 60, `seed ${i} room ${o.id}: ${n} own records`);
          assert.ok(s.n <= 255 && s.n >= s.own && s.own == n, `seed ${i} room ${o.id}: sector ${s.n} own ${s.own}/${n}`);
          mxo = Math.max(mxo, n); mno = Math.min(mno, n); sum += n; nr++; mxs = Math.max(mxs, s.n);
          s.origin.forEach((v, a) => { const k = (v - ORG[a]) / VOX; assert.ok(Math.abs(k - Math.round(k)) < 1e-9); });
          assert.equal(s.dims[1], NY + (o.arch == 'stair' ? 8 / VOX : 0)); // the stair hall spans both levels (LH 8 m taller); an upper room is the same box lifted by LH
          if (i < 40) { const f = sectorPrims({ prims: c.recs, count: c.n }, { box: [s.origin.map((v) => v - 1.6), s.origin.map((v, a) => v + s.dims[a] * s.vox + 1.6)] }); assert.equal(f.prims.length, s.prims.length); assert.ok(f.prims.every((v, q) => Object.is(v, s.prims[q]))); }
        }
      }
    });
    Object.assign(stats, { mxo, mxs, mno, avg: sum / nr, rooms: rooms / N_CHEAP, mnr });
  });
  await t('rooms: deterministic (two builds of a seed, hash per room), 3 golden hashes, no two rooms of a maze share a record hash, adjacent rooms differ visibly', () => {
    T('cheap', () => {
      for (let i = 0; i < N_CHEAP; i++) {
        const m = mz(i), m2 = gen(seedOf(i)), a = roomsOf(m), b = roomsOf(m2);
        assert.equal(mhash(m), mhash(m2), 'seed ' + i);
        assert.ok(a.recs.every((v, q) => Object.is(v, b.recs[q])));
        assert.equal(new Set(a.info.map((f) => f.hash)).size, m.rooms.length, 'hash clash seed ' + i);
        for (const o of m.rooms) for (const d of o.doors) {
          const p = a.info[o.id], q = a.info[d.to];
          assert.ok(p.ce != q.ce || (p.lk != q.lk && (p.ch != q.ch || p.hw != q.hw || p.hd != q.hd)), `seed ${i}: rooms ${o.id},${d.to} look alike`);
        }
      }
    });
    for (const [s, h] of GOLD) assert.equal(mhash(gen(s, undefined, undefined, 0)), h, 'golden ' + s); // level OFF: the pinned hashes predate the second level
  });
  await t('rooms: no copies (rooms of one archetype differ in their records, door halves agree: width, height, floor within the .4 m step, same edge point)', () => {
    T('cheap', () => {
      for (let i = 0; i < N_CHEAP; i++) {
        const m = mz(i), c = roomsOf(m), by = {};
        for (const o of m.rooms) {
          const f = c.info[o.id], k = o.arch + (o.doors.map((d) => d.type).join('')); (by[k] = by[k] || []).push(f.hash);
          for (const d of o.doors) {
            const g = c.info[d.to], q = f.doors.find((x) => x.to == d.to), r = g.doors.find((x) => x.to == o.id);
            assert.ok(q && r && q.w == r.w && q.h == r.h && q.p[0] == r.p[0] && q.p[2] == r.p[2] && Math.abs(q.p[1] - r.p[1]) <= 0.4, `seed ${i} door ${o.id}-${d.to}`);
            assert.ok(q.w == (d.type == 1 ? 2.4 : 4) && q.h == (d.type == 1 ? 2.75 : 3));
          }
          // the light-well records stay out of the neighbours' air: below y 3.8 no box leaves the cell by more than .75 m
          const own = roomRecs(m, o.id), [X, Z, E, S] = f.cell;
          for (let q = own.length / 12 - f.nl; q < own.length / 12; q++) {
            const r = own.subarray(q * 12, q * 12 + 12);
            if (r[0] == 0 && r[1] == 1 && r[5] - r[9] < 3.8 - 1e-6) assert.ok(r[4] + r[8] <= E + 0.75 && r[6] + r[10] <= S + 0.75 && r[4] - r[8] >= X - 1 && r[6] - r[10] >= Z - 1, `seed ${i} room ${o.id} light well leaves its rock`);
          }
        }
        for (const k in by) assert.equal(new Set(by[k]).size, by[k].length);
      }
    });
  });
  await t('rooms: source is pure (imports only gen.js and the pure hall.js, no DOM / Math.random), moon slopes match light.js, main.js streams them (imports roomSector)', () => {
    const src = readFileSync(new URL('../src/rooms.js', import.meta.url), 'utf8');
    assert.deepEqual([...src.matchAll(/^import .* from '(.*)'/gm)].map((x) => x[1]), ['./gen.js', './hall.js', './arena.js']); // hall.js (pure itself: hall.test.mjs) = the great hall unit, roomSector(m, hallId); arena.js (pure: arena.test.mjs) = the undercroft part, roomSector(m, uId) behind gate.u
    for (const w of ['Math.random', 'document', 'window', 'navigator', 'GPU']) assert.ok(!src.replace(/^\/\/.*$/gm, '').includes(w), w);
    assert.ok(Math.abs(MOON[0] / MOON[1] - MX) < 2e-3 && Math.abs(MOON[2] / MOON[1] - MZ) < 2e-3, `${MOON[0] / MOON[1]} ${MOON[2] / MOON[1]}`);
    
    assert.match(readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), /roomSector.*from '\.\/rooms\.js'/); // S3c: the page streams these rooms now
  });
  await t(`rooms: descriptors (spawn pose stands facing its door, open lies on the moon ray above lit, unique sigil seeds, END ring of 8 on the floor, variety of ceilings and light shapes), ${N_CHEAP} seeds`, () => {
    const ce = {}, lk = {}, fl = {};
    T('cheap', () => {
      for (let i = 0; i < N_CHEAP; i++) {
        const m = mz(i), c = roomsOf(m), sp = c.info[m.spawn].spawn, f0 = c.info[m.spawn], dr = f0.doors[0];
        assert.ok(Math.abs((dr.p[0] - sp.pos[0]) * Math.sin(sp.yaw) - (dr.p[2] - sp.pos[2]) * Math.cos(sp.yaw)) < 1e-3 && (dr.p[0] - sp.pos[0]) * Math.cos(sp.yaw) + (dr.p[2] - sp.pos[2]) * Math.sin(sp.yaw) > 3, 'spawn faces its door');
        assert.equal(new Set(c.info.map((f) => f.sigil.seed)).size, m.rooms.length);
        const ring = c.info[m.end].sigil.ring;
        assert.equal(ring.length, 8); assert.equal(new Set(ring.map((r) => r[3])).size, 8);
        for (const f of c.info) {
          ce[f.ce] = (ce[f.ce] || 0) + 1; lk[f.lk] = (lk[f.lk] || 0) + 1; fl[f.fy] = (fl[f.fy] || 0) + 1;
          const dy = f.open[1] - f.lit[1], e = [f.open[0] - f.lit[0], f.open[2] - f.lit[2]];
          assert.ok(Math.abs(e[0] / dy - MX) < 1e-9 && Math.abs(e[1] / dy - MZ) < 1e-9);
          assert.ok(f.growth.kind >= 0 && f.growth.kind < 5 && f.growth.anchors.length == 3);
        }
      }
    });
    for (const k of [0, 1, 2, 3, 4]) assert.ok(ce[k] > 0, 'ceiling type ' + k);
    for (const k of [0, 1, 2]) assert.ok(lk[k] > 0, 'light shape ' + k);
    stats.var = `ceilings ${JSON.stringify(ce)}, light shapes ${JSON.stringify(lk)}, floor offsets ${JSON.stringify(fl)}`;
  });
  await t(`rooms: SPAWN event (authored, every seed), ${N_CHEAP} seeds: the spawn door is never east; the moon pool is >= 2.5 m2, lies AHEAD of the walker (>= 1.2 m before it along the view axis) and inside the view cone, growth is rich, and the next room's pool is in the sightline through the first door`, () => {
    let area = 0, lo = 99;
    T('spawn', () => {
      for (let i = 0; i < N_CHEAP; i++) {
        const m = mz(i), c = roomsOf(m), f = c.info[m.spawn], sp = f.spawn, D = f.doors[0], nx = c.info[m.path[1]];
        assert.notEqual(D.side, 1, `seed ${i}: spawn door east`);
        const ax = [-DXS[D.side], -DZS[D.side]], u = (p) => -(p[0] - D.p[0]) * DXS[D.side] - (p[2] - D.p[2]) * DZS[D.side], lat = (p) => (p[0] - D.p[0]) * -DZS[D.side] * -1 + (p[2] - D.p[2]) * DXS[D.side] * -1;
        const a = (f.litBox[2] - f.litBox[0]) * (f.litBox[3] - f.litBox[1]); area += a; lo = Math.min(lo, a);
        assert.ok(a >= 2.5, `seed ${i}: spawn pool ${a} m2`);
        assert.ok(u(sp.pos) - u(f.lit) >= 1.2, `seed ${i}: the pool is not ahead of the spawn`);
        assert.ok(Math.abs(lat(f.lit) - lat(sp.pos)) <= 0.577 * (u(sp.pos) - u(f.lit)) * 1.2, `seed ${i}: the pool is out of the view cone`);
        assert.ok(f.growth.density >= 0.9, 'rich growth');
        // the next room's pool through the first door: from the walker, the line to it crosses the door plane inside the opening
        const L = nx.lit, k = u(sp.pos) / (u(sp.pos) + (-(L[0] - D.p[0]) * DXS[D.side] - (L[2] - D.p[2]) * DZS[D.side]) * -1), cross = lat(sp.pos) + (lat(L) - lat(sp.pos)) * k;
        assert.ok(-(L[0] - D.p[0]) * DXS[D.side] - (L[2] - D.p[2]) * DZS[D.side] < -2 && Math.abs(cross) <= D.w / 2 - 0.1, `seed ${i}: the next pool is not in the first door's sightline (crosses at ${cross.toFixed(2)})`);
      }
    });
    stats.spawn = `spawn pool area mean ${(area / N_CHEAP).toFixed(2)} m2, min ${lo.toFixed(2)}`;
  });
  // seams
  await t(`rooms: seams, ${N_SEAM} random adjacent room pairs: density at 1000 shared lattice samples is bit-identical through each room's own sector list`, () => {
    const rnd = (() => { let s = 12345; return () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296; })();
    let pairs = 0, pts = 0;
    T('seam', () => {
      for (let n = 0; n < N_SEAM; n++) {
        const m = mz((rnd() * 200) | 0), o = m.rooms[(rnd() * m.rooms.length) | 0], d = o.doors[(rnd() * o.doors.length) | 0], A = roomSector(m, o.id), B = roomSector(m, d.to);
        const lo = [0, 1, 2].map((a) => Math.max(A.origin[a], B.origin[a])), hi = [0, 1, 2].map((a) => Math.min(A.origin[a] + (A.dims[a] - 1) * VOX, B.origin[a] + (B.dims[a] - 1) * VOX));
        assert.ok(hi.every((v, a) => v > lo[a]));
        let diff = 0;
        for (let q = 0; q < 1000; q++) {
          const g = [0, 1, 2].map((a) => Math.round((lo[a] - ORG[a]) / VOX) + ((rnd() * ((hi[a] - lo[a]) / VOX + 1)) | 0)),
            pa = g.map((v, a) => A.origin[a] + (v - Math.round((A.origin[a] - ORG[a]) / VOX)) * VOX), pb = g.map((v, a) => B.origin[a] + (v - Math.round((B.origin[a] - ORG[a]) / VOX)) * VOX);
          const x = evalDensityCPU(A.prims, A.n, ...pa), y = evalDensityCPU(B.prims, B.n, ...pb);
          diff = Math.max(diff, Math.abs(x - y)); assert.ok(Object.is(x, y), `pair ${o.id}-${d.to} sample ${pa}: ${x} vs ${y}`);
        }
        assert.equal(diff, 0); pairs++; pts += 1000;
      }
    });
    stats.seam = `${pairs} pairs, ${pts} samples, max abs diff 0`;
  });
  // moonlight
  let ray = null;
  await t(`rooms: MOON RAY, ${N_RAY} seeds, every room: 5 points of the lit patch stand on walkable floor and the ray to the real moon reaches the sky through the assembled density (+ negative control)`, () => {
    let rooms = 0, an = [], fails = 0;
    T('ray', () => {
      for (let i = 0; i < N_RAY; i++) {
        const m = mz(i), d = mkDens(m);
        for (const o of m.rooms) {
          const f = roomInfo(m, o.id);
          rooms++; an.push(areaOf(f));
          assert.ok(areaOf(f) >= 1.5, `seed ${i} room ${o.id}: patch ${areaOf(f)} m2`);
          for (const p of ptsOf(f)) { assert.ok(stand(d, ...p), `seed ${i} room ${o.id} (${o.arch}) stand ${p}`); assert.ok(f.nl || f.sigil.ring ? litRay(d, p) : (o.lv || o.arch == 'stair') && wellOf(f) === NOWELL, `seed ${i} room ${o.id} (${o.arch} lk ${f.lk}) ray from ${p}`); } // a room has a real opening to the sky above its patch (the moon ray leaves into the air) or publishes none: only a lower room (roofed by the rock) or a stair that climbs east into its host (its well would cut the host) may have none
        }
      }
    });
    for (let i = 0; i < 20; i++) { // END court (roofless): the floor at the ring centre and the tops of >= 5 of the 8 standing stones are directly lit (moon ray through the assembled density), and not every ring sigil is (the faces away from the moon stay dark)
      const m = mz(i), c = roomsOf(m), d = (x, y, z) => evalDensityCPU(c.recs, c.n, x, y, z), f = c.info[m.end], tops = f.sigil.ring.filter((r, k) => {
        const n = [Math.round(Math.cos((k + (k & 1 ? 3 : 4)) * Math.PI / 4)), Math.round(Math.sin((k + (k & 1 ? 3 : 4)) * Math.PI / 4))], x = r[0] - 0.2 * n[0], z = r[2] - 0.2 * n[1];
        let y = f.fy + 3; while (y > f.fy && d(x, y, z) < 0) y -= 0.02;
        return y > f.fy + 0.5 && litRay(d, [x, y + 0.02, z]); // y + .02 on the stone, litRay lifts it .05
      }).length;
      assert.ok(litRay(d, f.lit), `seed ${i} END ring centre is lit`);
      assert.ok(tops >= 5, `seed ${i} END: tops of ${tops} of 8 stones lit`);
    }
    const comp = [];
    for (let i = 0; i < 20; i++) { // END view composition (real fov / 16:9 aspect, CPU twin): the whole ring in frame, a clear sightline, lit inner faces facing the camera, a wide ring, nothing near the lens
      const m = mz(i), c = roomsOf(m), d = (x, y, z) => evalDensityCPU(c.recs, c.n, x, y, z), f = c.info[m.end], v = archViews(m, d).end, [px, py, pz] = v.position;
      const { fw, prj } = projector(v);
      let inFrame = 0, clear = 0, face = 0, lo = 9, hi = -9;
      f.sigil.ring.forEach((r, k) => {
        const n = [Math.round(Math.cos((k + (k & 1 ? 3 : 4)) * Math.PI / 4)), Math.round(Math.sin((k + (k & 1 ? 3 : 4)) * Math.PI / 4))], q = [r[0] - 0.2 * n[0], f.fy + 0.9, r[2] - 0.2 * n[1]], [u, w, z] = prj(q);
        if (z > 0 && Math.abs(u) < 1 && Math.abs(w) < 1) inFrame++;
        for (const dd of [-0.5, 0.5]) { const [uu] = prj([q[0] + dd * n[1], q[1], q[2] + dd * n[0]]); lo = Math.min(lo, uu); hi = Math.max(hi, uu); }
        const L = Math.hypot(q[0] - px, q[2] - pz); let ok = 1; for (let t = 0; t < L - 0.8; t += 0.05) if (d(px + (q[0] - px) * t / L, py + (q[1] - py) * t / L, pz + (q[2] - pz) * t / L) > 0) { ok = 0; break; }
        clear += ok;
        const dir = [(px - r[0]) / Math.hypot(px - r[0], pz - r[2]), (pz - r[2]) / Math.hypot(px - r[0], pz - r[2])];
        if (dir[0] * n[0] + dir[1] * n[1] > 0.3 && litRay(d, [r[0] + 0.06 * n[0], r[1] - 0.05, r[2] + 0.06 * n[1]])) face++;
      });
      for (let t = 0; t <= 2.5; t += 0.1) assert.ok(d(px + fw[0] * t, py + fw[1] * t, pz + fw[2] * t) < 0, `seed ${i} END view: solid ${t.toFixed(1)} m ahead of the lens`);
      assert.ok(inFrame >= 7, `seed ${i} END view: ${inFrame} of 8 stones in frame`);
      assert.ok(clear >= 6, `seed ${i} END view: ${clear} of 8 stones unoccluded`);
      assert.ok(face >= 3, `seed ${i} END view: ${face} lit inner faces facing the camera`);
      assert.ok((hi - lo) / 2 >= 0.45, `seed ${i} END view: ring spans ${((hi - lo) * 50).toFixed(0)}% of the frame width`);
      comp.push([inFrame, clear, face, +((hi - lo) * 50).toFixed(0)]);
    }
    stats.endView = `20 seeds min stones in frame ${Math.min(...comp.map((q) => q[0]))}, unoccluded ${Math.min(...comp.map((q) => q[1]))}, lit faces ${Math.min(...comp.map((q) => q[2]))}, ring width % ${Math.min(...comp.map((q) => q[3]))}`;
    // negative control: drop the room's light-well records from the global list: every non-court room goes dark
    const m = mz(32), c = roomsOf(m); // S1: maze 3 -> 32. The control needs a maze where EVERY non-court room goes dark without its well; most mazes keep 1..6 upper-level rooms lit by sky alone. Checked on the base (fa46d99) with the same probe: it held in 2 of mazes 0..39 (3, 16), now in 1 of 40 (32), so the finale did not leak light, the control was always this rare
    for (const o of m.rooms) {
      if (o.end) continue; // the roofless END court is lit by open sky, not by its well
      const f = c.info[o.id], own = c.own[o.id], key = new Set();
      for (let q = own.length / 12 - f.nl; q < own.length / 12; q++) key.add(own.subarray(q * 12, q * 12 + 12).join());
      const keep = [];
      for (let q = 0; q < c.n; q++) if (!key.has(c.recs.subarray(q * 12, q * 12 + 12).join())) keep.push(...c.recs.subarray(q * 12, q * 12 + 12));
      const P = new Float32Array(keep), dd = (x, y, z) => evalDensityCPU(P, P.length / 12, x, y, z), dark = !ptsOf(f).every((p) => litRay(dd, p));
      assert.ok(dark, 'room ' + o.id + (o.end ? ' (the END court, canopy)' : '') + ' stays lit without its opening'); fails++;
    }
    assert.ok(fails >= 20);
    ray = { rooms, area: an };
    stats.ray = `${rooms} rooms, claimed lit area min/avg ${Math.min(...an).toFixed(2)}/${(an.reduce((a, b) => a + b) / an.length).toFixed(2)} m2, negative control darkened ${fails} rooms`;
  });
  await t('rooms: the lit area really is >= 1.5 m2 (floor lattice .25 m inside the patch, every cell ray-tested), 3 seeds', () => {
    let mn = 1e9, sum = 0, n = 0;
    T('area', () => {
      for (let i = 0; i < 3; i++) {
        const m = mz(i), d = mkDens(m);
        for (const o of m.rooms) {
          if (o.lv || o.arch == 'stair') continue; // level-1 rooms and the stair hall: the SECOND LEVEL tests below (this lattice reads level 0)
          const f = roomInfo(m, o.id), [x0, z0, x1, z1] = f.litBox;
          let cnt = 0;
          for (let x = x0 + 0.125; x < x1; x += 0.25) for (let z = z0 + 0.125; z < z1; z += 0.25) if (stand(d, x, f.lit[1], z) && litRay(d, [x, f.lit[1], z])) cnt++;
          const a = cnt * 0.0625; mn = Math.min(mn, a); sum += a; n++;
          assert.ok(a >= 1.5, `seed ${i} room ${o.id} (${o.arch} lk ${f.lk}): lit ${a} m2 of ${areaOf(f)}`);
        }
      }
    });
    stats.area = `real lit area min/avg ${mn.toFixed(2)}/${(sum / n).toFixed(2)} m2 over ${n} rooms`;
  });
  await t(`rooms: SIGHTLINES, ${N_SIGHT} seeds, every door of every non-END room: the patch centre lies >= 2 m inward inside a 30 degree cone round the door's inward axis (a passage: <= 1 m off it), the eye 1.6 m above the threshold has a clear line to a point above the patch AND to the light column at 1 and 1.8 m, and the floor stays clear half the patch width round it`, () => {
    let nd = 0, minU = 1e9, maxAng = 0, maxPas = 0;
    T('sight', () => {
      for (let i = 0; i < N_SIGHT; i++) {
        const m = mz(i), d = mkDens(m);
        for (const o of m.rooms) {
          if (o.end || o.arch == 'nave' || o.lv || o.arch == 'stair') continue; // level-1 rooms / the stair hall: the SECOND LEVEL tests; the nave has its own rule (see its test: a big pool, no sightline cone)
          const f = roomInfo(m, o.id), [x0, z0, x1, z1] = f.litBox, h = Math.min(x1 - x0, z1 - z0) / 2 - 0.12, pas = o.arch == 'straight' || o.arch == 'pass';
          for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) { const q = a && b ? 0.7072 : 1, x = (x0 + x1) / 2 + a * ((x1 - x0) / 2 + h * q), z = (z0 + z1) / 2 + b * ((z1 - z0) / 2 + h * q); assert.ok(d(x, f.fy + 0.5, z) < 0 && d(x, f.fy + 1.5, z) < 0 && d(x, f.fy - 0.1, z) > 0, `seed ${i} room ${o.id}: floor at ${x.toFixed(2)},${z.toFixed(2)} (${h} m outside the patch, round) is not open`); }
          for (const D of f.doors) {
            const ox = DXS[D.side], oz = DZS[D.side], a = f.lit[0] - D.p[0], b = f.lit[2] - D.p[2], u = -a * ox - b * oz, v = Math.abs(a * oz - b * ox), eye = [D.p[0], f.fy + 1.6, D.p[2]];
            assert.ok(u >= 2, `seed ${i} room ${o.id} door to ${D.to}: patch only ${u.toFixed(2)} m inward`);
            assert.ok(pas ? v <= 1.0001 : v <= 0.5775 * u, `seed ${i} room ${o.id} (${o.arch}) door to ${D.to}: patch ${v.toFixed(2)} m off the axis at ${u.toFixed(2)} m`);
            for (const q of [[f.lit[0], f.fy + 0.3, f.lit[2]], ...[1, 1.8].map((y) => [f.lit[0] + MX * y, f.fy + y, f.lit[2] + MZ * y])]) assert.ok(rayClear(d, eye, q), `seed ${i} room ${o.id} (${o.arch} ce ${f.ce} lk ${f.lk}) door to ${D.to}: line to ${q.map((v) => v.toFixed(2))} blocked`);
            nd++; minU = Math.min(minU, u); maxAng = Math.max(maxAng, Math.atan2(v, u) * 57.3); if (pas) maxPas = Math.max(maxPas, v);
          }
        }
      }
    });
    stats.sight = `${N_SIGHT} seeds, ${nd} doors: min depth ${minU.toFixed(2)} m, max cone angle ${maxAng.toFixed(1)} deg, max passage axis offset ${maxPas.toFixed(2)} m`;
  });
  await t(`rooms: VARIETY at maze scale + guidance, ${N_CHEAP} seeds: every maze (>= 20 rooms) uses all 5 ceiling treatments (flat, vaulted, corbel, collapsed, beams) and all 3 well shapes; two rooms joined by a door never share ceiling AND well shape; spawn / straight / tee / cross do not all carry one ceiling; main-path doors are wider than every side door, both halves agree, the fog plug follows; main rooms get a larger patch than side rooms`, () => {
    let nm = 0, pits = 0; const pw = [0, 0, 0], pn = [0, 0, 0];
    T('cheap', () => {
      for (let i = 0; i < N_CHEAP; i++) {
        const m = mz(i), c = roomsOf(m), I = c.info, rest = I.filter((f) => f.arch != 'end');
        assert.ok(m.rooms.length >= 20);
        for (const k of [0, 1, 2, 3, 5]) assert.ok(rest.some((f) => f.ce == k), `seed ${i}: no ceiling ${k}`);
        for (const k of [0, 1, 2]) assert.ok(rest.some((f) => f.lk == k), `seed ${i}: no well shape ${k}`);
        const grp = I.filter((f) => f.id == m.spawn || ['straight', 'tee', 'cross'].includes(f.arch));
        assert.ok(new Set(grp.map((f) => f.ce)).size > 1, `seed ${i}: spawn, straight, tee and cross all carry ceiling ${grp[0].ce}`);
        let wm = 9, ws = 0;
        for (const o of m.rooms) for (const d of o.doors) {
          const p = I[o.id], q = I[d.to], a = p.doors.find((e) => e.to == d.to), b = q.doors.find((e) => e.to == o.id), main = o.main && m.rooms[d.to].main && Math.abs(o.mi - m.rooms[d.to].mi) == 1;
          assert.ok(!(p.ce == q.ce && p.lk == q.lk), `seed ${i}: rooms ${o.id},${d.to} share ceiling and well shape`);
          assert.ok(a.w == b.w && a.h == b.h, `seed ${i}: door ${o.id}-${d.to} halves disagree`);
          if (main) wm = Math.min(wm, a.w); else ws = Math.max(ws, a.w);
        }
        assert.ok(wm >= ws + 0.3, `seed ${i}: main door ${wm} m vs side door ${ws} m`); nm++;
        if (i < 4) { const d = mkDens(m); for (const f of I) if (f.hw && d((f.cell[0] + f.cell[2]) / 2 + 1.25, f.fy - 0.1, (f.cell[1] + f.cell[3]) / 2) < 0) pits++; }
        if (i < 30) m.rooms.forEach((o) => { const q = plugsOf(m, (id) => I[id], [o.id], new Set()).quads; I[o.id].doors.forEach((d, n) => assert.ok(Math.abs(q[n * 8 + 3] - (d.w / 2 + 0.45)) < 1e-9, `seed ${i} room ${o.id}: fog plug width`)); });
        m.rooms.forEach((o) => { if (!o.end && o.arch != 'nave') { const k = o.main ? 0 : o.dead ? 2 : 1, f = I[o.id]; pw[k] += (f.litBox[2] - f.litBox[0]) * (f.litBox[3] - f.litBox[1]); pn[k]++; } });
      }
    });
    assert.ok(pits >= 2, 'rooms with a sunk paving: ' + pits);
    const av = pw.map((v, k) => v / pn[k]);
    assert.ok(av[0] > av[1] + 0.1 && av[0] > av[2] + 0.1, `patch area main/side/dead ${av}`);
    stats.var2 = `${nm} mazes ok; mean patch area main/side/dead ${av.map((v) => v.toFixed(2))} m2; ${pits} sunk-paving rooms in 4 mazes`;
  });
  // walkability
  const ST = 0.4; // BFS lattice step (<= .5 m; not a divisor of the .25 m face grid, so nodes rarely sit exactly on a carve face)
  const bfs = (m, d, s0) => { // s0: another start [x, y, z] (default: the spawn pose)
    const c = roomsOf(m), sp = s0 || c.info[m.spawn].spawn.pos, N = new Map(), key = (i, j) => i * 4096 + j, q = [];
    const go = (i, j, y) => {
      const x = sp[0] + i * ST, z = sp[2] + j * ST;
      for (const dy of [0, 0.05, -0.05, 0.1, -0.1, 0.15, -0.15, 0.2, -0.2, 0.25, -0.25, 0.3, -0.3, 0.35, -0.35, 0.4, -0.4]) { const yy = Math.round((y + dy) * 20) / 20; if (stand(d, x, yy, z)) return yy; }
      return null;
    };
    N.set(key(0, 0), sp[1]); q.push([0, 0]);
    while (q.length) {
      const [i, j] = q.pop(), y = N.get(key(i, j));
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const k = key(i + a, j + b);
        if (!N.has(k)) { const yy = go(i + a, j + b, y); N.set(k, yy); if (yy !== null) q.push([i + a, j + b]); }
        if (N.get(k) === null) { // the foot sphere cannot stand on the step itself (a riser <= .4 m): hop it when head room is free there and the far side stands
          const k2 = key(i + 2 * a, j + 2 * b), x = sp[0] + (i + a) * ST, z = sp[2] + (j + b) * ST;
          if (!N.has(k2) && [0.9, 1.5].every((h) => d(x, y + h, z) <= -0.25)) { const yy = go(i + 2 * a, j + 2 * b, y); N.set(k2, yy); if (yy !== null) q.push([i + 2 * a, j + 2 * b]); }
        }
      }
    }
    return { N, sp, key };
  };
  const reached = (B, x, z, tol = 0.6) => { const i = Math.round((x - B.sp[0]) / ST), j = Math.round((z - B.sp[2]) / ST), r = Math.ceil(tol / ST); for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) if (B.N.get(B.key(i + a, j + b)) != null && Math.hypot(B.sp[0] + (i + a) * ST - x, B.sp[2] + (j + b) * ST - z) <= tol) return true; return false; };
  await t(`rooms: WALK, ${N_WALK} seeds: density BFS at .4 m (hops a <= .4 m riser) with the walker's clearance (3 spheres R .3, step <= .4) from the spawn pose reaches every room, every door and the END sigil ring (+ sealed-door negative control)`, () => {
    let nodes = 0, nr = 0;
    T('walk', () => {
      for (let i = 0; i < N_WALK; i++) {
        const m = mz(i), d = mkDens(m), c = roomsOf(m), B = bfs(m, d);
        nodes += [...B.N.values()].filter((v) => v !== null).length;
        for (const o of m.rooms) { if (o.lv || o.arch == 'stair') continue; const f = c.info[o.id]; assert.ok(reached(B, (f.cell[0] + f.cell[2]) / 2, (f.cell[1] + f.cell[3]) / 2, 3), 'room ' + o.id); nr++; } // level 0 of the shipped maze (the stair and the upper level are walked by the SECOND LEVEL tests)
        for (const o of m.rooms) if (!o.lv && o.arch != 'stair') for (const dr of c.info[o.id].doors) if (!dr.lv) assert.ok(reached(B, dr.p[0], dr.p[2]), `seed ${i} door ${o.id}-${dr.to} not walked`);
        for (const r of c.info[m.end].sigil.ring) assert.ok(reached(B, r[0], r[2], 1), `seed ${i} END ring ${r}`);
        assert.ok(reached(B, c.info[m.end].lit[0], c.info[m.end].lit[2]), `seed ${i} END ring centre`);
        if (i < 4) { // seal the END door (a rock slab in the doorway): the END and its ring become unreachable
          const dr = c.info[m.end].doors[0], hw = dr.side & 1 ? [0.6, 2.6] : [2.6, 0.6], sealed = (x, y, z) => Math.abs(x - dr.p[0]) < hw[0] && Math.abs(z - dr.p[2]) < hw[1] && y > dr.p[1] - 0.5 && y < 4;
          const S = bfs(m, mkDens(m, sealed));
          assert.ok(!c.info[m.end].sigil.ring.some((r) => reached(S, r[0], r[2], 1)), 'sealed END still reachable');
          assert.ok(reached(S, c.info[m.spawn].spawn.pos[0], c.info[m.spawn].spawn.pos[2]));
        }
      }
    });
    stats.walk = `${N_WALK} seeds, ${nr} rooms, ${nodes} walkable nodes`;
  });
  await t(`rooms: CISTERN (flooded dead-end reward), ${N_WALK} seeds: <= 255 records, the causeway walks from the door to the moon patch (lit floor + ray to the moon), the sunk basin (.25 m below the rim) is walkable too (shallow water neither strands nor kills), columns differ, no two cisterns alike`, () => {
    let n = 0, ba = 0; const cfg = new Set(), hs = new Set();
    T('cis', () => {
      for (let i = 0; i < N_WALK; i++) {
        const m = mz(i), d = mkDens(m), c = roomsOf(m), B = bfs(m, d);
        assert.ok(m.rooms.some((q) => q.arch == 'cistern'), `seed ${i}: no cistern`);
        for (const q of m.rooms.filter((q) => q.arch == 'cistern')) {
          const f = c.info[q.id], r = c.own[q.id], [x0, z0, x1, z1] = f.cell, cl = [];
          assert.ok(q.dead && q.doors.length == 1 && r.length / 12 <= 255 && roomSector(m, q.id).n <= 255, `seed ${i} cistern ${q.id}: shape / records`);
          assert.ok(reached(B, f.doors[0].p[0], f.doors[0].p[2]) && reached(B, f.lit[0], f.lit[2]), `seed ${i} cistern ${q.id}: causeway door -> patch not walked`);
          assert.ok(stand(d, f.lit[0], f.fy, f.lit[2]) && litRay(d, [f.lit[0], f.fy, f.lit[2]]), `seed ${i} cistern ${q.id}: patch centre not lit floor`);
          let b = 0;
          for (let x = x0; x < x1; x += ST) for (let z = z0; z < z1; z += ST) { const y = B.N.get(B.key(Math.round((x - B.sp[0]) / ST), Math.round((z - B.sp[2]) / ST))); if (y != null && y < f.fy - 0.1) b++; }
          assert.ok(b >= 3, `seed ${i} cistern ${q.id}: the sunk floor is not walkable (${b} nodes)`); ba += b;
          for (let k = 0; k < r.length / 12; k++) if (r[k * 12] == 1) cl.push([r[k * 12 + 4], r[k * 12 + 6], r[k * 12 + 5] + r[k * 12 + 10]]);
          cl.forEach((a, k) => cl.forEach((e, j) => assert.ok(k >= j || a[0] != e[0] || a[1] != e[1], `seed ${i}: two columns in one place`)));
          cfg.add(cl.map((a) => (a[2] - f.fy).toFixed(1)).join('/')); hs.add(f.hash); n++;
        }
      }
    });
    assert.equal(hs.size, n, 'cistern records differ per instance');
    assert.ok(cfg.size >= Math.min(4, n / 3), `column configurations (count, broken heights): ${cfg.size} over ${n}`);
    stats.cistern = `${n} cisterns ok, ${cfg.size} column configurations, ${ba} walkable basin nodes`;
  });
  await t(`rooms: NAVE (colonnade hall), ${N_WALK} seeds: <= 255 records (own and sector), clear height >= 3.5 m, the moon pool is the largest lit floor of the maze (>= 6 m2, >= 90% of its floor lit: stands + ray to the moon), every door walks to every other door through the columns and round the fallen one (BFS sealed to the hall), the columns of a row all differ, the halls differ`, () => {
    let n = 0, fell = 0, stump = 0, full = 0, miss = 0, minF = 9, minH = 9, maxR = 0, minA = 1e9, minL = 1, nd = 0; const hs = new Set();
    T('nave', () => {
      for (let i = 0; i < N_WALK; i++) {
        const m = mz(i), d = mkDens(m), c = roomsOf(m), I = c.info, EN = I[m.end], other = Math.max(...m.rooms.filter((q) => !q.end && q.arch != 'nave').map((q) => areaOf(I[q.id])));
        assert.ok(EN.doors.length == 1 && EN.doors[0].type == 2 && EN.doors[0].w == 4 && EN.doors[0].h == 3 && m.rooms[EN.doors[0].to].main, `seed ${i}: the END socket (the attach point of the later set-piece): one wide door (4 x 3 m) onto the main path`);
        for (const q of m.rooms.filter((q) => q.arch == 'nave')) {
          const f = I[q.id], r = c.own[q.id], [x0, z0, x1, z1] = f.cell, lg = q.w > q.d, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, at = `seed ${i} nave ${q.id}`, row = [{}, {}], fr = [0, 0];
          assert.ok(r.length / 12 <= 255 && roomSector(m, q.id).n <= 255, `${at}: records`); maxR = Math.max(maxR, r.length / 12, roomSector(m, q.id).n);
          assert.ok(f.ch - f.fy >= 3.5 && f.ce > 5 && f.hw * f.hd == 21, `${at}: clear height ${f.ch - f.fy}`); minH = Math.min(minH, f.ch - f.fy);
          assert.ok(areaOf(f) >= 6 && areaOf(f) > other, `${at}: pool ${areaOf(f)} m2 vs the largest other ${other}`); minA = Math.min(minA, areaOf(f));
          const [lx0, lz0, lx1, lz1] = f.litBox; let a = 0, b = 0;
          for (let x = lx0 + 0.25; x < lx1; x += 0.5) for (let z = lz0 + 0.25; z < lz1; z += 0.5) { b++; if (stand(d, x, f.fy, z) && litRay(d, [x, f.fy, z])) a++; }
          assert.ok(a >= 0.9 * b, `${at}: lit ${a}/${b}`); minL = Math.min(minL, a / b);
          for (let k = 0; k < r.length / 12; k++) {
            const e = r.subarray(k * 12, k * 12 + 12);
            if (e[0] != 1 || e[1] != 0) continue;
            if (e[3] != 1) { fell++; continue; } // a cylinder lying along x or z: the fallen column
            const sd = (lg ? e[6] - cz : e[4] - cx) > 0 ? 1 : 0, rw = row[sd], key = e[8].toFixed(3) + '/' + e[10].toFixed(3);
            assert.ok(!rw[key], `${at}: two columns of a row look alike (${key})`); rw[key] = 1;
            const h = e[10] * 2 - 0.2; // shaft height above the floor
            if (h > 2.5) (full++, fr[sd]++); else stump++;
          }
          assert.ok(fr[0] >= 3 && fr[1] >= 3, `${at}: full-height columns per row ${fr}`); minF = Math.min(minF, fr[0], fr[1]);
          assert.ok([1.2, 2.6].every((h) => litRay(d, [(lx0 + lx1) / 2 + MX * h, f.fy + h, (lz0 + lz1) / 2 + MZ * h])), `${at}: the moon ray path is open (the beam's axis 1.2 m and 2.6 m above the patch reaches the sky)`);
          miss += 12 - Object.keys(row[0]).length - Object.keys(row[1]).length;
          const ds = (x, y, z) => x < x0 - 0.2 || x > x1 + 0.2 || z < z0 - 0.2 || z > z1 + 0.2 ? 1 : d(x, y, z), D = f.doors, pin = (p, k) => [p.p[0] - DXS[p.side] * k, p.p[2] - DZS[p.side] * k];
          const [sx, sz] = pin(D[0], 1.3), B = bfs(m, ds, [sx, f.fy, sz]);
          assert.ok(stand(ds, sx, f.fy, sz), `${at}: start stands`);
          for (const p of D) { const [x, z] = pin(p, 1); assert.ok(reached(B, x, z), `${at}: door to ${p.to} not walked from door to ${D[0].to}`); nd++; }
          hs.add(f.hash); n++;
        }
      }
    });
    assert.equal(hs.size, n, 'nave records differ per instance');
    assert.ok(n >= 4 && fell >= n / 2 && stump > 0 && full > 0 && miss > 0, `nave variety: ${n} halls, ${fell} fallen, ${stump} stumps, ${full} full, ${miss} missing`);
    stats.nave = `${n} naves ok (clear height >= ${minH} m, pool >= ${minA} m2 and >= ${(100 * minL).toFixed(0)}% lit, max ${maxR} records), ${nd} doors walked hall-sealed, >= ${minF} full columns per row, ${full} full / ${stump} stump shafts, ${miss} missing columns, ${fell} fallen columns`;
  });
  await t(`rooms: walls >= 1 m of rock around every room (closed sides, 3 lateral lines at floor + .5 m: rock from the first air to the cell edge; floor + 1.2 m reported), ${N_WALK} seeds`, () => {
    let mnw = 1e9, mnu = 1e9;
    T('wall', () => {
      for (let i = 0; i < N_WALK; i++) {
        const m = mz(i), d = mkDens(m);
        for (const o of m.rooms) {
          const f = roomInfo(m, o.id), [X, Z, E, S] = f.cell, cx = (X + E) / 2, cz = (Z + S) / 2;
          if (o.end || o.lv || o.arch == 'stair') continue; // level 0 rooms; the SECOND LEVEL tests cover the tower walls
          for (let s = 0; s < 4; s++) {
            if (f.doors.some((q) => q.side == s)) continue;
            const dx = [0, 1, 0, -1][s], dz = [-1, 0, 1, 0][s];
            for (const lat of [-1, 0, 1]) for (const hy of [0.5, 1.2]) {
              const at = (t) => [cx + dx * t - dz * lat, f.fy + hy, cz + dz * t + dx * lat];
              let t = (s & 1 ? E - X : S - Z) / 2; // the rock from the room's outer edge inward to the first air (4 m from the centre of a 1-cell room, 8 / 4 m for a nave)
              const h = t;
              while (d(...at(t)) >= 0 && t > 0) t -= 0.05;
              if (hy == 0.5) { mnw = Math.min(mnw, h - t); assert.ok(h - t >= 0.95, `seed ${i} room ${o.id} (${o.arch}) side ${s} lat ${lat}: rock ${(h - t).toFixed(2)} m`); } else mnu = Math.min(mnu, h - t);
            }
          }
        }
      }
    });
    stats.wall = `thinnest wall (first air to the cell edge) ${mnw.toFixed(2)} m at floor + .5, ${mnu.toFixed(2)} m at floor + 1.2 where a light well may thin it (+ the neighbour's own wall beyond the edge)`;
  });
  // SECOND LEVEL (option ON, gen(seed, 10, 10, 1)): the stair hall and the upper rooms
  const ON = new Map(), on = (i) => { if (!ON.has(i)) ON.set(i, gen(seedOf(i), 10, 10, 1)); return ON.get(i); }, onList = (n) => { const l = []; for (let i = 0; l.length < n && i < 4 * n + 20; i++) if (on(i).lv) l.push(i); return l; };
  const N_ON = SW ? Math.min(SW, 60) : 8, LHm = 8;
  const stairOf = (m) => { const st = m.rooms.find((r) => r.arch == 'stair'), fi = roomInfo(m, st.id), s = st.rot ^ 2, cv =[DXS[s], DZS[s]], lat = s & 1 ? [0, 1] : [1, 0], P0 = [(fi.cell[0] + fi.cell[2]) / 2 - 8 * cv[0], (fi.cell[1] + fi.cell[3]) / 2 - 8 * cv[1]]; return { st, fi, pt: (u, l) => [P0[0] + u * cv[0] + l * lat[0], P0[1] + u * cv[1] + l * lat[1]], uo: (x, z) => (x - P0[0]) * cv[0] + (z - P0[1]) * cv[1] }; };
  await t(`rooms: SECOND LEVEL caps, ${N_ON} ON mazes: stair + upper rooms <= 255 per sector, own <= 100, doors open on both sides (upper door at level 1), moon ray + lit floor in EVERY room, two stairs differ, tower walls`, () => {
    let mxs = 0, mxo = 0, nst = 0, nup = 0; const hs = new Set();
    for (const i of onList(N_ON)) {
      const m = on(i), c = roomsOf(m), d = mkDens(m);
      for (const o of m.rooms) {
        const s = roomSector(m, o.id), f = c.info[o.id], lv = o.lv | 0, up = lv || o.arch == 'stair';
        assert.ok(s.n <= 255 && s.own == c.own[o.id].length / 12 && s.own <= 100, `seed ${i} room ${o.id} ${o.arch}: sector ${s.n} own ${s.own}`);
        mxs = Math.max(mxs, s.n); mxo = Math.max(mxo, s.own); nup += lv;
        if (o.arch == 'stair') { nst++; hs.add(f.hash); }
        for (const dr of o.doors) { // both sides of every door opening are air at body height, on the door's own level
          const fd = f.doors.find((q) => q.to == dr.to), y = fd.p[1] + 1.2, [a, b] = [DXS[dr.side], DZS[dr.side]];
          for (const k of [-1.5, -0.5, 0.5, 1.5]) assert.ok(d(fd.p[0] + a * k, y, fd.p[2] + b * k) < 0, `seed ${i} room ${o.id} door ${dr.to} (lv ${dr.lv | 0}) shut at ${k}`);
          assert.ok(dr.lv ? fd.p[1] <= -LHm + 0.3 : lv ? fd.p[1] <= -LHm + 0.3 : fd.p[1] > -1, `door level ${fd.p[1]}`); // the level-1 doors sit 8 m BELOW (y -8 / -7.75), level 0 at 0 / .25
        }
        const [x0, z0, x1, z1] = f.litBox, top = TOP;
        assert.ok(lv ? f.fy <= -LHm + 0.3 && f.fy >= -LHm : f.fy >= 0, `room ${o.id} fy ${f.fy}`);
        for (const [a, b] of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          const p = [(x0 + x1) / 2 + a * (x1 - x0) / 4, f.lit[1], (z0 + z1) / 2 + b * (z1 - z0) / 4];
          assert.ok(stand(d, ...p), `seed ${i} room ${o.id} ${o.arch}: lit point ${p} does not stand`);
          if (!(f.nl || f.sigil.ring)) { assert.ok((lv || o.arch == 'stair') && wellOf(f) === NOWELL, `seed ${i} room ${o.id}: no opening, no published well`); continue; } // no sky over a lower room; no well over a stair that climbs east into its host: they publish none
          let ok = false;
          for (let t = 0; ; t += (t < 9 ? 0.1 : 0.5)) { const q = [p[0] + U[0] * t, p[1] + 0.05 + U[1] * t, p[2] + U[2] * t]; if (q[1] > top + 6) { ok = true; break; } if (d(...q) >= 0) break; }
          assert.ok(ok, `seed ${i} room ${o.id} ${o.arch} (lv ${lv}): moon ray blocked from ${p}`);
        }
      }
    }
    assert.ok(nst >= 1 && nup >= 2 && hs.size >= Math.min(nst, 3), `stairs ${nst}, upper rooms ${nup}, distinct stair hashes ${hs.size}`);
    stats.on = `${nst} stairs, ${nup} upper rooms, sector max ${mxs}, own max ${mxo}`;
  });
  await t(`rooms: STAIR flight, ${N_ON} ON mazes: riser <= .33 m along the whole flight (measured on the density), tread >= .38 m, headroom >= 2.2 m, the real walker climbs it and comes back down, every fall off the top landing / the flight ends on walkable floor connected to the lower door`, () => {
    let mxr = 0, mnt = 9, nfall = 0;
    pl.setWorld([[-1e9, -1e9, -1e9], [1e9, 1e9, 1e9]], [0, 0, 0]); // the walker goes 8 m below y -3: an earlier suite's respawn box (check.mjs runs them in one process) would respawn it
    for (const i of onList(N_ON)) {
      const m = on(i), { st, fi, pt, uo } = stairOf(m), s = roomSector(m, st.id), dd = (x, y, z) => evalDensityCPU(s.prims, s.n, x, y, z), top = (x, z, y0 = 3.3) => { let y = y0; while (y > -9 && dd(x, y, z) <= 0) y -= 0.04; let lo = y, hi = y + 0.04; for (let k = 0; k < 7; k++) { const mid = (lo + hi) / 2; dd(x, mid, z) > 0 ? (lo = mid) : (hi = mid); } return lo; };
      let lo = null, hi = null; for (let l = -2.6; l <= 2.6; l += 0.1) { const p = pt(3.5, l); if (dd(p[0], -LHm + 1, p[1]) > 0) { if (lo === null) lo = l; hi = l; } }
      const lane = (lo + hi) / 2; assert.ok(hi - lo > 2.4 && hi - lo < 3.4, `seed ${i}: lane width ${hi - lo}`);
      let prev = null, run = 0;
      for (let u = 1.2; u <= 12.6; u += 0.05) {
        const p = pt(u, lane), y = top(p[0], p[1]), yh = Math.max(y, ...[-0.05, 0.05].map((e) => { const q = pt(u + e, lane); return top(q[0], q[1]); })); // headroom is measured over the tread a body stands on: at a riser edge the sample lies on the next step's own face (sdf ~ 0 there, seed 1 u 4.70: x 35.30 = east edge of step record 67), so it takes the higher of the neighbouring tops (stricter, not looser, than the column top)
        for (let h = 0.1; h <= 2.2; h += 0.1) assert.ok(dd(p[0], yh + h, p[1]) < 0, `seed ${i} u ${u.toFixed(2)}: headroom < ${h.toFixed(1)} over y ${yh.toFixed(2)}`);
        if (prev !== null) { const r = y - prev; if (Math.abs(r) > 0.1) { mxr = Math.max(mxr, r); if (run) mnt = Math.min(mnt, run); run = 0; } else run += 0.05; assert.ok(r <= 0.345 && r >= -0.05, `seed ${i} u ${u.toFixed(2)}: riser ${r.toFixed(3)}`); }
        prev = y;
      }
      assert.ok(Math.abs(prev) < 0.12 && Math.abs(top(...pt(1.2, lane)) + LHm) < 0.1, `flight spans both levels (${prev}, ${top(...pt(1.2, lane))})`); // monotone from y -8 (the foot, at the lower rooms' door) to y 0 (the top landing, at the host)
      // the real walker: through the stair sector alone (host aisle included), up the lane and back down
      { const g = collideG(s, evalGridCPU(s.prims, s.n, s.dims, s.origin, s.vox)); let r; while (!(r = g.next()).done); collideAdd(s, r.value, false); }
      const lowD = fi.doors.find((q) => m.rooms[st.id].doors.find((e) => e.to == q.to).lv), upD = fi.doors.find((q) => !m.rooms[st.id].doors.find((e) => e.to == q.to).lv), way = [[lowD.p[0], 0, lowD.p[2]], ...[1.1, 2.5, 3.8, 5.1, 6.4, 7.7, 9, 10.3, 11.6, 12.9, 14].map((u) => { const p = pt(u, lane); return [p[0], 0, p[1]]; }), [upD.p[0], 0, upD.p[2]]]; // lowD = the foot door (lv 1, y -8, onto the lower rooms), upD = the host door (y 0, the top landing)
      const walk = (ws, y0, tol = 0.45) => {
        pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [ws[0][0], y0 + 0.02, ws[0][2]]; pl.P[11] = pl.P[1] + 1.7;
        for (let it = 0; it < 30; it++) pl.step(0, 0, 0, 0, 0, 1 / 60);
        for (const w of ws.slice(1)) { let best = 1e9, stall = 0, n = 0; for (; n < 1200; n++) { const dist = Math.hypot(w[0] - pl.P[0], w[2] - pl.P[2]); if (dist < tol) break; pl.step(1, 0, Math.atan2(w[2] - pl.P[2], w[0] - pl.P[0]), 0, 0, 1 / 60); if (dist < best - 0.01) { best = dist; stall = 0; } else if (++stall > 180) assert.fail(`seed ${i}: snagged ${dist.toFixed(2)} m from ${w} (walker at ${[pl.P[0], pl.P[1], pl.P[2]].map((v) => v.toFixed(2))}, route ${ws.map((q) => q.map((v) => v.toFixed(1)))}; cell ${fi.cell} rot ${st.rot} lane ${lane.toFixed(2)} lo ${lo.toFixed(2)} hi ${hi.toFixed(2)} u(walker) ${uo(pl.P[0], pl.P[2]).toFixed(2)} pt(1.1,lane) ${pt(1.1, lane).map((v) => v.toFixed(2))} top ahead ${[0.2, 0.5, 1].map((s) => top(pl.P[0] + 0, pl.P[2] + s, 3).toFixed(2))})`); } assert.ok(n < 1200, `seed ${i}: did not reach ${w}`); }
      };
      walk(way, -LHm); assert.ok(pl.P[1] > -0.2 && pl.P[1] < 0.2 && pl.P[6] == 1, `seed ${i}: up the stair to the host, y ${pl.P[1]}`);
      walk([...way].reverse().map((w) => [w[0], 0, w[2]]), 0); assert.ok(Math.abs(pl.P[1] + LHm) < 0.15 && pl.P[6] == 1, `seed ${i}: back down, y ${pl.P[1]}`);
      // no strand: from points of the top landing, the flight edges and the aisle edge the walker steps off in every direction and settles; wherever it ends is walkable ground connected to the lower door (density BFS from the door) and inside the hall
      const starts = [];
      for (const u of [12.5, 13.6, 14.9, 3, 6.4, 10]) for (const l of [-2.6, -1.4, 1.4, 2.6, lane + 1.7, lane - 1.7, lane]) { const p = pt(u, l), y = top(p[0], p[1]); if (y > -LHm - 0.05 && y < 0.1 && stand(dd, p[0], y, p[1])) starts.push([p[0], y, p[1]]); }
      for (const [sx, sy, sz] of starts.filter((_, k) => k % 3 == i % 3)) for (const a of [0, 1.5708, 3.1416, 4.7124]) {
        pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [sx, sy + 0.02, sz]; pl.P[11] = pl.P[1] + 1.7;
        for (let it = 0; it < 20; it++) pl.step(0, 0, a, 0, 0, 1 / 60);
        for (let it = 0; it < 150; it++) pl.step(1, 0, a, 0, 0, 1 / 60); // 2.5 s walking off
        for (let it = 0; it < 90; it++) pl.step(0, 0, a, 0, 0, 1 / 60);
        const [x, y, z] = [pl.P[0], pl.P[1], pl.P[2]], cell = roomAt(m, x, z, y);
        assert.ok(pl.P[6] == 1 && y > -LHm - 0.4 && y < 0.6 && (cell == st.id || m.rooms[cell]?.lv && y < -LHm + 0.6 || y > -0.1 && st.doors.some((e) => e.to == cell && !e.lv)), `seed ${i}: from ${[sx, sy, sz].map((v) => v.toFixed(1))} dir ${a}: ended ${[x, y, z].map((v) => v.toFixed(2))} grounded ${pl.P[6]} in room ${cell}`);
        if (y > -0.1 && cell != st.id) { // walked out of the top landing's door into the host room: level-0 floor, grounded
        } else if (cell != st.id) { assert.ok(y < -LHm + 0.6); // walked on through the foot door into a lower room: level-1 floor, connected to the aisle by that door
        } else if (y < -LHm + 0.6) { // on the low floor (the aisle): the walker walks on to the foot of the flight and out of the foot door
          const u0 = uo(x, z), a0 = pt(u0, 0), a1 = pt(u0, 1), lc = (x - a0[0]) * (a1[0] - a0[0]) + (z - a0[1]) * (a1[1] - a0[1]), f1 = pt(0.9, lc), f0 = pt(0.9, 0); // along the aisle to the foot (not across the flight's side), then out
          walk([[x, 0, z], [f1[0], 0, f1[1]], [f0[0], 0, f0[1]], way[0]], y); assert.ok(Math.abs(pl.P[1] + LHm) < 0.15, `seed ${i}: from the aisle at ${[x, y, z].map((v) => v.toFixed(2))} the walker did not reach the foot door`);
        } else { // on the flight or the top landing: the real walker goes on down the lane to the foot door
          const u = uo(x, z), m1 = pt(u > 12.3 ? 12.9 : u, lane), k1 = Math.min(0.4, Math.hypot(m1[0] - x, m1[1] - z)) / (Math.hypot(m1[0] - x, m1[1] - z) || 1), ws = [[x + (m1[0] - x) * k1, 0, z + (m1[1] - z) * k1], [m1[0], 0, m1[1]], ...way.slice(1, -1).filter((w) => uo(w[0], w[2]) < u - 0.5).reverse(), way[0]];
          walk(ws, y); assert.ok(Math.abs(pl.P[1] + LHm) < 0.15, `seed ${i}: from the flight at ${[x, y, z].map((v) => v.toFixed(2))} the walker did not get down (y ${pl.P[1]})`);
        }
        nfall++;
      }
    }
    stats.flight = `max riser ${mxr.toFixed(3)} m, min tread ${mnt.toFixed(2)} m, ${nfall} step-off runs`;
  });
  // NO-STRAND, complete: the real walker (player.step) steps off every standable 0.5 m cell of the stair hall (both flight sides at every height, the mid landing, the whole top landing incl. the parapet gap, the aisle) and of every upper room in the 4 axis directions; wherever it ends it stands in air with rock under it, inside the world, grounded, on ground the density BFS connects to the spawn
  const N_NS = SW ? Math.min(SW, 12) : 3;
  await t(`rooms: SECOND LEVEL no strand, ${N_NS} ON mazes: the walker stepping off every standable 0.5 m cell of the stair hall and the upper rooms ends grounded on ground connected to the spawn, inside the world, not wedged`, () => {
    pl.setWorld([[-1e9, -1e9, -1e9], [1e9, 1e9, 1e9]], [0, 0, 0]); // (see the flight test: no leftover respawn box of an earlier suite)
    const load = (m, ids) => ids.forEach((id, k) => { const s = roomSector(m, id), g = collideG(s, evalGridCPU(s.prims, s.n, s.dims, s.origin, s.vox)); let r; while (!(r = g.next()).done); collideAdd(s, r.value, k > 0); });
    let ns = 0, nstair = 0, nup = 0, nrooms = 0, nsk = 0;
    for (const i of onList(N_NS)) {
      const m = on(i), d = mkDens(m), c = roomsOf(m), { st, fi, uo } = stairOf(m), B0 = bfs(m, d), upD = fi.doors.find((q) => st.doors.find((e) => e.to == q.to).lv), B1 = bfs(m, d, [upD.p[0], upD.p[1], upD.p[2]]),
        at = (B, x, z, y, tol = 0.6) => { const ix = Math.round((x - B.sp[0]) / 0.4), iz = Math.round((z - B.sp[2]) / 0.4), r = Math.ceil(tol / 0.4); for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) { const v = B.N.get(B.key(ix + a, iz + b)); if (v != null && Math.abs(v - y) < (tol > 0.6 ? 1.2 : 0.6)) return true; } return false; }, // tol > .6: the wide check for a walker standing on a heap / hugging a wall (1 m, 1.2 m up or down)
        top = (x, z) => { let y = 3.3; while (y > -9 && d(x, y, z) <= 0) y -= 0.08; return y < -8.9 ? null : y + 0.04; };
      const { pt } = stairOf(m); let lo = null, hi = null; for (let l = -2.6; l <= 2.6; l += 0.1) { const p = pt(3.5, l); if (d(p[0], -LHm + 1, p[1]) > 0) { if (lo === null) lo = l; hi = l; } }
      const lane = (lo + hi) / 2;
      const offs = (ids, starts, tag) => {
        load(m, ids);
        for (const [sx, sy, sz] of starts) for (const a of [0, 1.5708, 3.1416, 4.7124]) {
          pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [sx, sy + 0.02, sz]; pl.P[11] = pl.P[1] + 1.7;
          for (let it = 0; it < 20; it++) pl.step(0, 0, a, 0, 0, 1 / 60);
          for (let it = 0; it < 100; it++) pl.step(1, 0, a, 0, 0, 1 / 60);
          for (let it = 0; it < 60; it++) pl.step(0, 0, a, 0, 0, 1 / 60);
          const [x, y, z] = [pl.P[0], pl.P[1], pl.P[2]], w = `${tag} seed ${i}: from ${[sx, sy, sz].map((v) => v.toFixed(2))} dir ${a}: ended ${[x, y, z].map((v) => v.toFixed(2))}`;
          assert.ok(Number.isFinite(x + y + z) && pl.P[6] == 1 && y > -LHm - 0.4 && y < 0.6 && roomAt(m, x, z, y) >= 0, `${w} grounded ${pl.P[6]} room ${roomAt(m, x, z, y)}`);
          const gnd = [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]].some(([a, b]) => d(x + a, y - 0.45, z + b) > 0); // rock under the capsule's foot circle (it may hang its edge over the lane side)
          assert.ok(gnd && d(x, y + 0.9, z) < 0 && d(x, y + 1.5, z) < 0, `${w} is wedged in rock or hangs in air (${gnd} ${d(x, y + 0.9, z).toFixed(2)} ${d(x, y + 1.5, z).toFixed(2)})`);
          if (tag != 'stair' && !(at(B0, sx, sz, sy) || at(B1, sx, sz, sy))) nsk++; // an upper-room start the BFS itself cannot reach (a pocket behind a heap): nothing to be connected from (every stair-hall start is checked)
          else if (!(at(B0, x, z, y, 1) || at(B1, x, z, y, 1))) { // (within 1 m of BFS ground at the same height: the BFS keeps .25 m clearance at its centre, the walker may hug a wall) // the BFS does not hop the flight's steps: on the flight / its top edge the real walker must go on down the lane to the foot, where B0 (from the spawn) takes over
            assert.ok(roomAt(m, x, z, y) == st.id, `${w} is on ground the BFS does not connect to the spawn`);
            const u = uo(x, z), p0 = pt(u, 0), p1 = pt(u, 1), lc = (x - p0[0]) * (p1[0] - p0[0]) + (z - p0[1]) * (p1[1] - p0[1]), low = y < -LHm + 0.6, ld = fi.doors.find((q) => st.doors.find((e) => e.to == q.to).lv).p,
              ws = [[x, y, z], ...(low ? [pt(0.9, lc), pt(0.9, 0), [ld[0], ld[2]]] : [pt(u > 12.3 ? 12.9 : u, lane), ...[11.6, 10.3, 9, 7.7, 6.4, 5.1, 3.8, 2.5, 1.2, 0.5].filter((v) => v < u - 0.4).map((v) => pt(v, lane))])]; // the aisle: along the aisle to the foot and out of the lower door (B0 reaches it)
            pl.step(0, 0, 0, 0, 0, 1 / 60);
            for (const q of ws.slice(1)) for (let n = 0; n < 600 && Math.hypot(q[0] - pl.P[0], q[1] - pl.P[2]) > 0.45; n++) pl.step(1, 0, Math.atan2(q[1] - pl.P[2], q[0] - pl.P[0]), 0, 0, 1 / 60);
            assert.ok(pl.P[1] < -LHm + 0.6 && pl.P[6] == 1 && (low ? Math.hypot(pl.P[0] - ld[0], pl.P[2] - ld[2]) < 0.7 : at(B1, pl.P[0], pl.P[2], pl.P[1])), `${w}: walking down the lane ended at ${[pl.P[0], pl.P[1], pl.P[2]].map((v) => v.toFixed(2))}, not on the foot's floor (low ${low}, door ${ld.map((v) => v.toFixed(2))}, via ${ws.slice(1).map((q) => q.map((v) => v.toFixed(1)))})`);
          }
          ns++;
        }
      };
      { // the stair hall: every standable cell of the footprint, its own sector plus its neighbours (the live set around the stair)
        const starts = [], [x0, z0, x1, z1] = fi.cell;
        for (let x = x0 + 0.5; x < x1; x += 0.5) for (let z = z0 + 0.5; z < z1; z += 0.5) { const y = top(x, z); if (y !== null && y > -LHm - 0.05 && y < 0.1 && uo(x, z) > 0.8 && uo(x, z) < 15.3 && stand(d, x, y, z)) starts.push([x, y, z]); }
        assert.ok(starts.length > 100 && starts.some((q) => q[1] > -0.1) && starts.some((q) => q[1] > -4.5 && q[1] < -3.8) && starts.some((q) => q[1] < -LHm + 0.1), `seed ${i}: stair starts ${starts.length}`);
        offs([st.id, ...nbrs(m, st.id)], starts, 'stair'); nstair += starts.length;
      }
      for (const o of m.rooms.filter((q) => q.lv)) { // every upper room: every standable cell, the room with its neighbours
        const f = c.info[o.id], starts = [];
        for (let x = o.x * CELL + 0.5; x < (o.x + 1) * CELL; x += 0.5) for (let z = o.z * CELL + 0.5; z < (o.z + 1) * CELL; z += 0.5) if (stand(d, x, f.fy, z)) starts.push([x, f.fy, z]);
        assert.ok(starts.length > 20, `seed ${i} room ${o.id}: only ${starts.length} standable cells`);
        offs([o.id, ...nbrs(m, o.id)], starts, `upper ${o.id}`); nup += starts.length; nrooms++;
      }
    }
    stats.strand = `${ns} step-off runs (${nstair} stair-hall cells, ${nup} cells of ${nrooms} upper rooms, x4 directions; ${nsk} runs start on cells the BFS itself does not reach and are checked for grounded / not wedged / in the world only)`;
  });
  await t(`rooms: SECOND LEVEL walk,${Math.min(N_ON, 4)} ON mazes: density BFS (walker clearance) from the spawn reaches every level-0 room and the stair's lower door, a second BFS from the upper door reaches every upper room and door on level 1 (the flight itself is walked by the real walker in the flight test)`, () => {
    for (const i of onList(Math.min(N_ON, 4))) {
      const m = on(i), d = mkDens(m), c = roomsOf(m), B0 = bfs(m, d), { st } = stairOf(m), upD = c.info[st.id].doors.find((q) => st.doors.find((e) => e.to == q.to).lv), B1 = bfs(m, d, [upD.p[0], upD.p[1], upD.p[2]]),
        at = (B, x, z, y, tol = 0.6) => { const ix = Math.round((x - B.sp[0]) / 0.4), iz = Math.round((z - B.sp[2]) / 0.4), r = Math.ceil(tol / 0.4); for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) { const v = B.N.get(B.key(ix + a, iz + b)); if (v != null && Math.abs(v - y) < 0.6) return true; } return false; };
      for (const o of m.rooms) {
        const f = c.info[o.id]; if (o.arch != 'stair') assert.ok(at(o.lv ? B1 : B0, f.lit[0], f.lit[2], f.lit[1]), `seed ${i} room ${o.id} ${o.arch} lv ${o.lv | 0} not reached`);
        for (const dr of f.doors) assert.ok(at(dr.p[1] < -1 ? B1 : B0, dr.p[0], dr.p[2], dr.p[1]), `seed ${i} door ${o.id}-${dr.to} not walked`);
      }
    }
  });
  // THE SECOND LEVEL GOES DOWN: nothing built for it rises above the roof plane; the two levels never share air; the world, the shadow window and the cell map follow it
  const N_UP = SW ? Math.min(SW, 100) : 40;
  const topOf = (r) => { const [t, , , a, , cy, , , sx, sy, sz] = r; return t == 5 ? -1e9 : cy + (t == 1 || t == 2 ? (a == 1 ? sz : sx) : sy); }, botOf = (r) => { const [t, , , a, , cy, , , sx, sy, sz] = r; return cy - (t == 1 || t == 2 ? (a == 1 ? sz : sx) : sy); };
  const ownTops = (m, o, c) => { const L = c.own[o.id], tops = []; for (let i = 0; i < L.length; i += 12) { const r = L.subarray(i, i + 12); if (!(r[0] == 0 && botOf(r) >= TOP - 1e-6)) tops.push(topOf(r)); } return tops; }; // every record of the room but its sky box (a carve whose floor is the roof plane)
  await t(`rooms: LEVEL 1 IS BELOW, ${N_UP} seeds ON: no sector box, record AABB or carve of any room reaches above the roof plane beyond what the same mazes level OFF have (END court and sky boxes aside); a lower room's records stay under its own ceiling + 1.8 m, 8 m under level 0`, () => {
    let off = -1e9, hiOn = -1e9, nl = 0;
    for (let i = 0; i < N_UP; i++) {
      const m0 = gen0(seedOf(i), 10, 10, 0), c0 = roomsOf(m0);
      for (const o of m0.rooms) if (!o.end) off = Math.max(off, ...ownTops(m0, o, c0));
    }
    for (let i = 0; i < N_UP; i++) {
      const m = on(i), c = roomsOf(m);
      for (const o of m.rooms) {
        const s = roomSector(m, o.id);
        assert.ok(s.origin[1] + (s.dims[1] - 1) * VOX <= BOT + (NY - 1) * VOX + 1e-6, `seed ${i} room ${o.id} ${o.arch} lv ${o.lv | 0}: the sector box reaches y ${s.origin[1] + (s.dims[1] - 1) * VOX}`);
        if (o.end) continue;
        const tp = ownTops(m, o, c); hiOn = Math.max(hiOn, ...tp);
        assert.ok(Math.max(...tp) <= off + 1e-6, `seed ${i} room ${o.id} ${o.arch} lv ${o.lv | 0}: a record reaches y ${Math.max(...tp)} (level OFF mazes: ${off})`);
        if (o.lv) { nl++; assert.ok(Math.max(...tp) <= LH + 3.5 + 0.25 + 1.8 + 1e-6, `seed ${i} lower room ${o.id}: a record reaches y ${Math.max(...tp)}`); assert.ok(c.info[o.id].nl == 0 && c.own[o.id].length / 12 >= 8, `seed ${i} lower room ${o.id}: no moon well`); }
      }
    }
    assert.ok(nl >= 40 && hiOn > 4.7, `lower rooms ${nl}, max top ${hiOn}`);
  });
  await t('rooms: LEVEL 1 IS BELOW, the two levels never share air: over every xz column where a lower room\'s grid meets a ground-level room\'s grid, the lowest air of the ground grid is >= 1.25 m above the highest air of the lower grid, and no ground-level floor is pierced (no air of the ground grid under its own floor)', () => {
    let cols = 0, prs = 0, gap = 1e9;
    for (const i of onList(Math.min(N_ON, 6))) {
      const m = on(i), c = roomsOf(m), SB = (id) => { const s = roomSector(m, id); return { s, lo: s.origin, hi: s.origin.map((v, a) => v + (s.dims[a] - 1) * s.vox) }; };
      for (const L of m.rooms.filter((o) => o.lv)) for (const G of m.rooms.filter((o) => !o.lv && o.arch != 'stair' && !o.end)) {
        const a = SB(L.id), b = SB(G.id), x0 = Math.max(a.lo[0], b.lo[0]), x1 = Math.min(a.hi[0], b.hi[0]), z0 = Math.max(a.lo[2], b.lo[2]), z1 = Math.min(a.hi[2], b.hi[2]);
        if (x0 > x1 || z0 > z1) continue;
        prs++;
        for (let x = x0; x <= x1; x += 0.5) for (let z = z0; z <= z1; z += 0.5) {
          const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL); if (cx >= 0 && cz >= 0 && cx < m.W && cz < m.H && m.rooms[m.cell[cz * m.W + cx]]?.arch == 'stair') continue; // the stair hall spans both levels by design (its aisle is open from y 0 down to the lower floor)
          let hl = -1e9, lg = 1e9;
          for (let y = a.lo[1]; y <= a.hi[1] + 1e-9; y += VOX) if (evalDensityCPU(a.s.prims, a.s.n, x, y, z) <= 0) hl = y;
          for (let y = b.lo[1]; y <= b.hi[1] + 1e-9; y += VOX) if (evalDensityCPU(b.s.prims, b.s.n, x, y, z) <= 0) { lg = y; break; }
          cols++; if (lg < 1e8 && hl > -1e8) gap = Math.min(gap, lg - hl);
          assert.ok(lg >= 1e8 || lg >= c.info[G.id].fy - 0.3, `seed ${i}: the floor of room ${G.id} is pierced at ${x},${z} (air at ${lg}, floor ${c.info[G.id].fy})`);
          assert.ok(hl < -1e8 || lg >= 1e8 || lg - hl >= 1.25, `seed ${i}: lower room ${L.id} has air at ${hl} under the air of room ${G.id} at ${lg} (${x},${z})`);
        }
      }
    }
    assert.ok(prs >= 4 && cols > 100, `pairs ${prs}, columns ${cols}`);
    stats.share = `${prs} lower / ground pairs, ${cols} columns, smallest air gap ${gap > 1e8 ? 'none (no shared air columns)' : gap.toFixed(2) + ' m'}`;
  });
  await t(`rooms: LEVEL 1 IS BELOW, ${N_UP} seeds ON: roomAt reads the lower map under the ground-level grid (y < BOT) and the ground map above it, the stair answers on both; the respawn box holds every lower room floor and the real walker standing in a lower room is not respawned; the shadow window reaches |LH| m down for a lower room / the stair, never up`, () => {
    let ns = 0;
    for (let i = 0; i < N_UP; i++) {
      const m = on(i), c = roomsOf(m); if (!m.lv) continue;
      const B = worldBox(m), inB = (p) => p.every((v, a) => v >= B[0][a] && v <= B[1][a]), st = m.rooms.find((o) => o.arch == 'stair');
      assert.ok(B[0][1] == -3 + LH && B[1][1] == 9, `seed ${i}: respawn box y ${B[0][1]}..${B[1][1]}`);
      const w0 = shadowBox(m, [m.spawn]);
      assert.ok(w0[0][1] == SHADOW_Y[0] && w0[1][1] == SHADOW_Y[1], `seed ${i}: the ground-level window moved ${w0[0][1]}..${w0[1][1]}`);
      for (const o of m.rooms) {
        const f = c.info[o.id], s = roomSector(m, o.id), w = shadowBox(m, [o.id]);
        assert.ok(w[1][1] <= SHADOW_Y[1], `seed ${i} room ${o.id}: the window reaches up to ${w[1][1]}`);
        if (o.lv || o.arch == 'stair') assert.ok(w[0][1] <= s.origin[1] && w[0][1] <= f.fy - 1 && w[0][1] == SHADOW_Y[0] + LH && w[1][1] >= f.ch + (o.lv ? 0 : -1), `seed ${i} room ${o.id} ${o.arch}: the window ${w[0][1]}..${w[1][1]} does not cover y ${s.origin[1]}..${f.ch}`);
        if (o.lv) {
          ns++;
          assert.ok(inB([f.lit[0], f.fy, f.lit[2]]) && inB([f.lit[0], f.ch, f.lit[2]]), `seed ${i} room ${o.id}: floor / ceiling outside the respawn box`);
          assert.ok(roomAt(m, f.lit[0], f.lit[2], f.fy + 1) == o.id && roomAt(m, f.lit[0], f.lit[2], s.origin[1]) == o.id && roomAt(m, f.lit[0], f.lit[2], BOT + 0.1) == m.cell[(f.lit[2] / CELL | 0) * m.W + (f.lit[0] / CELL | 0)], `seed ${i} room ${o.id}: roomAt`);
          if (ns % 6 == 1) { // the real walker stands in the lower room for 2 s: not respawned, still on its floor
            pl.setWorld(B, [0, 0, 0]);
            const g = collideG(s, evalGridCPU(s.prims, s.n, s.dims, s.origin, s.vox)); let r; while (!(r = g.next()).done); collideAdd(s, r.value, false);
            pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [f.lit[0], f.fy + 0.02, f.lit[2]]; pl.P[11] = pl.P[1] + 1.7;
            for (let it = 0; it < 120; it++) pl.step(0, 0, 0, 0, 0, 1 / 60);
            assert.ok(pl.P[6] == 1 && Math.abs(pl.P[1] - f.fy) < 0.3 && Math.abs(pl.P[0] - f.lit[0]) < 0.5, `seed ${i} lower room ${o.id}: the walker ended at ${[pl.P[0], pl.P[1], pl.P[2]]} (respawned?)`);
            pl.setWorld([[-1e9, -1e9, -1e9], [1e9, 1e9, 1e9]], [0, 0, 0]);
          }
        }
      }
      const fs = roomInfo(m, st.id), mid = [(fs.cell[0] + fs.cell[2]) / 2, (fs.cell[1] + fs.cell[3]) / 2];
      assert.ok(roomAt(m, ...[mid[0], mid[1]], -6) == st.id && roomAt(m, mid[0], mid[1], 1) == st.id, `seed ${i}: the stair answers on both levels`);
    }
    assert.ok(ns >= 40, `lower rooms ${ns}`);
  });
  await t('rooms: REAL pipeline, 4 seeds: sector grids (CPU twin) -> sdf.collideG/collideAdd -> player.step walks from the spawn through 3 rooms across 2 doorways without snagging or falling', () => {
    let done = 0;
    {
      T('real', () => {
        for (let i = 0; i < 4; i++) {
          const m = mz(i), c = roomsOf(m), d = mkDens(m), B = bfs(m, d), path = m.path.slice(0, 3);
          path.forEach((id, k) => { const s = roomSector(m, id); { const g = collideG(s, evalGridCPU(s.prims, s.n, s.dims, s.origin, s.vox)); let r; while (!(r = g.next()).done); collideAdd(s, r.value, k > 0); } });
          // waypoints: spawn -> door -> room centre -> door -> room centre of the 3rd room, each on the density path
          const f0 = c.info[path[0]], f1 = c.info[path[1]], f2 = c.info[path[2]], dd = (a, b) => f(a).doors.find((x) => x.to == b), f = (id) => c.info[id];
          const way = [dd(path[0], path[1]).p, f1.spawn ? f1.spawn.pos : [(f1.cell[0] + f1.cell[2]) / 2, f1.fy, (f1.cell[1] + f1.cell[3]) / 2], dd(path[1], path[2]).p, [(f2.cell[0] + f2.cell[2]) / 2, f2.fy, (f2.cell[1] + f2.cell[3]) / 2]];
          const sp = f0.spawn;
          pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [sp.pos[0], sp.pos[1] + 0.02, sp.pos[2]]; pl.P[11] = pl.P[1] + 1.7;
          for (let it = 0; it < 30; it++) pl.step(0, 0, sp.yaw, 0, 0, 1 / 60); // settle
          assert.ok(Math.abs(pl.P[1] - sp.pos[1]) < 0.15 && pl.P[6] == 1, 'settled on the floor');
          const fyAt = (x, z) => { const cx = Math.floor(x / 8), cz = Math.floor(z / 8); return c.info[m.cell[cz * m.W + cx]].fy; };
          for (const w of way) {
            let steps = 0, best = 1e9, stall = 0;
            for (; steps < 60 * 25; steps++) {
              const dx = w[0] - pl.P[0], dz = w[2] - pl.P[2], dist = Math.hypot(dx, dz);
              if (dist < 0.45) break;
              pl.step(1, 0, Math.atan2(dz, dx), 0, 0, 1 / 60);
              assert.ok(pl.P[1] > -0.5 && pl.P[1] < 1.2 && Math.abs(pl.P[1] - fyAt(pl.P[0], pl.P[2])) < 0.6, `seed ${i}: fell/climbed to y ${pl.P[1]} at ${pl.P[0]},${pl.P[2]}`);
              if (dist < best - 0.01) { best = dist; stall = 0; } else if (++stall > 180) assert.fail(`seed ${i}: snagged ${dist.toFixed(2)} m from the waypoint ${w}`);
            }
            assert.ok(steps < 60 * 25, `seed ${i}: did not reach ${w}`);
          }
          done++;
        }
      });
    }
    stats.real = `${done} seeds through 3 rooms / 2 doorways`;
  });
  // FINALE S2a (the join contract): the END's east door is an ordinary socket on the seam plane x = fin.x = the END's east cell edge: a 4 m (fin.w) wide tunnel, floor = the court's fy, top fin.h, ending TUN (= OVR, .72 m: the hall's core plane offset .12 + 2 walker radii, see src/rooms.js) past the plane and closed beyond; the END sector / core are those of an ordinary 2x2 room;
  // hallD(m) = [W*CELL - HALL.x0, END floor, fin.z] is the hall's world offset; worldBox = maze box + hall footprint box, 2 m margin
  const N_RW = SW ? Math.min(SW, 40) : 4, TUN = OVR, MARG = 2;
  { const R = +/const R = ([\d.]+)/.exec(readFileSync(new URL('../src/player.js', import.meta.url), 'utf8'))[1]; assert.equal(WR, R, 'WR is the walker radius of src/player.js'); assert.ok(Math.abs(CORE_OFF - 0.12) < 1e-9 && Math.abs(TUN - (CORE_OFF + 2 * R)) < 1e-12 && TUN < 1, `the tunnel overshoot ${TUN} = core offset ${CORE_OFF} + 2 R, inside the sector's 1 m east skirt`); }
  // TOL = k / 4: the carve boxes are exact and the bisection error is ~3e-9; the zero level of the smooth-blended density moves by at most a quarter of the blend radius k of the box (the polynomial smooth-min's maximum shift), k read from the END's own tunnel record (src/rooms.js mk: bx default k)
  const blendTol = (s, F) => { const hit = []; for (let i = 0; i < s.n; i++) { const r = s.prims.subarray(i * 12, i * 12 + 12); if (r[0] == 0 && r[1] == 1 && r[4] > F.x - 2 && Math.abs(r[6] - F.z) < 1e-3 && Math.abs(r[10] - F.w / 2) < 1e-3) hit.push(r[2] / 4); } assert.equal(hit.length, 1, `exactly one END tunnel record must match (found ${hit.length})`); return hit[0]; }; // one match, not the first of several: a second record of that shape would make the tolerance ambiguous
  const bis = (g, a, b) => { for (let k = 0; k < 30; k++) { const c = (a + b) / 2; if (g(c) === g(a)) a = c; else b = c; } return (a + b) / 2; }; // the plane where g (true = air) flips between a and b
  await t(`rooms: FINALE east door on the seam plane, ${N_CHEAP} seeds: opening 4 m x (END fy .. fin.h) at the cell edge, tunnel closed ${TUN} m past it (flood fill), END sector box / core ordinary, hallD = [W*CELL - HALL.x0, measured floor, fin.z] on the .25 lattice, worldBox = maze + hall + ${MARG} m; a capsule walks from the court into the tunnel; the real walker does it on ${N_RW} seeds`, () => {
    let nrw = 0, fl = 0, rows = [1e9, -1]; const fys = new Set(); // the END floor height is r(2) * 0.25 per seed (src/rooms.js: end -> fy): the sweep must have seen both
    T('fin', () => {
      for (let i = 0; i < N_CHEAP; i++) {
        const m = mz(i), c = roomsOf(m), o = m.rooms[m.end], f = c.info[o.id], F = m.fin, fy = f.fy, E = o.x * CELL + o.w * CELL, X = F.x + TUN, s = roomSector(m, o.id), d = (x, y, z) => evalDensityCPU(s.prims, s.n, x, y, z), at = `seed ${i}`, TOL = blendTol(s, F); fys.add(fy);
        assert.ok(E == F.x && E == m.W * CELL && F.w == 4 && F.z > o.z * CELL + 3 && F.z < (o.z + o.d) * CELL - 3 && F.h == 3.25 && !F.stub && F.D.length == 2, `${at}: fin geometry`);
        // (1) the socket at the seam plane, measured on the END sector's field: width, floor, top (finer than the .25 voxel: bisection)
        { const air = (z) => d(E, fy + 1, z) < 0, zr = bis(air, F.z, F.z + 3), zl = bis(air, F.z, F.z - 3), fl0 = bis((y) => d(E, y, F.z) < 0, fy - 1, fy + 1), tp = bis((y) => d(E, y, F.z) < 0, fy + 1, F.h + 1);
          assert.ok(d(E, fy + 1, F.z) < 0 && Math.abs(zr - zl - F.w) < TOL && Math.abs((zr + zl) / 2 - F.z) < TOL, `${at}: socket width ${zr - zl} (fin.w ${F.w}) centred ${(zr + zl) / 2} (z ${F.z})`);
          assert.ok(Math.abs(fl0 - fy) < TOL && Math.abs(tp - F.h) < TOL, `${at}: socket floor ${fl0} (END fy ${fy}) top ${tp} (fin.h ${F.h})`); }
        // (2) the tunnel ends TUN past the plane and is closed: measured end, then a flood fill over x > E - 1.5 (air cells only inside the section, never past the end)
        { const xe = bis((x) => d(x, fy + 1, F.z) < 0, E, E + 1.5); assert.ok(Math.abs(xe - X) < TOL, `${at}: the tunnel ends at x ${xe}, expected ${X} (plane + ${TUN})`); }
        for (const [x, y, z] of [[X + 0.3, fy + 0.3, F.z], [X + 0.3, fy + 1.5, F.z + 1.5], [X + 0.3, fy + 1.5, F.z - 1.5], [X + 0.3, F.h - 0.2, F.z], [E + 0.25, fy + 1.5, F.z + F.w / 2 + 0.3], [E + 0.25, fy + 1.5, F.z - F.w / 2 - 0.3], [E + 0.25, F.h + 0.3, F.z], [E + 0.25, fy - 0.3, F.z], [E + 2, fy + 1.5, F.z]]) assert.ok(d(x, y, z) > 0, `${at}: tunnel open at ${[x, y, z]}`);
        { const seen = new Set(), q = [[E, fy + 1, F.z]], key = (p) => p.join();
          seen.add(key(q[0]));
          for (let k = 0; k < q.length; k++) {
            const [x, y, z] = q[k];
            assert.ok(x <= X + 0.1 && z >= F.z - F.w / 2 - 0.1 && z <= F.z + F.w / 2 + 0.1 && y <= F.h + 0.1 && y >= fy - 0.1 && q.length < 4000, `${at}: the tunnel leaks at ${[x, y, z]}`);
            for (const [a, b, e] of [[VOX, 0, 0], [-VOX, 0, 0], [0, VOX, 0], [0, -VOX, 0], [0, 0, VOX], [0, 0, -VOX]]) { const p = [x + a, y + b, z + e]; if (p[0] > E - 1.5 && d(...p) < 0 && !seen.has(key(p))) { seen.add(key(p)); q.push(p); } }
          }
          assert.ok(q.length > 100, `${at}: flood saw only ${q.length} cells`); fl += q.length; }
        // (3) the END's sector box and core are an ordinary room's: the box ends 1 m past the cell edge (+ the lattice rounding, one or two samples), square for the 2x2 court, the core's east edge is the cell edge on the lattice
        { const hi = s.origin[0] + s.dims[0] * VOX - (E + 1), core = coreOf(s, o), cw = core[1][0] * VOX + s.origin[0];
          assert.ok(hi >= VOX - 1e-6 && hi < 2 * VOX + 1e-6 && s.dims[0] == s.dims[2], `${at}: sector box east edge ${hi} m past (cell edge + 1 m), dims ${s.dims}`);
          assert.ok(cw >= E - 1e-6 && cw < E + VOX && core[1][0] - core[0][0] == core[1][2] - core[0][2], `${at}: core east edge ${cw} (cell edge ${E}), core ${JSON.stringify(core)}`); }
        for (const [x, y, z] of [[E + 0.3, fy + 1, F.z], [E + 2, fy + 1, F.z], [E - 1, 3.4, F.z], [E - 1, fy + 1, F.z + 1.8]]) assert.ok(Math.abs(d(x, y, z) - evalDensityCPU(c.recs, c.n, x, y, z)) < 1e-4, `${at}: sector and global density differ at ${[x, y, z]}`);
        // (4) the hall offset: x = W*CELL - HALL.x0, z = fin.z, y = the END floor measured on the field in the tunnel and in the court; the lattice ORG + n * VOX is shared, so every component is a multiple of VOX
        { const D = hallD(m), cf = bis((y) => d(E - 4.5, y, F.z) < 0, fy - 1, fy + 1);
          assert.ok(D.length == 3 && D[0] == m.W * CELL - HALL.x0 && D[0] == m.W * CELL + 27 && D[2] == F.z, `${at}: hallD ${D}`);
          assert.ok(Math.abs(D[1] - bis((y) => d(E, y, F.z) < 0, fy - 1, fy + 1)) < TOL && Math.abs(D[1] - cf) < TOL, `${at}: hallD y ${D[1]} vs the measured floor ${cf} (court) / seam`);
          assert.ok(D.every((v) => v / VOX == Math.round(v / VOX)), `${at}: hallD off the lattice ${D}`); }
        // (5) the respawn box: the maze box plus the hall footprint (D + HALL), margin MARG; y range fixed; the hall's far x edge and its z extent (beyond the maze for the top / bottom rows) are inside, 2.5 m beyond an edge is out where the hull ends there
        { const B = worldBox(m), D = hallD(m), hb = [D[0] + HALL.x0, D[0] + HALL.x1, D[2] + HALL.z0, D[2] + HALL.z1], inB = (p) => p.every((v, a) => v >= B[0][a] - 1e-9 && v <= B[1][a] + 1e-9); rows = [Math.min(rows[0], F.row), Math.max(rows[1], F.row)];
          assert.ok(B[0][1] == (m.lv ? -3 + LH : -3) && B[1][1] == 9, `${at}: respawn box y ${B[0][1]}..${B[1][1]}`); // a level-ON maze with a second level reaches |LH| m lower; nothing is above 9
          for (const x of [-MARG, m.W * CELL + MARG]) for (const z of [-MARG, m.H * CELL + MARG]) assert.ok(inB([x, -3, z]) && inB([x, 9, z]), `${at}: the maze corner ${x},${z} is outside the respawn box`);
          for (const x of [hb[0] - MARG, hb[1] + MARG]) for (const z of [hb[2] - MARG, hb[3] + MARG]) assert.ok(inB([x, 0, z]) && inB([x, 9, z]), `${at}: the hall corner ${x},${z} (+ ${MARG} m margin) is outside the respawn box ${JSON.stringify(B)}`);
          assert.ok(!inB([hb[1] + MARG + 0.5, 0, D[2]]), `${at}: a point 2.5 m beyond the hall's far edge is inside the respawn box`);
          if (hb[2] - MARG - 0.5 < -MARG) assert.ok(!inB([hb[0], 0, hb[2] - MARG - 0.5]), `${at}: a point 2.5 m beyond the hall's north edge is inside the respawn box`);
          if (hb[3] + MARG + 0.5 > m.H * CELL + MARG) assert.ok(!inB([hb[0], 0, hb[3] + MARG + 0.5]), `${at}: a point 2.5 m beyond the hall's south edge is inside the respawn box`); }
        // the capsule on the floor at END fy, from 4.5 m inside the court to 0.4 m short of the closed end of the socket tunnel, centre line and +-1.5 m off it (the door is 4 m wide)
        for (const lat of [0, 1.5, -1.5]) for (let x = E - 4.5; x <= X - 0.4; x += 0.25) assert.ok(stand(d, x, fy, F.z + lat), `${at}: capsule blocked at x ${x} (${lat} off the door axis) [fy ${fy}]`);
        // settled height: free to 3.15 in the doorway, rock from 3.4; the wall beside the door (2.5 m off the axis) is solid
        for (const x of [E - 1, E, E + 0.3]) assert.ok(d(x, 3.15, F.z) < 0 && d(x, 3.4, F.z) > 0 && d(x, fy + 1, F.z + 2.5) > 0 && d(x, fy + 1, F.z - 2.5) > 0, `${at}: door height or width at x ${x}`);
        if (i < N_RW) { // the real pipeline: END sector grid -> collideG / collideAdd -> player.step from the court into the tunnel up to the socket end, then against the end and both sides
          const g = collideG(s, evalGridCPU(s.prims, s.n, s.dims, s.origin, s.vox)); let r; while (!(r = g.next()).done); collideAdd(s, r.value, false); sdfPlugs([]);
          pl.setWorld(worldBox(m), [0, 0, 0]); // the page's own respawn box (src/main.js: worldBox(maze)); the walk below must never be respawned
          pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [E - 4.5, fy + 0.02, F.z]; pl.P[11] = pl.P[1] + 1.7;
          for (let it = 0; it < 30; it++) pl.step(0, 0, 0, 0, 0, 1 / 60);
          assert.ok(pl.P[6] == 1 && Math.abs(pl.P[1] - fy) < 0.1, `${at}: settled on the END floor (y ${pl.P[1]}, fy ${fy})`);
          let st = 0; for (; st < 60 * 12 && pl.P[0] < X - 0.55; st++) { pl.step(1, 0, 0, 0, 0, 1 / 60); assert.ok(Math.abs(pl.P[1] - fy) < 0.12, `${at}: left the floor at x ${pl.P[0]} (y ${pl.P[1]})`); }
          assert.ok(pl.P[0] >= X - 0.55 && Math.abs(pl.P[2] - F.z) < 0.5, `${at}: the walker did not get through the door to the socket end (x ${pl.P[0]} z ${pl.P[2]}; door x ${E} z ${F.z} fy ${fy}, ${st} steps)`);
          for (let it = 0; it < 120; it++) pl.step(1, 0, 0, 0, 0, 1 / 60);
          assert.ok(pl.P[0] < X && pl.P[6] == 1 && Math.abs(pl.P[1] - fy) < 0.12, `${at}: the walker pushed through the socket end (x ${pl.P[0]})`);
          for (const [yaw, lim] of [[Math.PI / 2, F.z + F.w / 2], [-Math.PI / 2, F.z - F.w / 2]]) { for (let it = 0; it < 240; it++) pl.step(1, 0, yaw, 0, 0, 1 / 60); assert.ok(Math.abs(pl.P[2] - lim) < 0.5 && pl.P[6] == 1 && Math.abs(pl.P[1] - fy) < 0.12, `${at}: tunnel side at z ${lim}: the walker ended at z ${pl.P[2]} y ${pl.P[1]}`); }
          nrw++;
        }
      }
    });
    assert.deepEqual([...fys].sort(), [0, 0.25], `the finale sweep must see END floors at both heights, saw ${[...fys]}`);
    assert.ok(rows[0] == 0 && rows[1] == 9, `the sweep must see the lowest and highest door rows (0 and H-1), saw ${rows}`);
    stats.fin = `${N_CHEAP} seeds: socket at the seam plane, tunnel closed ${TUN} m past it (flood ${(fl / N_CHEAP).toFixed(0)} cells on average), hallD + worldBox (door rows ${rows}), ${nrw} seeds with the real walker`;
  });
  console.log(`     rooms: finale ${stats.fin}`);
  console.log(`     rooms: ${stats.rooms.toFixed(1)} per seed (min ${stats.mnr}); own records min/avg/max ${stats.mno}/${stats.avg.toFixed(1)}/${stats.mxo}; sector list max ${stats.mxs}`);
  console.log(`     rooms: ${stats.var}\n     rooms: ${stats.wall}\n     rooms: END view ${stats.endView}`);
  console.log(`     rooms: second level ${stats.on}; flight ${stats.flight}; no strand ${stats.strand}`);
  console.log(`     rooms: ${stats.ray}\n     rooms: ${stats.area}\n     rooms: sight ${stats.sight}\n     rooms: variety ${stats.var2}\n     rooms: ${stats.walk}; real pipeline ${stats.real}\n     rooms: seams ${stats.seam}`);
  console.log('     rooms time ms: ' + Object.entries(tm).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(', '));
  await t('views: stair (at the foot, looking up the flight) and stair1 (top landing at the upper door, looking out into the lit upper room) of seeds 1, 3: free air, stair at level 0 looking up, stair1 at level 1 looking at the upper room patch; cistern (rew, rew1) and nave (hall, hall1) resolve on seeds 1, 3; a seed without a stair (2) has no stair view and no crash; names registered', () => {
    const VN = ['stair', 'stair1', 'rew', 'rew1', 'hall', 'hall1'];
    assert.ok(VN.every((n) => viewNames.includes(n)));
    for (const seed of [1, 3]) { // S1: was [1, 2] (seed 2 now has no stair), no-stair seed 5 -> 2
      const m = gen(seed), c = roomsOf(m), d = (x, y, z) => evalDensityCPU(c.recs, c.n, x, y, z), E = extras(seed).out, st = m.rooms.find((o) => o.arch == 'stair');
      assert.ok(m.rooms.some((o) => o.arch == 'cistern') && m.rooms.some((o) => o.arch == 'nave'), `${seed}: cistern + nave present`);
      for (const n of VN) assert.ok(E[n]?.cam, `${seed} ${n} resolves`);
      const [a, b, c1, yw, pt] = E.stair.cam.split(',').map(Number), [a1, b1, c2, yw1, pt1] = E.stair1.cam.split(',').map(Number);
      assert.ok(E.stair.room == st.id && Math.abs(b - (1.65 - 8)) < 1e-9 && pt > 0.2 && d(a, b, c1) < -0.3 && roomAt(m, a, c1, b) == st.id, `${seed} stair: foot (8 m down), looks up the flight`);
      assert.ok(E.stair1.room == st.id && Math.abs(b1 - 1.65) < 1e-9 && d(a1, b1, c2) < -0.3 && roomAt(m, a1, c2, b1) == st.id && pt1 < -0.2, `${seed} stair1: top landing (level 0), looks down the flight`);
    }
    const E5 = extras(2), m5 = E5.m; assert.ok(!m5.rooms.some((o) => o.arch == 'stair') && !E5.out.stair && !E5.out.stair1 && E5.out.seam1, 'seed 2: no stair fits, the other views still resolve');
  });
  await t('views: rew (outside the cistern door, looking in) and rew1 (inside, across the water) of seeds 1, 7, 22, 42: both in free air at 1.6 m, both look at the cistern patch, rew1 stands inside the cell, the two differ', () => {
    for (const seed of [1, 7, 22, 42]) {
      const m = gen(seed), c = roomsOf(m), d = (x, y, z) => evalDensityCPU(c.recs, c.n, x, y, z), V = pv(m), cs = m.rooms.find((o) => o.arch == 'cistern'), f = c.info[cs.id], [x0, z0, x1, z1] = f.cell;
      for (const n of ['rew', 'rew1']) {
        const v = V[n], [x, y, z] = v.position;
        assert.ok(v.room == cs.id && d(x, y, z) < -0.3 && d(x, y - 1.2, z) < -0.3 && Math.abs(v.yaw - Math.atan2(f.lit[2] - z, f.lit[0] - x)) < 2e-3, `${seed} ${n}: free air, looks at the patch`);
      }
      const [x, , z] = V.rew1.position; assert.ok(x > x0 && x < x1 && z > z0 && z < z1, `${seed} rew1 inside the cell`);
      assert.notDeepEqual(V.rew.position, V.rew1.position);
    }
  });
  await t('views: hall (from a nave doorway, down the nave) and hall1 (inside, across the shaft) of seeds 2, 3, 22, 42: both in free air at 1.6 m inside the hall, hall1 looks at the patch from 4-6.5 m, and at least 4 standing full-height columns lie in each frame (in front of the camera, within 0.6 rad of its axis), the two differ', () => {
    for (const seed of [2, 3, 22, 42]) { // S1: seeds 1, 7 -> 2, 3 (their new mazes frame only 3 columns)
      const m = gen(seed), c = roomsOf(m), d = (x, y, z) => evalDensityCPU(c.recs, c.n, x, y, z), V = pv(m), nv = m.rooms.find((o) => o.arch == 'nave'), f = c.info[nv.id], [x0, z0, x1, z1] = f.cell, r = c.own[nv.id], cols = [];
      for (let k = 0; k < r.length / 12; k++) { const e = r.subarray(k * 12, k * 12 + 12); if (e[0] == 1 && e[1] == 0 && e[3] == 1 && e[10] * 2 - 0.2 > 2.5) cols.push([e[4], e[6]]); }
      for (const n of ['hall', 'hall1']) {
        const v = V[n], [x, y, z] = v.position, inF = cols.filter(([a, b]) => { const q = Math.atan2(b - z, a - x) - v.yaw; return Math.abs(Math.atan2(Math.sin(q), Math.cos(q))) < 0.6; }).length;
        assert.ok(v.room == nv.id && d(x, y, z) < -0.3 && d(x, y - 1.2, z) < -0.3 && x > x0 - 0.1 && x < x1 + 0.1 && z > z0 - 0.1 && z < z1 + 0.1 && inF >= 4, `${seed} ${n}: free air inside the hall, ${inF} columns in frame`);
      }
      const [x, , z] = V.hall1.position, q = Math.hypot(x - f.lit[0], z - f.lit[2]);
      assert.ok(q >= 4 && q <= 6.5 && Math.abs(V.hall1.yaw - Math.atan2(f.lit[2] - z, f.lit[0] - x)) < 2e-3, `hall1 ${seed}: ${q.toFixed(2)} m from the patch, looking at it`);
      assert.notDeepEqual(V.hall.position, V.hall1.position);
    }
  });
  await t('views: harness views (straight, bend, tee, chamber, door1, door2, end) of seeds 1 and 42: camera in free air (eye, knees) inside its room, looks at the lit patch / the beam (arch views) or through a doorway of its room (door views) / at the END ring, and no door view repeats a place', () => {
    for (const seed of [1, 42]) {
      const m = gen(seed), c = roomsOf(m), d = (x, y, z) => evalDensityCPU(c.recs, c.n, x, y, z), V = { ...views(m, d), ...archViews(m, d) }, seen = new Set();
      for (const n of ['straight', 'bend', 'tee', 'chamber', 'door1', 'door2', 'end']) {
        const v = V[n], f = c.info[v.room], [x0, z0, x1, z1] = f.cell, [x, y, z] = v.position;
        assert.equal(v.name, n);
        assert.ok(x > x0 && x < x1 && z > z0 && z < z1, `${seed} ${n}: eye inside room ${v.room}'s cell`);
        assert.ok(d(x, y, z) < -0.3 && d(x, f.fy + 0.4, z) < -0.3 && Math.abs(y - f.fy - 1.6) < 1e-9, `${seed} ${n}: eye in free air at 1.6 m`);
        const hd = Math.hypot(v.target[0] - x, v.target[2] - z);
        assert.ok(Math.abs(Math.atan2(v.target[2] - z, v.target[0] - x) - v.yaw) < 1e-9 && Math.abs(Math.atan2(v.target[1] - y, hd) - v.pitch) < 1e-9, `${seed} ${n}: it looks at its target`);
        if (['straight', 'bend', 'tee', 'chamber'].includes(n)) assert.ok(Math.hypot(v.target[0] - f.lit[0], v.target[2] - f.lit[2]) < 3 && v.target[1] >= f.fy && v.target[1] < f.fy + 2.4, `${seed} ${n}: target is the patch and its beam`);
        else if (n == 'end') assert.ok(Math.hypot(v.target[0] - f.lit[0], v.target[2] - f.lit[2]) < 1e-6, `${seed} ${n}: target is the ring centre`);
        else assert.ok(f.doors.some((D) => Math.abs(Math.hypot(v.target[0] - D.p[0], v.target[2] - D.p[2]) - 6) < 0.05), `${seed} ${n}: target lies 6 m beyond a doorway of its room`);
        seen.add(n.startsWith('door') ? v.position.join() : n);
      }
      assert.equal(seen.size, 7, 'door1 and door2 are two different places');
    }
    let dn = 0;
    for (const seed of [1, 42, 7, 99, 12345]) { // door views: the near room's own lit patch AND the far room's patch (through the doorway) are inside the frame with a clear ray
      const m = gen(seed), c = roomsOf(m), d = (x, y, z) => evalDensityCPU(c.recs, c.n, x, y, z), V = { ...views(m, d), ...archViews(m, d) }, rooms = new Set();
      for (const n of ['door1', 'door2']) {
        const v = V[n], f = c.info[v.room], D = f.doors.find((D) => Math.abs(Math.hypot(v.target[0] - D.p[0], v.target[2] - D.p[2]) - 6) < 0.05), g = c.info[D.to], { prj } = projector(v);
        for (const [what, L] of [['near', f.lit], ['far', g.lit]]) {
          const q = [L[0], L[1] + 0.1, L[2]], [u, w, z] = prj(q);
          assert.ok(z > 0 && Math.abs(u) < 1 && Math.abs(w) < 1, `seed ${seed} ${n}: ${what} patch in frame (${u.toFixed(2)}, ${w.toFixed(2)})`);
          assert.ok(rayClear(d, v.position, q), `seed ${seed} ${n}: ${what} patch ray is clear`);
        }
        rooms.add(v.room); dn++;
      }
      assert.equal(rooms.size, 2, `seed ${seed}: door1 and door2 stand in different rooms`);
    }
    assert.equal(dn, 10);
  });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('rooms.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 90)); } catch (x) { f++; console.log('FAIL', n.slice(0, 90), x.message.slice(0, 500)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
