// Room modules (pure: no DOM/GPU, no imports but gen.js, Node-importable). Turns a generated maze (gen.js) into geometry
// (the engine's 12-float primitive records) plus a per-room descriptor. The page streams these (stream.js / main.js build each room as a mini-sector
// from roomSector, render.js draws it); light.js, flora.js and decor.js read the descriptor. Exports: records (roomsOf / roomRecs), roomSector, roomInfo, placeSigil.
//
// API (all metres, world space; x east, z south, y up; cell (cx,cz) has its min corner at (cx*8, *, cz*8)):
//   roomsOf(maze)        -> { recs: Float32Array (EVERY record of the maze in the one global order below), n, own: [Float32Array per room],
//                             info: [descriptor per room] }   (cached per maze object; build cost ~7 ms per maze)
//   roomRecs(maze, id)   -> the room's OWN records (12 f32 each, <= ~40 in practice, asserted <= 60)
//   roomSector(maze, id) -> { origin:[x,y,z], dims:[nx,ny,nz], vox:.25, prims: Float32Array, n, own }: the room as a mini-sector. Box = room cells
//                           + 1 m sideways, y -1.13 .. 6.12 (rock below the floor, air above TOP): dims = 42x30x42 (1x1 rooms) or 74x30x74 (END);
//                           origin = ORG + k*VOX per axis, so every lattice sample of two overlapping sectors is the same sample; box =
//                           origin .. origin + dims*vox. prims = every record of the maze whose AABB grown by 2.6 m touches the box (raw rock distances up to there agree between sectors), in the GLOBAL
//                           order (so overlapping sectors evaluate bit-identical density, also deep in the rock), n <= 255 (max seen 185),
//                           own = how many of them are the room's own (all of them).
//   roomInfo(maze, id)   -> descriptor { id, arch, hash (uint32 of the own records), fy (floor y: 0 or .25), ch (ceiling y 3.25/3.5), ce (ceiling: 0 flat, 5 flat on three beams,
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
import { CELL, DX, DZ } from './gen.js';
export const TOP = 4.75, VOX = 0.25, ORG = [-30.13, -2.13, -14.13], MX = 1.252, MZ = 0.2661, NY = 30, BOT = ORG[1] + 4 * VOX;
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
   { const s = mb((o.seed + M(a, 0x9e3779b1)) >>> 0), r = (n) => s() % n; return o.arch == 'nave' ? { ce: 6, ch: 3.75, fy: r(2) * 0.25, hw: 7, hd: 3, lk: 3 } : o.end ? { ce: 4, ch: 3.5, fy: r(2) * 0.25, hw: 6, hd: 6, lk: 0 } : { ce: o.spawn ? 1 : [1, 2, 3, 0, 1, 5][r(6)], ch: 3.25 + r(3) * 0.25, fy: r(2) * 0.25, hw: mx(2.25 + r(4) * 0.25, o.doors.some((d) => d.side == 1) ? 2.5 : 0), hd: 2.25 + r(4) * 0.25, lk: o.spawn ? 1 : r(3) }; }, // the spawn room is always vaulted with a collapse-hole well: the widest breach of the maze
  differ = (a, b) => a.ce != b.ce || (a.lk != b.lk && (a.ch != b.ch || a.hw != b.hw || a.hd != b.hd));

