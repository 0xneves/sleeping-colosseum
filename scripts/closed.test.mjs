// CLOSED: the maze must be closed to the walker. A walker that starts on the END tunnel floor, on the END court floor or in the hall passage must never be able to stand on the maze's roof plane (TOP) or leave the world box.
// Step 1 (probe, not yet in check.mjs): builds the collision world the game has around the END room (the streamed live set at the END, the hall unit with its world offset and core, door plugs as main.js applies them), plus the variant with the hall NOT built,
// then (i) a static scan of the walker's own sdf for clearance above the tunnel ceiling / the roof plane, (ii) a flood fill of walker states driven by the game's real step() (src/player.js).
// Wiring mirrored from src/main.js: setWorld(worldBox(maze), spawn) :32-33; per room build: sc = roomSector(maze, id), D = density grid (the hall: with the noise frame off = hallD(maze), :47-48), grid = collideG(sc, D) :61, collideAdd(sc, grid, 1) :64 (the first with add = 0),
// then sdfPlugs(plugsOf(maze, f, rooms.keys(), rooms).boxes) :39 (the gate is on for the whole page, :23: gate.hall = 1). The maze is gen(seed, GRID, GRID, 1) as :29. The live set and its order come from stream.js update() with the walker in the END court.
// STEP 2: the roof lid (src/sdf.js sdfLid, src/rooms.js lidOf, wired at src/main.js after setWorld) makes the walker's field min(d, TOP - y) over the whole maze footprint (the second level is BELOW the roof plane, so no cell is excepted): nothing of the walker passes the roof plane. A last test builds the stair and the lower rooms and floods them from the top landing: the walker reaches a lower floor (y -8) and nothing there passes the roof plane or leaves the world box.
// Env: CLOSED_SEEDS="1,2,.." (the constructive seeds, default 1,2,4,5: both END floor heights), CLOSED_FLOODS = how many of them are flooded (default 2), CLOSED_MS = ms per flood (default 10000), CLOSED_CAP = state cap per flood, CLOSED_HALL=1 also builds the hall (adds ~20-40 s a seed),
// CLOSED_WIDE=1 floods the whole hall (no x limit), CLOSED_EXTRA=1 also builds every room whose grid box overlaps the END region, CLOSED_LID=0 switches the lid off (the mutation proof: the constructive test must then FAIL).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gen, GRID, CELL, DX, DZ, LH } from '../src/gen.js';
import { roomsOf, roomSector, roomInfo, hallD, hallId, worldBox, TOP, lidOf } from '../src/rooms.js';
import { evalGridCPU } from '../src/field.js';
import { gate, mk, update, plugsOf, roomAt, CAP } from '../src/stream.js';
import { collideG, collideAdd, sdf, grad, sdfPlugs, sdfLid } from '../src/sdf.js';
import { P, step, setWorld, EYE } from '../src/player.js';

const env = (k, d) => process.env[k] ?? d, SEEDS = env('CLOSED_SEEDS', '1,2,4,5').split(',').map(Number), MS = +env('CLOSED_MS', 10000), CAPS = +env('CLOSED_CAP', 60000), EXTRA = env('CLOSED_EXTRA', '0') == '1', LID = env('CLOSED_LID', '1') != '0';
const drain = (g) => { let r; while (!(r = g.next()).done); return r.value; };
const SENT = 1e6, H = [0.3, 0.9, 1.5], R = 0.3, WK = 0.64, CAPSULE = 1.8; // sentinel respawn point (a respawn is detected by P[0] === SENT); sphere heights and radius of src/player.js
const DC = new Map(), HG = new Map(); // density grids per seed:id, the hall's collision grid per seed (never mutated: a core grid is not seamed, sdf.js collideAdd)

