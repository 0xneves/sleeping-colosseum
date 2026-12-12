// Seeded integer-only labyrinth generator (pure: no DOM/GPU, no floats; bit-identical everywhere).
//
// gen(seed) -> maze, always valid (deterministic retries derived from the seed). hash(maze) -> uint32.
//
// GRID: W x H cells (default 10x10), one level. CELL = 8 m (x,z), 6 m high. Cell (cx,cz): x = cx*8, z = cz*8 (min corner).
// SIDES (the one convention): side 0 = -z (north), 1 = +x (east), 2 = +z (south), 3 = -x (west); neighbour of a cell
//   across side s is (cx+DX[s], cz+DZ[s]), DX=[0,1,0,-1], DZ=[-1,0,1,0]. Opposite of s is s^2.
// ROTATION: rot (0..3) = quarter turns clockwise seen from above (x east, z south): a canonical side s lands on
//   world side (s+rot)&3. Actual door mask == rotMask(MASK[arch], rot), bit s = door on side s (rotMask exported).
// SOCKET TYPE (door.type): 1 door (2.4 m wide x 3 m), 2 wide (4 m). Both sides of a door always carry the same type.
//   Main-path doors (consecutive rooms of maze.path) are 2, every other door (branches, loops) is 1.
// ARCHETYPES and canonical mask (rot 0): chamber 1 (door on side 0, dead-end), pass 5 (sides 0,2: pass-through
//   chamber), straight 5 (sides 0,2: passage), bend 3 (sides 0,1), tee 7 (sides 0,1,2; side 3 closed),
//   cross 15, end 1 (2x2 court, one door; rot = the door's world side). straight/pass/cross rot is random among
//   the equivalent rotations. All rooms are 1x1 cells except 'end' (2x2) and 'nave' (the colonnade hall: 2x1 cells, w 2 d 1, rot 0; doors only
//   on its two short (east / west) sides, mask 0 = no mask rule; exactly one per maze, hung on a main-path room (never spawn / END) by one of those ends,
//   never a dead end (so never the cistern)).
// maze = { seed, W, H, tries, spawn: id, end: id, path: [ids spawn..end], cell: Int16Array(W*H) room id or -1,
//   rooms: [{ id, x, z, w, d (cell units, x,z = min cell), arch, rot, variant (0..4), seed (uint32, unique in maze),
//     doors: [{ side, cx, cz (cell INSIDE this room owning the door), type, to (room id across the edge) }],
//     main (on main path), mi (index along path or -1), spawn, end, dead (1 door, not spawn/end) }] }
// Consumer: for (const r of maze.rooms) for (const d of r.doors) -> door on cell (d.cx,d.cz), side d.side, world
//   centre of the edge = ((d.cx+.5+DX[d.side]/2)*CELL, (d.cz+.5+DZ[d.side]/2)*CELL). Each door appears in both rooms.
// Ids: path rooms are 0..end (spawn = 0, end = path.length-1), branch rooms follow.
export const CELL = 8, DX = [0, 1, 0, -1], DZ = [-1, 0, 1, 0], ARCHS = ['chamber', 'pass', 'straight', 'bend', 'tee', 'cross', 'end', 'cistern', 'nave', 'stair'];
// SECOND LEVEL (gen(seed, W, H, 1); default off = bit-identical): maze.lv = 2 only when a second level exists (absent otherwise); room.lv / door.lv = level, absent or 0 = level 0 (read as lv | 0), stair room lv 0 but in both; level-1 cell
//   map = maze.cell1 (maze.cell = level 0, includes the stair; lookup (x, z, lv) = (lv ? m.cell1 : m.cell)[z * W + x]). LH = level offset in metres, NEGATIVE: level 1 lies 8 m BELOW level 0 (its floor = LH). 'stair' (rot = the DESCENT side: the stair runs from the host (high end, y 0) away from it (side rot) down to y LH; 2x1 / 1x2, w d from that axis): doors = high (side rot^2, lv 0, onto a level-0 host that gains a door
//   and is re-classified) + low (side rot, lv 1, onto a lower room). Lower rooms: 2-6 1x1 rooms on level 1, roofed by the rock under level 0. STAIRS = descent sides allowed. MOON_OFF = integer cell offsets (dx, dz) from a
//   level-0 room cell to the level-1 cells it forbids (a rule from when level 1 lay ABOVE level 0, where the moon ray crossed the upper rooms; level 1 now lies BELOW and nothing needs it, but it is KEPT: dropping it would move the stair and every lower room of every maze with a second level): the moon ray (light.js MOON) travels 1.252 m east / .266 m south per metre of rise from the floor patch (y .75, x 1..6 m,
//   z 1..5.5 m in the cell) and crosses the level-1 band (y LH .. LH + 4.75) 9..15 m east, 1.9..3.2 m south: dx 0..2 (dx 0 = directly below), dz 0 (dz 1 only for a far-south patch at the top of the band;
//   adding [0,1],[1,1],[2,1] is the strict version: ~12% of mazes then cannot fit a stair, vs ~1.5%).
export const LH = -8, STAIRS = [0, 2, 3], MOON_OFF = [[0, 0], [1, 0], [2, 0], [1, 1], [2, 1]];
export const GRID = 10, PATH_MAX = 22, PATH_MIN = 12; // default grid size (cells per side) and the main path's length limits (rooms before END: at most PATH_MAX, at least PATH_MIN)
// FINALE (maze -> great hall): m.fin = the END's one extra door, on its EAST wall, wide (type 2, w 4 m x h 3.25 m); it is NOT in END.doors (no room behind it, so every door consumer keeps working).
//   fin = { side 1, cx = W-1 (cell inside END), cz = row (END's cell row, ez or ez+1), type 2, x = W*CELL (the seam plane = END's east cell edge, m), z = (row+.5)*CELL (door centre, m), w, h, D: [Dx, Dz] hall translation (m) }.
//   The door is an ordinary socket on the seam plane (END's tunnel ends .5 m past it, closed); everything east of the plane belongs to the hall. The hall's y offset is the END court's floor height, a look chosen in rooms.js, so it is NOT here: rooms.js hallD(m) = [Dx, END fy, Dz].
//   HALL = hall footprint in its LOCAL frame (m), x0 = the seam plane in the hall frame, z centred on the door row; world box = local + D, so Dx = x - HALL.x0.
//   HALL.x0 -27 = the v1 arch plane at local x -23 minus the 4 m passage between the door plane and that arch (the retired stub depth), so the hall does not move (Dx = W*CELL + 27 as before).
//   HALL numbers from the v1 hall (97kb-giant/src/layout.js testHall): x1 29 = apse recess back wall (:40, x 25.2 + 1.9 + 1.9), z +-11.6 = nave 5.35 + aisles (z +-9.125 +- 2.475, :24, :29). The entry corridor / undercroft are not in the box.
// The stub is gone (no vestibule beyond the seam); FIN_H is the door height.
export const FIN_H = 3.25, HALL = { x0: -27, x1: 29, z0: -11.6, z1: 11.6 };
export const MASK = { chamber: 1, pass: 5, straight: 5, bend: 3, tee: 7, cross: 15, end: 1, cistern: 1, nave: 0, stair: 5 };
export const rotMask = (m, r) => ((m << r) | (m >> (4 - r))) & 15;
const M = Math.imul, mix = (s) => (s = M(s ^ (s >>> 16), 0x85ebca6b), s = M(s ^ (s >>> 13), 0xc2b2ae35), (s ^ (s >>> 16)) >>> 0);