const differ0 = (o, looks, k) => o.doors.every((d) => d.to > o.id || differ(looks[d.to], k)), mk = (o, k) => {
  const L = [[], [], []], [A, B, C] = L, R = mb(o.seed ^ 0x5bd1e995), r = (n) => R() % n, { fy, ch, ce, hw, hd } = k, hasD = (s) => o.doors.some((d) => d.side == s),
    X = o.x * CELL, Z = o.z * CELL, E = X + o.w * CELL, S = Z + o.d * CELL, cx = (X + E) / 2, cz = (Z + S) / 2, FR = [], BL = [], hub = o.arch != 'straight' && !o.end, nv = ce == 6, dc = (d) => [(d.cx + 0.5) * CELL, (d.cz + 0.5) * CELL],
    free = (x, z, m) => FR.some((q) => x >= q[0] + m && x <= q[1] - m && z >= q[2] + m && z <= q[3] - m), d0 = o.doors[0], ax = d0.side & 1 ? 0 : 2, aw0 = AW[d0.type];
  bx(A, 1, X - 1.5, E + 12, TOP, TOP + 10, Z - 1.5, S + 3, 0, 0); // sky: the uniform rock top (reaches 12 m east, where the light leaves)
  if (o.end) {
    bx(A, 1, X + 2, E - 2, fy, TOP + 10, Z + 2, S - 2, 0.1); // roofless court, walls 2 m thick
    const [ex, ez] = dp(d0), q = rp(ex, ez, d0.side, -2.6, 0.5, -aw0, aw0);
    bx(A, 1, q[0], q[1], fy, ch, q[2], q[3]);
    BL.push(rp(ex, ez, d0.side, -5, 0.5, -aw0 - 0.5, aw0 + 0.5));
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
  // doors: exact opening (own half, 1 m of vestibule + .5 over the edge), jambs and a heavy lintel (adds)
  for (const d of o.doors) {
    const s = d.side, [ex, ez] = dp(d), w = HW[d.type], a = AW[d.type], t = DT[d.type];
    let q = rp(ex, ez, s, -1, 0.5, -w, w);
    bx(A, 1, q[0], q[1], fy, t, q[2], q[3]);
    for (const [l0, l1] of [[w, a + 0.5], [-a - 0.5, -w]]) { q = rp(ex, ez, s, -1, 0.3, l0, l1); bx(B, 0, q[0], q[1], fy - 0.3, 3.9, q[2], q[3], 0.03); } // jambs .6 m proud of the passage wall and buried .5 m in it (a .3 m slab flush with the wall was 1.2 voxels thick: the mesh tore into dark shard gaps)
    q = rp(ex, ez, s, -1, 0.3, -a - 0.5, a + 0.5); bx(B, 0, q[0], q[1], t, 3.9, q[2], q[3], 0.05);
  }
  if (ce == 5) for (const t of [-2, 0, 2]) { const h = hub ? (d0.side & 1 ? hd : hw) : aw0, q = rp(cx, cz, d0.side, t - 0.2, t + 0.2, -h - 0.3, h + 0.3); bx(B, 0, q[0], q[1], ch - 0.4, ch + 0.25, q[2], q[3], 0.04); } // flat ceiling on three beams (adds, cut by the well)
  // moonlit patch: a rectangle on walkable floor whose light well (a staircase of carves along the moon ray) stays inside the cell
  // (+ .75 m of rock) below y 3.8; above that it may cross into a neighbour's rock, which is solid there (ceilings <= 3.5, lintels <= 3.7)
  const Y = o.end ? [fy + 0.25, 1.5, 2.25, 3, 3.75, 4.5, 5.25, 6.1] : [fy + 0.75, 2, 3, 3.8, TOP + 0.25], chain = (x0, x1, z0, z1) => Y.slice(0, -1).map((_, i) => { const a = Y[i] - fy, yb = Y[i + 1] + (i < Y.length - 2 ? 0.15 : 0), b = yb - fy; return [fl(x0 - 0.25 + MX * a), ct(x1 + 0.25 + MX * b), Y[i], yb, fl(z0 - 0.25 + MZ * a), ct(z1 + 0.25 + MZ * b)]; });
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
    c.slice(0, -1).forEach((b) => bx(C, 1, b[0], b[1], b[2], b[3], b[4], b[5], 0.1, 0.1));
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
    for (let i = 0, n = 2 + r(2); i < n; i++) { const x = cx + (r(2) * 2 - 1) * 5.2, z = cz + (r(11) - 5) * 0.8; if (Math.hypot(x - ex, z - ez) > 4 && Math.hypot(x - rc[0], z - rc[1]) > 4.4 && !(x > cx + 3 && Math.abs(z - cz) < 3.2) && !hit([x - 0.9, x + 0.9, z - 0.9, z + 0.9], ZN)) mound(x, z, 0.8, 0.45); }
  }
  const all = L.flat(), own = new F(all.flat()), u32 = new Uint32Array(own.buffer);
  let hs = 2166136261;
  for (const v of u32) hs = M(hs ^ v, 16777619);
  const [ex, ez] = dp(d0), nx = -DX[d0.side], nz = -DZ[d0.side], sg = o.seed >>> 0;
  let sk = sg; while (![...Array(o.end ? 8 : 1)].every((_, i) => gk(sk % 65521 + i))) sk++;
  for (let i = 0; i < 3; i++) an.push(hub || o.end ? [cx + (i & 1 ? 1 : -1) * (hw - 0.5 > 5 ? 5 : hw - 0.5), fy, cz + (i & 2 ? 1 : -1) * (hd - 0.5 > 5 ? 5 : hd - 0.5)] : [ax ? cx + (i - 1) * 2 : cx + (aw0 - 0.3), fy, ax ? cz + (aw0 - 0.3) : cz + (i - 1) * 2]);
  const ly = fy, OT = o.end ? 6.1 : TOP, info = {
    id: o.id, arch: o.arch, hash: hs >>> 0, fy, ch, ce, lk: k.lk, hw: o.end ? 0 : hub ? hw : 0, hd: o.end ? 0 : hub ? hd : 0, nl: C.length, cell: [X, Z, E, S],
    doors: o.doors.map((d) => { const q = dp(d); return { to: d.to, side: d.side, type: d.type, w: 2 * HW[d.type], h: DT[d.type], p: [q[0], fy, q[1]] }; }),
    lit: [lcx, ly, lcz], litBox: [lx0, lz0, lx1, lz1],
    open: [lcx + MX * (OT - ly), OT, lcz + MZ * (OT - ly)],
    sigil: o.end ? { pos: [rc[0] + SX[0].p[0], fy + 1.05, rc[1]], n: [-1, 0, 0], seed: sk, ring: SX.map(({ p }, i) => [rc[0] + p[0], fy + (i == 6 ? 0.55 : 1.05), rc[1] + p[1], sk % 65521 + i]) } : { pos: [ex + nx * 0.78, DT[d0.type] + 0.3, ez + nz * 0.78], n: [nx, 0, nz], seed: sk },
    rubble: rb, growth: { seed: M(sg, 0x2545f491) >>> 0, kind: cis ? 4 : nv ? 1 : (sg >>> 5) % 5, density: nv ? 1 : o.spawn ? 0.9 : cis ? 0.7 : 0.25 + 0.25 * ((sg >>> 9) & 3), anchors: an },
    flies: o.end ? [[rc[0], fy + 1.6, cz - 3], [cx + 2, fy + 1.4, cz + 2], [cx - 4, fy + 1.8, cz + 3]] : o.doors.length == 1 ? [[lcx, fy + 1.4, lcz], [lcx + 0.8, fy + 1.9, lcz - 0.6], [lcx - 0.7, fy + 1.2, lcz + 0.8], [lcx, fy + 2.2, lcz + 0.3]] : (sg >>> 13) % 5 == 0 ? [[lcx, fy + 1.4, lcz]] : [],
  };
  if (o.spawn) info.spawn = { pos: [sp[0], fy, sp[1]], yaw: YAW[d0.side] };
  return { L: L.map((p) => new F(p.flat())), own, info };
};

