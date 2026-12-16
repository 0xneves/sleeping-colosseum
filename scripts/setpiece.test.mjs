// The set-piece unit (src/stream.js `unit`): the hall is the first PART of the one unit outside m.rooms (part ids m.rooms.length + index). (a) GOLDEN: with parts = [hall] the streaming layer behaves exactly as it did before the parts existed:
// one hash per seed (60) over a walk spawn -> END -> hall -> back -> far side (the build queue, evictions, live set, RESIDENT flag, LRU, shells, plugs, rescue, shadow windows after every update) and over a lattice of probes (roomAt, door tables, cores, hall box),
// recorded at the commit before the refactor (37ad9cf). (b) a SYNTHETIC second part injected here only proves the mechanism is real: its own id, footprint, RESIDENT bit, and removing it restores the golden hashes.
import assert from 'node:assert/strict';
import { gen as gen0, CELL, HALL } from '../src/gen.js';
import { roomSector, roomInfo, hallRec, uRec, uId, aId, hallD, worldBox, lidOf } from '../src/rooms.js';
import { readFileSync } from 'node:fs';
import { PARTS, partSlot } from '../src/render.js';
import { partOs, gate, CAP, unit, mk, update, roomAt, nbrs, doorAt, shadowBox, coreOf, plugsOf, plugsShell, shellsOf, shellTick, gateQuad, hallBox, hallWin, partBox, partPlugs, rescue, needed } from '../src/stream.js';