// The world the walker has at the END of seed. opts: hall (build the hall unit; false = its door is a plug), rev (register in reverse order), extra (add rooms whose box overlaps the END region)
export const world = (seed, { hall = true, rev = false, extra = EXTRA } = {}) => {
  const m = gen(seed, GRID, GRID, 1), f = (id) => roomInfo(m, id), E = m.rooms[m.end], F = m.fin, hid = hallId(m), g0 = gate.hall;
  gate.hall = 1;
  const st = mk(), have = new Set(); let r;
  for (let i = 0; i < 8; i++) { r = update(st, m, (E.x + E.w / 2) * CELL, (E.z + E.d / 2) * CELL, have, CAP); r.live.forEach((id) => have.add(id)); } // the streamed set with the walker in the END court, built in the queue (= live) order
  let ids = r.live.filter((id) => hall || id != hid);
  const eb = [E.x * CELL - 1, (E.z) * CELL - 1, (E.x + E.w) * CELL + 1, (E.z + E.d) * CELL + 1];
  if (extra) for (let id = 0; id < m.rooms.length; id++) { const s = roomSector(m, id); if (!ids.includes(id) && s.origin[0] < eb[2] && s.origin[0] + s.dims[0] * s.vox > eb[0] && s.origin[2] < eb[3] && s.origin[2] + s.dims[2] * s.vox > eb[1]) ids.push(id); }
  if (rev) ids = [...ids].reverse();
  const secs = ids.map((id) => ({ id, sc: roomSector(m, id) }));
  secs.forEach(({ id, sc }, k) => {
    const key = seed + ':' + id, D = DC.get(key) || (DC.set(key, evalGridCPU(sc.prims, sc.n, sc.dims, sc.origin, sc.vox, id == hid ? hallD(m) : undefined)), DC.get(key));
    let grid; if (id == hid) { if (!HG.has(seed)) HG.set(seed, drain(collideG(sc, D))); grid = HG.get(seed); } else grid = drain(collideG(sc, D));
    collideAdd(sc, grid, k > 0);
  });
  setWorld(worldBox(m), [SENT, SENT, SENT]); sdfLid(LID ? TOP : 0, LID ? lidOf(m) : 0);
  sdfPlugs(plugsOf(m, f, ids, new Set(ids)).boxes);
  gate.hall = g0;
  return { m, seed, ids, secs, E, F, D: hallD(m), fy: roomsOf(m).info[m.end].fy, hid, hall };
};

// Which grid answers at a point (report only; mirrors the ownership order of src/sdf.js sdf(): a core that holds the point, else the first core-less grid whose box holds it, else nearest)
const ownerOf = (w, x, y, z) => {
  const ok = (g, v, a) => v >= g.o[a] + g.c[0][a] * g.V && (g.c[1][a] >= g.n[a] ? v <= g.o[a] + (g.n[a] - 1) * g.V : v < g.o[a] + g.c[1][a] * g.V);
  const gs = w.secs.map(({ id, sc }) => ({ id, o: sc.origin, n: sc.dims, V: sc.vox, c: sc.core }));
  for (const g of gs) if (g.c && ok(g, x, 0) && ok(g, y, 1) && ok(g, z, 2)) return g.id;
  for (const g of gs) if (!g.c && [0, 1, 2].every((a, i) => [x, y, z][i] >= g.o[a] && [x, y, z][i] <= g.o[a] + (g.n[a] - 1) * g.V)) return g.id;
  return 'none/nearest';
};

// 3 sphere centres clear (the capsule fits with its feet at (x,y,z)); the walker's own contact test is sdf - R <= -1e-3
const fits = (x, y, z) => H.every((h) => sdf(x, y + h, z) - R > -1e-3);