const cache = new WeakMap();
export const roomsOf = (m) => {
  let c = cache.get(m);
  if (c) return c;
  const looks = [];
  m.rooms.forEach((o) => { let k; for (let a = 0; a < 16; a++) if (differ0(o, looks, (k = lookOf(o, a)))) break; looks[o.id] = k; });
  for (const [f, vs] of [['ce', [0, 1, 2, 3, 5]], ['lk', [0, 1, 2]]]) for (const v of vs) { // a maze uses every ceiling treatment and every well shape: a missing one goes to the last room whose value is not unique and that stays unlike its neighbours
    const sh = (o) => m.rooms.filter((p) => !p.end && looks[p.id][f] == looks[o.id][f]).length > 1, o = !m.rooms.some((p) => !p.end && looks[p.id][f] == v) && [...m.rooms].reverse().find((p) => !p.end && sh(p) && p.doors.every((d) => differ(looks[d.to], { ...looks[p.id], [f]: v })));
    if (o) looks[o.id] = { ...looks[o.id], [f]: v };
  }
  const rs = m.rooms.map((o) => mk(o, looks[o.id])), parts = [0, 1, 2].flatMap((p) => rs.map((q) => q.L[p])), recs = new F(parts.reduce((a, b) => a + b.length, 0));
  let at = 0;
  for (const p of parts) recs.set(p, at), at += p.length;
  c = { recs, n: recs.length / 12, own: rs.map((q) => q.own), info: rs.map((q) => q.info), sec: [] };
  cache.set(m, c);
  return c;
};
export const roomRecs = (m, id) => roomsOf(m).own[id];
export const roomInfo = (m, id) => roomsOf(m).info[id];
export const roomSector = (m, id) => {
  const c = roomsOf(m);
  if (c.sec[id]) return c.sec[id];
  const o = m.rooms[id], lo = [o.x * CELL - 1, BOT, o.z * CELL - 1], hi = [(o.x + o.w) * CELL + 1, BOT + (NY - 1) * VOX, (o.z + o.d) * CELL + 1],
    k = lo.map((v, a) => Math.floor((v - ORG[a]) / VOX + 1e-9)), dims = hi.map((v, a) => Math.ceil((v - ORG[a]) / VOX - 1e-9) - k[a] + 1), origin = k.map((v, a) => ORG[a] + v * VOX),
    box = [origin, origin.map((v, a) => v + dims[a] * VOX)], L = [];
  for (let i = 0; i < c.n; i++) {
    const r = c.recs.subarray(i * 12, i * 12 + 12), t = r[0] == 1;
    if ([0, 1, 2].every((q) => { const v = t ? r[8 + (q == r[3] ? 2 : 0)] : r[8 + q]; return r[4 + q] - v - 2.6 <= box[1][q] && r[4 + q] + v + 2.6 >= box[0][q]; })) L.push(...r);
  }
  const prims = new F(L);
  return c.sec[id] = { origin, dims, vox: VOX, prims, n: prims.length / 12, own: c.own[id].length / 12 };
};

