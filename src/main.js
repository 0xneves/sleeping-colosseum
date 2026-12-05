import { initGPU } from './gpu.js';
import { getTier, setTier, getFlag, setFlag, TIERS, Q, SECTORS, mabs, mhypot, mmax, mmin, mround, mcos, msin, F32 } from './quality.js';
import { world, sectorPrims } from './layout.js';
import { fieldPipes, computeField, projectMesh, evalDensityCPU, projectCPU } from './field.js';
import { surfaceNets } from './mesh.js';
import { getPose, POSES } from './poses.js';
import { makeDecor, gridDens } from './decor.js';
import { makeFlora } from './flora.js';
import { bakeOpen, bakeGlow } from './light.js';
import { makeRenderer } from './render.js';
import { collide } from './sdf.js';
import { next, initUI, fpsTick } from './ui.js';
import { P, step, spawn, lp, bobT, bob, EYE, settle } from './player.js';
import { step as gstep, seek as gseek, collide as gcol, ST, I as GI } from './giant.js'; // GIANT>
import { giantSpawn, tremor } from './giantgfx.js'; // <GIANT

/* global DEV */
const $ = (i) => document.getElementById(i);
async function main() {
  const canvas = $('c');
  const g = await initGPU(canvas);
  if (!g) return;
  // Load: one pass per sector of the table (local prims -> GPU density -> surface nets -> projection -> bakes -> decor / flora). Staging buffers die with each GPU call, so peak GPU memory is the largest sector.
  const G = world(1), fp = await fieldPipes(g.device), tier = getTier(), q = Q[tier], secs = [], dbg = DEV && (window.__dbg = { device: g.device, tier, frames: 0, ms: 0, v: 0, tris: 0, cc: 0, cells: 0 }), dv = DEV && { md: 0, pd: 0, idm: 0, idn: 0, n: 0 }, lt = []; // lt (dev): per sector [field + mesh + checks, decor, light bake, flora + glow] ms
  for (const [i, sec] of SECTORS.entries()) {
    const t0 = DEV && performance.now(), hall = sectorPrims(G, sec), { dims, origin, vox } = sec; // gen timing is dev-only (not in the release bytes)
    const D = await computeField(g.device, fp, hall.prims, hall.count, dims, origin, vox);
    const mesh = surfaceNets(D, dims, origin, vox, 8, sec.core);
    const vb = await projectMesh(g.device, fp, hall.prims, hall.count, mesh.vbuf, mesh.vcount);
    if (DEV) {
      dbg.ms += mround(performance.now() - t0); dbg.v += mesh.vcount; dbg.cc += mesh.cells.length; dbg.tris += mesh.idx.length / 3;
      console.log(`sector ${i}: gen ${dbg.ms} ms, ${mesh.vcount} v, ${mesh.idx.length / 3} t`);
      // GPU vs CPU density on a deterministic sample (every 89th cell).
      const [nx, ny] = dims;
      for (let c = 0; c < D.length; c += 89, dv.n++) {
        const x = c % nx, y = ((c / nx) | 0) % ny, z = (c / (nx * ny)) | 0;
        dv.md = mmax(dv.md, mabs(D[c] - evalDensityCPU(hall.prims, hall.count, origin[0] + x * vox, origin[1] + y * vox, origin[2] + z * vox)));
      }
      // GPU-projected vertices vs the CPU twin (every 5000th vertex).
      const rb = g.device.createBuffer({ size: mesh.vbuf.byteLength, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const ce = g.device.createCommandEncoder(); ce.copyBufferToBuffer(vb, 0, rb, 0, rb.size); g.device.queue.submit([ce.finish()]);
      await rb.mapAsync(GPUMapMode.READ);
      const pv = new F32(rb.getMappedRange().slice(0)), r0 = new F32(mesh.vbuf), pb8 = new Uint8Array(pv.buffer);
      for (let v = 0; v < mesh.vcount; v += 5000) {
        const c = projectCPU(hall.prims, hall.count, [r0[v * 4], r0[v * 4 + 1], r0[v * 4 + 2]]);
        dv.pd = mmax(dv.pd, mhypot(...c.p.map((x, i) => x - pv[v * 4 + i])));
        dv.idn++; if (c.id !== pb8[v * 16 + 15]) dv.idm++; // ids can differ where two prims are equidistant
      }
    }
    const t1 = DEV && performance.now(), dn = gridDens(D, dims, origin, vox), dec = makeDecor(hall.prims, hall.count, dn, 7 + i, sec), size = dims.map((d) => d * vox), t2 = DEV && performance.now();
    const op = bakeOpen(dn, origin, size, sec.os), t3 = DEV && performance.now(), fl = makeFlora(dn, op, dec.inst, 11 + i, q.flora, sec);
    bakeGlow(op, dn, origin, size, sec.os, fl.fg);
    DEV && lt.push([t1 - t0, t2 - t1, t3 - t2, performance.now() - t3].map(mround));
    DEV && console.log(`sector ${i}: load ${mround(performance.now() - t0)} ms (fields, mesh, decor, light bake, flora), ${dec.inst.length / 12} rubble, ${fl.inst.length / 12} plants`);
    secs.push({ sec, hall, mesh, vb, D, dec: { ...dec, op, fl } });
  }
  if (DEV) {
    const { md, pd, idm, idn, n } = dv, ok = md <= 1e-3 && pd <= 5e-3 && idm <= idn * 0.05;
    Object.assign(dbg, { maxdiff: md, projdiff: pd, idmiss: idm, samples: n, pass: ok });
    const s = `gpu ok | gen ${dbg.ms} ms | maxdiff ${md.toExponential(2)} proj ${pd.toExponential(2)} id ${idm}/${idn} | ${ok ? 'PASS' : 'FAIL'} | tris ${dbg.tris}`;
    console.log(s);
    document.body.append(Object.assign(document.createElement('pre'), { id: 'dbg', textContent: s, style: 'position:fixed;top:0;left:4px;margin:0;color:#8fb0c8;font:12px monospace' }));
    document.title = s;
  }
  const tr = DEV && performance.now(), draw = await makeRenderer(g, canvas, secs, q), tc = DEV && performance.now();
  // Collision: the walker gets its own copy of every D (seams repaired, larger rubble blocks added as fitted boxes); the renderer's D is never written.
  secs.forEach(({ sec, D, dec }, i) => collide(sec, D, dec, i)); // later grids also take over the samples they share with earlier ones
  if (DEV) $('dbg').textContent += `\nper sector [field+mesh+checks, decor, bake, flora] ms: ${lt.map((a) => a.join('/')).join('  ')} | renderer ${mround(tc - tr)} | collision ${mround(performance.now() - tc)} | ready at ${mround(performance.now())} ms after navigation`;
  // Input + camera. cam = what render draws. ?pose= / ?cam= (debug, used by tools/shots.mjs) place a fixed camera and skip walking; DEV adds fly + digit pose keys.
  const qs = new URLSearchParams(location.search), qc = qs.get('cam'), dbgc = qs.has('pose') || qc, cam = { p: [0, 0, 0], yaw: 0, pitch: 0 };
  // GIANT> ?giant=1 starts at the arena mouth facing the sleeper; DEV ?t=<s> freezes its clock (seek once, walker at the wake point, or &w=x,z); gok = 0: the last resolve failed, the giant stays frozen
  const gq = qs.has('giant'), gt = DEV ? qs.get('t') : null, GW = new Float64Array(3), GP = new Float64Array(3), GR = new Float64Array([108, 0, 25, 25 * 0.7777777777777778]), TR = new Float64Array(3);
  let gok = 1;
  if (gt != null) { const w = (qs.get('w') || '86.5,-6.3').split(',').map(Number); gseek(+gt, w[0], 5.8, w[1]); }
  // <GIANT
  let fly = dbgc, keys = {}, ba = 0, dip = 0, F = { b: getFlag('b', 1), f: getFlag('f', 0) }; // F: view bob / fps flags
  const L = [0, 0, 0, 0, 0, 0]; // look: [target, low-pass 1, low-pass 2] for yaw, then for pitch
  const look = (y, p) => L.fill(y, 0, 3).fill(p, 3);
  const place = (o) => { cam.p = [...o.position]; cam.fov = o.fov; look(o.yaw, o.pitch); };
  if (dbgc) {
    place(getPose(qs.get('pose')));
    if (qc) { const a = qc.split(',').map(Number); place({ position: a.slice(0, 3), yaw: a[3], pitch: a[4], fov: a[5] || 0.7 }); } // ?cam=x,y,z,yaw,pitch[,fov]
  } else look(spawn[3], 0);
  if (gq && !dbgc) { const s = giantSpawn(); P[0] = s[0]; P[1] = s[1]; P[2] = s[2]; P[11] = s[1] + EYE; look(s[3], 0); } // GIANT>
  GP[0] = P[0]; GP[1] = P[1]; GP[2] = P[2]; // <GIANT
  const clr = () => (keys = {});
  // The single user-gesture entry (enter / resume): AUDIO HOOK, unlock or create the AudioContext here. A refused lock (Chrome blocks it ~1 s after Esc) rejects: swallow it, the state does not change, the menu stays and the next click works.
  const lock = () => Promise.resolve(canvas.requestPointerLock()).catch(() => 0);
  canvas.onclick = lock;
  // Menu rows (touch / gamepad / mute later: one more entry each). A tier change stores it and reloads once (every knob applies at load).
  // view bob / fps toggles do not reload: the action stores the flag and returns the new label.
  const o = $('o'), fe = $('f'), fs = [0, 0], lab = ['off', 'on'], flip = (n) => () => (setFlag(n, (F[n] = +!F[n])), fe.hidden = !F.f, (fs[0] = 0), (fs[1] = performance.now()), lab[F[n]]);
  fe.hidden = !F.f;
  const ui = initUI(o, lock, [
    ['wasd move · mouse look · shift sprint · space jump · f fps · esc pause', []],
    ['quality', TIERS.map((t) => [t, () => (setTier(t), location.reload()), t == tier])],
    ['view bob', [[lab[F.b], flip('b'), F.b]]],
    ['fps', [[lab[F.f], flip('f'), F.f]]],
  ]), fb = o.lastChild.lastChild; // F clicks the fps button
  let st = +!!dbgc;
  const go = (e) => {
    const n = dbgc ? 1 : next(st, e);
    if (e == 'unlock') clr();
    if (n != st) { st = n; paused = +(n != 1); ui(n); if (n != 1) document.exitPointerLock(); }
  };
  window.__go = go; // harness: __go('lock'), __go('unlock') shows the pause menu without a real pointer lock
  addEventListener('keydown', (e) => {
    keys[e.code] = 1;
    if (!paused && /^(Sp|Ar)/.test(e.code)) e.preventDefault(); // while a menu is open Space / Enter must still press its buttons
    if (e.code == 'Escape') go('unlock');
    if (e.code == 'KeyF' && !e.repeat) fb.click();
    if (DEV) { const i = +e.key; if (i >= 1 && i <= POSES.length) place(getPose(i)), (fly = 1); }
  });
  addEventListener('keyup', (e) => (keys[e.code] = 0));
  addEventListener('blur', () => go('unlock'));
  document.addEventListener('pointerlockchange', () => go(document.pointerLockElement ? 'lock' : 'unlock'));
  addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== canvas) return;
    L[0] += e.movementX * 0.0025;
    L[3] = mmax(-1.5, mmin(1.5, L[3] - e.movementY * 0.0025));
  });
  // DEV only (tools/shots.mjs --bench): n back-to-back frames after a warm-up, each awaited on the GPU queue, so it does not depend on rAF; returns {mean, worst} ms.
  if (DEV) window.__shot = (t, x, y, z, yaw, pitch, fov) => { gseek(t, 86.5, 5.8, -6.3); place({ position: [x, y, z], yaw, pitch, fov }); return [GI.OX, GI.OZ, GI.HTOP, GI.MODE].map((k) => ST[k]); }; // GIANT: harness: jump to time t with a fixed camera
  if (DEV) window.__bench = async (n = 60, warm = 10) => {
    busy = 1;
    const one = async () => { const t = performance.now(); draw(cam); await g.device.queue.onSubmittedWorkDone(); return performance.now() - t; };
    for (let i = 0; i < warm; i++) await one();
    let sum = 0, worst = 0;
    for (let i = 0; i < n; i++) { const d = await one(); sum += d; worst = mmax(worst, d); }
    busy = 0;
    return { mean: sum / n, worst };
  };
  const iv = []; let ivs = 0, ready = 0, busy = 0, paused = +!dbgc; // paused: a menu is open (true = simulation frozen, rendering continues)
  const resize = () => {
    const r = (devicePixelRatio || 1) * q.scale;
    canvas.width = mmax(1, (canvas.clientWidth * r) | 0);
    canvas.height = mmax(1, (canvas.clientHeight * r) | 0);
  };
  addEventListener('resize', resize);
  resize();
  let last = performance.now(), last0 = last;
  const kd = (a, b) => +(keys[a] || keys[b] || 0);
  const frame = (now) => {
    const dt = mmin((now - last) / 1000, 0.05); last = now;
    if (!paused) {
      for (let i = 0; i < 6; i += 3) L[i + 1] = lp(L[i + 1], L[i], dt, 0.02), L[i + 2] = lp(L[i + 2], L[i + 1], dt, 0.02);
      cam.yaw = L[2]; cam.pitch = L[5];
      const fw = kd('KeyW', 'ArrowUp') - kd('KeyS', 'ArrowDown'), rt = kd('KeyD', 'ArrowRight') - kd('KeyA', 'ArrowLeft'), cy = mcos(cam.yaw), sy = msin(cam.yaw);
      if (fly) {
        if (DEV) { const s = dt * (keys.ShiftLeft ? 12 : 4); cam.p[0] += (cy * fw - sy * rt) * s; cam.p[1] += (kd('KeyE') - kd('KeyQ')) * s; cam.p[2] += (sy * fw + cy * rt) * s; }
      } else {
        step(fw, rt, cam.yaw, keys.Space, keys.ShiftLeft || keys.ShiftRight, dt);
        if (gt == null) { // GIANT> step it with the walker's feet, push the walker out of it, re-resolve against the world; unresolved = the walker keeps its last valid spot and the giant stays frozen
          if (gok) gstep(dt, P[0], P[1], P[2]);
          GW[0] = P[0]; GW[1] = P[1]; GW[2] = P[2];
          let bad = gcol(GW, GR);
          if (!bad && (GW[0] != P[0] || GW[1] != P[1] || GW[2] != P[2])) { P[0] = GW[0]; P[1] = GW[1]; P[2] = GW[2]; bad = settle(); }
          if (bad) { P[0] = GP[0]; P[1] = GP[1]; P[2] = GP[2]; P[3] = P[4] = P[5] = 0; } else { GP[0] = P[0]; GP[1] = P[1]; GP[2] = P[2]; }
          gok = 1 - bad;
        } // <GIANT
        ba = lp(ba, bobT(), dt, P[6] ? 0.12 : 0.04);
        dip = mmax(lp(dip, 0, dt, 0.15), mmin(0.06, P[8] * 0.006)); // landing dip stays when bob is off
        const [v, l] = bob(P[12], P[10], ba, P[6], F.b);
        cam.p[0] = P[0] - sy * l; cam.p[1] = P[11] + v - dip; cam.p[2] = P[2] + cy * l;
      }
    }
    if (F.f) { const x = fpsTick(fs, now); if (x) fe.textContent = x; }
    const tm = gt == null && !paused && !fly; // GIANT> footfall tremor: offsets the camera for this draw only (zero when paused, flying or frozen)
    tm ? tremor(TR, ST[GI.T], cam.p[0], cam.p[2]) : TR.fill(0);
    cam.p[1] += TR[0]; cam.pitch += TR[1]; cam.yaw += TR[2];
    const k = busy ? 0 : draw(cam);
    cam.p[1] -= TR[0]; cam.pitch -= TR[1]; cam.yaw -= TR[2]; // <GIANT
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
