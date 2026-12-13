// Room streaming logic (pure: integers and graph walks, no DOM / GPU, imports gen / light / rooms / field / mesh; Node-tested by scripts/stream.test.mjs).
// LIVE SET = the rooms that are built or queued. current room + ring 1 (door neighbours) always; ring 2 (neighbours of ring-1 rooms) only while the walker is within PRE metres of the door that leads
// to that ring-1 room; then the most recently used earlier rooms fill what is left up to CAP (LRU). `update` returns the new live list in build priority order (current, ring 1 nearest first,
// ring 2 nearest first, leftovers by recency; with a view yaw both sort by distance x (1.5 - cos of the angle to the view direction), so the rooms ahead come first, and ring 2 also opens behind any door of the current room that lies within ~50 degrees of the view and AIM m, and ring 3 behind the ring-2 rooms that are also in the view: the rooms seen through open doors are built before the ones behind / aside), the build queue (live rooms not yet in `have`) and the eviction list (rooms that left the live set). A room is never evicted while it is current or ring 1.
import { CELL, DX, DZ, LH } from './gen.js';
import { bakeOpen, wellOf } from './light.js';
import { roomSector, roomInfo, hallRec, uRec, aRec, hallD, gate, BOT, TOP } from './rooms.js';
import { evalGridCPU } from './field.js';
import { surfaceNets } from './mesh.js';
export const CAP = 12, PRE = 6, AIM = 28, SHADOW_Y = [-1.5, 6.5];
// THE HALL GATE: gate.hall = 0 (the page's value) = the maze only, exactly as before the hall existed: roomAt is -1 east of the seam, the END has no hall neighbour, no id past m.rooms is ever live. gate.hall = 1 = the great hall is the streamed unit with id m.rooms.length (rooms.js hallRec):
// roomAt claims its footprint, the END <-> hall door is a ring-1 relation, and the hall is RESIDENT: once live it is pinned (never in `evict`, outside the CAP rooms of the LRU). Node tests switch it on; the engine slice that builds the hall in main.js flips it (src/main.js: gate.hall = 1).
// gate.u (rooms.js, the second switch; 0 = the page's value until the render slice) adds the undercroft behind the hall's open apse as part 1 (see `unit`).
export { gate };
// THE SET-PIECE UNIT: the units outside m.rooms are the PARTS of one set piece (all share one placement, the hall's frame); part i has id m.rooms.length + i. A part is a room-like record {id, hall: 1, x, z, w, d, doors, box: [x0, x1, z0, z1] its footprint in metres (any y), gate?: the END's door to it}.
// unit.parts(m) = the parts: [the hall] (rooms.js hallRec), plus the undercroft (uRec) while gate.u is on; a test may swap it. They count only while the gate is on (`ps`).
export const unit = { parts: (m) => gate.u ? gate.a ? [hallRec(m), uRec(m), aRec(m)] : [hallRec(m), uRec(m)] : [hallRec(m)] }; // gate.a (needs gate.u): + the arena (aRec)
const ps = (m) => gate.hall ? unit.parts(m) : [];
const hid = (m) => ps(m)[0]?.id ?? -1; // the hall's id (the first part) while the gate is on, else -1 (no id equals it)
const rm = (m, id) => m.rooms[id] ?? unit.parts(m)[id - m.rooms.length]; // the record of a room id, or of the part
const doorsOf = (m, id) => id >= m.rooms.length ? rm(m, id).doors : gate.hall && id == m.end ? [...m.rooms[id].doors, ...ps(m).filter((p) => p.gate).map((p) => p.gate)] : m.rooms[id].doors; // gate on: the END also has the east door to each part that has one (last, so the maze's own door order is unchanged)
// Room id at a world position (cell map), -1 outside the grid. A point exactly on a cell edge belongs to the cell on its +x / +z side. Second level (maze.cell1, only with the generator's option): y below the level-0 grid (y < BOT = -1.13; the lowered grids span BOT + LH .. BOT + LH + 7.25) reads level 1 (the stair is in both maps); y defaults to level 0.
// Gate on: x from the seam plane (W*CELL) to the hall's far wall (fin.D[0] + HALL.x1) and z in [fin.z + HALL.z0, fin.z + HALL.z1) is the hall (any y); east of the seam outside that footprint stays -1 (the caller keeps its current room).
export const roomAt = (m, x, z, y = 0) => {
  const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  for (const { id, box: b } of ps(m)) if (x >= b[0] && x < b[1] && z >= b[2] && z < b[3]) return id;
  return cx < 0 || cz < 0 || cx >= m.W || cz >= m.H ? -1 : (y < BOT && m.cell1 || m.cell)[cz * m.W + cx];
};
export const nbrs = (m, id) => [...new Set(doorsOf(m, id).map((d) => d.to))];
// World centre of a door's edge (x, z), and of a room (x, z).
export const doorAt = (d) => [(d.cx + 0.5 + DX[d.side] / 2) * CELL, (d.cz + 0.5 + DZ[d.side] / 2) * CELL];
const mid = (m, id) => { const r = rm(m, id); return [(r.x + r.w / 2) * CELL, (r.z + r.d / 2) * CELL]; };
export const mk = () => ({ use: new Map(), live: [], cur: -1, t: 0 });
export function update(st, m, x, z, have = new Set(), cap = CAP, yaw, y) {
  const H = hid(m), N = m.rooms.length, PI = ps(m).map((p) => p.id), c = roomAt(m, x, z, y), cur = c < 0 ? st.cur < 0 ? m.spawn : st.cur : c, cs = (a, b) => ((a - x) * Math.cos(yaw) + (b - z) * Math.sin(yaw)) / (Math.hypot(a - x, b - z) || 1), dist = (id) => { const [a, b] = mid(m, id); return Math.hypot(a - x, b - z) * (yaw == null ? 1 : 1.5 - cs(a, b)); };
  const by = (a, b) => dist(a) - dist(b) || a - b, dd = (id) => Math.min(...doorsOf(m, cur).filter((d) => d.to == id).map((d) => { const [a, b] = doorAt(d); return Math.hypot(a - x, b - z) * (yaw == null ? 1 : 1.5 - cs(a, b)); })), r1 = nbrs(m, cur).sort((a, b) => dd(a) - dd(b) || a - b), must = [cur, ...r1], pre = [], dn = {}; // ring 1: by the door that leads to the room (distance x view weight): the room behind the door the walker closes on is first; dn = ring-1 room -> metres to its nearest door (no view weight: the PRE test of `urgent`); dw = ring-1 room -> that weighted distance (the order's own metric: `urgent` compares it, so the drop rule and the queue order cannot disagree)
  for (const d of doorsOf(m, cur)) {
    const [a, b] = doorAt(d);
    const h = Math.hypot(a - x, b - z);
    dn[d.to] = Math.min(dn[d.to] ?? 1e9, h);
    if (h <= PRE || yaw != null && h <= AIM && cs(a, b) > 0.65) for (const n of nbrs(m, d.to)) for (const q of [n, ...(cs(...mid(m, n)) > 0.65 ? nbrs(m, n) : [])]) if (!must.includes(q) && !pre.includes(q)) pre.push(q); // ring 2 behind the door, and ring 3 behind each ring-2 room that is also in the view: a long sightline is built to its end
  }
  const ap = nbrs(m, r1[0] ?? cur); // HEADING FOR = current + ring 1 + the rooms behind the approached door (the first ring-1 room) except the current room: they come right after ring 1 in the live order (nh = their end), ahead of sightline-only rooms
  pre.sort((a, b) => ap.includes(b) - ap.includes(a) || by(a, b));
  const nh = must.length + pre.filter((q) => ap.includes(q)).length;
  st.t++; st.cur = cur;
  for (const id of [...must, ...pre]) id < N && st.use.set(id, st.t); // the parts (the hall) are not in the LRU (st.use)
  const old = [...st.use.keys()].filter((id) => !must.includes(id) && !pre.includes(id)).sort((a, b) => st.use.get(b) - st.use.get(a) || a - b);
  // RESIDENT PARTS (the hall): each keeps the place the order gives it (current / ring 1 / ring 2) and the cap counts the maze rooms only; once a part has been live (bit id - N of st.hp) it stays live at the tail, so it is never in `evict`.
  const L = [...must, ...pre, ...old], rest = new Set(L.filter((id) => id < N).slice(0, Math.max(cap, must.filter((id) => id < N).length)));
  for (const id of L) if (id >= N) st.hp |= 1 << id - N;
  const live = [...L.filter((id) => id >= N || rest.has(id)), ...PI.filter((id) => st.hp >> id - N & 1 && !L.includes(id))], prev = st.live, keep = new Set(live);
  for (const id of st.use.keys()) if (!keep.has(id)) st.use.delete(id);
  st.live = live;
  return { cur, live, hall: H, res: PI, nm: must.length, nh, dn, dw: Object.fromEntries(r1.map((id) => [id, dd(id)])), queue: live.filter((id) => !have.has(id)), evict: prev.filter((id) => !keep.has(id)) };
}
// Slot preemption (main.js): the one build slot must not keep the room the walker needs behind another job's GPU wait (a readback with no timeout). A job whose wait has lasted PARK ms (jb.w = when it began, kept here) is dropped when the queue head is a
// more urgent room (earlier in the live order) among the HEADING-FOR rooms (the first r.nh live rooms: current + ring 1 + one step through the approached door); the dropped room is not in `have` any more, so it simply queues again. A job that is not waiting is never touched.
export const PARK = 350;
// CPU fallback for the density readback (B2). `needed` = the rooms the walker waits on: the current room and the first ring-1 room (the door he closes on; widen it here). A needed job whose density readback (jb.c.rd, set by fieldG) has waited PARK ms
// (PARK > 2x the longest normal wait, 167 ms; urgent runs first and may drop it) leaves the wait: jb.c.cpu makes fieldG compute the grid on the CPU (evalGridG, sliced), j.sw abandons the promise (a late settle is ignored by pump).
// The hall is `needed` like any room (the walker at the END's east door waits on it, so it is first in the queue), but it is never rescued: its CPU grid is 2.5M samples x 254 records (seconds of frames), so its readback wait is waited out.
export const needed = (r, id) => r.live.slice(0, Math.min(2, r.nm)).includes(id);
export const rescue = (jb, now, r) => jb.c.rd && jb.w != null && now - jb.w >= PARK && needed(r, jb.id) && !(r.res || [r.hall]).includes(jb.id) && !jb.c.cpu && (jb.c.cpu = 1, jb.j.sw(), 1);
// Closing on the queue head: it is a ring-1 room whose door is within PRE m and nearer than the job's door (the job's room is not the current room). Such a head is dropped for even when the job is ahead of it in the live order (the live order follows the gaze, the door the walker pushes against may be another one):
// a job that has waited PARK ms, or one on the CPU path (jb.c.cpu: not in a wait, so the rule below never reaches it, and it would hold the slot for 80..190 CPU frames), is dropped (partial work lost, the room queues again) before it can be rescued.
export const urgent = (jb, now, r) => { jb.w = jb.j.wait ? jb.w ?? now : null; const a = r.live.indexOf(r.queue[0]), b = r.live.indexOf(jb.id), h = r.dn?.[r.queue[0]], w = r.dw ?? r.dn, cl = jb.id != r.cur && h <= PRE && w[r.queue[0]] < (w[jb.id] ?? 1e9); return cl && (jb.c?.cpu || jb.w != null && now - jb.w >= PARK) || jb.w != null && now - jb.w >= PARK && a >= 0 && a < (r.nh ?? r.nm) && (b < 0 || a < b); };
// PARKING (A3b): a CPU-path job dropped by `urgent` outside a readback (c.rd) keeps its progress: S.pk (one slot) holds it, it is not in `have` (the room keeps queueing) and resumes when its room is the queue head again; otherwise a dithering walker
// would discard every 1.3..3 s CPU build forever. A second preempted job overflows the slot: the less urgent (later in the live order) of the two is killed. Returns {jb: the slot's job, kill: jobs the caller g.return()s and removes from `have`}; the caller also removes S.pk from `have` and adds jb.
export const slot = (S, jb, r, now) => {
  const kill = [];
  if (S.pk && !r.live.includes(S.pk.id)) kill.push(S.pk), S.pk = 0; // evicted while parked
  if (jb && urgent(jb, now, r)) {
    const o = jb; jb = 0;
    if (o.c?.cpu && !o.c.rd && r.live.includes(o.id)) { // park instead of discard (urgent caches w: reset it)
      o.w = null;
      if (S.pk && S.pk.id == r.queue[0]) jb = S.pk, S.pk = 0, jb.w = null; // the parked room is the head: swap
      if (S.pk && r.live.indexOf(S.pk.id) > r.live.indexOf(o.id)) kill.push(S.pk), S.pk = 0; // slot full: the less urgent goes
      S.pk ? kill.push(o) : S.pk = o;
    } else kill.push(o);
  }
  if (!jb && S.pk && S.pk.id == r.queue[0]) jb = S.pk, S.pk = 0, jb.w = null; // resume
  return { jb, kill };
};
// Moon-shadow window: the bounding box of the given rooms' cells grown by one cell, corners on the 8 m grid (so it only ever moves in whole cells: no shimmer), y fixed.
// TWO SHADOW MAPS: the MAZE window below is the same for every cur (the END court and the great hall included, the hall is no part of it: the walker's side of the door changes nothing) and the hall mesh is never drawn into the maze map.
// The great hall has its OWN map, the window `hallBox` (the hall's sector box rounded outward to 0.1 m, v1 light.js BOUNDS; the nave is 11.5 m high, the roof and the breach reach y 19.5), fixed; it is rendered when the hall is drawable (hallWin: gate on, hall in ids) and the shaders pick the map by position.
export const hallWin = (m, ids) => ps(m).some((p) => ids.includes(p.id)); // some part is drawable (today: the hall)
export const partBox = (m, id) => { const { origin: o, dims: d, vox: v } = roomSector(m, id); return [o.map((c) => Math.floor(c * 10) / 10), o.map((c, a) => Math.ceil((c + d[a] * v) * 10) / 10)]; };
export const hallBox = (m) => partBox(m, unit.parts(m)[0].id); // the hall's window (the first part's), gate on or off
// ONE set-piece shadow map, TWO windows (A5): W_HU = the box of the drawn hall + undercroft parts, W_A = the arena's box. The walker's hall-local x picks one: below WB[0] the hall + U window, above WB[1] the arena's, inside the band (a 4 m stretch of the ramp tunnel, where neither
// can be seen) the previous choice stays: standing or dithering anywhere never flips, a flip happens only outside the band, one way each (0 = W_HU, 1 = W_A). `p` = [x, y, z] world; no previous choice: the nearer half of the band.
export const WB = [62, 66];
export const windowFor = (m, p, prev) => { const x = p[0] - hallD(m)[0]; return x > WB[1] ? 1 : x < WB[0] ? 0 : prev ?? +(x >= (WB[0] + WB[1]) / 2); };
// The set-piece window box for the drawable ids and a window choice: the arena's box when it is chosen AND drawn, else the union of the drawn hall + U boxes (the whole drawn unit when neither: a lone part); 0 when no part is drawable.
export const pieceBox = (m, ids, sel) => {
  const N = m.rooms.length, ps = unit.parts(m).filter((p) => ids.includes(p.id)), a = ps.filter((p) => p.id == N + 2), hu = ps.filter((p) => p.id < N + 2), use = sel && a.length ? a : hu.length ? hu : ps;
  return use.length ? use.map((p) => partBox(m, p.id)).reduce((a, b) => [a[0].map((v, k) => Math.min(v, b[0][k])), a[1].map((v, k) => Math.max(v, b[1][k]))]) : 0;
};
export const shadowBox = (m, ids) => {
  let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
  ids = ids.filter((id) => id < m.rooms.length); // the hall (id m.rooms.length) has no place in the maze window
  for (const id of ids) { const r = m.rooms[id]; x0 = Math.min(x0, r.x); z0 = Math.min(z0, r.z); x1 = Math.max(x1, r.x + r.w); z1 = Math.max(z1, r.z + r.d); }
  return [[(x0 - 1) * CELL, SHADOW_Y[0] + (ids.some((id) => m.rooms[id].lv || m.rooms[id].arch == 'stair') ? LH : 0), (z0 - 1) * CELL], [(x1 + 1) * CELL, SHADOW_Y[1], (z1 + 1) * CELL]]; // a lower room or the stair in the window: the box reaches |LH| m down (both levels inside), never up
};
// Sample range [[i0, j0, k0], [i1, j1, k1]] (half-open sample edges, mesh.js `core`) of room o inside its sector sec: its own cell box on the shared lattice, whole height. Neighbours get complementary ranges, so every edge is meshed once.
// The hall owns everything east of the seam plane: its core is the sector's own (sample column 13 on), the END's core ends on the same sample plane.
export const coreOf = (s, o) => { const { dims, origin, vox } = s, c = (x, a) => Math.min(dims[a], Math.max(0, Math.ceil((x - origin[a]) / vox - 1e-9))); return o.hall ? s.core : [[c(o.x * CELL, 0), 0, c(o.z * CELL, 2)], [c((o.x + o.w) * CELL, 0), dims[1], c((o.z + o.d) * CELL, 2)]]; };
// Door plugs for every doorway of a drawable room (ids) whose neighbour is not drawable (built has it): `quads` = 8 floats each for the renderer (centre xyz, half width | tangent x, z, half height, 0): an unlit quad 0.2 m past the cell edge,
// wider and taller than the opening so it overlaps the jambs; `boxes` = [cx, cy, cz, hx, hy, hz] solid boxes for sdf.js over the same doorway (0 .. 0.9 m past the edge: the room grids end 1 m past it).
// info(id) = the rooms.js descriptor.
const plugQuad = (d, s) => { const [x, fy, z] = d.p, ox = DX[s], oz = DZ[s]; return [x + ox * 0.2, fy + d.h / 2, z + oz * 0.2, d.w / 2 + 0.45, +!ox, +!oz, d.h / 2 + 0.35, 0]; };
// The occluder for the MAZE moon map at the END's east door (the same quad as the plug): while the hall is built the plug is gone, and the maze map has no hall mesh, so without it the moon would shine into the tunnel through its open east end. [] unless the gate is on, the END is drawable and the hall is built.
export const gateQuad = (m, info, ids, built) => [...ids].includes(m.end) ? ps(m).filter((p) => p.gate && built.has(p.id)).flatMap((p) => plugQuad(info(p.id).doors[0], p.gate.side)) : [];
// PART PLUGS (gate.u; render only, 8 floats per quad as plugQuad, drawn dark): the set piece's two open ends of the built parts. (1) the APSE, while the hall is built and the undercroft is not: the open apse's back wall (hall-local x 28.9) lies past the hall grid (x 27.62), so without U the nave looks into void;
// the quad stands at x 27.7 across the recess (|z| < 4.6 + jambs, y 0 .. 8.5). Collision is closed there by the grid edge. (2) the RAMP MOUTH at U's east end (x 63.37, z -6.3 +- 1.3, y 4.4 .. 7.1), while the unit has no arena part (parts.length < 3): the quad stands 0.2 m past the last sample plane.
export const partPlugs = (m, built) => {
  if (!gate.u || !gate.hall) return [];
  const D = hallD(m), N = m.rooms.length, q = (x, y, z, hw, hh) => [D[0] + x, D[1] + y, D[2] + z, hw, 0, 1, hh, 0];
  return built.has(N + 1) ? built.has(N + 2) ? [] : q(63.57, 5.75, -6.3, 1.75, 1.7) : built.has(N) ? q(27.7, 4.4, 0, 5.05, 4.7) : []; // the east plug shows while U is drawn and the arena is NOT (not built yet, or no arena part at all); it goes when A is drawn
};
// The openness bake step (metres) of a built room: a sector that names one keeps it (U .5 = OPEN_STEP, the arena 1 over its .5 m voxels); the hall's and the maze rooms' sectors name none: the quality constant `step`.
export const partOs = (sc, step) => sc.os ?? step;
export const plugsOf = (m, info, ids, built) => {
  const quads = [], boxes = [];
  ids = [...ids]; // may be an iterator (Map.keys()): read twice below
  const plug = (d, s) => {
    const [x, fy, z] = d.p, ox = DX[s], oz = DZ[s], hw = d.w / 2 + 0.45, hh = d.h / 2 + 0.35;
    quads.push(...plugQuad(d, s));
    boxes.push([x + ox * 0.45, fy + d.h / 2, z + oz * 0.45, ox ? 0.45 : hw, hh, oz ? 0.45 : hw]);
  };
  for (const id of ids) if (id < m.rooms.length) for (const d of info(id).doors) if (!built.has(d.to)) plug(d, m.rooms[id].doors.find((o) => o.to == d.to).side); // the hall has no plugs of its own here
  if (ids.includes(m.end)) for (const p of ps(m)) p.gate && !built.has(p.id) && plug(info(p.id).doors[0], p.gate.side); // gate on: the END's east door (the hall's west door seen from the END) is a plug while the part is not built: the hall is no info door of the END
  return { quads, boxes };
};
// SHELL SET: the rooms outside the live set that a doorway can see, for coarse far geometry (shellOf). Sorted ids. From every door of every live room the sightline runs straight out along the door axis, cell by cell (<= reach cells),
// and continues only through a door in that same cell column on the next room's wall (2x2 END room: through its cells); every non-live room it enters is a shell. Every non-live neighbour of a live room is one too (so a live door never ends in a plug).
export const shellsOf = (m, live, reach = 6, x, z) => {
  const L = new Set(live), S = new Set();
  for (const id of L) if (id < m.rooms.length) for (const d of m.rooms[id].doors) { // the hall (id m.rooms.length) is neither a source nor a shell (its coarse shell is a later slice); the sightlines use the maze's own doors
    L.has(d.to) || S.add(d.to);
    for (let k = 0, x = d.cx, z = d.cz, c = id, s = d.side, l = d.lv | 0; k < reach; k++) { // the sightline stays on its level: a door's lv (the stair's upper door: 1) picks the cell map beyond it
      const a = x + DX[s], b = z + DZ[s], e = m.rooms[c].doors.find((e) => e.cx == x && e.cz == z && e.side == s), v = e ? e.lv | 0 : l, n = a < 0 || b < 0 || a >= m.W || b >= m.H ? -1 : (v ? m.cell1 : m.cell)[b * m.W + a];
      if (n < 0 || n != c && !e) break;
      L.has(n) || S.add(n);
      x = a; z = b; c = n; l = v;
    }
  }
  if (x != null) for (const id of S) for (const e of m.rooms[id].doors) L.has(e.to) || Math.hypot(...doorAt(e).map((c, i) => c - [x, z][i])) > 21 || S.add(e.to); // with a walker (x, z): no door within 21 m of him ends in a plug, the neighbour of a near shell door is a shell too
  return [...S].sort((a, b) => a - b);
};
// COARSE SHELL of room id: the room's own sector prims sampled on a 1 m lattice (origin = room cells - 1 m, y from BOT, 8 samples: 11 x 11 x 8 = 968 for a 1-cell room), surface-netted over the room's own cell box (coreOf: neighbours get complementary edges).
// No decor, flora or collision. {id, vbuf, vcount, idx, cells} = the mesh.js result (16 B vertices: f32x3 + snorm8x4 normal, material 0; draw it like a room mesh, skipping the GPU proj pass), D / dims / origin / vox = the density grid (negative = air),
// min / max = bounds, well = {p: lit patch centre [x,fy,z], size: [w,d] of the patch, open: [x,TOP,z] roof opening centre}: where the renderer draws the bright patch and the shaft (light.js wellOf: NOWELL, parked out of the world, for a room with no opening: a lower room, a stair with no well).
export const shellOf = (m, id) => {
  const o = m.rooms[id], s = roomSector(m, id), i = roomInfo(m, id), lo = o.lv || o.arch == 'stair' ? LH : 0, dims = [o.w * CELL + 3, 8 - (o.arch == 'stair' ? LH : 0), o.d * CELL + 3], origin = [o.x * CELL - 1, BOT + lo, o.z * CELL - 1], D = evalGridCPU(s.prims, s.n, dims, origin, 1); // a lower room: the same box lowered by |LH|; the stair: both levels (16 samples tall)
  return { id, ...surfaceNets(D, dims, origin, 1, 8, coreOf({ dims, origin, vox: 1 }, o)), D, dims, origin, vox: 1, min: [o.x * CELL, BOT + lo, o.z * CELL], max: [(o.x + o.w) * CELL, TOP + (o.lv ? LH : 0), (o.z + o.d) * CELL],
    well: wellOf(i) };
};
// plugsOf with shells: the rooms drawn are the built ones plus the shells, and a door is a plug only where its neighbour is neither built nor a shell (= behind the farthest shell, or a live door whose room is not built yet).
// Collision / sdf keep using plugsOf(...).boxes over the built rooms: an unbuilt room stays solid for the walker, shells have no collision.
export const plugsShell = (m, info, ids, built, shells) => plugsOf(m, info, [...ids, ...shells], new Set([...(built instanceof Map ? built.keys() : built), ...shells]));
// SHELL SCHEDULER (pure; main.js does the GPU side). ss = Map shell id -> -1 (drawn) or the time (s) its room became built (cross-fade running); `built` = Set / Map of built room ids, t = seconds, busy = a room build job is pumped this frame.
// Wanted = shellsOf(live) plus every live room that is not built yet, the SHC nearest to (x, z). A wanted shell leaves ss only through `free`: at once when it is no longer wanted and its room is not built, FADE s after its room became built.
// Returns {build: the nearest wanted id without a shell, or -1 (at most ONE per call, never while busy or with SHC shells held: the caller builds it and sets ss.set(id, -1)), free: ids released now (already deleted from ss)}.
export const SHC = 16, FADE = 0.45;
export const shellTick = (m, ss, live, built, x, z, t, busy) => {
  const w = shellsOf(m, live, 6, x, z), free = [], d = (id) => { const [a, b] = mid(m, id); return Math.hypot(a - x, b - z); };
  for (const id of live) built.has(id) || id >= m.rooms.length || w.push(id); // the hall is not a shell candidate
  const near = new Set(w.sort((a, b) => d(a) - d(b) || a - b).slice(0, SHC));
  for (const [id, f] of ss) near.has(id) ? ss.set(id, -1) : !built.has(id) || f >= 0 && t - f >= FADE ? (ss.delete(id), free.push(id)) : f < 0 && ss.set(id, t);
  return { build: busy || ss.size >= SHC ? -1 : [...near].find((id) => !ss.has(id)) ?? -1, free };
};
// Time-sliced job runner. job = {g: generator, wait, done, out, err}; the generator yields undefined (a slice boundary) or a Promise (wait for it, no CPU). pump runs it for about `ms`.
export const job = (g) => { const j = { g, wait: 0, done: 0, out: 0, err: 0, p: 0, sw: () => (j.p = 0, j.wait = 0) }; return j; }; // sw: leave the current wait (the promise is abandoned: pump ignores its late settle)
export function pump(j, ms, now = () => performance.now()) {
  const t = now();
  while (!j.done && !j.wait) {
    let r;
    try { r = j.g.next(); } catch (e) { j.err = e; j.done = 1; return; }
    if (r.done) { j.out = r.value; j.done = 1; return; }
    if (r.value && r.value.then) { const p = j.p = r.value; j.wait = 1; p.then(() => j.p == p && (j.wait = 0), (e) => j.p == p && ((j.err = e), (j.done = 1))); return; }
    if (now() - t >= ms) return;
  }
}
// bakeOpen in z slabs of `sl` cells (a generator, one slab per step, result identical to one bakeOpen call: the z axis is the slowest in the texel order, so a slab is a contiguous sub-box of the same lattice).
export function* bakeOpenG(dens, origin, size, step, top, sl = 2) {
  const n = size.map((v) => Math.round(v / step)), row = 4 * n[0] * n[1], out = new Uint8Array(row * n[2]);
  for (let k = 0; k < n[2]; k += sl) { const c = Math.min(sl, n[2] - k); out.set(bakeOpen(dens, [origin[0], origin[1], origin[2] + k * step], [size[0], size[1], c * step], step, top), k * row); yield; }
  return out;
}