// Static scan: lattice 0.1 m over [lo, hi], components (6-neighbour) of sdf > 0.3 (a free sphere centre) and the count of capsule-fit feet cells; returns the components
export const scan = (w, lo, hi, h = 0.1) => {
  const n = [0, 1, 2].map((a) => Math.round((hi[a] - lo[a]) / h) + 1), N = n[0] * n[1] * n[2], free = new Uint8Array(N), fit = new Uint8Array(N), lab = new Int32Array(N), idx = (i, j, k) => i + n[0] * (j + n[1] * k);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) free[idx(i, j, k)] = sdf(lo[0] + i * h, lo[1] + j * h, lo[2] + k * h) > R ? 1 : 0;
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) fit[idx(i, j, k)] = fits(lo[0] + i * h, lo[1] + j * h, lo[2] + k * h) ? 1 : 0;
  const comps = [];
  for (let s = 0; s < N; s++) {
    if (!free[s] || lab[s]) continue;
    const c = { n: 0, lo: [1e9, 1e9, 1e9], hi: [-1e9, -1e9, -1e9], fit: 0, fitMaxY: -1e9, own: new Set() }, stack = [s]; lab[s] = comps.length + 1;
    while (stack.length) {
      const q = stack.pop(), i = q % n[0], j = ((q / n[0]) | 0) % n[1], k = (q / (n[0] * n[1])) | 0, p = [lo[0] + i * h, lo[1] + j * h, lo[2] + k * h];
      c.n++; p.forEach((v, a) => { c.lo[a] = Math.min(c.lo[a], v); c.hi[a] = Math.max(c.hi[a], v); });
      if (fit[q] && j > 0 && !fit[q - n[0]]) { c.fit++; c.fitMaxY = Math.max(c.fitMaxY, p[1]); } // standable: the capsule fits and does not fit 0.1 m lower (something to stand on; free air above the roofless court is not a place to stand)
      if (c.n % 97 == 1) c.own.add(ownerOf(w, ...p));
      for (const [di, dj, dk] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) { const a = i + di, b = j + dj, d = k + dk; if (a < 0 || b < 0 || d < 0 || a >= n[0] || b >= n[1] || d >= n[2]) continue; const o = idx(a, b, d); if (free[o] && !lab[o]) lab[o] = lab[s], stack.push(o); }
    }
    comps.push(c);
  }
  return comps;
};

// Standable feet cells (the capsule fits and does not fit 0.1 m lower) on a lattice h over [lo, hi], 26-connected components that contain a cell with feet y >= minY: bbox, count, owner grids. Where a walker could stand, reachable or not.
export const stand = (w, lo, hi, h = 0.2, minY = 0) => {
  const n = [0, 1, 2].map((a) => Math.round((hi[a] - lo[a]) / h) + 1), N = n[0] * n[1] * n[2], st = new Uint8Array(N), lab = new Int32Array(N), idx = (i, j, k) => i + n[0] * (j + n[1] * k), at = (i, j, k) => [lo[0] + i * h, lo[1] + j * h, lo[2] + k * h];
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) { const [x, y, z] = at(i, j, k); if (!fits(x, y, z)) continue; const c = sdf(x, y + H[0], z) - R; if (c < 0.1 && grad(x, y + H[0], z)[1] > WK) st[idx(i, j, k)] = 1; } // supported: the foot sphere rests on a walkable surface (within 0.1 m of contact, normal.y > 0.64 as player.js WK), not floating next to a rim
  const comps = [];
  for (let s = 0; s < N; s++) {
    if (!st[s] || lab[s]) continue;
    const c = { n: 0, lo: [1e9, 1e9, 1e9], hi: [-1e9, -1e9, -1e9], own: new Set() }, stack = [s]; lab[s] = comps.length + 1;
    while (stack.length) {
      const q = stack.pop(), i = q % n[0], j = ((q / n[0]) | 0) % n[1], k = (q / (n[0] * n[1])) | 0, p = at(i, j, k);
      c.n++; p.forEach((v, a) => { c.lo[a] = Math.min(c.lo[a], v); c.hi[a] = Math.max(c.hi[a], v); }); if (c.n % 53 == 1) c.own.add(ownerOf(w, ...p));
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (let dk = -1; dk <= 1; dk++) { const a = i + di, b = j + dj, d = k + dk; if (a < 0 || b < 0 || d < 0 || a >= n[0] || b >= n[1] || d >= n[2]) continue; const o = idx(a, b, d); if (st[o] && !lab[o]) lab[o] = lab[s], stack.push(o); }
    }
    if (c.hi[1] >= minY) comps.push(c);
  }
  return comps;
};