// re-pinned when the second level went DOWN (the maze is level ON: roomAt probes at y 6.5 / 9 now read level 0, the shadow windows of the stair / lower rooms reach 8 m down, the stair's sector box is lowered): the mazes with no second level keep their old hash (e.g. seed 32 3839621566); the old values: [502283831,1131297361,2751637456,2347774237,9157846,2324061354,2518811404,2643573805,1514484438,807665786,833658585,1689452389,3887109202,2042954594,3471600031,2998115832,2614418283,2809329511,1366717079,404485128,3194189771,4268952562,3238678639,3091258687,3715024309,1188961057,2914302740,2102652075,3125538666,1987496899,3775969436,3734678479,3839621566,3189095102,1414539566,356371813,1035814170,687357463,2648263718,2976646453,1410240055,3763682619,176731192,1060875274,108767747,2884641117,300192678,3611420777,1353791367,2001722831,3736571787,2174756738,3250621370,880141760,96762195,3900922893,1561941639,1811684969,674611939,1975115583]
const GOLD = [2638459368,4074123225,937561835,3180222595,3251695021,1703060242,3803233238,1082707985,369838688,103403871,2851517827,501289987,3427283457,742713232,793589243,3350969520,93742562,699458001,4204836126,3630773763,1666895462,1667472091,2819070057,933328721,920959373,1871738663,1438537876,669209106,3519805004,3524157575,3133944722,670009981,3839621566,2244990318,1157817720,4208247691,578258440,1767810257,2053346260,2714055621,9991337,1602816980,334015602,2504271925,383850686,4194145937,756209120,169530619,1982823604,2494374461,2148936786,1391254004,2541558230,1786661028,3356705740,2094808869,829701963,3723170191,3252607966,1633393891];
const seedOf = (i) => (Math.imul(i + 1, 2654435761) ^ (i * 40503)) >>> 0;
const mid = (m, id) => { const r = m.rooms[id]; return [(r.x + r.w / 2) * CELL, (r.z + r.d / 2) * CELL]; };
const route = (m) => { const P = m.path, pts = []; for (let i = 0; i < P.length - 1; i++) { const d = m.rooms[P[i]].doors.find((q) => q.to == P[i + 1]); pts.push(mid(m, P[i]), doorAt(d)); } pts.push(mid(m, P.at(-1))); return [...pts, ...[...pts].reverse()]; };
const steps = (pts) => { const o = []; for (let i = 0; i + 1 < pts.length; i++) { const [a, b] = pts[i], [c, d] = pts[i + 1], n = Math.max(1, Math.ceil(Math.hypot(c - a, d - b))); for (let k = 0; k < n; k++) o.push([a + (c - a) * k / n, b + (d - b) * k / n]); } return o; };
const fnv = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; return h; };
const arr = (f) => Array.from(f, (v) => +v.toFixed ? +v.toFixed(6) : v);
// the same 60 seeds with the level OFF: identical at e8ca9c1 (the commit before the level went down) and at 3bdaccb (computed by running this golden() against both trees: 60 of 60 equal), so the hall unit's streaming is untouched by the level change; of the level-ON set above, only seed 32 (the one maze with no second level, m.lv false) kept its old hash
const GOLD_OFF = [450697216,2422744612,426389186,208506143,3963662849,3696515522,3168594634,68181415,1578663825,2047170006,362926215,1299987591,2543481074,4105346066,4044709499,2602968968,1751419637,2867690478,142314825,2034850154,3619843130,3445283856,3218576730,2060881564,1368461053,1851210616,917656097,667062269,3595077884,3361299919,3098489622,2786217581,3839621566,2823037735,901399508,2495448834,103232253,3531392407,4087607474,168190421,3333858335,4281478546,697578243,1873630387,3318454327,2733644383,3366059262,3813629903,207007396,354341358,2747433174,4408949,1269201702,1353821386,533747369,1840125366,4062515929,748588871,932940085,2575497416];
const golden = (s, lv = 1) => {
  const was = gate.hall; gate.hall = 1;
  try {
    const m = gen0(seedOf(s), undefined, undefined, lv), E = m.end, F = m.fin, N = m.rooms.length, X = m.W * CELL, o = [], info = (id) => roomInfo(m, id);
    const P = route(m), fwd = P.slice(0, P.length / 2), pts = [...fwd, [X - 4, F.z], [X + 10, F.z], [X + 40, F.z], [X + 10, F.z], [X - 4, F.z], ...P.slice(P.length / 2)];
    const st = mk(), have = new Set(), q = [];
    steps(pts).forEach(([x, z], i) => {
      const r = update(st, m, x, z, new Set([...have, ...q]), undefined, i % 2 ? i * 0.37 : undefined);
      o.push(['u', r.cur, r.live, r.hall, r.nm, r.nh, r.queue, r.evict, Object.entries(r.dn), Object.entries(r.dw).map(([k, v]) => [k, +v.toFixed(6)]), [...st.use], st.hp ?? 0]);
      o.push(['sb', arr(shadowBox(m, r.live).flat(1)), hallWin(m, r.live), hallWin(m, [])]);
      if (i % 5 == 0) { o.push(['sh', shellsOf(m, r.live, 6, x, z)]); const ss = new Map(); o.push(['st', shellTick(m, ss, r.live, new Set(have), x, z, 1, 0), [...ss]]); }
      const pb = new Set(have); o.push(['pl', JSON.stringify(plugsOf(m, info, r.live, pb)), JSON.stringify(plugsOf(m, info, r.live, new Set([...pb, N]))), JSON.stringify(gateQuad(m, info, r.live, pb)), JSON.stringify(gateQuad(m, info, r.live, new Set([...pb, N])))]);
      o.push(['rs', [E, N, r.cur].map((id) => { const jb = { id, c: { rd: 1 }, w: 0, j: { sw() {} } }; return [!!needed(r, id), !!rescue(jb, 1e4, r)]; })]);
      for (const id of r.evict) have.delete(id);
      for (const id of r.queue) if (!q.includes(id)) q.push(id);
      for (let k = q.length - 1; k >= 0; k--) if (!r.live.includes(q[k])) q.splice(k, 1);
      if (i % 3 == 0) q.splice(0, 1).forEach((id) => have.add(id));
    });
    const pr = []; // a fixed lattice of roomAt probes: maze cells at y 0 / 6.5, END, seam, hall interior and edges, outside
    for (let cz = 0; cz < m.H; cz += 2) for (let cx = 0; cx < m.W; cx += 2) pr.push([cx * CELL + 4, cz * CELL + 4, 0], [cx * CELL + 4, cz * CELL + 4, 6.5]);
    for (const dx of [-8, -0.01, 0, 0.01, 5, 20, 40, 57, F.D[0] + HALL.x1 - X - 0.01, F.D[0] + HALL.x1 - X, F.D[0] + HALL.x1 - X + 5]) for (const dz of [-30, HALL.z0 - 0.01, HALL.z0, 0, HALL.z1 - 0.01, HALL.z1, 30]) for (const y of [0, 9]) pr.push([X + dx, F.z + dz, y]);
    pr.push([-1, 4, 0], [4, -1, 0], [X + 20, -50, 0], [mid(m, E)[0], mid(m, E)[1], 0]);
    o.push(['ra', pr.map(([x, z, y]) => roomAt(m, x, z, y))]);
    gate.hall = 0; o.push(['r0', pr.map(([x, z, y]) => roomAt(m, x, z, y)), nbrs(m, E), update(mk(), m, X + 2, F.z).cur]); gate.hall = 1;
    const hr = hallRec(m), hs = roomSector(m, N), es = roomSector(m, E);
    o.push(['nb', nbrs(m, E), nbrs(m, N), JSON.stringify(m.rooms[E].doors), JSON.stringify(hr.doors), JSON.stringify(hr.gate), JSON.stringify([hr.id, hr.x, hr.z, hr.w, hr.d, hr.hall, hr.arch])]);
    o.push(['co', JSON.stringify(coreOf(hs, hr)), JSON.stringify(coreOf(es, m.rooms[E])), JSON.stringify(coreOf(roomSector(m, m.spawn), m.rooms[m.spawn]))]);
    o.push(['hb', arr(hallBox(m).flat(1)), arr(shadowBox(m, [E]).flat(1)), arr(shadowBox(m, [m.spawn, N]).flat(1)), arr(shadowBox(m, []).flat(1)), hallWin(m, [N]), hallWin(m, [E])]);
    o.push(['qa', JSON.stringify(plugsOf(m, info, [E], new Set())), JSON.stringify(plugsOf(m, info, [E], new Set([N]))), JSON.stringify(gateQuad(m, info, [E], new Set([N]))), JSON.stringify(gateQuad(m, info, [N], new Set([N]))), JSON.stringify(plugsShell(m, info, [E], new Set([E]), [N]))]);
    return fnv(JSON.stringify(o));
  } finally { gate.hall = was; }
};

