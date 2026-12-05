import { initGPU } from './gpu.js';
import { getTier, setTier, getFlag, setFlag, TIERS, Q, VOX, S1_DIMS, S1_ORIGIN, OPEN_STEP } from './quality.js';
import { testHall } from './layout.js';
import { computeField, projectMesh, evalDensityCPU, projectCPU } from './field.js';
import { surfaceNets } from './mesh.js';
import { getPose, POSES, TITLE_POSE } from './poses.js';
import { makeDecor, gridDens } from './decor.js';
import { makeFlora } from './flora.js';
import { bakeOpen, bakeGlow } from './light.js';
import { makeRenderer } from './render.js';
import { collide } from './sdf.js';
import { next, menuKey, initUI, fpsTick } from './ui.js';
import { P, step, spawn, lp, bobT, bob } from './player.js';

/* global DEV */
const $ = (i) => document.getElementById(i);
async function main() {
  const canvas = $('c');
  const g = await initGPU(canvas);
  if (!g) return;
  const t0 = DEV && performance.now(); // gen timing is dev-only (not in the release bytes)
  const hall = testHall(1);
  const D = await computeField(g.device, hall.prims, hall.count, S1_DIMS, S1_ORIGIN, VOX);
  const mesh = surfaceNets(D, S1_DIMS, S1_ORIGIN, VOX);
  const vb = await projectMesh(g.device, hall.prims, hall.count, mesh.vbuf, mesh.vcount);
  const ms = DEV && Math.round(performance.now() - t0), tris = mesh.idx.length / 3;
  DEV && console.log(`gen ${ms} ms, ${mesh.vcount} v, ${tris} t`);
  const dbg = DEV && (window.__dbg = { device: g.device, tier: getTier(), frames: 0, ms, tris, cells: 0 });
  if (DEV) {
    // GPU vs CPU density on a deterministic sample (every 89th cell).
    const [nx, ny] = S1_DIMS;
    let md = 0, n = 0;
    for (let c = 0; c < D.length; c += 89, n++) {
      const x = c % nx, y = ((c / nx) | 0) % ny, z = (c / (nx * ny)) | 0;
      md = Math.max(md, Math.abs(D[c] - evalDensityCPU(hall.prims, hall.count, S1_ORIGIN[0] + x * VOX, S1_ORIGIN[1] + y * VOX, S1_ORIGIN[2] + z * VOX)));
    }
    // GPU-projected vertices vs the CPU twin (every 5000th vertex).
    const rb = g.device.createBuffer({ size: mesh.vbuf.byteLength, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const ce = g.device.createCommandEncoder(); ce.copyBufferToBuffer(vb, 0, rb, 0, rb.size); g.device.queue.submit([ce.finish()]);
    await rb.mapAsync(GPUMapMode.READ);
    const pv = new Float32Array(rb.getMappedRange().slice(0)), r0 = new Float32Array(mesh.vbuf);
    let pd = 0, idm = 0, idn = 0;
    const pb8 = new Uint8Array(pv.buffer);
    for (let v = 0; v < mesh.vcount; v += 5000) {
      const c = projectCPU(hall.prims, hall.count, [r0[v * 4], r0[v * 4 + 1], r0[v * 4 + 2]]);
      pd = Math.max(pd, Math.hypot(...c.p.map((x, i) => x - pv[v * 4 + i])));
      idn++; if (c.id !== pb8[v * 16 + 15]) idm++; // ids can differ where two prims are equidistant
    }
    const ok = md <= 1e-3 && pd <= 5e-3 && idm <= idn * 0.05;
    Object.assign(dbg, { maxdiff: md, projdiff: pd, idmiss: idm, samples: n, pass: ok });
    const s = `gpu ok | gen ${ms} ms | maxdiff ${md.toExponential(2)} proj ${pd.toExponential(2)} id ${idm}/${idn} | ${ok ? 'PASS' : 'FAIL'} | tris ${tris}`;
    console.log(s);
    document.body.append(Object.assign(document.createElement('pre'), { id: 'dbg', textContent: s, style: 'position:fixed;top:0;left:4px;margin:0;color:#8fb0c8;font:12px monospace' }));
    document.title = s;
  }
  const dn = gridDens(D, S1_DIMS, S1_ORIGIN, VOX), dec = makeDecor(hall.prims, hall.count, dn), op = bakeOpen(dn, S1_ORIGIN, S1_DIMS.map((d) => d * VOX), OPEN_STEP);
  const tier = getTier(), q = Q[tier], fl = makeFlora(dn, op, dec.inst, 11, q.flora);
  bakeGlow(op, dn, S1_ORIGIN, S1_DIMS.map((d) => d * VOX), OPEN_STEP, fl.fg);
  const draw = await makeRenderer(g, canvas, mesh, vb, hall, { ...dec, op, fl }, D, q);
  // Collision: the walker gets its own copy of D (seams repaired, larger rubble blocks added as fitted boxes); the renderer's D is never written.
  collide(D, S1_DIMS, S1_ORIGIN, VOX, dec);
  // Input + camera. cam = what render draws. ?pose= / ?cam= (debug, used by tools/shots.mjs) place a fixed camera and skip walking; DEV adds fly + digit pose keys.
  const qs = new URLSearchParams(location.search), qc = qs.get('cam'), dbgc = qs.has('pose') || qc, cam = { p: [0, 0, 0], yaw: 0, pitch: 0 };
  let fly = dbgc, keys = {}, ba = 0, dip = 0, F = { b: getFlag('b', 1), f: getFlag('f', 0) }; // F: view bob / fps flags
  const L = [0, 0, 0, 0, 0, 0]; // look: [target, low-pass 1, low-pass 2] for yaw, then for pitch
  const look = (y, p) => L.fill(y, 0, 3).fill(p, 3);
  const place = (o) => { cam.p = [...o.position]; cam.fov = o.fov; cam.yaw = o.yaw; cam.pitch = o.pitch; look(o.yaw, o.pitch); };
  if (dbgc) {
    place(getPose(qs.get('pose')));
    if (qc) { const a = qc.split(',').map(Number); place({ position: a.slice(0, 3), yaw: a[3], pitch: a[4], fov: a[5] || 0.7 }); } // ?cam=x,y,z,yaw,pitch[,fov]
  } else { place(TITLE_POSE); look(spawn[3], 0); } // start screen: the title pose, fov applied (CSS fades the canvas in); the first walking frame takes the camera over
  // The single user-gesture entry (enter / resume). A refused lock (Chrome blocks it ~1 s after Esc) rejects: swallow it, the state does not change, the menu stays and the next click works.
  const lock = () => Promise.resolve(canvas.requestPointerLock()).catch(() => 0);
  canvas.onclick = lock;
  // Menu rows (touch / gamepad / mute later: one more entry each). A tier change stores it and reloads once (every knob applies at load).
  // view bob / fps are two-segment controls (Off | On): the action stores the flag; nothing changes width.
  const o = $('o'), fe = $('f'), fs = [0, 0], tog = (n, l) => [l, ['Off', 'On'], F[n], (v) => (setFlag(n, (F[n] = v)), (fe.hidden = !F.f), (fs[0] = 0), (fs[1] = performance.now()))];
  fe.hidden = !F.f;
  const ui = initUI(o, lock, [
    tog('b', 'View bob'),
    tog('f', 'FPS'),
    ['Quality', TIERS, TIERS.indexOf(tier), (i) => (setTier(TIERS[i]), location.reload())], // last: the note under the list belongs to it
  ], ['WASD:Move', 'Mouse:Look', 'Shift:Sprint', 'Space:Jump', 'F:FPS', 'Esc:Pause']), fb = o.querySelectorAll('.q')[1].children; // F clicks the other fps segment
  let st = +!!dbgc;
  const go = (e) => {
    const n = dbgc ? 1 : next(st, e);
    if (e > 'u') keys = {}; // 'unlock'
    if (n != st) { st = n; ui(n); resize(); if (n == 1) cam.fov = 0; /* the title fov ends with the start screen (never reached with a debug camera) */  if ((paused = +(n != 1))) document.exitPointerLock(); }
  };
  window.__go = go; // harness: __go('lock'), __go('unlock') shows the pause menu without a real pointer lock
  addEventListener('keydown', (e) => {
    keys[e.code] = 1;
    if (!paused && /^(Sp|Ar)/.test(e.code)) e.preventDefault(); // while a menu is open Space / Enter must still press its buttons
    menuKey(o, st, e, lock, go);
    if (e.code == 'KeyF' && !e.repeat) fb[1 - F.f].click();
    if (DEV) { const i = +e.key; if (i >= 1 && i <= POSES.length) place(getPose(i)), (fly = 1); }
  });
  addEventListener('keyup', (e) => (keys[e.code] = 0));
  addEventListener('blur', () => go('unlock'));
  document.addEventListener('pointerlockchange', () => go(document.pointerLockElement ? 'lock' : 'unlock'));
  addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== canvas) return;
    L[0] += e.movementX * 0.0025;
    L[3] = Math.max(-1.5, Math.min(1.5, L[3] - e.movementY * 0.0025));
  });
  // DEV only (tools/shots.mjs --bench): n back-to-back frames after a warm-up, each awaited on the GPU queue, so it does not depend on rAF; returns {mean, worst} ms.
  if (DEV) window.__bench = async (n = 60, warm = 10) => {
    busy = 1;
    const one = async () => { const t = performance.now(); draw(cam); await g.device.queue.onSubmittedWorkDone(); return performance.now() - t; };
    for (let i = 0; i < warm; i++) await one();
    let sum = 0, worst = 0;
    for (let i = 0; i < n; i++) { const d = await one(); sum += d; worst = Math.max(worst, d); }
    busy = 0;
    return { mean: sum / n, worst };
  };
  const iv = []; let ivs = 0, ready = 0, busy = 0, paused = +!dbgc; // paused: a menu is open (true = simulation frozen, rendering continues)
  const resize = () => {
    const r = (st == 1 ? devicePixelRatio || 1 : 1) * q.scale; // a menu is open: ratio 1 keeps the title scene at 60 fps on Retina
    canvas.width = Math.max(1, (canvas.clientWidth * r) | 0);
    canvas.height = Math.max(1, (canvas.clientHeight * r) | 0);
  };
  addEventListener('resize', resize);
  resize();
  let last = performance.now(), last0 = last;
  const kd = (a, b) => +(keys[a] || keys[b] || 0);
  const frame = (now) => {
    const dt = Math.min((now - last) / 1000, 0.05); last = now;
    if (!paused) {
      for (let i = 0; i < 6; i += 3) L[i + 1] = lp(L[i + 1], L[i], dt, 0.02), L[i + 2] = lp(L[i + 2], L[i + 1], dt, 0.02);
      cam.yaw = L[2]; cam.pitch = L[5];
      const fw = kd('KeyW', 'ArrowUp') - kd('KeyS', 'ArrowDown'), rt = kd('KeyD', 'ArrowRight') - kd('KeyA', 'ArrowLeft'), cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
      if (fly) {
        if (DEV) { const s = dt * (keys.ShiftLeft ? 12 : 4); cam.p[0] += (cy * fw - sy * rt) * s; cam.p[1] += (kd('KeyE') - kd('KeyQ')) * s; cam.p[2] += (sy * fw + cy * rt) * s; }
      } else {
        step(fw, rt, cam.yaw, keys.Space, keys.ShiftLeft || keys.ShiftRight, dt);
        ba = lp(ba, bobT(), dt, P[6] ? 0.12 : 0.04);
        dip = Math.max(lp(dip, 0, dt, 0.15), Math.min(0.06, P[8] * 0.006)); // landing dip stays when bob is off
        const [v, l] = bob(P[12], P[10], ba, P[6], F.b);
        cam.p[0] = P[0] - sy * l; cam.p[1] = P[11] + v - dip; cam.p[2] = P[2] + cy * l;
      }
    }
    if (F.f) { const x = fpsTick(fs, now); if (x) fe.textContent = x; }
    const k = busy ? 0 : draw(cam);
    iv.push(now - last0); ivs += now - last0; last0 = now; if (iv.length > 60) ivs -= iv.shift();
    window.__ms = ivs / iv.length;
    if (++ready >= 4) window.__ready = true;
    if (DEV) { dbg.frames++; dbg.cells = k; }
    requestAnimationFrame(frame);
  };
  ui(st);
  requestAnimationFrame(frame);
}
main().catch((e) => { const m = $('m'); m.textContent = 'Error: ' + e.message; m.style.display = 'flex'; });
