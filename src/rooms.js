// Room modules (pure: no DOM/GPU, no imports but gen.js, Node-importable). Turns a generated maze (gen.js) into geometry
// (the engine's 12-float primitive records) plus a per-room descriptor. The page streams these (stream.js / main.js build each room as a mini-sector
// from roomSector, render.js draws it); light.js, flora.js and decor.js read the descriptor. Exports: records (roomsOf / roomRecs), roomSector, roomInfo, placeSigil.
//
// API (all metres, world space; x east, z south, y up; cell (cx,cz) has its min corner at (cx*8, *, cz*8)):
//   roomsOf(maze)        -> { recs: Float32Array (EVERY record of the maze in the one global order below), n, own: [Float32Array per room],
//                             info: [descriptor per room] }   (cached per maze object; build cost ~7 ms per maze)
//   roomRecs(maze, id)   -> the room's OWN records (12 f32 each, <= ~40 in practice, asserted <= 60)
//   roomSector(maze, id) -> { origin:[x,y,z], dims:[nx,ny,nz], vox:.25, prims: Float32Array, n, own }: the room as a mini-sector. Box = room cells
//                           + 1 m sideways, y -1.13 .. 6.12 (rock below the floor, air above TOP): dims = 42x30x42 (1x1 rooms) or 74x30x74 (END; the great-hall door is an ordinary socket on its east cell edge, hallD(m) = the hall's offset);
//                           origin = ORG + k*VOX per axis, so every lattice sample of two overlapping sectors is the same sample; box =
//                           origin .. origin + dims*vox. prims = every record of the maze whose AABB grown by 2.6 m touches the box (raw rock distances up to there agree between sectors), in the GLOBAL
//                           order (so overlapping sectors evaluate bit-identical density, also deep in the rock), n <= 255 (max seen 185),
//                           own = how many of them are the room's own (all of them).
//   roomInfo(maze, id)   -> descriptor { id, arch, hash (uint32 of the own records), fy (floor y: 0 or .25; a lower room, 8 m DOWN: LH + that = -8 or -7.75; the stair hall keeps 0 over its flights, its real floors run down to LH), ch (ceiling y 3.25/3.5, a lower room's -4.75 .. -4.25), ce (ceiling: 0 flat, 5 flat on three beams,
//                           1 vaulted bays + dome, 2 corbel / stepped, 3 collapsed, 4 open court), lk (light shape 0 blade, 1 collapse hole, 2 oculus),
//                           hw, hd (half sizes of the hall, 0 if none), nl (how many of the last own records are the light well), cell:[x0,z0,x1,z1],
//                           doors:[{ to, side, type, w, h, p:[x,fy,z] edge centre on the floor }],
//                           lit:[x,fy,z] centre of the moonlit floor patch (inside a 30 degree cone round EVERY door's inward axis, <= 1 m off it in a passage, half its width clear of any wall; main-path rooms get a longer patch, dead ends a shorter one), litBox:[x0,z0,x1,z1] (area = its w*d >= 1.5 m2; test points = the centre
//                           and the centre +- a quarter of each side), open:[x,TOP,z] centre of the roof opening (on the moon ray above lit),
//                           sigil:{ pos, n (unit normal), seed } first set beside the first door, then moved onto a real jamb / wall face by placeSigil (END: a court of a ring of
//                           eight standing stones on a flush floor, ring:[[x,y,z,seed] x 8], pos = first of ring), rubble:[[x,y,z,r]], growth:{ seed, kind 0..4, density, anchors:[3 floor points] }, flies:[anchors] (few rooms,
//                           END has 3), spawn?:{ pos:[x,y,z], yaw } (spawn room only; yaw 0 looks +x, +yaw toward +z, faces its door) }
// GLOBAL ORDER of records: phase 0 (every room's carves: sky, hall, arms, doors, niches, collapse), then phase 1 (adds: door frames, pilasters,
//   columns, rubble, the END ring stones), then phase 2 (moon light wells, which carve through everything); inside a phase by room id, then creation order.
// WORLD Y: floor fy 0 or .25 (per room: <= .25 apart at a door, step rule .4), ceilings <= 3.5, rock top TOP = 4.75 (a uniform plane; a sky carve
//   above it reaches 1.5 m west/north, 3 m south, 12 m east of each room so the moon ray leaves into air). Doors: type 1 = 2.4 x 3 m, type 2 = 4 x 3.25 m;
//   each room carves its own half from the cell centre to the edge + .5 m (halves overlap: abutting carves would leave a zero-thickness membrane),
//   with jambs and a lintel as adds. The world between rooms is solid; walls >= 1 m up to head height. Doors come from the maze's door list
//   (world space), so the recipes need no rotation step: rot only picked which sides are open. All sizes are .25 m multiples except the door widths.
// MOON: fixed; the light well is a staircase of 4 carve boxes along the ray (MX, MZ metres of travel per metre of rise: 1.252 and .2661 = light.js
//   MOON), starting .75 m above the floor patch, padded .25 m, ending in a collapse hole / oculus / blade mouth; below y 3.8 it stays within .75 m
//   of the room's own cell (neighbour walls are >= 1.25 m of rock there), above it may cross the neighbour's roof rock.
import { CELL, DX, DZ, LH, HALL } from './gen.js';
import { hallPrims, hallSector, CORE_X0 } from './hall.js';
import { arenaLists, SECTOR, FU } from './arena.js';
// THE SWITCHES of the set piece (stream.js re-exports `gate`): hall = the great hall is the streamed unit (id m.rooms.length); u = the UNDERCROFT is its second part (id m.rooms.length + 1) and the hall's apse is open (APSE 0.9, one bay deeper) so the two meet. u off (the page's value until the render slice) = everything exactly as without it.
export const gate = { hall: 0, u: 0, a: 0 }, APSE = 0.9; // a = the ARENA is part 2 (needs u)
// THE U / A SEAM (gate.a): U's core ends and A's starts on the plane hall-local x 62.37 = U sample column UA (U .25 m lattice) = A sample column AS (A .5 m lattice, origin 61.87): both grids hold that plane's samples, so exactly one grid answers every point. Measured with the real walker (scripts/undercroft.test.mjs): planes at A column 3 (63.37) leave the walker
// stopped by U's last 0.15 m (its unrepaired outer layer tapers to 0.18 m of clearance), column 2 (62.87) by A's coarse 0.5 m field in the 2.6 m slot (0.32 m of clearance on the centre line, a 0.3 m capsule); column 1 (62.37, A's first interior column) is walked through.
export const UA = 141, AS = 1;
export const TOP = 4.75, VOX = 0.25, ORG = [-30.13, -2.13, -14.13], MX = 1.252, MZ = 0.2661, NY = 30, BOT = ORG[1] + 4 * VOX;
// The END tunnel's closed east end, past the seam plane x = fin.x: the hall's grid owns x >= fin.x + CORE_OFF (its core, sdf.js), west of that plane the END's own grid answers and its closed end must stay clear of the walker there:
// WR = the walker radius (src/player.js R), CORE_OFF = the hall core plane past the seam (CORE_X0 samples from the sector origin ORG[0], seam at HALL.x0 in the hall frame = .12 m), OVR = CORE_OFF + 2 WR (a full radius for the capsule, one more for the probe / weathering / blend slack): clearance >= 2 WR = .6 m at the plane; < the sector's 1 m east skirt, so the cap stays inside the grid
export const WR = 0.3, CORE_OFF = ORG[0] + CORE_X0 * VOX - HALL.x0, OVR = CORE_OFF + 2 * WR;
const M = Math.imul, F = Float32Array, mn = Math.min, mx = Math.max, mb = (s) => () => { s = (s + 0x6d2b79f5) >>> 0; let t = M(s ^ (s >>> 15), 1 | s); t = (t + M(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; },
  ct = (v) => Math.ceil(v * 4) / 4, fl = (v) => Math.floor(v * 4) / 4,
  HW = [0, 1.2, 2], DT = [0, 2.75, 3], AW = [0, 1.8, 2.5], YAW = [-1.5708, 0, 1.5708, 3.1416], SX = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => { const t = i * Math.PI / 4, o = i & 1, a = (i + (o ? 3 : 4)) * Math.PI / 4, n = [Math.round(Math.cos(a)), Math.round(Math.sin(a))], c = o ? [2.4 * Math.sign(Math.cos(t)), 2.4 * Math.sign(Math.sin(t))] : [3.4 * Math.round(Math.cos(t)), 3.4 * Math.round(Math.sin(t))]; return { c, n, p: [c[0] + 0.2 * n[0], c[1] + 0.2 * n[1]] }; }), // END ring of 8 standing slabs round the ring centre: slab centre, unit normal of its face toward the centre (a pinwheel on the diagonals), glyph point on that face (the stone shader rebuilds the same table from ring[0])
  PD = [[[0.75, 2.5], [0.75, 2.25], [0.75, 2]], [[1.25, 1.5], [1, 1.75], [0.75, 2]]], // light patch sizes: a slit blade, a wide pool
  rec = (t, op, k, a, c, g, s, g2 = 0) => [t, op, k, a, ...c, g, ...s, g2],
  bx = (L, op, x0, x1, y0, y1, z0, z1, g = 0.05, k = 0.1) => L.push(rec(0, op, k, 0, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], g, [(x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2])),
  // rect [x0,x1,z0,z1] at anchor (x,z): along side s's outward direction from a to b, lateral l0..l1
  rp = (x, z, s, a, b, l0, l1) => { const q = s & 1, p = q ? x : z, d = q ? DX[s] : DZ[s], u = [p + d * a, p + d * b].sort((i, j) => i - j), v = q ? z : x; return q ? [...u, v + l0, v + l1] : [v + l0, v + l1, ...u]; },
  el = (L, op, c, r, k = 0.1) => L.push(rec(3, op, k, 0, c, 0, r)),
  cy = (L, ax, c, rad, hl) => L.push(rec(1, 0, 0.1, ax, c, 0, [rad, 0, hl], 0.1)),
  hit = (a, b) => a[0] < b[1] && a[1] > b[0] && a[2] < b[3] && a[3] > b[2],
  dp = (d) => [(d.cx + 0.5 + DX[d.side] / 2) * CELL, (d.cz + 0.5 + DZ[d.side] / 2) * CELL],
  lookOf = (o, a) => // an east door shortens the well's room: the patch needs half its width of clear floor, so such a hall is >= 5 m wide
   { const s = mb((o.seed + M(a, 0x9e3779b1)) >>> 0), r = (n) => s() % n; return o.arch == 'stair' ? { ce: 7, lk: 4 } : o.arch == 'nave' ? { ce: 6, ch: 3.75, fy: r(2) * 0.25, hw: 7, hd: 3, lk: 3 } : o.end ? { ce: 4, ch: 3.5, fy: r(2) * 0.25, hw: 6, hd: 6, lk: 0 } : { ce: o.spawn ? 1 : [1, 2, 3, 0, 1, 5][r(6)], ch: 3.25 + r(3) * 0.25, fy: r(2) * 0.25, hw: mx(2.25 + r(4) * 0.25, o.doors.some((d) => d.side == 1) ? 2.5 : 0), hd: 2.25 + r(4) * 0.25, lk: o.spawn ? 1 : r(3) }; }, // the spawn room is always vaulted with a collapse-hole well: the widest breach of the maze
  differ = (a, b) => a.ce != b.ce || (a.lk != b.lk && (a.ch != b.ch || a.hw != b.hw || a.hd != b.hd)),
  // a doorway: exact opening (own half, 1 m of vestibule + .5 over the edge, floor fy), jambs and a heavy lintel (adds); y = level offset
  dr = (A, B, d, fy, y = 0) => {
    const s = d.side, [ex, ez] = dp(d), w = HW[d.type], a = AW[d.type], t = DT[d.type] + y, f = fy + y;
    let q = rp(ex, ez, s, -1, 0.5, -w, w);
    bx(A, 1, q[0], q[1], f, t, q[2], q[3]);
    for (const [l0, l1] of [[w, a + 0.5], [-a - 0.5, -w]]) { q = rp(ex, ez, s, -1, 0.3, l0, l1); bx(B, 0, q[0], q[1], f - 0.3, 3.9 + y, q[2], q[3], 0.03); } // jambs .6 m proud of the passage wall and buried .5 m in it (a .3 m slab flush with the wall was 1.2 voxels thick: the mesh tore into dark shard gaps)
    q = rp(ex, ez, s, -1, 0.3, -a - 0.5, a + 0.5); bx(B, 0, q[0], q[1], t, 3.9 + y, q[2], q[3], 0.05);
  },
  // light well: staircase of carve boxes along the moon ray from the floor patch at height fy through the heights Y
  CH = (Y, fy, x0, x1, z0, z1) => Y.slice(0, -1).map((_, i) => { const a = Y[i] - fy, yb = Y[i + 1] + (i < Y.length - 2 ? 0.15 : 0), b = yb - fy; return [fl(x0 - 0.25 + MX * a), ct(x1 + 0.25 + MX * b), Y[i], yb, fl(z0 - 0.25 + MZ * a), ct(z1 + 0.25 + MZ * b)]; }),
  // the shared tail of every recipe: own records, hash and the descriptor (i = the recipe's own fields; a level-1 door sits LH = -8 m, i.e. 8 m BELOW the level-0 floor, as does its whole room)
  fin = (o, ms, L, T, i) => {
    const own = new F([...T, ...L.flat()].flat()), d0 = o.doors[0], [ex, ez] = dp(d0), nx = -DX[d0.side], nz = -DZ[d0.side], sg = o.seed >>> 0, sk = (47406 + 7971 * (ms + o.id & 255)) % 65521;
    let hs = 2166136261;
    for (const v of new Uint32Array(own.buffer)) hs = M(hs ^ v, 16777619);
    return { L: L.map((p) => new F(p.flat())), T: new F(T.flat()), hi: o.lv || o.arch == 'stair', own, info: {
      id: o.id, arch: o.arch, hash: hs >>> 0, nl: L[2].length, cell: [o.x * CELL, o.z * CELL, (o.x + o.w) * CELL, (o.z + o.d) * CELL],
      doors: o.doors.map((d) => { const q = dp(d); return { to: d.to, side: d.side, type: d.type, w: 2 * HW[d.type], h: DT[d.type], p: [q[0], i.fy + (d.lv ? LH : 0), q[1]] }; }),
      sigil: { pos: [ex + nx * 0.78, (d0.lv ? LH : 0) + DT[d0.type] + 0.3, ez + nz * 0.78], n: [nx, 0, nz], seed: sk }, ...i, growth: { seed: M(sg, 0x2545f491) >>> 0, ...i.growth },
      gd: { s: (M(ms ^ M(o.id + 1, 0x9e3779b1), 0x2545f491) ^ 0x6a09e667) >>> 0, k: o.nx, t: o.nx >= 0 && [dp(o.doors[o.nx])[0], i.fy + (o.doors[o.nx].lv ? LH : 0), dp(o.doors[o.nx])[1]] }, // the guide sigil (placeGuide): its own random stream (maze seed x room id), the index of the BFS-next door (gen.js toEnd), that door's edge centre (END: the great-hall door, set by mk)
    } };
  };

// STAIR HALL (arch 'stair', the generator's second-level option): one deep volume (the level-0 ceiling 3.5 m over the host's floor, down to the lower floor y LH = -8) over the 2 x 1 cells; nothing rises above the roof plane; u = metres along the climb (the way UP, toward the host: side rot ^ 2) from the lower edge of the footprint.
// Hall u .75 .. 15.25, 5.5-6 m wide, ceiling 3.5 over the top landing; flight on a 3 m lane (against either wall or centred, seeded): 12 risers (u 1.5 .. 5.9), landing u 5.9 .. 7.5, 13 risers (u 7.5 .. 12.3), top landing u 12.3 .. 15.25 the full hall width at y 0 (the host's floor).
// Riser .32 m (25 of them), tread .4 m (= the walker's ledge probe), headroom >= 3.5 m. The lane's sides are open to the low floor y LH (a walkable aisle: every fall lands on it); the top landing's front edge beside the flight mouth has a 1.4 m parapet (a seeded
// 1 m block missing on one side). The moon patch lies on the top landing; its well is a ground-level room's (to a breach in the roof; dropped when it would leave the footprint: a climb toward the east, into the host). Growth: vines.
const mkS = (o, ms) => {
  const L = [[], [], []], [A, B, C] = L, T = [], R = mb(o.seed ^ 0x5bd1e995), r = (n) => R() % n, s = o.rot ^ 2, X = o.x * CELL, Z = o.z * CELL, E = X + o.w * CELL, S = Z + o.d * CELL, TL = 0, FL = LH, CH_ = 3.5, hw = 2.75 + 0.25 * r(2),
    P = [(X + E) / 2 - 8 * DX[s], (Z + S) / 2 - 8 * DZ[s]], Q = (a, b, l0, l1) => rp(P[0], P[1], s, a, b, l0, l1), bq = (Li, op, a, b, l0, l1, y0, y1, g, kk) => { const q = Q(a, b, l0, l1); bx(Li, op, q[0], q[1], y0, y1, q[2], q[3], g, kk); },
    W = (u, l, y) => { const q = Q(u, u, l, l); return [q[0], y, q[2]]; }, fa = [-hw, -1.5, hw - 3][r(3)], rb = [], an = [];
  bx(A, 1, X - 1.5, E + 12, TOP, TOP + 10, Z - 1.5, S + 3, 0, 0);
  bq(A, 1, 0.75, 15.25, -hw, hw, FL, CH_);
  for (const d of o.doors) dr(A, B, d, 0, d.lv ? LH : 0);
  for (let i = 0, f, e; i < 25; i++) { // nested boxes (each runs on to the end of its flight): no zero-thickness seams
    f = i < 12; e = i < 24;
    bq(B, 0, (f ? 1.5 : 7.5) + 0.4 * (f ? i : i - 12), f ? 7.5 : e ? 12.7 : 15.25, e ? fa : -hw, e ? fa + 3 : hw, FL - 0.3, e ? FL + (i + 1) * 0.32 : TL, 0.03, 0.02);
  }
  const pk = [[-hw, fa], [fa + 3, hw]].filter(([a, b]) => b - a > 0.1), gp = r(3) ? -1 : r(pk.length || 1); // a seeded 1 m of the parapet is missing on one side (the drop lands on the aisle)
  pk.forEach(([a, b], i) => { if (i == gp) { if (b - a > 1.5) i ? (b -= 1) : (a += 1); else return; } bq(B, 0, 12.3, 12.7, a, b, TL - 0.1, TL + 1.4, 0.04, 0.03); });
  const pc = s & 1 ? fa + 1.5 : -hw + 0.8, hz = (s & 1 && pc > 0 ? -1 : 1) * (hw - 0.8), q = Q(13.5, 14.9, pc - 0.55, pc + 0.55), [lx0, lz0, lx1, lz1] = [q[0], q[2], q[1], q[3]], lcx = (lx0 + lx1) / 2, lcz = (lz0 + lz1) / 2, // the patch: over the flight mouth along x (the beam runs down the hall), at the west wall across it
    cv = CH([0.75, 2, 3, 3.8, TOP + 0.25], TL, lx0, lx1, lz0, lz1), hl = (u, l, y, a, b) => { const p = W(u, l, y); el(B, 0, [p[0], y + 0.05, p[2]], [a, b, a], 0.2); rb.push([...p, a]); };
  if (cv.slice(0, 3).every((b) => b[1] <= E + 0.75 && b[5] <= S + 0.75)) { // the moon well of a ground-level room: its first three boxes stay inside the cells + .75 m (a climb toward the east ends at the host, and the well would cut the host's walls and ceiling: no well then)
    cv.forEach((b) => bx(C, 1, ...b, 0.1, 0.1));
    el(C, 1, [lcx + MX * 4.2, 4.2, lcz + MZ * 4.2], [(lx1 - lx0) / 2 + 1.1, 0.8, (lz1 - lz0) / 2 + 0.9]); // the breach
  }
  hl(6.7, fa + 2.3, FL + 3.84, 0.5 + 0.1 * r(3), 0.3); // heaps: on the landing's edge side (a lane of >= 1.6 m stays free), on the top landing's far corner
  hl(14.4, hz, TL, 0.6 + 0.1 * r(3), 0.35);
  an.push(W(3, fa + 3 < hw - 1 ? (fa + 3 + hw) / 2 : (fa - hw) / 2, FL), W(6.7, fa + 1.5, FL + 3.84), W(14.4, hz, TL));
  // the stair's own light: 9 firefly anchors 1.2 m over the treads along the whole descent (u 1 .. 14.4: three in each third of the 8 m, by tread height: y -8 .. -5.33, -5.33 .. -2.67, -2.67 .. 0), the same whether or not the top landing has a well; clear = the flight's lane (+ 1 m each side) from 1 m before its foot to 1 m past the top riser (no tall plants there: the steps stay readable)
  const ty = (u) => u < 1.5 ? FL : u < 5.9 ? FL + (((u - 1.5) / 0.4 | 0) + 1) * 0.32 : u < 7.5 ? FL + 3.84 : u < 12.7 ? FL + (12 + ((u - 7.5) / 0.4 | 0) + 1) * 0.32 : TL, cq = Q(0.5, 13.7, fa - 1, fa + 4);
  return fin(o, ms, L, T, { fy: 0, ch: CH_, ce: 7, lk: 4, hw: 0, hd: 0, lit: [lcx, TL, lcz], litBox: [lx0, lz0, lx1, lz1], open: [lcx + MX * (TOP - TL), TOP, lcz + MZ * (TOP - TL)], rubble: rb, growth: { kind: 2, density: 1, anchors: an }, flies: [1, 2.2, 3.5, 5, 6.7, 8, 9.5, 11.5, 14.4].map((u) => W(u, u > 12.5 ? hz : fa + 1.5, ty(u) + 1.2)), clear: [cq[0], cq[2], cq[1], cq[3]] });
};

const differ0 = (o, looks, k) => o.doors.every((d) => d.to > o.id || differ(looks[d.to], k)), mk = (o, k, ms, fn) => {
  if (o.arch == 'stair') return mkS(o, ms);
  const L = [[], [], []], [A, B, C] = L, R = mb(o.seed ^ 0x5bd1e995), r = (n) => R() % n, { fy, ch, ce, hw, hd } = k, hasD = (s) => o.doors.some((d) => d.side == s),
    X = o.x * CELL, Z = o.z * CELL, E = X + o.w * CELL, S = Z + o.d * CELL, cx = (X + E) / 2, cz = (Z + S) / 2, FR = [], BL = [], hub = o.arch != 'straight' && !o.end, nv = ce == 6, dc = (d) => [(d.cx + 0.5) * CELL, (d.cz + 0.5) * CELL],
    free = (x, z, m) => FR.some((q) => x >= q[0] + m && x <= q[1] - m && z >= q[2] + m && z <= q[3] - m), d0 = o.doors[0], ax = d0.side & 1 ? 0 : 2, aw0 = AW[d0.type];
  bx(A, 1, X - 1.5, E + 12, TOP, TOP + 10, Z - 1.5, S + 3, 0, 0); // sky: the uniform rock top (reaches 12 m east, where the light leaves)
  if (o.end) {
    bx(A, 1, X + 2, E - 2, fy, TOP + 10, Z + 2, S - 2, 0.1); // roofless court, walls 2 m thick
    const [ex, ez] = dp(d0), q = rp(ex, ez, d0.side, -2.6, 0.5, -aw0, aw0);
    bx(A, 1, q[0], q[1], fy, ch, q[2], q[3]);
    BL.push(rp(ex, ez, d0.side, -5, 0.5, -aw0 - 0.5, aw0 + 0.5));
    bx(A, 1, E - 2.5, fn.x + OVR, fy, fn.h, fn.z - fn.w / 2, fn.z + fn.w / 2); // the great-hall door (maze.fin): an ordinary socket on the seam plane x = E: a tunnel through the east wall (overlaps the court .5 m) to OVR (.72 m) past the plane, closed beyond (the hall owns the east), floor = the court's fy, top fin.h (3.25; the maze's own type-2 doors stay 3 m: DT)
    FR.push([X + 2, X + 4.1, Z + 2, S - 2]);
  } else {
    if (hub) {
      const x0 = cx - hw, x1 = cx + hw, z0 = cz - hd, z1 = cz + hd, sp = ch - 1;
      FR.push([x0, x1, z0, z1]);
      if (ce == 1) { bx(A, 1, x0, x1, fy, sp, z0, z1); el(A, 1, [cx, sp, cz], [hw, 1, hd]); } // dome (carves overlap: coplanar faces would leave a zero-thickness membrane)
      else if (ce == 2) { bx(A, 1, x0, x1, fy, 2.5, z0, z1); bx(A, 1, x0 + 0.5, x1 - 0.5, 2.25, ch, z0 + 0.5, z1 - 0.5); } // corbel step
      else bx(A, 1, x0, x1, fy, ch, z0, z1);
    }
    for (const d of o.doors) {
      const s = d.side, w = AW[d.type], [px, pz] = dc(d), q = rp(px, pz, s, -0.5, 4.5, -w, w);
      FR.push(rp(px, pz, s, -0.5, 3, -w, w)); // patches keep 1 m from the door edge (the neighbour's floor may sit .25 lower over the first .5 m)
      if (ce == 1) { bx(A, 1, q[0], q[1], fy, 2.25, q[2], q[3]); el(A, 1, [(q[0] + q[1]) / 2, 2.25, (q[2] + q[3]) / 2], s & 1 ? [2.5, ch - 2.25, w] : [w, ch - 2.25, 2.5]); } // vaulted bay (an ellipsoid: a half cylinder clipped at its axis plane leaves a thin-clearance band)
      else if (ce == 2) { const t = rp(px, pz, s, -0.5, 4.5, 0.4 - w, w - 0.4); bx(A, 1, q[0], q[1], fy, 2.75, q[2], q[3]); bx(A, 1, t[0], t[1], 2.5, ch, t[2], t[3]); }
      else bx(A, 1, q[0], q[1], fy, nv ? DT[d.type] : ch, q[2], q[3]); // the nave: door height only (a 3.75 m vestibule would cut the neighbour's wall), but it overlaps the hall (abutting carves leave a membrane)
    }
  }
  for (const d of o.doors) dr(A, B, d, fy);
  if (ce == 5) for (const t of [-2, 0, 2]) { const h = hub ? (d0.side & 1 ? hd : hw) : aw0, q = rp(cx, cz, d0.side, t - 0.2, t + 0.2, -h - 0.3, h + 0.3); bx(B, 0, q[0], q[1], ch - 0.4, ch + 0.25, q[2], q[3], 0.04); } // flat ceiling on three beams (adds, cut by the well)
  // moonlit patch: a rectangle on walkable floor whose light well (a staircase of carves along the moon ray) stays inside the cell
  // (+ .75 m of rock) below y 3.8; above that it may cross into a neighbour's rock, which is solid there (ceilings <= 3.5, lintels <= 3.7)
  const Y = o.end ? [fy + 0.25, 1.5, 2.25, 3, 3.75, 4.5, 5.25, 6.1] : [fy + 0.75, 2, 3, 3.8, TOP + 0.25], chain = (...a) => CH(Y, fy, ...a);
  const rc = [cx - 2.2, cz]; // END: the ring centre lies where the real moon reaches the open floor (the east wall's shadow ends near cx)
  let lit = o.end ? [rc[0] - 0.7, rc[1] - 0.7, rc[0] + 0.7, rc[1] + 0.7] : 0; // END: a small patch at the ring centre; the roofless court is lit by open sky west of cx, the well only adds a slot beyond
  const bk = o.spawn ? mn(1.6, (d0.side & 1 ? hw : hd) - 1.1) : 0, sp = [cx - DX[d0.side] * bk, cz - DZ[d0.side] * bk]; // spawn: 1.1 m from the back wall, the pool and the door lie ahead
  const pas = o.arch == 'straight' || o.arch == 'pass', dps = o.doors.map(dp), sd = (x, z, e, px, pz) => { const a = px - e[0], b = pz - e[1], t = mx(0, mn(1, ((x - e[0]) * a + (z - e[1]) * b) / (a * a + b * b))); return Math.hypot(e[0] + a * t - x, e[1] + b * t - z); },
    // sightline rule: from EVERY doorway the patch centre lies >= 2 m inward inside a 30 degree cone round the door's inward axis (a passage: within 1 m of the axis, the east edge of the well keeps it off the middle), and the cross room's centre column does not stand in front of it
    sees = (px, pz) => o.doors.every((d, i) => { const [ex, ez] = dps[i], a = px - ex, b = pz - ez, u = -a * DX[d.side] - b * DZ[d.side]; return u >= 2 && !(o.spawn && (u > 3.8 || Math.abs(a * DZ[d.side] - b * DX[d.side]) > 0.6 * (4 + bk - u))) && Math.abs(a * DZ[d.side] - b * DX[d.side]) <= (pas ? 1.0001 : 0.577 * u) && !(o.arch == 'cross' && sd(cx, cz, ex, ez, px, pz) < 0.95); });
  let fb = [];
  if (!o.end) for (const [wx, wz0] of nv ? [[3.5, 2], [3, 2]] : o.spawn ? [[2, 2.25], [1.75, 2], ...PD[1]] : PD[k.lk && 1]) { // the spawn room: a big pool first (about 5 m2, the authored event), then the wide-pool sizes; the nave: a 3.5 x 2 m pool (3 x 2 as a spare) 0.5 m off the axis, so the moon beam leans through the middle of the aisle between the two rows
    const wz = wz0 + (o.main ? 0.5 : o.dead && wx * (wz0 - 0.25) >= 1.5 ? -0.25 : 0), m = nv ? 0.75 : mx(0.25, wx / 2 - o.spawn * 0.1), cand = []; // main-path rooms get a longer patch (more light), dead ends a shorter one (>= 1.5 m2); the floor around it keeps half its width clear of any wall
    for (let x0 = X; x0 < E; x0 += 0.25) for (let z0 = Z; z0 < S; z0 += 0.25) {
      const x1 = x0 + wx, z1 = z0 + wz;
      if (!(free(x0, z0, m) && free(x1, z0, m) && free(x0, z1, m) && free(x1, z1, m))) continue;
      if (BL.some((b) => hit([x0, x1, z0, z1], b))) continue;
      if (!(free(x1 + 1, z0, 0.1) && free(x1 + 1, z1 + 0.25, 0.1))) continue;
      const c = chain(x0, x1, z0, z1);
      if (c.slice(0, 3).some((b) => b[1] > E + (hasD(1) ? 0 : 0.75) || b[5] > S + (hasD(2) ? 0 : 0.75))) continue;
      cand.push([x0, z0, x1, z1]);
    }
    const pool = nv ? cand.filter(([, a, , b]) => a + b == 2 * cz - 1) : cand.filter(([x0, z0, x1, z1]) => sees((x0 + x1) / 2, (z0 + z1) / 2));
    if (!fb.length) fb = cand;
    if (pool.length) { lit = pool[r(pool.length)]; if (o.spawn) lit = pool.reduce((a, b) => -(a[0] + a[2]) * DX[d0.side] - (a[1] + a[3]) * DZ[d0.side] > -(b[0] + b[2]) * DX[d0.side] - (b[1] + b[3]) * DZ[d0.side] ? b : a); break; } // spawn: the pool nearest the door (the walker stands behind it and looks across it)
  }
  if (!lit && fb.length) lit = fb[r(fb.length)];
  if (!lit) throw Error('no light patch, room ' + o.id);
  const [lx0, lz0, lx1, lz1] = lit, lcx = (lx0 + lx1) / 2, lcz = (lz0 + lz1) / 2, ZN = [lx0 - 0.8, lx1 + 1.5, lz0 - 0.8, lz1 + 0.8], rb = [], an = [];
  const nb = (x, z, a) => hit([x - a, x + a, z - a, z + a], ZN) || o.spawn && Math.hypot(x - sp[0], z - sp[1]) < a + 0.9 || dps.some((e) => sd(x, z, e, lcx, lcz) < a + 0.35 || sd(x, z, e, lcx + 2.25, lcz + 0.5) < a + 0.35), // props keep off the patch and off every doorway's line of sight to it and to its light column
    mound = (x, z, a, b) => { if (!nb(x, z, a)) { el(B, 0, [x, fy + 0.05, z], [a, b, a], 0.2); rb.push([x, fy, z, a]); } };
  const c = chain(lx0, lx1, lz0, lz1), top = k.lk == 2 && !o.end ? 4.4 : c.at(-1)[3];
  if (!o.end) { // the roofless END court needs no well (a staircase of carves would cut the standing stones)
    c.slice(0, -1).forEach((b) => bx(C, 1, ...b, 0.1, 0.1));
    bx(C, 1, c.at(-1)[0], c.at(-1)[1], c.at(-1)[2], top, c.at(-1)[4], c.at(-1)[5], 0.1, 0.1);
  }
  const cis = o.arch == 'cistern';
  if (cis) { // flooded cistern: the hall floor sinks .25 m inside a .5 m rim (the shader floods the sunk floor: flag 8), a causeway from the door to the moon patch stays dry, 0-4 columns rise from the water, each different
    const [ex, ez] = dp(d0), s = d0.side, u = -(lcx - ex) * DX[s] - (lcz - ez) * DZ[s], la = s & 1 ? lcz - ez : lcx - ex;
    bx(A, 1, cx - hw + 0.5, cx + hw - 0.5, fy - 0.25, fy + 1.7, cz - hd + 0.5, cz + hd - 0.5);
    const cw = [rp(ex, ez, s, -u - 0.7, 0, -0.8, 0.8), rp(ex, ez, s, -u - 0.8, -u + 0.8, mn(0, la) - 0.8, mx(0, la) + 0.8), [lx0 - 0.6, lx1 + 0.6, lz0 - 0.6, lz1 + 0.6]];
    for (const q of cw) bx(B, 0, q[0], q[1], fy - 0.4, fy, q[2], q[3], 0.03, 0.02);
    for (let i = 0; i < 4; i++) {
      const x = cx + (i & 1 ? 1 : -1) * (hw - 1.15) + (r(5) - 2) * 0.08, z = cz + (i & 2 ? 1 : -1) * (hd - 1.15) + (r(5) - 2) * 0.08, tp = r(2) ? ch + 0.1 : fy + 0.5 + 0.3 * r(5);
      if (r(3) && !nb(x, z, 0.6) && !cw.some((q) => hit([x - 0.6, x + 0.6, z - 0.6, z + 0.6], q))) cy(B, 1, [x, (fy - 0.45 + tp) / 2, z], 0.5, (tp - fy + 0.45) / 2);
    }
  }
  if (nv) { // COLONNADE HALL: 6 m x 14 m x 3.75 m, two rows of six columns each from a seeded run (full with plinth and capital, broken stump, leaning in two steps, missing), one fallen column in the aisle, a big breach (the carved ellipse over the well) with a heap beneath
    el(C, 1, [lcx + MX * (4.5 - fy), 4.6, lcz + MZ * (4.5 - fy)], [(lx1 - lx0) / 2 + 1.1, 0.8, (lz1 - lz0) / 2 + 0.9]);
    const P = (u, v) => [cx + u, cz + v], // (u along the hall, v across)
      lane = (x, z, a) => o.doors.some((d, i) => sd(x, z, dps[i], dps[i][0] - DX[d.side] * 3.6, dps[i][1] - DZ[d.side] * 3.6) < HW[d.type] + a), // a body of half width a clear of the doorway's opening along its axis
      lim = (x, z, a) => { const l = mx(0, (x - a - lx1) / MX, (z - a - lz1) / MZ); return l < mn(ch - fy, (x + a - lx0) / MX, (z + a - lz0) / MZ) ? fy + l - 0.1 : ch + 0.1; }, // the height up to which a body at (x, z) stays clear of the moon's beam (the pool's prism along the ray)
      bad = (x, z, t, a) => lane(x, z, a) || lim(x, z, a) < t;
    for (const s of [-1, 1]) for (let k = 0, dm = r(6), r0 = r(6); k < 6; k++) { // the beam threads between the rows (the pool sits 0.5 m off the axis), so every drum may stand: per row one is damaged (a stump or missing)
      const [x, z] = P((k - 2.5) * 2.3 + (r(7) - 3) * 0.08, s * 2.15 + (r(3) - 1) * 0.03), rd = 0.38 + 0.02 * ((r0 + k) % 6), hb = rd + 0.06 + 0.01 * r(3), tp = k == dm ? fy + 0.6 + 0.15 * r(9) : ch + 0.1;
      if (lane(x, z, hb) || lim(x, z, hb) < tp || k == dm && r(2)) continue;
      bx(C, 0, x - hb, x + hb, fy - 0.2, fy + 0.3, z - hb, z + hb, 0.05); // added after the well's carves: a drum in their margin stays whole
      cy(C, 1, [x, (fy - 0.2 + tp) / 2, z], rd, (tp - fy + 0.2) / 2);
      if (k != dm) bx(C, 0, x - hb - 0.05, x + hb + 0.05, ch - 0.45, ch + 0.1, z - hb - 0.05, z + hb + 0.05, 0.05);
    }
    for (let i = 0, v = r(2) ? 0.75 : -0.75; i < 32; i++) { const [a, b] = P((r(25) - 12) * 0.5, v); if (!bad(a, b, fy + 1, 1.1)) { cy(B, 0, [a, fy + 0.45, b], 0.45, 1.1); break; } } // the fallen column lies along the aisle, off its axis
    const hx = mx(cx - hw + 1.2, mn(cx + hw - 1.2, lcx + MX * (3.9 - fy))), hz = mx(cz - hd + 1.2, mn(cz + hd - 1.2, lcz + MZ * (3.9 - fy)));
    [0, 1.3, -1.3].some((a) => !bad(hx + a, hz, fy + 0.4, 1.3) && (mound(hx + a, hz, 1.3, 0.5), 1)); // the big heap under the breach
    for (let i = 0; i < 4; i++) mound(...P((r(13) - 6) * 1.1, (r(2) * 2 - 1) * 2.9), 0.5 + 0.1 * r(4), 0.35); // small heaps in the side aisles
  } else if (!o.end) {
    const mx_ = lcx + MX * (4.5 - fy), mz_ = lcz + MZ * (4.5 - fy);
    if (k.lk == 1) el(C, 1, [mx_, 4.6, mz_], [(lx1 - lx0) / 2 + 1.1, 0.8, (lz1 - lz0) / 2 + 0.9]);
    if (k.lk == 2) C.push(rec(1, 1, 0.05, 1, [lcx + MX * (4.475 - fy), 4.7, lcz + MZ * (4.475 - fy)], 0, [1.1, 0, 0.5], 0));
    // walls: niches in closed sides, pilasters in the corners, a column, rubble, a collapse
    const w0 = hub ? 0 : AW[d0.type], cl = hub ? 1.25 : 3, V = mb(o.seed ^ 0x2f1b3c5d); // V: a second stream for the extras, so the walls' draws keep their order
    let col = 0;
    for (let s = 0; s < 4; s++) if (!hasD(s) && r(5)) {
      const h = hub ? (s & 1 ? hw : hd) : w0, off = (r(cl * 4 + 1) - cl * 2) * 0.5, dep = hub ? 3 - h : 0.5, q = rp(cx, cz, s, h - 0.25, h + dep, off - 0.5, off + 0.5);
      bx(A, 1, q[0], q[1], fy + 0.25, fy + 1.9, q[2], q[3]);
      if (hub ? 3 - h > 0.4 : 1) if (V() & 1) el(B, 0, [(q[0] + q[1]) / 2, fy + 0.52, (q[2] + q[3]) / 2], [0.22, 0.3, 0.22]); // an urn in the niche (every other one stays empty)
    }
    if (hub) {
      const x0 = cx - hw, x1 = cx + hw, z0 = cz - hd, z1 = cz + hd, m = r(16) | r(16);
      [[x0, z0, 1, 1], [x1, z0, -1, 1], [x0, z1, 1, -1], [x1, z1, -1, -1]].forEach(([x, z, u, v], i) => {
        if (m >> i & 1 && !nb(x + u / 4, z + v / 4, 0.35)) bx(B, 0, mn(x, x + u / 2), mx(x, x + u / 2), fy - 0.2, fy + 2 + 0.25 * r(6), mn(z, z + v / 2), mx(z, z + v / 2), 0.04);
      });
      if (r(3) && !cis) {
        const cc = o.arch == 'cross' ? [cx, cz] : [cx + (r(2) * 2 - 1) * (hw - 1.2), cz + (r(2) * 2 - 1) * (hd - 1.2)], tp = r(3) ? ch + 0.1 : fy + 1.2 + 0.4 * r(4);
        if (!nb(cc[0], cc[1], 0.6)) col = cc, cy(B, 1, [cc[0], (fy - 0.2 + tp) / 2, cc[1]], 0.5, (tp - fy + 0.2) / 2);
      }
    }
    for (let i = 0, n = 1 + r(2); i < n; i++) {
      const g = r(4), a = 0.6 + 0.1 * r(4), b = 0.35 + 0.05 * r(4), u = (r(11) - 5) * 0.4, sg = r(2) * 2 - 1;
      if (hub) mound(cx + (g & 1 ? 1 : -1) * (hw - 0.8), cz + (g & 2 ? 1 : -1) * (hd - 0.8), a, b);
      else mound(ax ? cx + sg * (w0 - 0.15) : cx + u, ax ? cz + u : cz + sg * (w0 - 0.15), a, b);
    }
    if (hub && !o.spawn && o.arch != 'cross' && V() % 3 == 0 && !(col && hit([cx + 0.35, cx + 2.15, cz - 1.2, cz + 1.2], [col[0] - 0.6, col[0] + 0.6, col[1] - 0.6, col[1] + 0.6]))) bx(A, 1, cx + 0.35, cx + 2.15, fy - 0.25, fy + 0.5, cz - 1.2, cz + 1.2); // sunk paving, .25 m (inside the walker's step), clear of the patch and of a column
    if (ce == 3) { // ceiling collapse: a hole through the roof and its fallen heap below
      const sg = r(2) * 2 - 1, u = r(3) - 1, hx = hub ? cx + u * 0.9 : ax ? cx + u : cx, hz = hub ? cz + sg * 0.9 : ax ? cz : cz + u;
      el(A, 1, [hx, ch + 0.4, hz], [1.2, 1.3, 1.2]);
      mound(hx + (hub ? 0.5 : 0), hz + (hub ? 0.5 : 0), 0.9, 0.5);
    }
  } else {
    // END court: an open moonlit court. A ring of 8 standing slabs (1.2-2 m, each different: east ones <= 1.6 m so the moon reaches the ring centre; one slipped, one broken with its chunk beside it), a broken rim of columns on the shadow side, a fallen column, heaps
    // no dais: the ring stands on the flush floor (a one-voxel, .25 m step tore the surface-net mesh into black shard holes: scripts/shard.test.mjs audits the court mesh)
    const [ex, ez] = dp(d0);
    SX.forEach(({ c, n }, i) => { // slim megaliths 1.85-2.6 m (the east three <= 2 m: their shadows stop short of the ring centre), 1.1-1.3 m wide, .4 m thick; i 5 leans (stepped cap), i 3 slipped, i 6 broken short with its top fallen forward
      const h = 1.85 + 0.08 * r(10), w = 0.55 + 0.05 * r(3), x = rc[0] + c[0], z = rc[1] + c[1], tx = n[0] ? [0.2, w] : [w, 0.2], top = i == 6 ? 0.9 : i < 2 || i > 6 ? 1.15 + 0.15 * (h - 1.85) : h, st = (y0, y1, dx = 0, dz = 0) => bx(B, 0, x + dx - tx[0], x + dx + tx[0], y0, y1, z + dz - tx[1], z + dz + tx[1], 0.08, 0.1);
      if (i == 3) { st(fy - 0.2, fy + 1.7); st(fy + 1.65, fy + top, 0.2 * n[1], 0.2 * n[0]); } // slipped: the cap shifted sideways along the face
      else if (i == 5) { st(fy - 0.2, fy + 1.7); st(fy + 1.65, fy + 2.15, -0.15 * n[0], -0.15 * n[1]); st(fy + 2.1, fy + top + 0.1, -0.3 * n[0], -0.3 * n[1]); } // leaning outward in two steps (a prim cannot rotate)
      else st(fy - 0.2, fy + top);
      if (i == 6) bx(B, 0, x + 0.85 * n[0] - (n[0] ? 0.3 : 0.55), x + 0.85 * n[0] + (n[0] ? 0.3 : 0.55), fy - 0.1, fy + 0.35, z + 0.85 * n[1] - (n[0] ? 0.55 : 0.3), z + 0.85 * n[1] + (n[0] ? 0.55 : 0.3), 0.08, 0.1);
    });
    for (let i = 0; i < 8; i++) {
      const u = i < 4 ? [[-5, -5], [5, -5], [-5, 5], [5, 5]][i] : [[0, -5.25], [0, 5.25], [-5.25, 0], [5.25, 0]][i - 4], x = cx + u[0], z = cz + u[1];
      if (r(3) && u[0] <= 0 && Math.hypot(x - ex, z - ez) > 3.5 && Math.hypot(x - rc[0], z - rc[1]) > 4.9 && !hit([x - 0.6, x + 0.6, z - 0.6, z + 0.6], ZN)) { const tp = r(2) ? 3.4 : fy + 1.2 + 0.4 * r(6); cy(B, 1, [x, (fy - 0.2 + tp) / 2, z], 0.5, (tp - fy + 0.2) / 2); }
    }
    const fx = cx - 4.6, fz = cz + (r(2) * 2 - 1) * 4.6;
    if (Math.hypot(fx - ex, fz - ez) > 4 && Math.hypot(fx - rc[0], fz - rc[1]) > 4.2 && !hit([fx - 1.3, fx + 1.3, fz - 1.3, fz + 1.3], ZN)) cy(B, r(2) * 2, [fx, fy + 0.45, fz], 0.45, 1.2);
    for (let i = 0, n = 2 + r(2); i < n; i++) { const x = cx + (r(2) * 2 - 1) * 5.2, z = cz + (r(11) - 5) * 0.8; if (Math.hypot(x - ex, z - ez) > 4 && Math.hypot(x - rc[0], z - rc[1]) > 4.4 && !(x > cx + 3 && Math.abs(z - cz) < 3.2) && Math.hypot(x - E, z - fn.z) > 4 &&!hit([x - 0.9, x + 0.9, z - 0.9, z + 0.9], ZN)) mound(x, z, 0.8, 0.45); }
  }
  const dy = o.lv ? LH : 0, T = [];
  if (dy) { A.shift(); C.length = 0; L.forEach((l) => l.forEach((q) => { q[5] += dy; })); } // level 1: the whole recipe lowered by LH (8 m down), roofed by the rock under level 0: no sky box (the first carve), no moon well
  const sg = o.seed >>> 0, sk = (25530 + 13104 * (ms & 127)) % 65521; // sigil seeds from pre-verified progressions (scripts/sigil.test.mjs checks every member): a wall room takes slot maze seed + id; the END ring takes 8 consecutive seeds from a second one
  for (let i = 0; i < 3; i++) an.push(hub || o.end ? [cx + (i & 1 ? 1 : -1) * (hw - 0.5 > 5 ? 5 : hw - 0.5), fy, cz + (i & 2 ? 1 : -1) * (hd - 0.5 > 5 ? 5 : hd - 0.5)] : [ax ? cx + (i - 1) * 2 : cx + (aw0 - 0.3), fy, ax ? cz + (aw0 - 0.3) : cz + (i - 1) * 2]);
  const OT = o.end ? 6.1 : TOP, info = {
    fy, ch, ce, lk: k.lk, hw: o.end ? 0 : hub ? hw : 0, hd: o.end ? 0 : hub ? hd : 0,
    lit: [lcx, fy, lcz], litBox: [lx0, lz0, lx1, lz1],
    open: [lcx + MX * (OT - fy), OT, lcz + MZ * (OT - fy)],
    ...o.end && { sigil: { pos: [rc[0] + SX[0].p[0], fy + 1.05, rc[1]], n: [-1, 0, 0], seed: sk, ring: SX.map(({ p }, i) => [rc[0] + p[0], fy + (i == 6 ? 0.55 : 1.05), rc[1] + p[1], sk + i]) } },
    rubble: rb, growth: { kind: cis ? 4 : nv ? 1 : (sg >>> 5) % 5, density: nv ? 1 : o.spawn ? 0.9 : cis ? 0.7 : 0.25 + 0.25 * ((sg >>> 9) & 3), anchors: an },
    flies: o.end ? [[rc[0], fy + 1.6, cz - 3], [cx + 2, fy + 1.4, cz + 2], [cx - 4, fy + 1.8, cz + 3]] : o.doors.length == 1 || o.lv ? [[lcx, fy + 1.4, lcz], [lcx + 0.8, fy + 1.9, lcz - 0.6], [lcx - 0.7, fy + 1.2, lcz + 0.8], [lcx, fy + 2.2, lcz + 0.3]] : (sg >>> 13) % 5 == 0 ? [[lcx, fy + 1.4, lcz]] : [],
  };
  if (o.spawn) info.spawn = { pos: [sp[0], fy, sp[1]], yaw: YAW[d0.side] };
  const f = fin(o, ms, L, T, info), I = f.info;
  if (o.end) I.gd.t = [fn.x, fy, fn.z];
  I.dy = dy;
  if (dy) { I.fy += dy; I.ch += dy; [I.lit, I.open, ...I.rubble, ...I.growth.anchors, ...I.flies].forEach((p) => { p[1] += dy; }); }
  return f;
};

const cache = new WeakMap();
export const roomsOf = (m) => {
  let c = cache.get(m);
  if (c) return c;
  const looks = [];
  m.rooms.forEach((o) => { let k; for (let a = 0; a < 16; a++) if (differ0(o, looks, (k = lookOf(o, a)))) break; looks[o.id] = k; });
  for (const [f, vs] of [['ce', [0, 1, 2, 3, 5]], ['lk', [0, 1, 2]]]) for (const v of vs) { // a maze uses every ceiling treatment and every well shape: a missing one goes to the last room whose value is not unique and that stays unlike its neighbours
    const sh = (o) => m.rooms.filter((p) => !p.end && looks[p.id][f] == looks[o.id][f]).length > 1, o = !m.rooms.some((p) => !p.end && looks[p.id][f] == v) && [...m.rooms].reverse().find((p) => !p.end && p.arch != 'stair' && sh(p) && p.doors.every((d) => differ(looks[d.to], { ...looks[p.id], [f]: v })));
    if (o) looks[o.id] = { ...looks[o.id], [f]: v };
  }
  const rs = m.rooms.map((o) => mk(o, looks[o.id], m.seed, m.fin)), parts = [...rs.map((q) => q.hi ? [] : q.L[0]), ...rs.map((q) => q.T), ...rs.map((q) => q.hi ? q.L[0] : []), ...rs.map((q) => q.L[1]), ...rs.map((q) => q.L[2])], recs = new F(parts.reduce((a, b) => a + b.length, 0));
  let at = 0;
  for (const p of parts) recs.set(p, at), at += p.length;
  c = { recs, n: recs.length / 12, own: rs.map((q) => q.own), info: rs.map((q) => q.info), sec: [] };
  cache.set(m, c);
  return c;
};
export const roomRecs = (m, id) => roomsOf(m).own[id];
export const hallD = (m) => [m.fin.D[0], roomsOf(m).info[m.end].fy, m.fin.D[1]]; // the hall's world offset [Dx, Dy, Dz]: Dy = the END court's floor height (its look), so the floor is flat through the door; all three are .25 m lattice multiples
export const worldBox = (m) => { // the walker's respawn box: the union of the maze extent and the hall footprint (hallD + HALL), 2 m margin; y range fixed
  const D = hallD(m);
  const A = gate.a && gate.u, B = SECTOR.A.box; // gate.a: the arena's box (z -40 .. 41, y up to 22: the tiers and the sky above the bowl)
  return [[-2, m.lv ? -3 + LH : -3, mn(-2, D[2] + (A ? B[0][2] : HALL.z0) - 2)], [mx(m.W * CELL + 2, D[0] + (A ? B[1][0] : gate.u ? SECTOR.U.box[1][0] : HALL.x1) + 2), A ? B[1][1] + D[1] : 9, mx(m.H * CELL + 2, D[2] + (A ? B[1][2] : HALL.z1) + 2)]]; // (gate.u: the undercroft's far end too) a second level (m.lv) reaches |LH| m lower: the walker is not respawned in it
};
// THE GREAT HALL AS A STREAMED UNIT. Its id is m.rooms.length (one past the last room: the maze records, their doors and hash() do not know it). hallRec(m) = a room-like record {id, hall: 1, x, z, w, d (cell units of its footprint: the seam plane to HALL.x1, door row +- HALL.z1),
// doors: [the west door to the END], gate: the END's east door seen from the END (to: the hall)}; it is the END <-> hall ring-1 relation, used by stream.js only while its gate is on. roomInfo(m, hall) = a minimal descriptor (the light / lit-patch descriptor is a later slice).
// roomSector(m, hall) = the v1 hall grid (hall.js, apse depth 0 = the closed v1 apse) with every record translated by D = hallD(m) and the origin moved by D (so samples are taken at world p, as the END's are), core from sample column 13 (the seam plane), whole height / depth.
export const hallId = (m) => m.rooms.length;
// THE ROOF LID (sdf.js sdfLid, collision only): the walker's field is capped at the roof plane TOP over the maze footprint (x up to the seam + 1 m, any z), so no part of the capsule can pass the roof plane and nobody stands on a wall rim or a roof.
// The second level is BELOW the roof plane (nothing rises above it), so the lid covers every maze cell, the stair's and the lower rooms' included.
export const lidOf = (m) => (x) => x < m.W * CELL + 1;
// THE ARENA CAP (sdf.js sdfCap, collision only, the set piece's frame: world = hall-local + hallD(m), so it holds for every maze): past hall-local x 64 the walker's field is min(field, (CAPR - er) / E), er = the tiers' ring metric hypot(x - 108, z * E) (arena.js: centre x 108, E = 45 / 35),
// a solid outside an elliptical cylinder at any height. CAPR 43.6 = just past the tier edge (r 43.2; the outer wall is 43.2..45): a capsule centre can reach er 43.6 - 0.3 E = 43.21, so the tiers and the rubble inside stay exactly as they are, while the wall rim, the arched bays, the low wedges and the collapse gap are closed. The vomitorium (z -6.3 +- 1.6, x < 88) stays open; west of x 64 (hall, undercroft, ramp) the cap is off.
export const CAPR = 43.6;
export const capOf = (m) => { const [X, , Z] = hallD(m); return (x, z) => x < X + 64 || Math.abs(z - Z + 6.3) < 1.6 && x < X + 88 ? 1e9 : (CAPR - Math.hypot(x - X - 108, (z - Z) * 9 / 7)) * 7 / 9; };
const hc = new WeakMap(), hu = new WeakMap(), uc = new WeakMap(), ac = new WeakMap();
// THE UNDERCROFT (gate.u): part 1 of the set piece, id m.rooms.length + 1, behind the hall's apse. Footprint (roomAt): hall-local x HALL.x1 (29, where the hall's own footprint ends) to the U sector's far box edge, the hall's z band. The two grids overlap in x 27.12 .. 27.62 (U's first columns / the hall's last), the plane that decides who answers
// is the U core (sector.core below: from sample column 2 = x 27.62, the hall's last sample plane; the hall keeps its own core to its grid's end), it is not the footprint. The door pair hall <-> U is the apse threshold, hall-local x 29.5 (arena.js: the 0.3 m step), door row z.
export const uId = (m) => m.rooms.length + 1;
const UTH = 29.5;
export const aId = (m) => m.rooms.length + 2;
const US = 62.37; // hall-local x of the U / A plane; the arena's door (the ramp, z -6.3) is on it
export const uRec = (m) => {
  const a = gate.a ? 1 : 0; let k = uc.get(m); k || uc.set(m, k = []); let u = k[a]; // gate.a: the footprint ends on the U / A plane and a second door leads to the arena
  if (!u) { const F_ = m.fin, D = hallD(m), x0 = D[0] + HALL.x1, x1 = D[0] + (a ? US : SECTOR.U.box[1][0]); k[a] = u = { id: uId(m), hall: 1, arch: 'undercroft', x: x0 / CELL, z: (F_.z + HALL.z0) / CELL, w: (x1 - x0) / CELL, d: (HALL.z1 - HALL.z0) / CELL, box: [x0, x1, F_.z + HALL.z0, F_.z + HALL.z1], doors: [{ side: 3, cx: (D[0] + UTH) / CELL, cz: F_.row, type: 1, to: hallId(m) }, ...a ? [{ side: 1, cx: (D[0] + US) / CELL - 1, cz: (D[2] - 6.3) / CELL - 0.5, type: 1, to: aId(m) }] : []] }; }
  return u;
};
// THE ARENA (gate.a): part 2, id m.rooms.length + 2. Footprint = the sector's box in x from the U / A plane, z -40.13 .. 40.87 (the bowl and the plain), the door back to U at the ramp (z -6.3).
export const aRec = (m) => {
  let r = ac.get(m);
  if (!r) { const D = hallD(m), B = SECTOR.A.box, x0 = D[0] + US, x1 = D[0] + B[1][0], z0 = D[2] + B[0][2], z1 = D[2] + B[1][2]; ac.set(m, r = { id: aId(m), hall: 1, arch: 'arena', x: x0 / CELL, z: z0 / CELL, w: (x1 - x0) / CELL, d: (z1 - z0) / CELL, box: [x0, x1, z0, z1], doors: [{ side: 3, cx: (D[0] + US) / CELL, cz: (D[2] - 6.3) / CELL - 0.5, type: 1, to: uId(m) }] }); }
  return r;
};
// v1's respawn rule (97kb-giant player.js:10) in this world: a walker who leaves the world box at hall-local x > 60 respawns at the arena's pose (SECTOR.A.rs), else at the maze spawn. { p: [x, y, z] world, x: the world x beyond which it applies }; null without gate.a.
export const respawnA = (m) => { if (!(gate.a && gate.u)) return null; const D = hallD(m); return { p: SECTOR.A.rs.map((v, i) => v + D[i]), x: D[0] + 60 }; };
export const hallRec = (m) => {
  let h = hc.get(m);
  if (!h) { const F_ = m.fin, id = hallId(m); hc.set(m, h = { id, hall: 1, arch: 'hall', x: m.W, z: (F_.z + HALL.z0) / CELL, w: (F_.D[0] + HALL.x1) / CELL - m.W, d: (HALL.z1 - HALL.z0) / CELL, box: [m.W * CELL, F_.D[0] + HALL.x1, F_.z + HALL.z0, F_.z + HALL.z1], doors: [{ side: 3, cx: m.W, cz: F_.row, type: 2, to: m.end }], gate: { side: 1, cx: F_.cx, cz: F_.row, type: 2, to: id } }); }
  if (!gate.u) return h;
  let v = hu.get(m); // gate.u: the same record plus the door to the undercroft (east, at the apse threshold), last
  if (!v) hu.set(m, v = { ...h, doors: [...h.doors, { side: 1, cx: (hallD(m)[0] + UTH) / CELL - 1, cz: m.fin.row, type: 1, to: uId(m) }] });
  return v;
};
export const roomInfo = (m, id) => id == hallId(m) ? hallInfo(m) : id == uId(m) && gate.u ? uInfo(m) : id == aId(m) && gate.u && gate.a ? aInfo(m) : roomsOf(m).info[id];
const aInfo = (m) => { const c = roomsOf(m), D = hallD(m), a = aRec(m); return c.a ||= { id: a.id, arch: 'arena', hall: 1, fy: D[1] + SECTOR.A.rs[1], cell: [a.box[0], a.box[2], a.box[1], a.box[3]], doors: [{ to: uId(m), side: 3, type: 1, w: 2.6, h: 2.7, p: [D[0] + US, D[1] + 4.4, D[2] - 6.3] }] }; };
// The descriptor `build` draws a PART with (main.js): the hall's own; U's is the HALL's (one frame, one light block: flag 16, the pool / breach / nave constants, the noise frame) with the cell box widened to the union of the two footprints, so every reader of the block's cell box (the shaders' rt, plg, hf: the v1-look zone and the set-piece shadow window) sees hall + U.
// The arena's block keeps the HALL's own cell box (the west-end terms read it: hbw) and carries its own footprint apart as `ab` (render.js: the shaders' `af`, the second v1-look / set-piece-map zone).
export const partInfo = (m, id) => { const h = roomInfo(m, hallId(m)); return id == hallId(m) ? h : id == aId(m) ? { ...h, id, ab: roomInfo(m, id).cell } : { ...h, id, cell: [h.cell[0], h.cell[1], roomInfo(m, id).cell[2], h.cell[3]] }; };
const uInfo = (m) => { const c = roomsOf(m), D = hallD(m), u = uRec(m); return c['u' + !!gate.a] ||= { id: u.id, arch: 'undercroft', hall: 1, fy: D[1] + FU, cell: [u.x * CELL, u.box[2], (u.x + u.w) * CELL, u.box[3]], doors: [{ to: hallId(m), side: 3, type: 1, w: 4.6, h: 2.6, p: [D[0] + UTH, D[1] + FU, D[2]] }] }; };
const hallInfo = (m) => { const c = roomsOf(m), F_ = m.fin, D = hallD(m), h = hallRec(m); return c.hall ||= { id: h.id, arch: 'hall', hall: 1, fy: D[1], cell: [h.x * CELL, F_.z + HALL.z0, (h.x + h.w) * CELL, F_.z + HALL.z1], doors: [{ to: m.end, side: 3, type: 2, w: F_.w, h: F_.h, p: [F_.x, D[1], F_.z] }] }; };
export const roomSector = (m, id) => {
  const c = roomsOf(m);
  const sk = gate.u && id >= hallId(m) ? 'u' + (gate.a ? 'a' : '') + id : id; // gate.u: the hall (open apse) and the undercroft are cached apart from the closed-apse hall; gate.a: U's core ends at the arena
  if (c.sec[sk]) return c.sec[sk];
  if (id == hallId(m)) {
    const D = hallD(m), H = hallSector(hallPrims({ top: m.fin.h - D[1], apse: gate.u ? APSE : 0, w: m.fin.w })), prims = new F(H.prims);
    for (let i = 0; i < H.n; i++) for (let a = 0; a < 3; a++) prims[i * 12 + 4 + a] += D[a];
    return c.sec[sk] = { origin: H.origin.map((v, a) => v + D[a]), dims: H.dims, vox: VOX, prims, n: H.n, own: H.n, core: H.core, hall: 1 };
  }
  if (gate.u && id == uId(m)) { // the undercroft: arena.js SECTOR.U with the records arenaLists forms from the open-apse hall list (no hall skin), all moved by D; core = from sample column 2 (x 27.62, the hall's last sample plane) to the grid's end, whole height / depth
    const D = hallD(m), S = SECTOR.U, { prims: P0, count } = arenaLists(hallPrims({ top: m.fin.h - D[1], apse: APSE, w: m.fin.w })).U, prims = new F(P0);
    for (let i = 0; i < count; i++) for (let a = 0; a < 3; a++) prims[i * 12 + 4 + a] += D[a];
    return c.sec[sk] = { origin: S.origin.map((v, a) => v + D[a]), dims: S.dims, vox: S.vox, os: S.os, lift: S.lift, prims, n: count, own: count, core: [[2, 0, 0], gate.a ? [UA, S.dims[1], S.dims[2]] : S.dims], hall: 1, part: 1 };
  }
  if (gate.u && gate.a && id == aId(m)) { // the arena: arena.js SECTOR.A (.5 m voxels, bake 1 m) with arenaLists(...).A (no hall skin: asserted) moved by D; core from sample column AS (x 62.37) to the grid's end
    const D = hallD(m), S = SECTOR.A, { prims: P0, count } = arenaLists(hallPrims({ top: m.fin.h - D[1], apse: APSE, w: m.fin.w })).A, prims = new F(P0);
    for (let i = 0; i < count; i++) for (let a = 0; a < 3; a++) prims[i * 12 + 4 + a] += D[a];
    return c.sec[sk] = { origin: S.origin.map((v, a) => v + D[a]), dims: S.dims, vox: S.vox, os: S.os, lift: 0, prims, n: count, own: count, core: [[AS, 0, 0], S.dims], hall: 1, part: 2 };
  }
  const o = m.rooms[id], lo = [o.x * CELL - 1, BOT + (o.lv || o.arch == 'stair' ? LH : 0), o.z * CELL - 1], hi = [(o.x + o.w) * CELL + 1, BOT + (NY - 1) * VOX + (o.lv ? LH : 0), (o.z + o.d) * CELL + 1], // a lower room: the same box lowered by |LH|; the stair: both levels
    k = lo.map((v, a) => Math.floor((v - ORG[a]) / VOX + 1e-9)), dims = hi.map((v, a) => Math.ceil((v - ORG[a]) / VOX - 1e-9) - k[a] + 1), origin = k.map((v, a) => ORG[a] + v * VOX),
    box = [origin, origin.map((v, a) => v + dims[a] * VOX)], L = [];
  for (let i = 0; i < c.n; i++) {
    const r = c.recs.subarray(i * 12, i * 12 + 12), t = r[0] == 1;
    if ([0, 1, 2].every((q) => { const v = t ? r[8 + (q == r[3] ? 2 : 0)] : r[8 + q]; return r[4 + q] - v - 2.6 <= box[1][q] && r[4 + q] + v + 2.6 >= box[0][q]; })) L.push(...r);
  }
  const prims = new F(L);
  return c.sec[id] = { origin, dims, vox: VOX, prims, n: prims.length / 12, own: c.own[id].length / 12 };
};

// Puts the room's sigil on a real wall: from the room centre rays go outward at eye height (fy + 1.7) in the four directions, the door wall first, at lateral offsets beside the threshold then the others; the first hit whose 1.2 x 1.2 m box is one flat rock face with air in front wins
// (dens(x,y,z) < 0 = air, any density of the room: CPU twin or tests). Sets info.sigil.pos / n once (END keeps the ring on the court floor) and returns the sigil; null pos entries stay [0,0,0] with n [0,0,0] (nothing drawn) if no wall qualifies.
export const placeSigil = (i, dens) => {
  const g = i.sigil;
  if (g.ring || g.placed) return g;
  g.placed = 1;
  const [X, Z, E, S] = i.cell, cx = (X + E) / 2, cz = (Z + S) / 2, y = i.fy + 1.7, d0 = i.doors[0], s0 = d0.side, w = [0, 1.8, 2.5][d0.type];
  const ds = [s0, ...i.doors.map((d) => d.side).filter((s) => s != s0)], ray = [];  // [ox, oz, dx, dz]: a ray from (ox, oz) along (dx, dz) to the face it hits (the face looks back at the ray's origin)
  for (const s of ds) for (const a of [3.4, 2.9, 4.2, 4.8, 2.4, 5.4]) for (const k of [1, -1]) ray.push([cx + DX[s] * a, cz + DZ[s] * a, -DZ[s] * k, DX[s] * k]); // door jambs: the passage walls beside each threshold
  for (const u of [w + 0.9, -w - 0.9]) ray.push([cx - DZ[s0] * u, cz + DX[s0] * u, DX[s0], DZ[s0]]); // the door wall beside the opening
  for (const s of [0, 1, 2, 3].filter((s) => s != s0)) for (const u of [0, 1, -1, 1.5, -1.5, 2, -2, 2.5, -2.5, 3, -3]) ray.push([cx - DZ[s] * u, cz + DX[s] * u, DX[s], DZ[s]]);
  for (const sz of [0.5, 0.34, 0.24]) for (const [ox, oz, dx, dz] of ray) { // largest glyph first, smaller ones where the wall is curved (vaulted bays)
    const h = 1.2 * sz, px = -dz, pz = dx;
    if (dens(ox, y, oz) >= 0) continue;
    let t = 0; while (t < 7 && dens(ox + dx * t, y, oz + dz * t) < 0) t += 0.05;
    if (t >= 7) continue;
    let lo = t - 0.05, hi = t; for (let k = 0; k < 6; k++) { const m = (lo + hi) / 2; if (dens(ox + dx * m, y, oz + dz * m) < 0) lo = m; else hi = m; }
    const q = [ox + dx * (lo - 0.02), y, oz + dz * (lo - 0.02)]; // 2 cm off the face
    if (q[0] < X - 0.6 || q[0] > E + 0.6 || q[2] < Z - 0.6 || q[2] > S + 0.6) continue; // never beyond the cell + a jamb (the sector grid's own edge, where a passage leaves it, is not a wall)
    let ok = dens(q[0] - dx * 0.8, y, q[2] - dz * 0.8) < 0;
    for (const [a, b] of [[0, 0], [h, h], [-h, h], [h, -h], [-h, -h]])
      ok = ok && dens(q[0] + px * a - dx * 0.12, y + b, q[2] + pz * a - dz * 0.12) < -0.01 && dens(q[0] + px * a + dx * 0.2, y + b, q[2] + pz * a + dz * 0.2) > 0.01;
    if (ok) { g.pos = q; g.n = [-dx, 0, -dz]; g.size = sz; return g; }
  }
  g.pos = [0, 0, 0]; g.n = [0, 0, 0]; g.size = 0;
  return g;
};

// GUIDE SIGIL: the one fixed-motif mark per room that shows the shortest route to the END (binding rule: plan.md). info.gd = { s (its own random stream: maze seed x room id, no other stream is read or advanced), k (index of the BFS-next door, -1 = END's
// great-hall door), t (that door's edge centre) }. placeGuide(i, dens) sets gd.pos / gd.n (unit; a wall face is horizontal, the floor is [0,1,0]) / gd.size on the built geometry (dens < 0 = air, the same CPU density as placeSigil; call it after placeSigil). Seeded candidates: a random point round the
// door (0.5 .. 4.3 m, any height), a ray from it at a random heading (1 room in 5 straight down = a floor slab) to the first face: wall stretch, jamb, column face or lintel face, whichever the ray meets. A candidate is kept only if (checked here, so by construction) it lies inside the room cell (+ a jamb), is >= 0.75 m
// nearer (3D, door centres at +1.5 m) to the BFS-next door than to every other door of the room, is 1.1 m clear of the decorative sigil, sits on one flat face (5 glyph-box points: air in front, rock behind) and is seen from >= 6 standing eye points (or half of them in a small room; floor, 1 m grid, eye +1.6; the spare points absorb the rubble the decor stage adds later) along a clear line against the density, facing it. Nothing fits = pos [0,0,0].
export const placeGuide = (i, dens) => {
  const g = i.gd;
  if (g.pos) return g;
  const R = mb(g.s), u = () => R() / 4294967296, [X, Z, E, S] = i.cell, fy = i.fy, D3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), tc = [g.t[0], g.t[1] + 1.5, g.t[2]], oc = i.doors.filter((_, k) => k != g.k).map((d) => [d.p[0], d.p[1] + 1.5, d.p[2]]),
    sg = (i.sigil.ring || [i.sigil.pos]).map((r) => r.slice(0, 3)), st = [], h = 0.48;
  for (let x = X + 1; x < E; x++) for (let z = Z + 1; z < S; z++) if (dens(x, fy - 0.12, z) > 0 && [0.3, 1, 1.6].every((a) => dens(x, fy + a, z) < -0.1)) st.push([x, fy + 1.6, z]);
  const seen = (q, n) => st.filter((e) => {
    const d = [q[0] - e[0], q[1] - e[1], q[2] - e[2]], L = Math.hypot(...d);
    if (L < 1.2 || L > 14 || -(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) / L < 0.25) return 0;
    for (let s = 0.2; s < L - 0.15; s += 0.2) if (dens(e[0] + d[0] * s / L, e[1] + d[1] * s / L, e[2] + d[2] * s / L) >= 0) return 0;
    return 1;
  }).length;
  const fk = g.k >= 0 && u() < 0.2, dk = i.doors[g.k], // the surface kind, drawn once (1 in 5 a floor slab: a flat floor would win nearly every ray otherwise; never in the END, whose door is no room door); the other kind only after 450 candidates found no spot
    cor = (x, z) => { const u_ = (x - dk.p[0]) * -DX[dk.side] + (z - dk.p[2]) * -DZ[dk.side], v = (x - dk.p[0]) * -DZ[dk.side] - (z - dk.p[2]) * -DX[dk.side]; return u_ > -0.5 && u_ < 2.4 && Math.abs(v) < dk.w / 2 + 0.1; }; // decor.js inDoor, margin 0: the door corridor where no rubble lies (its pieces keep 0.6 m off it)
  for (let a = 0; a < 700; a++) {
    const t = u() * 6.2832, r = 0.5 + u() * 3.8, w = u() * 6.2832, fl = a < 450 ? fk : !fk, p = [tc[0] + Math.cos(t) * r, fy + 1 + u() * 2.6, tc[2] + Math.sin(t) * r], d = fl ? [0, -1, 0] : [Math.cos(w), 0, Math.sin(w)];
    if (p[0] < X - 0.6 || p[0] > E + 0.6 || p[2] < Z - 0.6 || p[2] > S + 0.6 || dens(...p) >= 0) continue;
    let s = 0;
    while (s < 5 && dens(p[0] + d[0] * s, p[1] + d[1] * s, p[2] + d[2] * s) < 0) s += 0.1;
    if (s >= 5) continue;
    let lo = s - 0.1, hi = s;
    for (let k = 0; k < 6; k++) { const m = (lo + hi) / 2; if (dens(p[0] + d[0] * m, p[1] + d[1] * m, p[2] + d[2] * m) < 0) lo = m; else hi = m; }
    const q = [p[0] + d[0] * (lo - 0.02), p[1] + d[1] * (lo - 0.02), p[2] + d[2] * (lo - 0.02)], gr = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((e) => dens(q[0] + e[0] * 0.1, q[1] + e[1] * 0.1, q[2] + e[2] * 0.1) - dens(q[0] - e[0] * 0.1, q[1] - e[1] * 0.1, q[2] - e[2] * 0.1)), gl = Math.hypot(...gr) || 1;
    let n = gr.map((v) => -v / gl);
    n = fl ? (n[1] > 0.95 ? [0, 1, 0] : 0) : Math.abs(n[1]) < 0.25 ? [n[0] / Math.hypot(n[0], n[2]), 0, n[2] / Math.hypot(n[0], n[2])] : 0;
    if (!n || q[0] < X - 0.6 || q[0] > E + 0.6 || q[2] < Z - 0.6 || q[2] > S + 0.6 || (!fl && (q[1] < fy + 1.05 || q[1] > fy + 3.6)) || fl && (!dk || ![[1, 1], [-1, 1], [1, -1], [-1, -1]].every(([x, z]) => cor(q[0] + x * h, q[2] + z * h)))) continue; // a wall mark's glyph box stays above the rubble (< 0.55 m); a floor mark lies wholly in the rubble-free door corridor
    const dt = D3(q, tc);
    if (dt > 4.6 || oc.some((c) => dt + 0.75 > D3(q, c)) || sg.some((c) => D3(q, c) < 1.1)) continue;
    const tu = fl ? [1, 0, 0] : [-n[2], 0, n[0]], tv = fl ? [0, 0, 1] : [0, 1, 0];
    if (![[0, 0], [h, h], [-h, h], [h, -h], [-h, -h]].every(([x, y]) => { const c = q.map((v, k) => v + tu[k] * x + tv[k] * y); return dens(c[0] + n[0] * 0.32, c[1] + n[1] * 0.32, c[2] + n[2] * 0.32) < -0.01 && dens(c[0] + n[0] * 0.12, c[1] + n[1] * 0.12, c[2] + n[2] * 0.12) < -0.01 && dens(c[0] - n[0] * 0.2, c[1] - n[1] * 0.2, c[2] - n[2] * 0.2) > 0.01; })) continue;
    if (seen(q, n) < Math.min(6, st.length >> 1)) continue;
    g.pos = q; g.n = n; g.size = 0.4;
    return g;
  }
  g.pos = [0, 0, 0]; g.n = [0, 0, 0]; g.size = 0;
  return g;
};