const run = async (t) => {
  await t('setpiece: GOLDEN, parts = [hall]: the streaming state of a walk spawn -> END -> hall -> back, hall gate on, 60 seeds, hashes equal the ones recorded before the parts refactor', () => {
    assert.equal(GOLD.length, 60);
    assert.deepEqual(unit.parts(gen0(1)).map((p) => p.hall), [1], 'the unit is the hall alone');
    for (let s = 0; s < 60; s++) assert.equal(golden(s), GOLD[s], `seed ${s}`);
  });
  await t('setpiece: GOLDEN, level OFF: the same walk over the 60 mazes generated without the second level hashes exactly as at e8ca9c1 (the hall unit\'s streaming is untouched by the level change)', () => {
    assert.equal(GOLD_OFF.length, 60);
    for (let s = 0; s < 60; s++) assert.equal(golden(s, 0), GOLD_OFF[s], `seed ${s}`);
  });
  await t('setpiece: a SYNTHETIC second part (injected here only): own id and footprint, resident independently of the hall, removing it restores the golden hashes', () => {
    const was = unit.parts, ids = [];
    try {
      for (const s of [0, 7, 21]) {
        const m = gen0(seedOf(s), undefined, undefined, 1), N = m.rooms.length, F = m.fin, X = m.W * CELL, hall = hallRec(m), hx1 = hall.box[1];
        const fake = { id: N + 1, hall: 1, x: hx1 / CELL, z: hall.z, w: 2, d: hall.d, doors: [], box: [hx1 + 8, hx1 + 8 + 2 * CELL, hall.box[2], hall.box[3]] }; // east of the hall's far wall, own box, no door, no END gate
        unit.parts = () => [hall, fake];
        gate.hall = 1;
        assert.deepEqual(unit.parts(m).map((p) => p.id), [N, N + 1], 'part ids are consecutive from m.rooms.length');
        assert.equal(roomAt(m, X + 20, F.z), N, 'inside the hall: the hall'); assert.equal(roomAt(m, hx1 + 9, F.z), N + 1, 'inside the fake part: its id'); assert.equal(roomAt(m, hx1 + 2, F.z), -1, 'between the two footprints: outside');
        assert.equal(roomAt(m, hx1 + 9, F.z, 9), N + 1, 'any y'); assert.equal(roomAt(m, hx1 + 9, hall.box[3] + 0.01), -1, 'past its z edge');
        gate.hall = 0; assert.equal(roomAt(m, hx1 + 9, F.z), -1, 'gate off: no part claims anything'); gate.hall = 1;
        const st = mk(), r = update(st, m, hx1 + 9, F.z);
        assert.equal(r.cur, N + 1); assert.ok(r.live.includes(N + 1) && !r.live.includes(N)); assert.deepEqual(r.res, [N, N + 1]);
        assert.equal(st.hp, 2, 'only the fake part is marked RESIDENT (bit 1), the hall (bit 0) is not');
        const [sx, sz] = mid(m, m.spawn), far = update(st, m, sx, sz, new Set(), 3);
        assert.ok(far.live.includes(N + 1) && !far.evict.includes(N + 1) && !far.live.includes(N), 'the fake part stays live at the tail, never in evict; the hall (never live) does not appear');
        assert.equal(far.live.at(-1), N + 1); assert.ok(far.live.filter((id) => id < N).length >= 1);
        const jb = { id: N + 1, c: { rd: 1 }, w: 0, j: { sw() {} } }; assert.ok(!rescue(jb, 1e4, { ...far, nm: 2, live: [N + 1] }), 'a resident part is never rescued');
        assert.deepEqual(shadowBox(m, [N + 1, N]), shadowBox(m, []), 'the maze window ignores every part'); assert.ok(hallWin(m, [N + 1]) && !hallWin(m, []));
        ids.push(N);
      }
    } finally { unit.parts = was; gate.hall = 0; }
    assert.equal(ids.length, 3);
    for (let s = 0; s < 60; s++) assert.equal(golden(s), GOLD[s], `seed ${s} after removing the fake part`);
  });
  await t('setpiece: gate.u ON (A3a): parts [hall, U]: ids N, N+1, footprints meet at hall-local x 29, doors hall <-> U, ring 1, RESIDENT bits 0 and 1, res, windows, world box; gate.u OFF restores every golden', () => {
    const W = [];
    try {
      for (const s of [0, 7, 21, 33]) {
        const m = gen0(seedOf(s), undefined, undefined, 1), N = m.rooms.length, F = m.fin, X = m.W * CELL, E = m.end; gate.hall = 1; gate.u = 0;
        const hb0 = hallBox(m), wb0 = worldBox(m), h0 = JSON.stringify(hallRec(m).doors), nE0 = nbrs(m, E), sh0 = roomSector(m, N);
        assert.deepEqual(unit.parts(m).map((p) => p.id), [N]); assert.ok(worldBox(m)[1][0] < hallD(m)[0] + 40, 'off: the box ends at the hall');
        gate.u = 1;
        const D = hallD(m), u = uRec(m), h = hallRec(m), us = roomSector(m, uId(m));
        assert.equal(uId(m), N + 1); assert.deepEqual(unit.parts(m).map((p) => p.id), [N, N + 1]); assert.equal(u.id, N + 1); assert.ok(u.hall && h.hall);
        assert.equal(h.box[1], u.box[0], 'the footprints meet'); assert.ok(Math.abs(u.box[0] - (D[0] + 29)) < 1e-9 && Math.abs(u.box[1] - (D[0] + 63.62)) < 1e-6, 'U: hall-local x 29 .. 63.62');
        assert.deepEqual(h.box.slice(2), u.box.slice(2), 'the same z band'); assert.deepEqual(h.box.slice(0, 1), [X]);
        // roomAt: the hall to its far wall (x 29), U past it to the box edge, outside beyond; any y
        for (const y of [0, 9]) {
          assert.equal(roomAt(m, D[0] + 20, F.z, y), N); assert.equal(roomAt(m, D[0] + 28.99, F.z, y), N); assert.equal(roomAt(m, D[0] + 29, F.z, y), N + 1); assert.equal(roomAt(m, D[0] + 50, F.z, y), N + 1); assert.equal(roomAt(m, D[0] + 63.6, F.z, y), N + 1); assert.equal(roomAt(m, D[0] + 63.7, F.z, y), -1);
          assert.equal(roomAt(m, D[0] + 40, F.z + 11.7, y), -1, 'past the z band: outside');
        }
        assert.equal(roomAt(m, D[0] + 27.5, F.z), N, 'the 0.5 m where the two grids overlap (hall-local x 27.12 .. 27.62) is the hall\'s footprint: the footprints do not overlap, the grids\' ownership plane is the core (x 27.62)');
        // doors and ring 1: hall <-> U at the apse threshold (x 29.5); END <-> hall unchanged, the END never sees U
        assert.deepEqual(nbrs(m, N), [E, N + 1]); assert.deepEqual(nbrs(m, N + 1), [N]); assert.deepEqual(nbrs(m, E), nE0); assert.ok(!nbrs(m, E).includes(N + 1) && nbrs(m, E).includes(N));
        const [hx] = doorAt(h.doors[1]), [ux] = doorAt(u.doors[0]); assert.ok(Math.abs(hx - (D[0] + 29.5)) < 1e-9 && Math.abs(ux - hx) < 1e-9 && Math.abs(doorAt(h.doors[1])[1] - F.z) < 1e-9 && Math.abs(doorAt(u.doors[0])[1] - F.z) < 1e-9, 'one door, the same point from both sides');
        assert.equal(h.gate.to, N); assert.equal(u.gate, undefined, 'no END gate to U');
        // the streaming: walker in U -> current U, ring 1 = the hall, ring 2 (END) only near the door; both parts RESIDENT (bits 0, 1), res = both ids, never in evict
        const st = mk(); let r = update(st, m, D[0] + 40, F.z);
        assert.equal(r.cur, N + 1); assert.deepEqual(r.live.slice(0, 2), [N + 1, N]); assert.deepEqual(r.res, [N, N + 1]); assert.equal(r.nm, 2); assert.equal(st.hp, 3, 'both parts have been live: bits 0 and 1');
        const [sx, sz] = [(m.rooms[m.spawn].x + m.rooms[m.spawn].w / 2) * CELL, (m.rooms[m.spawn].z + m.rooms[m.spawn].d / 2) * CELL], far = update(st, m, sx, sz, new Set(), 3);
        assert.ok(far.live.includes(N) && far.live.includes(N + 1) && !far.evict.includes(N) && !far.evict.includes(N + 1) && far.live.slice(-2).sort().join() == [N, N + 1].join(), 'both parts stay live at the tail'); assert.ok(far.live.filter((id) => id < N).length <= 3 + 1);
        const jb = { id: N + 1, c: { rd: 1 }, w: 0, j: { sw() {} } }; assert.ok(!rescue(jb, 1e4, { ...far, nm: 2, live: [N + 1] }), 'U is never rescued (resident)');
        const r2 = update(mk(), m, D[0] - 5, F.z); assert.equal(r2.cur, N); assert.deepEqual(r2.live.slice(0, 3).sort((a, b) => a - b), [E, N, N + 1].sort((a, b) => a - b), 'in the hall: ring 1 = END and U');
        // windows: the maze window ignores every part; the set-piece window is the UNION of the drawable parts' boxes (main.js win()): hall + U = x -30.13 .. 63.62 (hall-local, to 0.1 m), the hall's own box (hallBox, the first part) is unchanged
        assert.deepEqual(shadowBox(m, [N + 1, N]), shadowBox(m, [])); assert.ok(hallWin(m, [N + 1]) && hallWin(m, [N]) && !hallWin(m, []));
        const pb = partBox(m, N + 1); assert.deepEqual(hallBox(m).map((a) => a.map((v) => +v.toFixed(6))), hb0.map((a) => a.map((v) => +v.toFixed(6)))); assert.ok(Math.abs(pb[0][0] - (D[0] + 27.1)) < 1e-6 && Math.abs(pb[1][0] - (D[0] + 63.7)) < 1e-6, `U box x ${pb[0][0] - D[0]} .. ${pb[1][0] - D[0]}`);
        // coreOf and the world: U's core is its sector's (hall flag), the hall's is untouched; the box holds U's far end; the lid does not reach U
        assert.equal(coreOf(us, u), us.core); assert.notEqual(roomSector(m, N), sh0, 'gate.u: the open-apse hall sector'); assert.deepEqual(roomSector(m, N).core, sh0.core);
        const wb = worldBox(m); assert.ok(wb[1][0] >= D[0] + 63.62 + 2 - 1e-9 && wb[0][2] <= F.z - 12.13 && wb[1][2] >= F.z + 11.87 && wb[1][1] >= 8.87 + D[1] - 0.3, `world box x1 ${wb[1][0]}`); assert.deepEqual(wb[0], wb0[0]);
        assert.ok(!lidOf(m)(D[0] + 27.12) && !lidOf(m)(D[0] + 63) && lidOf(m)(X + 0.5), 'the roof lid covers the maze only');
        gate.u = 0; assert.equal(JSON.stringify(hallRec(m).doors), h0); assert.deepEqual(worldBox(m), wb0); assert.equal(roomSector(m, N), sh0); assert.deepEqual(unit.parts(m).map((p) => p.id), [N]); assert.equal(roomAt(m, D[0] + 40, F.z), -1, 'off: nothing east of the hall');
        W.push(s);
      }
      gate.hall = 1; gate.u = 1; for (const s of [0, 7]) assert.notEqual(golden(s), GOLD[s], `seed ${s}: the unit with U streams differently from the hall alone`);
    } finally { gate.u = 0; gate.hall = 0; }
    assert.equal(W.length, 4);
    for (let s = 0; s < 60; s++) assert.equal(golden(s), GOLD[s], `seed ${s} after gate.u off`);
  });
  await t('setpiece: part plugs (A3b): the apse is plugged (dark quad at hall-local x 27.7) while the hall is built and U is not, U\'s east ramp mouth (x 63.57) while the unit has no arena part; none with gate.u off, none with neither part built', () => {
    const was = unit.parts;
    try {
      for (const s of [0, 21]) {
        const m = gen0(seedOf(s), undefined, undefined, 1), N = m.rooms.length, D = hallD(m); gate.hall = 1; gate.u = 0;
        assert.deepEqual(partPlugs(m, new Set([N, N + 1])), [], 'gate.u off: no plug'); gate.u = 1;
        assert.deepEqual(partPlugs(m, new Set()), []); assert.deepEqual(partPlugs(m, new Set([m.end])), []);
        const a = partPlugs(m, new Set([N])), e = partPlugs(m, new Set([N, N + 1]));
        assert.equal(a.length, 8); assert.ok(Math.abs(a[0] - (D[0] + 27.7)) < 1e-9 && Math.abs(a[2] - D[2]) < 1e-9 && a[3] >= 4.6 + 0.4 && a[6] >= 4.25 && a[4] == 0 && a[5] == 1, 'apse plug: across the 9.2 m recess mouth, 0.1 m past the hall grid (27.62), z wide, facing x');
        assert.ok(a[0] > D[0] + 27.62 && a[0] < D[0] + 28.9, 'between the hall grid\'s end and the apse back wall');
        assert.equal(e.length, 8); assert.ok(Math.abs(e[0] - (D[0] + 63.57)) < 1e-9 && Math.abs(e[2] - (D[2] - 6.3)) < 1e-9 && e[3] >= 1.3 + 0.4 && e[0] > D[0] + 63.37, 'east plug: 0.2 m past U\'s last sample plane (63.37), over the ramp slot z -6.3 +- 1.3');
        assert.deepEqual(partPlugs(m, new Set([N + 1])), e, 'U alone (the hall is not needed for its own end)');
        unit.parts = (mm) => [hallRec(mm), uRec(mm), { id: N + 2 }]; assert.deepEqual(partPlugs(m, new Set([N, N + 1, N + 2])), [], 'an arena part in the unit: the east end is its own'); unit.parts = was;
      }
    } finally { unit.parts = was; gate.u = 0; gate.hall = 0; }
  });
  // A2b: the renderer and the build loop treat the hall as part 0 of the unit.
  const rsrc = readFileSync(new URL('../src/render.js', import.meta.url), 'utf8'), msrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  await t('setpiece: render slots: part i -> slot CAP + i (the hall = part 0 keeps slot CAP), at most PARTS parts, the CAP maze slots 0..CAP-1 are untouched', () => {
    assert.equal(PARTS, 3); assert.equal(partSlot(0), CAP, 'the hall keeps its slot CAP');
    for (let i = 0; i < PARTS; i++) assert.equal(partSlot(i), CAP + i);
    assert.ok(partSlot(0) >= CAP && Array.from({ length: PARTS }, (_, i) => partSlot(i)).every((s, i, a) => s > CAP - 1 && (!i || s == a[i - 1] + 1)), 'no part slot inside the maze slots 0..CAP-1, consecutive');
    assert.match(rsrc, /slots = \[\.\.\.Array\(CAP\)\.keys\(\)\]/, 'the maze rooms draw their slots from 0..CAP-1 only');
    assert.match(rsrc, /const pt = part, s = pt >= 0 \? partSlot\(pt\) : slots\.shift\(\) \?\? 0;/, 'add: a part takes slot CAP + its index, a room the free list');
    assert.match(rsrc, /r\.slot < CAP && slots\.push\(r\.slot\)/, 'del: only maze slots go back to the free list');
    // A3b: ONE contiguous block table (the shaders' rb() = 1 + slot * 9 reads every slot, parts included); the hall's 64 anchors follow the LAST part slot (they used to follow slot CAP: the one shader site that read them moved with them)
    assert.match(rsrc, /const bo = \(s\) => 4 \+ s \* RPS, ANB = bo\(CAP \+ PARTS\), hcell = \[\];/, 'blocks of slots 0..CAP + PARTS - 1 at 4 + s * RPS (the hall\'s offsets are the ones they were), the anchors after the last');
    assert.match(rsrc, /const rpd = new Float32Array\(ANB \+ 256\)/, 'the buffer ends with the 64 anchors: no block can overrun it'); assert.match(rsrc, /rpd\.set\(fl\.an, ANB\)/, 'anchors written at ANB');
    const bo = (s) => 4 + s * 36, ANB = bo(CAP + PARTS);
    for (let s = 0; s <= CAP; s++) assert.equal(bo(s), 4 + s * 36); assert.ok(bo(CAP + PARTS - 1) + 36 == ANB, 'the last part block ends where the anchors begin'); assert.equal(ANB + 256, 4 + (CAP + PARTS) * 36 + 256);
    const ssrc = readFileSync(new URL('../src/shaders.js', import.meta.url), 'utf8'), at = [...ssrc.matchAll(/RP\[1u\+\(u32\(H\.y\)\+(\d+)u\)\*9u\+hj%64u\]/g)];
    assert.equal(at.length, 1, 'ONE shader site reads the anchors'); assert.equal(+at[0][1], PARTS, 'the shader\'s anchor base (CAP + 3 slots, H.y = CAP) = render.js PARTS: the two sides agree'); assert.ok(!/u32\(H\.y\)\+1u\)\*9u/.test(ssrc), 'no reader of the old anchor base (CAP + 1)');
    assert.match(ssrc, /fn rb\(\)->u32\{return 1u\+u32\(sg\.k\.x\)\*9u;\}/, 'rb() is unchanged: it reads any slot\'s block at 1 + slot * 9, which bo(s) = 4 + s * 36 floats now is for every part');
  });
  await t('setpiece: part descriptors (main.js PD): part 0 = the values build used inline for the hall, each from the constant it came from', async () => {
    const { hallD } = await import('../src/rooms.js'), { growHall } = await import('../src/flora.js'), { V1 } = await import('../src/light.js'), { CORE_X0 } = await import('../src/hall.js');
    const PD = new Function('hallD', 'growHall', 'V1', 'return ' + /const PD = (\[.*\]), NOGROW/.exec(msrc)[1])(hallD, growHall, V1), d = PD[0], m = gen0(5, 10, 10, 1), h = roomSector(m, m.rooms.length);
    assert.equal(PD.length, 3, 'parts = [hall, U, A]'); assert.ok(PD.length <= PARTS);
    { gate.hall = 1; gate.u = 1; gate.a = 1; try { assert.equal(unit.parts(m).length, PD.length, 'a descriptor for every part unit.parts can return (all gates on)'); } finally { gate.a = 0; gate.u = 0; gate.hall = 0; } }
    { gate.hall = 1; gate.u = 1; try { assert.equal(unit.parts(m).length, 2, 'gate.a off: hall + U (the arena\'s descriptor is unused)'); } finally { gate.u = 0; gate.hall = 0; } }
    { // A4: the arena's descriptor: .5 m voxels, openness step 1 m (sector os 1), z slab sized by SAMPLES (not layers), no growth, v1's hall frame and palette, no ambient floor
      gate.hall = 1; gate.u = 1; gate.a = 1; const as = roomSector(m, aId(m)), hs0 = roomSector(m, m.rooms.length); gate.a = 0; gate.u = 0; gate.hall = 0;
      const a = PD[2], sl = (s, z) => s.dims[0] * s.dims[1] * z; assert.equal(as.vox, 0.5); assert.equal(as.os, 1); assert.equal(partOs(as, 0.5), 1, 'the arena bakes openness at its own 1 m'); assert.equal(partOs(hs0, 0.5), 0.5, 'the hall names none: the quality step'); assert.equal(partOs(roomSector(m, 0), 0.5), 0.5, 'a maze room: the quality step'); { gate.hall = 1; gate.u = 1; const us = roomSector(m, uId(m)); gate.u = 0; gate.hall = 0; assert.equal(partOs(us, 0.5), 0.5, 'U: its own .5 = OPEN_STEP (unchanged)'); }
      assert.equal(a.slab, 18); assert.ok(sl(as, a.slab) <= sl(hs0, PD[0].slab) * 1.03 && sl(as, a.slab) >= sl(hs0, PD[0].slab) * 0.9, 'samples per upload step ~ the hall\'s (the f32 -> f16 copy of one step costs the same)'); assert.equal(as.dims[2] / a.slab, 9, 'nine whole slabs');
      assert.equal(a.x0, 1); assert.equal(as.core[0][0] - a.x0, 0, 'the arena mesh starts at its sample column 0 (one before its core, as U does at the hall seam)'); assert.equal(a.nf, hallD); assert.equal(a.grow, growHall, 'the arena grows v1\'s plants and rubble (A6b)'); assert.equal(a.sigil, 0); assert.equal(a.pal(m), m.end); assert.equal(a.lift, 0, 'v1\'s arena: no ambient floor');
      assert.equal(a.step, 1, 'one z cell (95 x 20 cone samples, ~0.65 ms in Node) per step'); assert.equal(a.top(as.origin, as.dims[1], as.vox), as.origin[1] + as.dims[1] * as.vox); assert.equal(as.dims.map((d) => d * as.vox / as.os).join(), '95,20,81', 'openness texture 95 x 20 x 81 texels (rgba8: 0.6 MB)');
    }
    { const u = PD[1], us = (gate.hall = 1, gate.u = 1, roomSector(m, uId(m))); gate.u = 0; gate.hall = 0; assert.equal(u.slab, 6); assert.equal(u.x0, 1, 'U\'s mesh starts one sample column before its core (column 2): the columns 1..2 overlap the hall\'s last cell, the same trick as the END / hall seam, no crack'); assert.equal(us.core[0][0] - u.x0, 1);
      assert.equal(u.nf, hallD); assert.equal(u.grow, growHall, 'the undercroft grows v1\'s plants and rubble (A6b)'); assert.equal(u.glow, V1.GLOW_R); assert.equal(u.sigil, 0); assert.equal(u.pal(m), m.end); assert.equal(u.lift, 0.45, 'the undercroft floor lift of arena.js SECTOR.U'); assert.equal(u.lift, us.lift); assert.equal(u.step, 1); assert.equal(u.top(us.origin, us.dims[1], us.vox), us.origin[1] + us.dims[1] * us.vox); }
    assert.match(msrc, /pd = hall \? PD\[pi\] \|\| thrw\('no part descriptor for part ' \+ pi\) : 0/, 'a part id with no descriptor throws, it does not fall through as a maze room'); assert.match(msrc, /const thrw = \(s\) => \{ throw new Error\(s\); \}/);
    assert.match(msrc, /\.\.\.partInfo\(maze, id\), hash:/, 'a part is built with its part descriptor (the hall\'s block for U)');
    assert.equal(d.slab, 6, 'z slab of the f16 upload'); assert.equal(d.x0, 1); assert.equal(h.core[0][0] - d.x0, CORE_X0 - 1, 'mesh core = CORE_X0 - 1 (one column before the seam core)');
    assert.equal(d.nf, hallD, 'noise frame'); assert.deepEqual(d.nf(m), [m.fin.D[0], roomInfo(m, m.end).fy, m.fin.D[1]]);
    assert.equal(d.top(h.origin, h.dims[1], h.vox), h.origin[1] + h.dims[1] * h.vox, 'rock top = the grid top'); assert.equal(d.step, 1, 'openness z cells per step');
    assert.equal(d.grow, growHall); assert.equal(d.glow, V1.GLOW_R); assert.equal(d.glow, 5); assert.equal(d.sigil, 0, 'no sigil'); assert.equal(d.pal(m), m.end, 'the END court\'s palette'); assert.equal(d.lift, 0, 'no ambient floor');
    assert.match(msrc, /pi = hall \? id - maze\.rooms\.length : -1, pd = hall \? PD\[pi\]/, 'build reads the descriptor of its part index (id - m.rooms.length)');
    assert.match(msrc, /part: pi, main: maze\.path\.includes\(id\)/, 'the renderer is told the part index');
  });
  await t('setpiece: render.js draws the set-piece shadow pass over the present parts (r.part >= 0) and the maze pass over maze rooms only; flags are per part', () => {
    assert.match(rsrc, /for \(const r of R\.values\(\)\) if \(\(r\.part >= 0\) == !!h\) sp\.setPipeline\(ps\)/, 'maze pass (h = 0): rooms with no part; set-piece pass (h = 1): every drawn part mesh');
    assert.match(rsrc, /\[\[dirty, smv, ub2, lm, 0\], \[hd && hbx && hp, smhv, ub3, lh, 1\]\]/);
    assert.match(rsrc, /pt >= 0 && \(hp \|= 1 << pt, hfix\(\)\)/, 'present = one bit per part (and the hall block\'s union cell box is refreshed)'); assert.match(rsrc, /pt >= 0 \? \(hd \|= 1 << pt\) : \(dirty = 1\)/, 'dirty = one bit per part; a maze room dirties the maze map');
    assert.match(rsrc, /r\.part >= 0 \? \(hp &= ~\(1 << r\.part\), hcell\[r\.part\] = 0, hfix\(\)\) : \(dirty = 1\)/, 'del clears only its own part bit (and its cell: the union box shrinks back)');
    assert.match(rsrc, /\(hp & 1\) \* \(NFF \+ q\.nmt\)/, 'sprites and anchors stay the hall\'s (part 0)');
  });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('setpiece.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 90)); } catch (x) { f++; console.log('FAIL', n.slice(0, 90), x.stack.split('\n').slice(0, 3).join(' | ').slice(0, 500)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