// A glyph seed is drawn only if its figure (JS twin of the WGSL sgl, 48 x 48 raster) neither mirrors about the vertical axis (overlap < 0.7: a face, a helmet) nor encloses a hole (a ring, a visor); a seed that does is skipped (sk++ at the descriptor).
const H = Math.hypot, AB = Math.abs, Fl = Math.floor, CO = Math.cos, SI = Math.sin, AT = Math.atan2, bt = (f) => new Uint32Array(new F([f]).buffer)[0],
  hu = (x) => { let h = M(x, 747796405) + 2891336453 >>> 0; h = M(h >>> (h >>> 28) + 4 ^ h, 277803737); return (h >>> 22 ^ h) >>> 0; },
  hr = (a, b, c) => (hu(hu((hu(bt(a)) ^ bt(b)) + bt(c))) >>> 8) / 16777216,
  gl = (s) => {
    const R = (a, b) => hr(s, a, b), w = R(9, 1) * 4 | 0, P = [0, 1, 2, 3].map((k) => { const a = 6.283 * (k * 0.22 + 0.1 * R(k, 6) + R(7, 6)), r = 0.35 + 0.55 * R(k, 7); return [r * CO(a), r * SI(a)]; });
    return (x, y) => {
      const e = H(x, y); let d;
      if (w < 1) { const a = AT(y, x) / 1.2566 + R(3, 3), k = Fl(a), h = R(k, 1); d = h < 0.25 ? 9 : AB(e - 0.4 - 0.2 * R(0, 0) - 0.45 * (a - k) ** (0.7 + 0.8 * R(2, 2)) + 0.07 * h); }
      else if (w < 2) { const r = 0.35 + 0.55 * R(1, 2), a = 6.283 * R(2, 2), t = 0.2 + 0.5 * R(4, 2), v = (AT(y, x) - a) / 6.2832 + 0.5, g = AB(v - Fl(v) - 0.5) * 6.2832, k = mx(g, 0.6 + 1.2 * R(3, 2)); d = mn(H(e * CO(g) - r * CO(k), e * SI(g) - r * SI(k)), H(x - CO(a) * r * t, y - SI(a) * r * t) - 0.1); }
      else if (w < 3) { const o = R(1, 4) - 0.5, a = x - o - 0.3 * Math.sign(o), u = AB(a), L = a < 0 ? 0.5 : 0, v = (y - u * (0.5 + L)) / 0.46 + L, k = Fl(v + 0.5); d = mn(u < 0.2 + 0.9 * R(k, 5 + L) ? AB(v - k) * 0.35 : 9, y < R(3, 5) ? u : 9); }
      else d = mn(...[0, 1, 2].map((i) => { const [ax, ay] = P[i], [bx, by] = P[i + 1], lx = bx - ax, ly = by - ay, h = mn(mx(((x - ax) * lx + (y - ay) * ly) / (lx * lx + ly * ly), 0), 1); return H(x - ax - lx * h, y - ay - ly * h); }), ...P.map((p) => H(x - p[0], y - p[1]) - 0.1));
      return mx(d, 0.32 - e);
    };
  };