// Moves of the flood: 8 headings x {walk 0.3 s, one forward jump, sprint with the jump held (repeated hops)}, each driven through the real step() at 60 Hz, then settled (idle) until grounded
const MV = []; for (let h = 0; h < 8; h++) { const yaw = h * Math.PI / 4; MV.push({ n: `walk h${h}`, yaw, kind: 0 }, { n: `jump h${h}`, yaw, kind: 1 }, { n: `hop-sprint h${h}`, yaw, kind: 2 }); }
const FR = [18, 50, 60];
const exec = (x, y, z, mv) => {
  P.fill(0); P[0] = x; P[1] = y; P[2] = z; P[6] = 1; P[11] = y + EYE;
  let top = y;
  const go = (fw, jump, sp) => { step(fw, 0, mv.yaw, jump, sp, 1 / 60); if (P[0] === SENT) return 1; top = Math.max(top, P[1]); return 0; };
  for (let i = 0; i < FR[mv.kind]; i++) if (go(1, mv.kind == 1 ? +(i == 0) : mv.kind == 2 ? 1 : 0, mv.kind == 2 ? 1 : 0)) return { resp: 1 };
  for (let k = 0; k < 150 && !P[6]; k++) if (go(0, 0, 0)) return { resp: 1 };
  return P[6] ? { x: P[0], y: P[1], z: P[2], top } : null;
};
const key = (x, y, z) => (Math.round(x * 8) * 4096 + Math.round(z * 8)) * 256 + Math.round(y * 4) + 32; // one representative per 0.125 m in x / z and 0.25 m band in y

// Flood from start (x, y, z): best-first, highest y band first (FIFO inside a band), until the queue is empty, MS ms or CAPS states. onState(s) -> truthy stops with that state as the hit.
export const flood = (w, [x0, y0, z0], { onState, ms = MS, cap = CAPS, xmax = 1e9 } = {}) => {
  const X = [], Y = [], Zs = [], par = [], how = [], seen = new Set(), bk = [], hd = [], push = (x, y, z, p, h) => { const k = key(x, y, z); if (seen.has(k)) return -1; seen.add(k); X.push(x); Y.push(y); Zs.push(z); par.push(p); how.push(h); const b = Math.round(y * 4) + 32, id = X.length - 1; (bk[b] ||= []).push(id); hd[b] ||= 0; return id; };
  const path = (i) => { const o = []; for (; i >= 0; i = par[i]) o.push(`${X[i].toFixed(3)},${Y[i].toFixed(3)},${Zs[i].toFixed(3)}${how[i] ? ' <- ' + how[i] : ' (start)'}`); return o.reverse(); };
  P.fill(0); P[0] = x0; P[1] = y0; P[2] = z0; P[6] = 0; for (let i = 0; i < 300 && !P[6]; i++) step(0, 0, 0, 0, 0, 1 / 60); // settle the start onto the floor
  const s = push(P[0], P[1], P[2], -1, ''); let maxI = s, hit = null, n = 0, resp = null, airTop = P[1], capped = '';
  const t0 = performance.now();
  for (;;) {
    let b = bk.length - 1; while (b >= 0 && (!bk[b] || hd[b] >= bk[b].length)) b--;
    if (b < 0) break;
    if (n >= cap) { capped = 'cap'; break; } if (n % 64 == 0 && performance.now() - t0 > ms) { capped = 'time'; break; }
    const i = bk[b][hd[b]++]; n++;
    for (const mv of MV) {
      const r = exec(X[i], Y[i], Zs[i], mv);
      if (!r || r.x > xmax) continue; // xmax: a flood that stays near the END (the far hall nave is the static scan's)
      if (r.resp) { resp ||= { path: [...path(i), `RESPAWN <- ${mv.n}`] }; continue; }
      airTop = Math.max(airTop, r.top);
      const j = push(r.x, r.y, r.z, i, mv.n);
      if (j < 0) continue;
      if (r.y > Y[maxI]) maxI = j;
      if (onState && !hit && onState({ x: r.x, y: r.y, z: r.z }) ) { hit = j; }
    }
    if (hit != null) break;
  }
  return { seen, key, n: X.length, expanded: n, maxY: Y[maxI], maxAt: [X[maxI], Zs[maxI]], maxPath: () => path(maxI), airTop, hit, hitPath: hit != null ? path(hit) : null, resp, capped: capped || 'exhausted', ms: performance.now() - t0, bands: bk.reduce((a, q, b) => (q && (a[((b - 32) / 4).toFixed(2)] = q.length), a), {}) };
};

