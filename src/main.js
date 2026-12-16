import { initGPU } from './gpu.js';
import { getTier, setTier, getFlag, setFlag, TIERS, Q, fit, gov, GOV0, rafMs, OPEN_STEP, mmax, mmin, mround, mcos, msin } from './quality.js';
import { gen, GRID } from './gen.js';
import { roomSector, roomInfo, roomsOf, TOP, placeSigil, placeGuide, worldBox, hallD, lidOf, capOf, partInfo, respawnA } from './rooms.js';
import { gate, partOs, mk, update, nbrs, roomAt, shadowBox, hallWin, pieceBox, windowFor, coreOf, plugsOf, gateQuad, partPlugs, plugsShell, shellOf, shellTick, shellsOf, FADE, job, pump, bakeOpenG, slot, rescue } from './stream.js';
import { fieldPipes, fieldG, projG, evalDensityCPU } from './field.js';
import { surfaceNetsG } from './mesh.js';
import { views } from './poses.js';
import { gridDens, gridDensN, rubbleG } from './decor.js';
import { growG, growKinds, growHall } from './flora.js';
import { bakeGlow, V1, lowK } from './light.js';
import { makeRenderer } from './render.js';
import { collideG, collideAdd, sdfDel, sdfPlugs, sdfLid, sdfCap } from './sdf.js';
import { next, menuKey, initUI, fpsTick, seedUrl } from './ui.js';
import { P, step, setWorld, settle, rc, lp, bobT, bob } from './player.js';
import { setD, frame as gFrame, seek as gSeek, step as gStep, D as gD, ST, I as GI } from './giantw.js';
import { tremor } from './giantgfx.js';
import { prime, mOn, mFade } from './music.js';
import { trackDevice, stats, rnd, MB, plugDists } from './measure.js'; // DEV only (dead code in the release)

