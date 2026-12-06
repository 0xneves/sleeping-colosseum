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
export const CELL = 8, DX = [0, 1, 0, -1], DZ = [-1, 0, 1, 0], ARCHS = ['chamber', 'pass', 'straight', 'bend', 'tee', 'cross', 'end', 'cistern', 'nave'];
export const GRID = 10, PATH_MAX = 22, PATH_MIN = 12; // default grid size (cells per side) and the main path's length limits (rooms before END: at most PATH_MAX, at least PATH_MIN)
export const MASK = { chamber: 1, pass: 5, straight: 5, bend: 3, tee: 7, cross: 15, end: 1, cistern: 1, nave: 0 };
export const rotMask = (m, r) => ((m << r) | (m >> (4 - r))) & 15;
const M = Math.imul, mix = (s) => (s = M(s ^ (s >>> 16), 0x85ebca6b), s = M(s ^ (s >>> 13), 0xc2b2ae35), (s ^ (s >>> 16)) >>> 0);

export const hash = (m) => {
  let h = 2166136261;
  const f = (v) => { h = M(h ^ v, 16777619); };
  [m.seed, m.W, m.H].forEach(f);
  for (const o of m.rooms) {
    [o.id, o.x, o.z, o.w, o.d, ARCHS.indexOf(o.arch), o.rot, o.variant, o.seed, o.main | 0, o.mi, o.spawn | 0, o.end | 0, o.dead | 0].forEach(f);
    for (const d of o.doors) [d.side, d.cx, d.cz, d.type, d.to].forEach(f);
  }
  return h >>> 0;
};

export const gen = (seed, W = GRID, H = GRID) => {
  seed >>>= 0;
  for (let a = 0; a < 99; a++) {
    const m = attempt(seed, mix((seed + M(a, 0x9e3779b9)) >>> 0) || 1, W, H);
    if (m) return (m.tries = a, m);
  }
  throw Error('gen ' + seed);
};

const attempt = (seed, S, W, H) => {
  const R = () => { S = (S + 0x6d2b79f5) >>> 0; let t = M(S ^ (S >>> 15), 1 | S); t = (t + M(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; },
    r = (n) => R() % n, N = W * H, cell = new Int16Array(N).fill(-1), inG = (x, z) => x >= 0 && z >= 0 && x < W && z < H,
    fx = r(2), fz = r(2), ex = fx ? W - 2 - r(2) : r(2), ez = fz ? H - 2 - r(2) : r(2), sx = fx ? r(2) : W - 1 - r(2), sz = fz ? r(2) : H - 1 - r(2),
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
  const rooms = [], E = P.length, add = (id, x, z, w, d, mi) => { rooms.push({ id, x, z, w, d, arch: '', rot: 0, variant: -1, seed: 0, doors: [], main: mi >= 0, mi, spawn: id == 0, end: id == E, dead: false }); for (let i = 0; i < w * d; i++) cell[(z + ((i / w) | 0)) * W + x + (i % w)] = id; };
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
  for (const o of rooms) {
    const nb = o.doors.map((d) => rooms[d.to]).filter((p) => p.variant >= 0), k = o.doors.length, ms = o.doors.reduce((a, d) => a | 1 << d.side, 0);
    o.arch = o.end ? 'end' : o.w != o.d ? 'nave' : k == 1 ? 'chamber' : k == 3 ? 'tee' : k == 4 ? 'cross' : ms == 5 || ms == 10 ? (nb.some((p) => p.arch == 'straight') ? 'pass' : nb.some((p) => p.arch == 'pass') ? 'straight' : r(3) ? 'straight' : 'pass') : 'bend';
    const ok = [0, 1, 2, 3].filter((q) => rotMask(MASK[o.arch], q) == ms);
    o.rot = o.arch == 'nave' ? 0 : ok[r(ok.length)];
    for (let i = 0, s = r(5); i < 5; i++) { o.variant = (s + i) % 5; if (!nb.some((p) => p.arch == o.arch && p.rot == o.rot && p.variant == o.variant)) break; }
    do o.seed = R(); while (used.has(o.seed)); used.add(o.seed);
  }
  const dn = rooms.filter((o) => o.dead); dn[r(dn.length)].arch = 'cistern'; // the reward: one dead end is a flooded cistern (mask 1 like the chamber; its only neighbour has >= 2 doors, so never the same archetype)
  return { seed, W, H, tries: 0, spawn: 0, end: E, path: rooms.slice(0, E + 1).map((o) => o.id), cell, rooms };
};