const starts = (w) => { const { E, F, fy } = w; return { 'END tunnel': [F.x - 1.5, fy + 0.3, F.z], 'END court': [E.x * CELL + 4, fy + 0.3, F.z], 'hall passage': [F.x + 2.5, fy + 0.3, F.z] }; };
const f2 = (a) => a.map((v) => v.toFixed(2)).join(',');

export default async (t) => {
  const HALLS = env('CLOSED_HALL', '0') == '1' ? [false, true] : [false], FLOODS = +env('CLOSED_FLOODS', 2), HEADTOP = H[2] + R; // the capsule's top above its feet
  await t('closed: src/main.js wires the lid right after setWorld (sdfLid(TOP, lidOf(maze)))', () => assert.match(readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), /setWorld\(bnd, SPW, ra\.p, ra\.x\); sdfLid\(TOP, lidOf\(maze\)\)/)); // A4: + the arena's respawn pose and its x
  for (const [si, seed] of SEEDS.entries()) for (const hall of HALLS) {
    let w;
    await t(`closed: seed ${seed} ${hall ? 'hall built' : 'END door plugged'}: the lid leaves no free capsule placement above the roof plane over the maze footprint (lattice), no standable rim at TOP - 0.3, nothing fits above the seam`, () => {
      const t0 = performance.now(); w = world(seed, { hall });
      const { E, F, D, fy, m } = w, CEIL = F.h, line = (c) => `       n ${c.n} bbox [${f2(c.lo)}]..[${f2(c.hi)}] capsule-fit cells ${c.fit} (max feet y ${c.fit ? c.fitMaxY.toFixed(2) : '-'}) owner grid(s) ${[...c.own].join('/')}`;
      console.log(`     seed ${seed} END ${m.end} fy ${fy} hall offset ${D} door z ${F.z} ceiling ${CEIL} rooms built [${w.ids}] world ${((performance.now() - t0) / 1000).toFixed(1)} s`);
      // region 1: hall-local x -28.5..-25.5, |z| <= 3, y 2.5..8 (world = local + the hall offset)
      const c1 = scan(w, [-28.5 + D[0], 2.5 + D[1], F.z - 3], [-25.5 + D[0], 8 + D[1], F.z + 3]).filter((c) => c.hi[1] > CEIL + 0.05);
      console.log(`     region 1 (tunnel/passage seam, y ${2.5 + D[1]}..${8 + D[1]}): ${c1.length} clearance component(s) reaching above the ceiling ${CEIL}`); c1.slice(0, 8).forEach((c) => console.log(line(c)));
      // region 2: the whole END footprint, y 3.0..7.0
      const c2 = scan(w, [E.x * CELL, 3, E.z * CELL], [(E.x + E.w) * CELL, 7, (E.z + E.d) * CELL]).filter((c) => c.hi[1] > TOP - 0.3);
      console.log(`     region 2 (END footprint, y 3..7): ${c2.length} clearance component(s) above ${(TOP - 0.3).toFixed(2)}`); c2.slice(0, 8).forEach((c) => console.log(line(c)));
      const sl = (c) => `       n ${c.n} feet bbox [${f2(c.lo)}]..[${f2(c.hi)}] owner grid(s) ${[...c.own].join('/')}`;
      const s2 = stand(w, [E.x * CELL, 3.4, E.z * CELL - 2], [m.W * CELL + 0.99, 7.6, (E.z + E.d) * CELL + 2], 0.1, 3.4); // up to the lid's edge: the hall (x >= seam + 1 m) is tall on purpose
      console.log(`     standable feet cells (capsule fits, not 0.1 m lower) in the END + entrance footprint at feet y >= 3.4: ${s2.length} component(s)`); s2.slice(-6).forEach((c) => console.log(sl(c)));
      if (hall) { const s3 = stand(w, [F.x + 0.1, 3.4, F.z - 14], [134.5, 22, F.z + 14], 0.25, 3.4); console.log(`     standable feet cells in the hall grid (x ${(F.x + 0.1).toFixed(1)}..134.5) at feet y >= 3.4: ${s3.length} component(s)`); s3.filter((c) => c.hi[1] >= TOP - 0.3).slice(0, 6).forEach((c) => console.log(sl(c))); }
      const bad = s2.filter((c) => c.hi[1] >= TOP - 0.3);
      assert.ok(c1.every((c) => !c.fit), 'no capsule-fit cell above the tunnel ceiling at the seam');
      // CONSTRUCTIVE: over the whole maze footprint (the lid's own predicate: every cell, the stair and the lower rooms' cells included), a capsule whose feet are at TOP - HEADTOP + 0.01 or higher touches rock (the walker's own contact rule: sdf - R <= -1e-3) at every placement up to the grid tops
      const lid = lidOf(m); let nPts = 0, free = null, cells = 0;
      for (let x = 0.13; x < m.W * CELL + 1 && !free; x += 1) for (let z = 0.17; z < m.H * CELL && !free; z += 1) {
        assert.ok(lid(x, z), `the lid leaves the cell at ${x},${z} open`);
        for (let y = TOP - HEADTOP + 0.01; y < 8; y += 0.5) { nPts++; if (![...H].reverse().some((h) => sdf(x, y + h, z) - R <= -1e-3)) { free = [x, y, z]; break; } }
      }
      console.log(`     ${nPts} capsule placements above the roof plane checked over the whole footprint`);
      assert.ok(!free, 'a free capsule placement above the roof plane at x,y,z = ' + free);
      assert.ok(!bad.length, `a capsule can stand with its feet at or above TOP - 0.3: ${bad.length} component(s)\n` + bad.slice(0, 4).map(sl).join('\n'));
    });
    await t(`closed: seed ${seed} ${hall ? 'hall built' : 'END door plugged'}: flood fill of the real walker from the tunnel, the court and the hall passage: no standing or airborne state with its head above TOP in the footprint, no respawn`, () => {
      assert.ok(w, 'world built by the previous test');
      if (si >= FLOODS || env('CLOSED_FLOOD', '1') == '0') return;
      const { E, F, fy } = w, FOOT = [E.x * CELL - 2, F.x + 4.7, E.z * CELL - 2, (E.z + E.d) * CELL + 2], inFoot = (s) => s.x >= FOOT[0] && s.x <= FOOT[1] && s.z >= FOOT[2] && s.z <= FOOT[3];
      const fails = [], covered = new Set();
      for (const [name, st] of Object.entries(starts(w))) {
        if (!hall && name == 'hall passage') continue; // the hall is not built: its passage is solid
        if (covered.has(key(st[0], fy, st[2]))) { console.log(`     ${name}: its start state is inside the set already explored from an earlier start`); continue; }
        const r = flood(w, st, { onState: (s) => s.y + HEADTOP > TOP + 0.02 && inFoot(s), xmax: env('CLOSED_WIDE', '0') == '1' ? 1e9 : F.x + 14 });
        r.seen.forEach((k) => covered.add(k));
        console.log(`     ${name} from [${f2(st)}]: ${r.n} states (${r.expanded} expanded, ${r.capped}, ${(r.ms / 1000).toFixed(1)} s), max standing y ${r.maxY.toFixed(3)} (+${(r.maxY - fy).toFixed(2)} above the floor) at x ${r.maxAt[0].toFixed(2)} z ${r.maxAt[1].toFixed(2)}, airborne max feet ${r.airTop.toFixed(2)}, respawns ${r.resp ? 'YES' : 'no'}`);
        if (r.maxY - fy > 1.5) console.log(`       highest path (${r.maxPath().length} states, last 6): ` + r.maxPath().slice(-6).join('\n         '));
        if (r.hit != null) fails.push(`${name}: stood with the head above TOP:\n         ` + r.hitPath.join('\n         '));
        if (!hall && r.airTop + HEADTOP > TOP + 0.02) fails.push(`${name}: airborne with the head above TOP: feet ${r.airTop.toFixed(3)}`);
        if (r.resp) fails.push(`${name}: left the world box / respawned:\n         ` + r.resp.path.join('\n         '));
      }
      assert.ok(!fails.length, fails.join('\n'));
    });
  }
  // THE LOWER LEVEL: the stair and every lower room built (the host's door is closed: nothing is built beyond the stair's grid), the walker's own step() driven from the top landing (breadth first, the 8 walking headings, 0.5 m keys)
  await t('closed: the lower level (stair + lower rooms, lid on over the whole footprint): a flood from the top landing reaches a lower-room floor at y -8, nothing there passes the roof plane (head <= TOP), no respawn, the world box holds every state', () => {
    let m = null;
    for (let s = 1; s < 30 && !m; s++) { const q = gen(s, GRID, GRID, 1); if (q.lv) m = q; }
    const st = m.rooms.find((o) => o.arch == 'stair'), ids = [st.id, ...m.rooms.filter((o) => o.lv).map((o) => o.id)];
    ids.forEach((id, k) => { const sc = roomSector(m, id); collideAdd(sc, drain(collideG(sc, evalGridCPU(sc.prims, sc.n, sc.dims, sc.origin, sc.vox))), k > 0); });
    const B = worldBox(m); setWorld(B, [SENT, SENT, SENT]); sdfLid(TOP, lidOf(m)); sdfPlugs([]);
    const hostD = roomInfo(m, st.id).doors.find((d) => !st.doors.find((e) => e.to == d.to).lv), [ox, oz] = [DX[st.doors.find((e) => e.to == hostD.to).side], DZ[st.doors.find((e) => e.to == hostD.to).side]];
    P.fill(0); [P[0], P[1], P[2]] = [hostD.p[0] - ox * 1.5, hostD.p[1] + 0.3, hostD.p[2] - oz * 1.5]; for (let i = 0; i < 300 && !P[6]; i++) step(0, 0, 0, 0, 0, 1 / 60);
    const k2 = (x, y, z) => (Math.round(x * 4) * 1024 + Math.round(z * 4)) * 256 + Math.round(y * 4) + 64, seen = new Set(), Q = [[P[0], P[1], P[2]]]; seen.add(k2(...Q[0]));
    let low = 0, minY = 1e9, maxHead = -1e9, resp = 0, out = 0; const walk = MV.filter((v) => v.kind == 0);
    for (let h = 0; h < Q.length && Q.length < 8000; h++) for (const mv of walk) {
      const r = exec(...Q[h], mv); if (!r) continue; if (r.resp) { resp++; continue; }
      maxHead = Math.max(maxHead, r.top + HEADTOP); minY = Math.min(minY, r.y); if (r.y < B[0][1] || r.y > B[1][1]) out++;
      if (r.y < LH + 0.6 && m.rooms[roomAt(m, r.x, r.z, r.y)]?.lv) low++;
      const k = k2(r.x, r.y, r.z); if (!seen.has(k)) { seen.add(k); Q.push([r.x, r.y, r.z]); }
    }
    console.log(`     lower level seed ${m.seed}: ${Q.length} states, ${low} on a lower-room floor, lowest feet y ${minY.toFixed(2)}, highest head ${maxHead.toFixed(2)} (roof plane ${TOP}), respawns ${resp}`);
    assert.ok(low > 20 && minY < -7.7 && minY > B[0][1], `the flood did not reach the lower rooms: ${low} states, lowest ${minY}`);
    assert.ok(maxHead <= TOP + 0.02 && !resp && !out, `head ${maxHead}, respawns ${resp}, outside the world box ${out}`);
  });
  await t('closed: the lid is switched off again for the suites that follow (sdf.js state is global)', () => { sdfLid(0, 0); assert.ok(sdf(1e3, 1e3, 1e3) < 0); });
};