/* global DEV */
const $ = (i) => document.getElementById(i);
// Set-piece part descriptors, index = part (stream.js unit.parts, render.js PARTS / partSlot): what `build` reads where it used to ask "is it the hall". slab = z layers per f16 upload step; x0 = sample columns the MESH starts before the core (the hall's passage overlaps the END tunnel's last cell); nf(maze) = the noise frame (the weathering is evaluated in it: the same in every maze); top(origin, ny, vox) / step = the openness bake's rock-top plane and z cells per step (the hall's vault is inside its grid: 116 x 48 cells of cone samples); grow = the planting + rubble generator (0: none); glow = the fungi glow radius; sigil = 1 when the part gets a sigil / guide (0: none); pal(maze) = the room whose palette seed it takes (one stone across the seam); lift = the `sg` ambient floor (v1's hall has none). Part 0 = the great hall: exactly the values build used inline before.
const PD = [{ slab: 6, x0: 1, nf: hallD, top: (o, n, v) => o[1] + n * v, step: 1, grow: growHall, glow: V1.GLOW_R, sigil: 0, pal: (m) => m.end, lift: 0 }, { slab: 6, x0: 1, nf: hallD, top: (o, n, v) => o[1] + n * v, step: 1, grow: growHall, glow: V1.GLOW_R, sigil: 0, pal: (m) => m.end, lift: 0.45 }, { slab: 18, x0: 1, nf: hallD, top: (o, n, v) => o[1] + n * v, step: 1, grow: growHall, glow: V1.GLOW_R, sigil: 0, pal: (m) => m.end, lift: 0 }], NOGROW = { fl: { fg: [], inst: new Float32Array(0), draws: [] }, dec: { inst: new Float32Array(0), draws: [] } };
const thrw = (s) => { throw new Error(s); }; // a part id with no descriptor must stop the build, not fall through as a maze room
async function main() {
  gate.u = 1; gate.a = 1; // (gate.a: the arena is part 2, id = maze.rooms.length + 2: the ramp's far end, walker respawn rule, world box; it queues behind the hall and U, resident like them) the undercroft is part 1 of the set piece (id = maze.rooms.length + 1) and the hall's apse is open (rooms.js roomSector): hall first, then U (ring 1 of the hall), both resident; the apse is plugged until U is drawn (stream.js partPlugs)
  gate.hall = 1; // the great hall is a streamed unit of this page (id = maze.rooms.length): roomAt claims it, END <-> hall is ring 1, it is resident once live (stream.js); built by `build` below (sector.hall)
  const canvas = $('c');
  const g = await initGPU(canvas);
  if (!g) return;
  if (DEV) window.__trk = trackDevice(g.device); // DEV: live GPU buffer / texture accounting (window.__walk's memory estimate); every DEV hook hangs off window so none of it survives in the release
  // World: seed = ?seed= (unsigned integer) or a fresh random uint32 per load. gen(seed) -> maze; rooms are built one at a time as mini-sectors by `build` below and streamed around the walker (src/stream.js decides which).
  const qs = new URLSearchParams(location.search), sq = qs.get('seed'), seed = (/^\d+$/.test(sq) ? +sq : crypto.getRandomValues(new Uint32Array(1))[0]) >>> 0, maze = gen(seed, GRID, GRID, 1), V = views(maze);
  const fp = await fieldPipes(g.device), tier = getTier(), q = Q[tier], dev = g.device, dbg = DEV && (window.__dbg = { device: dev, tier, seed, frames: 0, cells: 0, rooms: [], ev: 0, pump: 0, pumpN: 0, pumpMax: 0, preN: 0, preMax: 0, cx: [], cp: [], sn: 0, js: {}, wl: [], we: 0, jb: 0, r: 0, pre: '', why: '', d: 0, shT: 0 }); // cx: jobs cancelled (evicted while building) [room, frame, frames spent]; sn: shell builds; js: room -> job starts; wl: finished GPU-promise waits [room, stage, frames, ms]; we: the open wait; jb: the running job's meta (A1 stall probe, window.__walk diag)
  const draw = await makeRenderer(g, canvas, q), TP = DEV && performance.now();
  const sp = roomInfo(maze, maze.spawn).spawn, SPW = [...sp.pos, sp.yaw], bnd = worldBox(maze), ra = respawnA(maze); // respawn box = the maze extent + the great hall footprint (rooms.js worldBox) + U + the arena
  setD(hallD(maze)); const aid = maze.rooms.length + 2; // the stone giant (giantw.js) lives in the hall's frame, world = local + D; aid = the arena part's id (it is stepped and drawn only while that part is drawable)
  setWorld(bnd, SPW, ra.p, ra.x); sdfLid(TOP, lidOf(maze)); sdfCap(capOf(maze)); // the arena cap (rooms.js capOf); collision only: nothing of the walker passes the roof plane (setWorld: v1's respawn rule, past world x ra.x the arena's pose, else the maze spawn)
  // Streaming state. rooms: id -> {grid} for every drawable room; have = built or in flight; jb = the one build job (a generator pumped a few ms per frame: surface extraction, f16 upload, collision repair are CPU work, so they are time-sliced, not threaded: a Worker would need a second copy of the density / mesh code inside the single HTML); cur / sr = walker room, current room + ring 1 all drawable.
  const rooms = new Map(), have = new Set(), SS = mk(), kinds = growKinds(roomsOf(maze).info); // kinds: per room dominant planting, no two door neighbours alike
  const SP = { pk: 0 }; // the one parked CPU-path build job (stream.js slot)
  let jb = 0, cur = maze.spawn, sr = 0, sr0 = 0, fr = 0, ok = 0;
  let wsel = 0; // the set-piece window choice (stream.js windowFor): 0 = hall + U, 1 = the arena
  const win = () => { const ids = [...rooms.keys()]; draw.win(shadowBox(maze, ids), hallWin(maze, ids) && pieceBox(maze, ids, wsel)); }; // the two moon shadow windows: the maze's for the drawable set (the same wherever the walker is), the set piece's own box while a part is drawable: the union of the drawable hall + U boxes, or the arena's once the walker is past the ramp (stream.js shadowBox / hallWin / pieceBox / windowFor)
  const sh = new Map(), refresh = () => { const f = (id) => roomInfo(maze, id); draw.plugs([...plugsShell(maze, f, rooms.keys(), new Set(rooms.keys()), [...sh.keys()].filter((id) => !rooms.has(id))).quads, ...partPlugs(maze, rooms)], gateQuad(maze, f, rooms.keys(), rooms)); sdfPlugs(plugsOf(maze, f, rooms.keys(), rooms).boxes); win(); }; // door plugs (render: only behind the farthest shell; collision: every unbuilt door) + the moon shadow window; sh = far-room shells (stream.js shellTick)
  const drop = (id) => { const r = rooms.get(id); if (r) draw.del(id), sdfDel(r.grid), rooms.delete(id), refresh(); have.delete(id); };
  // One room: GPU density in 24-sample z slabs (one submit per frame) -> f16 density texture, slab by slab -> surface nets (one z slab per step; core = the room's own cell box, so neighbours mesh complementary halves) -> GPU projection in 32k-vertex chunks -> openness bake -> collision copy + eikonal repair, slab by slab -> commit in ONE step: collision grid registered, mesh drawable, plugs and shadow window refreshed.
  function* build(id, tm, ctl) {
    if (DEV) dbg.stage = [id, 'density'];
    const t0 = performance.now(), f0 = fr, mark = (k) => { if (DEV) tm.push([k, fr - f0, mround(performance.now() - t0)]), (dbg.stage = [id, { density: 'f16', f16: 'mesh', mesh: 'project', project: 'open', open: 'grow', grow: 'glow', glow: 'collide', collide: 'sigil', sigil: 'commit', commit: 'next room' }[k] || k]); }; // [stage, frames since the job began, ms since it began]; DEV: dbg.stage = [room, the stage running next] for the worstPump report
    const sc = roomSector(maze, id), { dims, origin, vox, prims, n } = sc, [nx, ny, nz] = dims, hall = sc.hall, pi = hall ? id - maze.rooms.length : -1, pd = hall ? PD[pi] || thrw('no part descriptor for part ' + pi) : 0, o =maze.rooms[id] || sc, sec = { ...sc, os: partOs(sc, OPEN_STEP), lift: pd ? pd.lift : 0.2 }, OS = sec.os; // OS = the openness bake step in metres: the sector's own for a part (the arena: 1 m cells over .5 m voxels), OPEN_STEP for a maze room // hall: the great hall (id = maze.rooms.length: no maze record, o = its sector, which coreOf reads); its density comes in z slabs and never on the CPU (field.js fieldG), it has no sigils, its core starts at the seam; v1's hall has lift 0 (no ambient floor: moss threshold, ambient, wet floor as v1). lift: the `sg` ambient floor (shaders.js): rooms are closed boxes, a little cool ambient keeps them readable
    const core = coreOf(sc, o);
    const nf = pd ? pd.nf(maze) : undefined; // the noise frame: the hall's weathering is evaluated in its own frame (D), the same in every maze; rooms: world
    const D = yield* fieldG(dev, fp, prims, n, dims, origin, vox, ctl, nf); mark('density');
    if (DEV && ctl.cpu) window.__dtry(() => dbg.cp.push([id, ctl.f, fr - ctl.f, mround(performance.now() - ctl.t)])); // CPU path: [room, frame switched, frames the CPU grid took, wall ms]
    const dt = dev.createTexture({ size: dims, dimension: '3d', format: 'r16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }), h = new Float16Array(D.length), sl = nx * ny;
    let vb, kept = 0; // dt / vb are freed by the finally below on every exit but the commit: an evicted job, a preempted one (g.return() at any yield after the grid phase) or an error
    try {
    for (let z = 0, zs = pd ? pd.slab : 24; z < nz; z += zs) { const e = mmin(nz, z + zs) * sl, v = h.subarray(z * sl, e); v.set(D.subarray(z * sl, e)); dev.queue.writeTexture({ texture: dt, origin: [0, 0, z] }, v, { bytesPerRow: nx * 2, rowsPerImage: ny }, [nx, ny, (e / sl) - z]); yield; }
    mark('f16');
    const mesh = yield* surfaceNetsG(D, dims, origin, vox, 8, pd ? [[core[0][0] - pd.x0, core[0][1], core[0][2]], core[1]] : core); mark('mesh'); // the hall's MESH starts one column before its core (ownership, growth and shadows keep the core): its passage overlaps the END tunnel's last cell, no crack at the joint
    vb = yield* projG(dev, fp, prims, n, mesh.vbuf, mesh.vcount, nf); mark('project');
    const dens = gridDens(D, dims, origin, vox), op = yield* bakeOpenG(dens, origin, dims.map((d) => d * vox), OS, pd ? pd.top(origin, ny, vox) : TOP, pd ? pd.step : 2); mark('open'); // the hall's rock top is its grid top (the vault is inside the grid); one z cell per step there (116 x 48 cells of cone samples)
    const info = pd ? { ...partInfo(maze, id), hash: roomInfo(maze, pd.pal(maze)).hash } : roomInfo(maze, id), { PG, DG } = draw.geo, // the hall's palette seed is the END court's (one stone across the seam)
 ex = (x, y, z) => evalDensityCPU(prims, n, x, y, z, false, nf), hg = pd && (pd.grow ? yield* pd.grow(nf, gridDensN(D, dims, origin, vox), yield* bakeOpenG(gridDensN(D, dims, origin, vox), origin, dims.map((d) => d * vox), OS, pd.top(origin, ny, vox), pd.step), sec, DG, PG.v, q.flora) : NOGROW), fl = pd ? hg.fl : yield* growG(info, kinds[id], dens, q.flora, PG.v), dec = pd ? hg.dec : yield* rubbleG(info, dens, DG, q.flora, ex); mark('grow'); // plants + rubble: CPU only, sliced (nothing to free if the room is evicted now); the great hall's are v1's, fixed seed (flora.js growHall)
    for (const c of fl.fg) { bakeGlow(op, dens, origin, dims.map((d) => d * vox), OS, [c], pd ? pd.glow : undefined, pd ? 1 : lowK(c[1])); yield; } mark('glow');
    const grid = yield* collideG(sec, D); mark('collide');
    if (pd && !pd.sigil) yield; else { placeSigil(info, dens); placeGuide(info, dens); yield; } mark('sigil'); // the hall has no sigil // the sigil's wall search (render.js `add` finds it placed): its own step, the commit does no search
    if (!SS.live.includes(id)) { DEV && window.__dtry(() => dbg.cx.push([id, fr, fr - f0, 'evicted', 'none', 'commit', mround(performance.now() - t0), 0, -1])); have.delete(id); return; } // evicted while it was building
    collideAdd(sec, grid, 1); draw.add(id, { sec, prims, n, mesh, vb, dt, op, dens, dec, fl, info, part: pi, main: maze.path.includes(id) }); kept = 1; rooms.set(id, DEV ? { grid, cpu: { collision: grid.byteLength, meshVertices: mesh.vbuf.byteLength, meshIndices: mesh.idx.byteLength, instances: dec.inst.byteLength + fl.inst.byteLength } } : { grid }); have.add(id); refresh(); mark('commit'); hall && (window.__hall = true); // harness: the great hall is built and drawable
    if (DEV) dbg.rooms.push({ id, arch: o.arch, v: mesh.vcount, t: mesh.idx.length / 3, stages: tm, frames: fr - f0 });
    if (DEV) window.__dtry(() => { const e = dbg.rooms[dbg.rooms.length - 1]; e.cpu = !!ctl.cpu; e.ms = mround(performance.now() - t0); }); // how this build ran (CPU-path grid or GPU) and its wall ms, for the walk report's per-room line
    } finally { kept || (vb && vb.destroy(), dt.destroy()); }
  }
  // Input + camera. cam = what render draws. ?pose= / ?cam= (debug, used by tools/shots.mjs) place a fixed camera and skip walking; DEV adds fly + digit pose keys.
  const qc = qs.get('cam'), dbgc = qs.has('pose') || qc, cam = { p: [0, 0, 0], yaw: 0, pitch: 0 };
  let fly = dbgc, keys = {}, ba = 0, dip = 0, F = { b: getFlag('b', 1), f: getFlag('f', 0), m: getFlag('m', 1) }; // F: view bob / fps / music flags
  const L = [0, 0, 0, 0, 0, 0]; // look: [target, low-pass 1, low-pass 2] for yaw, then for pitch
  const look = (y, p) => L.fill(y, 0, 3).fill(p, 3);
  const place = (o) => { cam.p = [...o.position]; cam.fov = o.fov; cam.yaw = o.yaw; cam.pitch = o.pitch; look(o.yaw, o.pitch); };
  if (dbgc) {
    place(V[qs.get('pose')] || V.spawn); // ?pose=spawn|lit|door|door1|door2|end (unknown names: the spawn view)
    if (qc) { const a = qc.split(',').map(Number); place({ position: a.slice(0, 3), yaw: a[3], pitch: a[4], fov: a[5] || 0.7 }); } // ?cam=x,y,z,yaw,pitch[,fov]
  } else { place(V.spawn); look(SPW[3], V.spawn.pitch); } // start screen: the spawn view, fov applied (CSS fades the canvas in); the first walking frame takes the camera over
  // The single user-gesture entry (enter / resume). A refused lock (Chrome blocks it ~1 s after Esc) rejects: swallow it, the state does not change (a click on Resume keeps the menu; Esc in the menu falls to the click prompt, ui.js menuKey) and the next click works.
  // The music context is made here, silent (prime never throws: audio that fails leaves the visitor in silence, never out of the game).
  const lock = () => (prime(seed), Promise.resolve(canvas.requestPointerLock()).catch(() => 0));
  canvas.onclick = lock;
  // Menu rows (touch / gamepad / mute later: one more entry each). A tier change stores it and reloads once (every knob applies at load).
  // view bob / fps are two-segment controls (Off | On): the action stores the flag; nothing changes width.
  const o = $('o'), fe = $('f'), fs = [0, 0], tog = (n, l) => [l, ['Off', 'On'], F[n], (v) => (setFlag(n, (F[n] = v)), (fe.hidden = !F.f), (fs[0] = 0), (fs[1] = performance.now()))];
  fe.hidden = !F.f;
  const ui = initUI(o, lock, [
    tog('b', 'View bob'),
    tog('f', 'FPS'),
    tog('m', 'Music'), // after FPS (its key reads .q[1]); a change applies when play resumes, the menu is silent
    ['Quality', TIERS, TIERS.indexOf(tier), (i) => (setTier(TIERS[i]), (location.href = seedUrl(location, seed)))], // last: the note under the list belongs to it
  ], ['WASD:Move', 'Mouse:Look', 'Shift:Sprint', 'Space:Jump', 'F:FPS', 'Esc:Pause'], seed), fb = o.querySelectorAll('.q')[1].children; // F clicks the other fps segment
  let st = +!!dbgc;
  const go = (e) => {
    const n = dbgc ? 1 : next(st, e);
    if (e > 'u') keys = {}; // 'unlock'
    if (n != st) { st = n; ui(n); resize(); if (n == 1) cam.fov = 0; /* the title fov ends with the start screen (never reached with a debug camera) */  if ((paused = +(n != 1))) document.exitPointerLock(); mOn(F.m && !paused); }
  };
  window.__tp = (a) => { place({ position: a.slice(0, 3), yaw: a[3], pitch: a[4], fov: a[5] || 0.7 }); fly = 1; ready = 0; window.__ready = false; }; // harness: teleport the camera (streaming follows it); __ready comes back when its room + ring 1 are drawable
  window.__gs = (a) => { gSeek(...a); for (let n = a[4] ? mround((a[4] - a[0]) * 60) : 0; n-- > 0;) gStep(1 / 60, a[5], a[6], a[7]); canvas.style.opacity = ST[1] > 4 ? mmax(0, mmin(1, (9 - ST[56]) / 3)) : ''; return [ST[1], ST[56]]; }; // harness: a = [t, x, y, z]: the giant's simulation at t seconds with the walker's feet at world x, y, z (--giant); 8 numbers [t1, x1, y1, z1, t2, x2, y2, z2]: then on to t2 in 1/60 s steps with the walker at x2, y2, z2 (the ending needs the walker near); the loop never runs while flying, so the clock stands and no navigation fires; the fade is written here; -> [mode, ending clock]; the camera pose is __tp's
  window.__go = go; // harness: __go('lock'), __go('unlock') shows the pause menu without a real pointer lock
  addEventListener('keydown', (e) => {
    keys[e.code] = 1;
    if (!paused && /^(Sp|Ar)/.test(e.code)) e.preventDefault(); // while a menu is open Space / Enter must still press its buttons
    menuKey(o, st, e, lock, go);
    if (e.code == 'KeyF' && !e.repeat) fb[1 - F.f].click();
    if (DEV) { const v = Object.values(V)[e.key - 1]; if (v) place(v), (fly = 1); } // digits: the maze's named views
  });
  addEventListener('keyup', (e) => (keys[e.code] = 0));
  addEventListener('blur', () => go('unlock'));
  addEventListener('pageshow', (e) => e.persisted && location.reload());
  document.addEventListener('pointerlockerror', () => go('idle')); // a refused lock (browsers whose requestPointerLock returns no promise): the paused menu falls to the click prompt
  document.addEventListener('pointerlockchange', () => go(document.pointerLockElement ? 'lock' : 'unlock'));
  addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== canvas) return;
    L[0] += e.movementX * 0.0025;
    L[3] = mmax(-1.5, mmin(1.5, L[3] - e.movementY * 0.0025));
  });
  // DEV only (tools/shots.mjs --walk): __walk(n) sprints the real walker (player.step on the streamed collision) through door and room-centre waypoints of the first n rooms of the main path; resolves with frame-gap, streaming and stall statistics.
  let walk = 0;
  // DEV: memory estimate of the live set now: GPU = every live buffer / texture (measure.js trackDevice), CPU = the typed arrays kept per live room (collision grid, mesh, instance buffers); the density grid and the f16 upload copy are build-job locals (freed).
  if (DEV) window.__mem = () => { const m = window.__trk.snapshot(), cpu = {}; for (const r of rooms.values()) for (const k in r.cpu) cpu[k] = (cpu[k] || 0) + r.cpu[k]; const cb = Object.values(cpu).reduce((a, b) => a + b, 0); return { rooms: rooms.size, gpuBytes: m.total, cpuBytes: cb, totalBytes: m.total + cb, gpu: m.by, cpu, unknown: m.unknown }; };
  // DEV: the A1 stall report (window.__walk result .diag, printed by tools/shots.mjs as `WALKDIAG`): the walker's target, the build slot (job, stage, age, GPU wait), the queue in order (kind, role, live index, distance), the live set with flags, shells, counters, the last 300 frames and a sample every 30 frames. Read-only.
  // DEV: the probe never breaks the frame loop or the walk: a throw inside a probe call is counted (dbg.ne) and its first message kept (dbg.e1); both are printed in diag.probeErrors / diag.probeError.
  if (DEV) window.__dtry = (f) => { try { f(); } catch (e) { dbg.ne = (dbg.ne | 0) + 1; dbg.e1 || (dbg.e1 = String(e && e.stack || e).slice(0, 800)); } };
  if (DEV) window.__dg = ((W, why, now) => { try {
    const r = dbg.r || { queue: [], live: [], cur: -1 }, J = dbg.jb, cu = r.cur, r1 = cu >= 0 ? nbrs(maze, cu) : [], q = r.queue, L = SS.live, R = (id) => { if (id < 0) return 0; const c = roomInfo(maze, id).cell; return Math.round(Math.hypot((c[0] + c[2]) / 2 - P[0], (c[1] + c[3]) / 2 - P[2]) * 10) / 10; }, /* the descriptor's cell box exists for the hall too (maze.rooms[hall id] does not) */ role = (id) => id == cu ? 'cur' : r1.includes(id) ? 'ring1' : 'ring2+/old', ev = (id) => !(id == cu || r1.includes(id)), t = W.tg, wl = dbg.wl.slice(W.wl0), wm = wl.map((x) => x[3]), sw = shellsOf(maze, L, 6, P[0], P[2]);
    const fl = (id) => ({ id, role: role(id), liveIdx: L.indexOf(id), built: rooms.has(id), have: have.has(id), building: !!jb && jb.id == id, inQueue: q.indexOf(id), evictable: ev(id), shell: sh.has(id), dist: R(id) });
    const ex = {}, r2 = (v) => mround(v * 100) / 100; // walk-report extras (formatted by tools/args.mjs diagLines); each in its own probe call: a failure counts in probeErrors and leaves that field out
    window.__dtry(() => (ex.stands = Object.entries(W.sd).map(([id, v]) => ({ room: +id, pathIdx: maze.path.indexOf(+id), frames: v[0], ms: r2(v[1]) }))));
    window.__dtry(() => (ex.cpuBuild = { cpuFrameAll: rnd(stats(W.cpu)), cpuFrameCpuBuild: rnd(stats(W.cpuC)), pumpAll: rnd(stats(W.pms)), pumpCpuBuild: rnd(stats(W.pmC)) }));
    window.__dtry(() => (ex.walked = maze.path.slice(0, W.way.length / 2 + 1).map((id, k) => { const bs = dbg.rooms.filter((e) => e.id == id), e = bs[bs.length - 1], dr = W.dr[id]; return { k, id, how: e ? (e.cpu ? 'cpu' : 'gpu') : 'unbuilt', ms: e ? e.ms : null, frames: e ? e.frames : null, builds: bs.length, atDoor: dr ? dr[2] : null, doorFrame: dr ? dr[0] : null, preWalk: e ? +(dbg.rooms.indexOf(e) < W.rooms) : null }; })));
    window.__dtry(() => (ex.builtNote = { commitsSinceWalkStart: dbg.rooms.length - W.rooms, commitsBeforeWalk: W.rooms, shellBuilds: dbg.sn - W.sn }));
    return { ...ex, why, cols: ['frame', 'tMs', 'walkerRoom', 'targetRoom', 'targetBuilt', 'jobRoom', 'stage', 'slotAtPump', 'pumpWhy', 'budgetMs', 'pumpMs', 'queueLen', 'queueHead', 'distToWp', 'stall', 'live', 'built', 'shellsDrawn', 'shellSectionMs'],
      frame: fr, ms: mround(now - W.t), pos: [P[0], P[1], P[2]].map((v) => mround(v * 100) / 100), walkerRoom: W.id, curRoom: cu, wp: W.i, wpOf: W.way.length, wpPos: (W.way[W.i] || []).map((v) => mround(v * 100) / 100), distToWp: mround(W.dd * 100) / 100,
      target: { ...fl(t), isJob: !!jb && jb.id == t, onMainPath: maze.path.includes(t), pathIdx: maze.path.indexOf(t), queueHeadIs: q[0] == t },
      job: jb ? { id: jb.id, done: jb.j.done, wait: jb.j.wait, err: jb.j.err ? String(jb.j.err) : 0, startFrame: J && J.f0, ageFrames: J && fr - J.f0, ageMs: J && mround(performance.now() - J.t0), startedWhileWalkerIn: J && J.cur, startQueue: J && J.q, startLiveIdx: J && J.li, stage: dbg.stage, startsOfThisRoom: dbg.js[jb.id], ...fl(jb.id), waitOpen: dbg.we ? { room: dbg.we[0], stage: dbg.we[1], frames: fr - dbg.we[2], ms: mround(performance.now() - dbg.we[3]) } : 0 } : null,
      queue: q.map((id, k) => ({ k, kind: 'room', ...fl(id) })), shellsWantedNotDrawn: sw.filter((id) => !sh.has(id)).map((id) => ({ kind: 'shell', id, dist: R(id) })), shellsDrawn: [...sh].map(([id, f]) => [id, f]), shellNext: dbg.sb,
      live: L.map((id, k) => ({ k, ...fl(id) })), evictedSinceWalkStart: dbg.ev - W.ev,
      counts: { roomBuilds: dbg.rooms.length - W.rooms, shellBuilds: dbg.sn - W.sn, cancelled: dbg.cx.slice(W.cx0), cpuPathRooms: dbg.cp.length, cpuPath: dbg.cp, jobStarts: Object.fromEntries(Object.entries(dbg.js).filter(([k, v]) => v != (W.js0[k] | 0)).map(([k, v]) => [k, v - (W.js0[k] | 0)])), pumpFramesByWhy: W.rc, pumpFrames: W.pms.length, pumpMsSum: mround(W.pms.reduce((a, b) => a + b, 0) * 100) / 100, pumpFramesUnder005ms: W.pms.filter((x) => x < 0.05).length, shellSectionMsMax: mround(Math.max(0, ...W.tr.map((x) => x[18])) * 100) / 100 },
      waits: { n: wl.length, sumMs: mround(wm.reduce((a, b) => a + b, 0)), maxMs: Math.max(0, ...wm), episodes: wl.slice(-40) }, tail: W.tr, samples: W.smp, probeErrors: dbg.ne | 0, probeError: dbg.e1 || 0 };
  } catch (e) { return { why, err: String(e), stack: String(e && e.stack).slice(0, 1500), frame: fr, walkerRoom: W && W.id, wp: W && W.i, wpOf: W && W.way && W.way.length, waits: dbg.wl.slice(-40), tail: (W && W.tr) || [], samples: (W && W.smp) || [], probeErrors: dbg.ne | 0, probeError: dbg.e1 || 0 }; } });
  if (DEV) window.__walk = (n = 8) => new Promise((ok) => {
    const way = [], pa = maze.path.slice(0, n), I = (id) => roomInfo(maze, id), mid = (id) => [(I(id).cell[0] + I(id).cell[2]) / 2, I(id).fy, (I(id).cell[1] + I(id).cell[3]) / 2];
    for (let k = 0; k < pa.length - 1; k++) way.push(I(pa[k]).doors.find((d) => d.to == pa[k + 1]).p, mid(pa[k + 1]));
    fly = 0; paused = 0; walk = { way, i: 0, ok, gaps: [], t: performance.now(), f: fr, ev: dbg.ev, rooms: dbg.rooms.length, pm: dbg.pumpMax, best: 1e9, stall: 0, slow: 0, pv: 0, run: 0, pvMax: 0, bd: [0, 0, 0, 0], seen: [], gpu: [], pms: [], pw: [], cpu: [], peak: { totalBytes: 0 }, tr: [], smp: [], rc: {}, sn: dbg.sn, cx0: dbg.cx.length, wl0: dbg.wl.length, js0: { ...dbg.js }, sd: {}, dr: {}, cpuC: [], pmC: [], wc: [] }; // wc: the 5 worst cpuFrame frames; sd: room -> [stand frames, stand ms] at its plug; dr: room -> [frame, ms, built?] when the walker reached its door; cpuC / pmC: cpuFrame / pump ms of frames while a CPU-path job held the slot
    window.__trk.resetPeak();
    dbg.pumpMax = 0;
  });
  // DEV only (tools/shots.mjs --bench): n back-to-back frames after warm-up, each awaited on the GPU queue (no rAF). mode 0 = governor off (native size x tier scale, no cap); mode 1 = cap + the shipped `gov` on a virtual 16.7 ms clock, fed GPU ms (g.ts) or wall ms, resized on every change, run until 4.5 s without a change (max 1500 frames), then measured at the settled scale.
  // Returns {mean, p50, p95, worst, gpu (mean timestamp ms or null), ts, n (governor scale steps / 20), w, h, wall mean}; the live governor is paused (busy) while it runs.
  if (DEV) window.__bench = async (n = 120, warm = 10, mode) => {
    busy = 1; if (mode != null) window.__off = !mode, gv = GOV0, resize(); // no mode: keep the current sizing (the probe)
    const one = async () => { const t = performance.now(); draw(cam); await g.device.queue.onSubmittedWorkDone(); const x = g.ts ? draw.t : 0; draw.t = 0; return [performance.now() - t, x]; };
    for (let i = 0, tv = 0, ch = 0; mode && i < 1500 && tv - ch < 4500; i++) { const [w, x] = await one(), on = gv.n; gv = gov(gv, g.ts ? mmin(x, 99) || null : w, tv += 16.7); if (gv.n != on) resize(), ch = tv; }
    for (let i = 0; i < warm; i++) await one();
    const a = [], gs = [];
    for (let i = 0; i < n; i++) { const [w, x] = await one(); a.push(w); x && gs.push(x); }
    busy = 0;
    const s = [...a].sort((x, y) => x - y), av = (l) => l.length ? l.reduce((x, y) => x + y, 0) / l.length : null;
    return { mean: av(a), p50: s[n >> 1], p95: s[mmin(n - 1, mround(n * 0.95))], worst: s[n - 1], gpu: av(gs), gpuN: gs.length, ts: !!g.ts, n: gv.n, w: canvas.width, h: canvas.height };
  };
  const iv = []; let gv = GOV0, pd = 0, ivs = 0, ready = 0, busy = 0, nv = 0, paused = +!dbgc, gl = 0, TR = new Float64Array(3); // paused: a menu is open (true = simulation frozen, rendering continues)
  const resize = () => {
    if (DEV && window.__off) return [canvas.width, canvas.height] = [canvas.clientWidth, canvas.clientHeight].map((v) => mmax(1, mround(v * (st == 1 ? devicePixelRatio || 1 : 1) * q.scale))); // bench: pre-governor sizing
    const p = st == 1; // a menu is open: ratio 1 keeps the title scene at 60 fps on Retina
    [canvas.width, canvas.height] = fit(canvas.clientWidth, canvas.clientHeight, p ? devicePixelRatio || 1 : 1, q.scale, p ? gv.n / 20 : 1); // tier pixel budget, then the governor scale (play only)
  };
  addEventListener('resize', resize);
  resize();
  let last = performance.now(), last0 = last;
  const kd = (a, b) => +(keys[a] || keys[b] || 0);
  const frame = (now) => {
    if (DEV) dbg.c0 = performance.now(); // DEV: main-thread work of this frame callback (cpuFrame)
    const dt = mmin((now - last) / 1000, 0.05); last = now;
    if (DEV && walk) {
      const w = walk.way[walk.i], dx = w[0] - P[0], dz = w[2] - P[2], d = Math.hypot(dx, dz), W = walk, id = roomAt(maze, P[0], P[2], P[1]);
      W.pn && W.gaps.push(now - W.pn); W.pn = now; W.tg = roomAt(maze, w[0], w[2], w[1]); W.dd = d; W.id = id; // A1: target room, distance to the waypoint, walker room (for the trace)
      { const m = window.__mem(); if (m.totalBytes > W.peak.totalBytes) W.peak = m; }
      if (id != W.seen.at(-1)) W.seen.push(id);
      { const ds = plugDists(maze, (k) => roomInfo(maze, k), rooms, cam.p, cam.yaw), v = ds.length > 0, mn = mmin(...ds); W.pv += v; W.run = v ? W.run + 1 : 0; W.pvMax = mmax(W.pvMax, W.run); if (v) W.bd[mn < 12 ? 0 : mn < 24 ? 1 : 2]++, W.bd[3] += mn < 16; } // plug visibility (measure.js plugDists): frames with an unbuilt door in view, longest run, and by nearest distance (< 12, 12-24, 24-40 m; < 16 m)
      if (d < 0.45) W.i++, (W.best = 1e9);
      else if (d < W.best - 0.01) W.best = d, (W.stall = 0);
      else W.stall++;
      if (P[10] < 0.5 && d > 1) W.slow++; // frames standing still away from the waypoint (blocked by a plug / not yet built)
      if (W.i & 1) window.__dtry(() => { const w2 = W.way[W.i], T = roomAt(maze, w2[0], w2[2], w2[1]), b = rooms.has(T); W.dr[T] || (W.dr[T] = [fr, mround(now), +b]); if (!b) { const s = W.sd[T] || (W.sd[T] = [0, 0]); s[0]++; s[1] += W.gaps.length ? W.gaps[W.gaps.length - 1] : 0; } }); // STAND (scripts/stream.test.mjs): the door waypoint of the walker's room is reached (W.i odd: the next waypoint is the middle of the room behind it) and that room is unbuilt: he pushes against its plug; the first such frame also records whether it was already built
      if (W.i >= W.way.length || W.stall > 240 || now - W.t > (qs.has('slow') ? 15e4 : 6e4)) { // done, stuck, or out of time
        const ga = W.gaps, r = (v) => mround(v * 100) / 100, fs = stats(ga), pm = stats(W.pms), mm = W.peak, gb = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, MB(v)]));
        keys.KeyW = keys.ShiftLeft = 0; walk = 0;
        W.ok({ diag: window.__dg(W, W.i >= W.way.length ? 'reached' : W.stall > 240 ? 'stuck' : 'timeout', now), reached: W.i >= W.way.length, waypoints: W.way.length, at: W.i, frames: fr - W.f, ms: mround(now - W.t), gapMean: r(ga.reduce((a, b) => a + b, 0) / ga.length), gapP95: r(fs.p95), gapMax: r(fs.max), over25: ga.filter((x) => x > 25).length, pumpMax: r(dbg.pumpMax), built: dbg.rooms.length - W.rooms, evicted: dbg.ev - W.ev, slowFrames: W.slow, plugs: { frames: fr - W.f, visible: W.pv, pct: r(100 * W.pv / (fr - W.f)), maxRun: W.pvMax, bands: W.bd.map((v) => r(100 * v / (fr - W.f))), pace: qs.has('slow') ? 'walk 3.2 m/s' : 'sprint', order: qs.has('old') ? 'base' : 'sightline' }, rooms: W.seen.join('>'), live: SS.live.length,
          boundaries: W.seen.length - 1, frame: rnd(fs), frameSource: 'frame / gapP95 / gapMax = rAF intervals, distorted by the hidden-window wake capture (not a frame-time measure); cpuFrame = main-thread work per frame callback incl. the pump; gpuMs = GPU timestamps' + (g.ts ? ' (the governor is fed them)' : ' (no timestamp-query: the governor is fed rAF intervals)'),
          cpuFrame: stats(W.cpu), worstCpuFrames: W.wc || [], worstPump: W.pw.sort((a, b) => b.ms - a.ms).slice(0, 5).map((x) => ({ ms: r(x.ms), stage: x.stage, room: x.room })), gpuMs: g.ts && W.gpu.length ? rnd(stats(W.gpu)) : null,
          governor: { n: gv.n, of: 20, scale: gv.n / 20, off: !!window.__off, canvas: [canvas.width, canvas.height], css: [canvas.clientWidth, canvas.clientHeight], dpr: devicePixelRatio, effectiveScale: r(canvas.width / (canvas.clientWidth * devicePixelRatio)) },
          pump: rnd({ n: pm.n, p50: pm.p50, p95: pm.p95, max: pm.max }),
          memory: { estimateMB: MB(mm.totalBytes), gpuMB: MB(mm.gpuBytes), cpuMB: MB(mm.cpuBytes), liveRooms: mm.rooms, gpuByKindMB: gb(mm.gpu), cpuByKindMB: gb(mm.cpu), transientGpuPeakMB: MB(window.__trk.peak()), unknownTextureFormats: mm.unknown, jsHeapMB: performance.memory ? { used: MB(performance.memory.usedJSHeapSize), total: MB(performance.memory.totalJSHeapSize), limit: MB(performance.memory.jsHeapSizeLimit) } : null } });
      } else { L.fill(Math.atan2(dz, dx), 0, 3); keys.KeyW = 1; keys.ShiftLeft = !qs.has('slow'); }
    }
    if (!paused) {
      for (let i = 0; i < 6; i += 3) L[i + 1] = lp(L[i + 1], L[i], dt, 0.02), L[i + 2] = lp(L[i + 2], L[i + 1], dt, 0.02);
      cam.yaw = L[2]; cam.pitch = L[5];
      const en = ST[1] > 4, fw = en ? 0 : kd('KeyW', 'ArrowUp') - kd('KeyS', 'ArrowDown'), rt = en ? 0 : kd('KeyD', 'ArrowRight') - kd('KeyA', 'ArrowLeft'), cy = mcos(cam.yaw), sy = msin(cam.yaw);
      if (fly) {
        if (DEV) { const s = dt * (keys.ShiftLeft ? 12 : 4); cam.p[0] += (cy * fw - sy * rt) * s; cam.p[1] += (kd('KeyE') - kd('KeyQ')) * s; cam.p[2] += (sy * fw + cy * rt) * s; }
      } else {
        sr0 && step(fw, rt, cam.yaw, !en && keys.Space, !en && (keys.ShiftLeft || keys.ShiftRight), dt); // the walker waits (menu / title) until its room and ring 1 are drawable
        gl = gFrame(dt, P, settle, sr0 && rooms.has(aid) && P[0] - gD[0] > 60, rc); // the giant (giantw.frame = v1 main.js 154-161): only while the arena is drawn and the walker is past hall-local x 60 (nothing runs in the maze or the hall); it pushes the walker out of it, a respawn resets it; a paused page never reaches this branch
        const E = ST[1] > 4 ? ST[56] : -1; // the wordless ending (giant mode 5, clock E in s): the screen fades to black over E 6..9 (the page background is black), then a new maze loads; a respawn leaves the mode and clears the fade
        if (E > 9.5 && !nv) nv = location.href = seedUrl(location, crypto.getRandomValues(new Uint32Array(1))[0]);
        if (E >= 0 || canvas.style.opacity) canvas.style.opacity = E < 0 ? '' : mmax(0, mmin(1, (9 - E) / 3));
        mFade(+(canvas.style.opacity || 1)); // the music follows the screen: silent at E = 9; a respawn clears the style and the level returns
        ba = lp(ba, bobT(), dt, P[6] ? 0.12 : 0.04);
        dip = mmax(lp(dip, 0, dt, 0.15), mmin(0.06, P[8] * 0.006)); // landing dip stays when bob is off
        const [v, l] = bob(P[12], P[10], ba, P[6], F.b);
        cam.p[0] = P[0] - sy * l; cam.p[1] = P[11] + v - dip; cam.p[2] = P[2] + cy * l;
      }
    }
    fr++;
    {
      const fx = fly ? cam.p : P, r = update(SS, maze, fx[0], fx[2], have, undefined, DEV && qs.has('old') ? undefined : cam.yaw, fx[1]), pm = DEV && performance.now();
      const pc = cur, ws = windowFor(maze, fx, wsel); cur = r.cur; pc != cur || ws != wsel ? (wsel = ws, win()) : 0; // the window follows the walker's room (the hall's own while he is in the hall) and the set piece's his side of the ramp (windowFor: the map re-renders on a switch)
      for (const id of r.evict) drop(id), DEV && dbg.ev++;
      if (jb && jb.j.done) { if (jb.j.err) { have.delete(jb.id); console.error(jb.j.err); $('m').textContent = 'Error: ' + jb.j.err.message; $('m').style.display = 'flex'; } jb = 0; }
      { const o = jb, w0 = o && o.w, s = slot(SP, jb, r, now), jm = (id) => ({ id, f0: fr, t0: performance.now(), q: [...r.queue], li: SS.live.indexOf(id), cur: r.cur }); if (o && o != s.jb) { const jb = o; DEV && window.__dtry(() => (dbg.cz = 0, dbg.cz = [jb.c.cpu ? 'cpu' : jb.j.wait ? (jb.c.rd ? 'gpu-readback' : 'gpu-fence') : 'other', dbg.stage[1], mround(performance.now() - dbg.jb.t0), w0 != null ? mround(now - w0) : 0, r.queue[0]])); DEV && window.__dtry(() => dbg.cx.push([jb.id, fr, fr - dbg.jb.f0, 'preempt', ...dbg.cz])); } DEV && s.jb && s.jb != o && window.__dtry(() => (dbg.jb = s.jb.m || jm(s.jb.id))); /* a parked job resumes: its job meta (dbg.jb) is the resumed room's own (kept on the job: its ORIGINAL start frame and time), not the preempting one's */ jb = s.jb; s.kill.forEach((k) => (k.j.g.return(), have.delete(k.id))); SP.pk && have.delete(SP.pk.id); jb && have.add(jb.id); } // dbg.cz = cause, stage, ms the job held the slot, ms in the wait, the room it yielded to: read BEFORE g.return() (the generator's finally clears ctl.rd) // stuck in a GPU wait while a more urgent room waits: drop it (the generator's finally releases its GPU buffers); it queues again
      if (jb && rescue(jb, now, r)) jb.c.f = fr, jb.c.t = performance.now(); // a needed room whose density readback has not returned after PARK ms: the grid is computed on the CPU, inside the pump budget
      if (!jb && r.queue.length) { const id = r.queue[0], c = {}; have.add(id); jb = { id, c, j: job(build(id, [], c)) }; DEV && window.__dtry(() => (dbg.jb = jb.m = { id, f0: fr, t0: performance.now(), q: [...r.queue], li: SS.live.indexOf(id), cur: r.cur }, dbg.js[id] = (dbg.js[id] | 0) + 1)); }
      DEV && window.__dtry(() => (dbg.pre = jb ? jb.j.done ? 'done' : jb.j.wait ? 'wait' : 'run' : 'nojob', dbg.r = r, dbg.we && !(jb && jb.j.wait) && (dbg.wl.push([dbg.we[0], dbg.we[1], fr - dbg.we[2], mround(performance.now() - dbg.we[3])]), (dbg.we = 0)))); // pre = the build slot at the start of the pump: nojob / run / wait (on a GPU promise) / done
      if (DEV) dbg.s0 = jb && dbg.stage; // stage running at the start of the pump (a new job's stage is the previous room's last)
      if (jb) pump(jb.j, (DEV && window.__bud) || Math.max(+qs.get('b'), 0) || (sr0 ? 3.5 : 14)); // ~3.5 ms of streaming work per frame; the title screen (nobody walking yet) gets 14
      if (DEV) window.__dtry(() => { const d = performance.now() - pm; dbg.d = d; dbg.cpf = !!(jb && jb.c.cpu); if (walk && dbg.cpf) walk.pmC.push(d); dbg.why = dbg.pre != 'run' ? dbg.pre : jb.j.done ? 'finished' : jb.j.wait ? 'to-wait' : 'budget'; if (jb && jb.j.wait && !dbg.we) dbg.we = [jb.id, dbg.stage[1], fr, performance.now()]; dbg.pump += d; dbg.pumpN++; dbg.pumpMax = mmax(dbg.pumpMax, d); if (walk) walk.pms.push(d), walk.pw.push({ ms: d, stage: dbg.s0 ? dbg.s0[1] + (dbg.stage[1] != dbg.s0[1] ? '>' + dbg.stage[1] : '') : 'idle', room: jb ? jb.id : null}); });
      { DEV && (dbg.t5 = performance.now()); const s = shellTick(maze, sh, SS.live, rooms, fx[0], fx[2], now / 1e3, jb && !jb.j.done); s.free.forEach((id) => draw.sh.del(id)); if (s.build >= 0) draw.sh.add(s.build, shellOf(maze, s.build)), sh.set(s.build, -1); (s.free.length || s.build >= 0) && refresh(); for (const [id, f] of sh) f >= 0 && draw.sh.fade(id, mmin(1, (now / 1e3 - f) / FADE + 0.01)); DEV && (dbg.sb = s.build, dbg.shT = performance.now() - dbg.t5, s.build >= 0 && dbg.sn++); ok = !jb && s.build < 0 && SS.live.every((id) => rooms.has(id)) && ![...sh.values()].some((f) => f >= 0); } // settled = every live room built, every wanted shell drawn, no fade running (the harness's __ready waits for it); far-room shells: one build per frame, only while no room job runs; the full room takes over by a dither fade
      sr = [cur, ...nbrs(maze, cur)].every((id) => rooms.has(id));
      if (DEV && walk) window.__dtry(() => { const W = walk, q = r.queue, rec = [fr, mround(now), W.id, W.tg, +rooms.has(W.tg), jb ? jb.id : -1, (dbg.stage || 0)[1], dbg.pre, dbg.why, window.__bud || (sr0 ? 3.5 : 14), mround(dbg.d * 100) / 100, q.length, q.length ? q[0] : -1, mround(W.dd * 10) / 10, W.stall, SS.live.length, rooms.size, sh.size, mround(dbg.shT * 100) / 100]; W.tr.push(rec); W.tr.length > 300 && W.tr.shift(); fr % 30 || W.smp.push(rec); W.rc[dbg.why] = (W.rc[dbg.why] | 0) + 1; }); // A1 trace record (columns in diag.cols)
      if (sr && !sr0) { sr0 = 1; if (DEV) dbg.ttfw = [mround(performance.now()), mround(performance.now() - TP)]; } // first walkable: ms after navigation start, ms after the renderer was ready
    }
    if (F.f) { const x = fpsTick(fs, now, canvas.width / (canvas.clientWidth * devicePixelRatio)); if (x) fe.textContent = x; }
    gl && !paused && !fly ? tremor(TR, ST[GI.T], cam.p[0] - gD[0], cam.p[2] - gD[2]) : TR.fill(0); // GIANT> footfall tremor (v1 main.js 169-173): offsets the camera for this draw only, never the walker; zero when paused, flying, frozen or while the giant does not run (its clock would stand still)
    cam.p[1] += TR[0]; cam.pitch += TR[1]; cam.yaw += TR[2];
    const k = busy ? 0 : draw(cam);
    cam.p[1] -= TR[0]; cam.pitch -= TR[1]; cam.yaw -= TR[2]; // <GIANT
    const d = now - last0; iv.push(d); ivs += d; last0 = now;
    if (!DEV || !busy) { // governor: GPU ms when timestamp queries exist (null = no new readback), else the rAF stand-in; only fed in play
      let m; if (g.ts) m = mmin(draw.t, 99) || null, draw.t = 0; else [pd, m] = rafMs(pd, d);
      if (DEV && walk && m) walk.gpu.push(m); // the display period is learned on every frame, menus included
      const on = gv.n; gv = gov(gv, st == 1 ? m : 0, now); if (gv.n != on) resize();
    } if (iv.length > 60) ivs -= iv.shift();
    window.__ms = ivs / iv.length;
    if (++ready >= 4 && sr && ok) window.__ready = true; // the page is ready once the walker's room and ring 1 are drawable and streaming has settled (all live rooms built, shells drawn, no fade)
    if (DEV) { dbg.frames++; dbg.cells = k; if (!sr0) dbg.preN = fr, (dbg.preMax = mmax(dbg.preMax, d)); } // preN / preMax: frames and the longest rAF gap before the first walkable room (a throttled hidden page shows up here)
    if (DEV && walk) { const c = performance.now() - dbg.c0; walk.cpu.push(c); dbg.cpf && window.__dtry(() => walk.cpuC.push(c)); window.__dtry(() => { const w = walk.wc; w.push({ frame: fr, ms: mround(c * 100) / 100, room: jb ? jb.id : null, stage: (dbg.stage || 0)[1] ?? null, slot: { pre: dbg.pre, why: dbg.why, wait: jb ? jb.j.wait : null, cpu: !!(jb && jb.c.cpu) } }); w.sort((a, b) => b.ms - a.ms).length > 5 && w.pop(); }); } // worstCpuFrames: the 5 slowest frames with the room being built, its stage and the slot state // cpuC: the same, only for frames in which a CPU-path job held the slot (dbg.cpf, set at the pump)
    requestAnimationFrame(frame);
  };
  if (DEV) window.__rc = () => ({ ready, sr, ok, cur, live: [...SS.live], nb: nbrs(maze, cur), built: [...rooms.keys()], jb: jb ? jb.id : -1, sb: dbg.sb, fade: [...sh].filter(([, f]) => f >= 0).map(([id, f]) => [id, +mmin(1, (performance.now() / 1e3 - f) / FADE + 0.01).toFixed(2)]) }); // DEV read-only: the individual __ready conditions (probe)
  ui(st);
  requestAnimationFrame(frame);
}
main().catch((e) => { const m = $('m'); m.textContent = 'Error: ' + e.message; m.style.display = 'flex'; });