export const hash = (m) => {
  let h = 2166136261;
  const f = (v) => { h = M(h ^ v, 16777619); };
  [m.seed, m.W, m.H, m.fin?.row].forEach(f);
  for (const o of m.rooms) {
    [o.id, o.x, o.z, o.w, o.d, ARCHS.indexOf(o.arch), o.rot, o.variant, o.seed, o.main | 0, o.mi, o.spawn | 0, o.end | 0, o.dead | 0].forEach(f);
    for (const d of o.doors) [d.side, d.cx, d.cz, d.type, d.to].forEach(f);
  }
  return h >>> 0;
};

export const gen = (seed, W = GRID, H = GRID, lv = 0) => {
  seed >>>= 0;
  for (let a = 0; a < 99; a++) {
    const m = attempt(seed, mix((seed + M(a, 0x9e3779b9)) >>> 0) || 1, W, H);
    if (m) return (m.tries = a, lv && up(m), toEnd(m), m);
  }
  throw Error('gen ' + seed);
};

// GUIDE ROUTE: breadth-first search over the room graph (every door, stairs included) from the END: room.dist = doors to cross to reach END (END 0), room.nx = index into room.doors of the first door
//   of a shortest route (lowest index when several tie), -1 for END (its next door is maze.fin, the east door) and for a room without a route. Pure integer, no random draw, not in hash().
const toEnd = (m) => {
  const D = m.rooms.map(() => -1), q = [m.end];
  D[m.end] = 0;
  for (let h = 0; h < q.length; h++) for (const d of m.rooms[q[h]].doors) if (D[d.to] < 0) D[d.to] = D[q[h]] + 1, q.push(d.to);
  for (const o of m.rooms) o.dist = D[o.id], o.nx = o.end ? -1 : o.doors.findIndex((d) => D[d.to] == D[o.id] - 1);
};
const mkr = (id,x, z, w, d, mi, lv, E) => ({ id, x, z, w, d, arch: '', rot: 0, variant: -1, seed: 0, doors: [], main: mi >= 0, mi, spawn: id == 0, end: id == E, dead: false, lv }),
  rg = (S) => () => { S = (S + 0x6d2b79f5) >>> 0; let t = M(S ^ (S >>> 15), 1 | S); t = (t + M(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; },
  // archetype / rot / variant of room o from its doors (alternate straight / pass along runs; no identical door-neighbours)
  cls = (o, rooms, r) => {
    const nb = o.doors.map((d) => rooms[d.to]).filter((p) => p.variant >= 0), k = o.doors.length, ms = o.doors.reduce((a, d) => a | 1 << d.side, 0);
    o.arch = o.end ? 'end' : o.w != o.d ? 'nave' : k == 1 ? 'chamber' : k == 3 ? 'tee' : k == 4 ? 'cross' : ms == 5 || ms == 10 ? (nb.some((p) => p.arch == 'straight') ? 'pass' : nb.some((p) => p.arch == 'pass') ? 'straight' : r(3) ? 'straight' : 'pass') : 'bend';
    const ok = [0, 1, 2, 3].filter((q) => rotMask(MASK[o.arch], q) == ms);
    o.rot = o.arch == 'nave' ? 0 : ok[r(ok.length)];
    for (let i = 0, s = r(5); i < 5; i++) { o.variant = (s + i) % 5; if (!nb.some((p) => p.arch == o.arch && p.rot == o.rot && p.variant == o.variant)) break; }
  },
  // second level: a stair on a free side of a level-0 host (>= 2 doors, 1x1, not spawn / END / nave / cistern) + 2-6 upper rooms, none under or in the moon shadow of a level-0 room; no fit = unchanged
  up = (m) => {
    const { W, H, cell, rooms } = m, R = rg(mix(m.seed ^ 0x57a1) || 1), r = (n) => R() % n, sh = new Uint8Array(W * H), c1 = new Int16Array(W * H), cs = [], I = rooms.length,
      ok = (x, z) => x >= 0 && z >= 0 && x < W && z < H && !sh[z * W + x], // sh covers every level-0 cell itself (offset [0, 0])
      dr = (o, side, cx, cz, to, lv) => o.doors.push({ side, cx, cz, type: 1, to, lv });
    for (const o of rooms) for (let i = 0; i < o.w * o.d; i++) for (const [a, b] of MOON_OFF) { const x = o.x + i % o.w + a, z = o.z + ((i / o.w) | 0) + b; if (x < W && z < H) sh[z * W + x] = 1; }
    for (const h of rooms) if (h.w * h.d < 2 && !h.spawn && h.arch != 'cistern' && h.doors.length < 4 && (!h.dead || rooms.filter((o) => o.dead).length > 2)) for (const s of STAIRS) h.doors.some((d) => d.side == s) || ok(h.x + DX[s], h.z + DZ[s]) && ok(h.x + 2 * DX[s], h.z + 2 * DZ[s]) && cs.push([h, s]);
    for (let i = cs.length; i--;) {
      const [h, s] = cs.splice(r(i + 1), 1)[0], x0 = h.x + DX[s], z0 = h.z + DZ[s], x1 = x0 + DX[s], z1 = z0 + DZ[s], st = mkr(I, Math.min(x0, x1), Math.min(z0, z1), 1 + Math.abs(x0 - x1), 1 + Math.abs(z0 - z1), -1, 0), v = [st], T = 3 + r(5);
      st.arch = 'stair'; st.rot = s; st.variant = r(5);
      c1.fill(-1); c1[z0 * W + x0] = c1[z1 * W + x1] = I;
      for (let tr = 0, last = 0; v.length < T && tr++ < 99;) { // v[0] = stair (grows through its upper door, side s), then the upper rooms
        const q = r(4) ? last : r(v.length), p = v[q], px = q ? p.x : x1, pz = q ? p.z : z1, d = q ? r(4) : s, a = px + DX[d], b = pz + DZ[d];
        if (ok(a, b) && c1[b * W + a] < 0) { const o = mkr(I + v.length, a, b, 1, 1, -1, 1); c1[b * W + a] = o.id; dr(p, d, px, pz, o.id, 1); dr(o, d ^ 2, a, b, p.id, 1); v.push(o); last = v.length - 1; } else last = r(v.length);
      }
      if (v.length < 3) continue;
      dr(h, s, h.x, h.z, I); dr(st, s ^ 2, x0, z0, h.id); rooms.push(...v);
      for (const o of [...v.slice(1), h]) cls(o, rooms, r), o.dead = o.doors.length < 2;
      for (const o of rooms.slice(I)) do o.seed = R(); while (rooms.some((p) => p != o && p.seed == o.seed));
      cell[z0 * W + x0] = cell[z1 * W + x1] = I; m.cell1 = c1; m.lv = 2;
      return;
    }
  };

const attempt = (seed, S, W, H) => {
  const R = rg(S),
    r = (n) => R() % n, N = W * H, cell = new Int16Array(N).fill(-1), inG = (x, z) => x >= 0 && z >= 0 && x < W && z < H,
    fz = r(2), ex = W - 2, ez = fz ? H - 2 - r(2) : r(2), sx = r(2), sz = fz ? r(2) : H - 1 - r(2),
    dd = (x, z) => Math.max(0, ex - x, x - ex - 1) + Math.max(0, ez - z, z - ez - 1), P = [], vis = new Uint8Array(N), open = new Set(),
    key = (a, b) => (a < b ? a * 256 + b : b * 256 + a), link = (a, b) => open.add(key(a, b)), lat = (o, d) => o.w > o.d && !(d & 1); // lat: direction d leaves the long (north / south) side of a nave: no door there, the colonnade rows stand in front of it
  // END placed in one corner area, spawn on the far side; END distance >= 70% of the grid diameter (half-cell units)
  if (10 * (Math.abs(2 * ex + 2 - 2 * sx - 1) + Math.abs(2 * ez + 2 - 2 * sz - 1)) < 7 * 2 * (W + H - 2)) return 0;
  for (let i = 0; i < 4; i++) vis[(ez + (i >> 1)) * W + ex + (i & 1)] = 1;
  let bud = 4000;
  // main path: biased self-avoiding DFS from spawn to the first cell edge-adjacent to END (<= 22 rooms before END)
  const walk = (x, z) => {
    vis[z * W + x] = 1; P.push(z * W + x);
    if (dd(x, z) == 1) return 1;
    if (bud-- > 0) {
      const o = [0, 1, 2, 3].map((d) => [r(4) + (dd(x + DX[d], z + DZ[d]) < dd(x, z) ? 0 : 3), d]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      for (const [, d] of o) { const a = x + DX[d], b = z + DZ[d]; if (inG(a, b) && !vis[b * W + a] && P.length + dd(a, b) <= PATH_MAX && (P.length > 1 || d != 1) && walk(a, b)) return 1; } // the spawn room never opens east: the moon pool lies west of its centre, so a door on the east wall would put it behind the walker
    }
    return P.pop(), 0;
  };
  if (!walk(sx, sz)) return 0;
  const rooms = [], E = P.length, add = (id, x, z, w, d, mi) => { rooms.push(mkr(id, x, z, w, d, mi, 0, E)); for (let i = 0; i < w * d; i++) cell[(z + ((i / w) | 0)) * W + x + (i % w)] = id; };
  P.forEach((p, i) => add(i, p % W, (p / W) | 0, 1, 1, i));
  add(E, ex, ez, 2, 2, E);
  for (let i = 1; i < E; i++) link(P[i - 1], P[i]);
  for (let d = 0, c = P[E - 1]; d < 4; d++) { const a = c % W + DX[d], b = ((c / W) | 0) + DZ[d]; if (inG(a, b) && cell[b * W + a] == E) link(c, b * W + a); }
  if (E < PATH_MIN || E * 8 < 90) return 0;
  { // the colonnade hall (nave): 2x1 or 1x2 cells hung on a main-path room (not spawn / END) by an END of its long axis (always east-west: the moon ray runs along it), exactly one per maze; no free spot = this attempt is dropped (a different layout follows)
    const cs = [], fr = (x, z) => inG(x, z) && cell[z * W + x] < 0;
    for (let i = 1; i < E; i++) for (let d = 0; d < 4; d++) for (let e = 0; e < 4; e++) { const a = P[i] % W + DX[d], b = ((P[i] / W) | 0) + DZ[d]; if (e == d && d & 1 && fr(a, b) && fr(a + DX[e], b + DZ[e])) cs.push([P[i], a, b, a + DX[e], b + DZ[e]]); }
    if (!cs.length) return 0;
    const [p, a, b, f, g] = cs[r(cs.length)];
    link(p, b * W + a); add(rooms.length, Math.min(a, f), Math.min(b, g), 1 + Math.abs(a - f), 1 + Math.abs(b - g), -1);
  }
  // branches: DFS-flavoured growth (3/4 continue from the newest branch) until 24..36 rooms
  const T = Math.min(40, Math.max(rooms.length, 24 + r(13)));
  for (let tr = 0, last = -1; rooms.length < T && tr++ < 999;) {
    const q = last >= 0 && r(4) ? last : 1 + r(rooms.length - 1);
    if (q == E) continue;
    const d = r(4), a = rooms[q].x + DX[d], b = rooms[q].z + DZ[d];
    if (inG(a, b) && cell[b * W + a] < 0 && !lat(rooms[q], d)) { link(rooms[q].z * W + rooms[q].x, b * W + a); add(rooms.length, a, b, 1, 1, -1); last = rooms.length - 1; } else if (r(3) == 0) last = -1;
  }
  // loops: open 2-4 (at least) or 20-35% of the closed shared edges between branch / mid-path rooms (not spawn, not END)
  const el = [];
  for (let c = 0; c < N; c++) for (let d = 1; d < 3; d++) {
    const a = c % W + DX[d], b = ((c / W) | 0) + DZ[d], n = b * W + a, u = cell[c], v = inG(a, b) ? cell[n] : -1;
    if (u > 0 && v > 0 && u != v && !lat(rooms[u], d) && !lat(rooms[v], d) && u != E && v != E && !open.has(key(c, n))) el.push([c, n]);
  }
  if (el.length < 2) return 0;
  for (let k = Math.max(2 + r(3), (el.length * (20 + r(16)) / 100) | 0); k-- > 0 && el.length;) link(...el.splice(r(el.length), 1)[0]);
  // doors, dead ends
  for (const o of rooms) {
    for (let i = 0; i < o.w * o.d; i++) {
      const cx = o.x + (i % o.w), cz = o.z + ((i / o.w) | 0);
      for (let s = 0; s < 4; s++) {
        const a = cx + DX[s], b = cz + DZ[s], t = inG(a, b) ? cell[b * W + a] : -1;
        if (t >= 0 && t != o.id && open.has(key(cz * W + cx, b * W + a))) { const p = rooms[t]; o.doors.push({ side: s, cx, cz, type: o.main && p.main && Math.abs(o.mi - p.mi) == 1 ? 2 : 1, to: t }); }
      }
    }
    o.dead = o.doors.length == 1 && !o.spawn && !o.end && o.w * o.d < 2;
  }
  if (rooms.length < 20 || open.size < rooms.length || rooms.filter((o) => o.dead).length < 2) return 0;
  // archetype (alternate straight / pass along runs), rot, variant (no identical door-neighbours), unique seeds
  const used = new Set();
  for (const o of rooms) { cls(o, rooms, r); do o.seed = R(); while (used.has(o.seed)); used.add(o.seed); }
  const dn = rooms.filter((o) => o.dead); dn[r(dn.length)].arch = 'cistern'; // the reward: one dead end is a flooded cistern (mask 1 like the chamber; its only neighbour has >= 2 doors, so never the same archetype)
  const row = ez + r(2), z = (row + 0.5) * CELL, x = W * CELL; // the great-hall door: one wide east door on END's east wall, row = END cell row (door centre z = multiple of 4 m)
  return { seed, W, H, tries: 0, spawn: 0, end: E, path: rooms.slice(0, E + 1).map((o) => o.id), cell, rooms, fin: { side: 1, cx: ex + 1, cz: row, row, type: 2, x, z, w: 4, h: FIN_H, D: [x - HALL.x0, z] } };
};