export const gk = (s) => {
    const f = gl(s), N = 48, Z = N * N, K = 2.4 / N, g = [], C = [], D = [...Array(Z).keys()];
    let a = 0, b = 0;
    for (const i of D) g.push(f((i % N + 0.5) * K - 1.2, 1.2 - ((i / N | 0) + 0.5) * K) < 0.1);
    for (const i of D) { const q = g[i - i % N * 2 + N - 1]; a += g[i] && q; b += g[i] || q; }
    const fill = (v, i, c) => { const o = [i]; v[i] = 1; for (let j = 0; j < o.length; j++) for (let k = 0; k < 9; k++) { const X = o[j] % N + k % 3 - 1, Y = (o[j] / N | 0) + (k / 3 | 0) - 1, q = Y * N + X; if (X >= 0 && Y >= 0 && X < N && Y < N && !v[q] && (c || k % 2)) v[q] = 1, o.push(q); } return o; }, z = g.slice(), v = g.map((c) => !c);
    for (const i of D) if (i < N || i >= Z - N || i % N % (N - 1) < 1) z[i] || fill(z, i);
    for (const i of D) if (!z[i] && fill(z, i).length > 5) return 0;
    for (const i of D) if (!v[i]) { const o = fill(v, i, 1), n = o.length, u = o.map((p) => p % N), t = o.map((p) => p / N | 0), m = (l) => (l.reduce((p, q) => p + q) / n + 0.5) * K, e = (l) => (mx(...l) - mn(...l) + 1) * K; C.push({ a: n / Z, x: m(u) - 1.2, y: 1.2 - m(t), w: e(u), h: e(t) }); }
    const B = C.filter((c) => c.a < 0.06 && c.w < 0.8 && c.h < 0.8 && c.y > 0.05); // two compact marks side by side over one wide low curve: a face
    return a / b < 0.7 && C.length > 0 && C.length < 9 && !B.some((p) => B.some((q) => AB(p.y - q.y) < 0.2 && AB(p.x + q.x) < 0.25 && AB(p.x - q.x) > 0.3 && C.some((c) => c.y < mn(p.y, q.y) - 0.3 && c.w >= 0.6 && c.h <= 0.6 * c.w)));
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
