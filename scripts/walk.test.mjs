import assert from 'node:assert/strict';
import { rng } from '../src/util.js';
import { sdfInit, sdf, grad, collideG, collideAdd } from '../src/sdf.js';
import { P, step, respawn, setWorld, EYE, lp, bobT, bob, stride } from '../src/player.js';
import { roomInfo, worldBox } from '../src/rooms.js';
import { fix } from './fixture.mjs';
import { readFileSync } from 'node:fs';
import { LH } from '../src/gen.js';

// Synthetic field: f(x,y,z) = density (> 0 rock) on a 16 x 12 x 8 m box, origin 0 (outside the grid is solid).
const synth = (f, dims = [64, 48, 32], org = [0, 0, 0]) => {
  const [nx, ny, nz] = dims, D = new Float32Array(nx * ny * nz);
  for (let k = 0, n = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) D[n++] = f(org[0] + i * 0.25, org[1] + j * 0.25, org[2] + k * 0.25);
  return [D, dims, org, 0.25];
};
const ramp = (deg) => { const m = Math.tan(deg * Math.PI / 180), c = Math.hypot(1, m); return (x, y) => Math.max(-y, (m * (x - 6) - y) / c); };
const H = [0.3, 0.9, 1.5];
const clear = () => Math.min(...H.map((h) => sdf(P[0], P[1] + h, P[2]) - 0.3));
const put = (x, y, z) => { respawn(); P[0] = x; P[1] = y; P[2] = z; };
// run secs of input inp(t) -> [fw, rt, yaw, jump, sprint]; probe(t) after every frame
const run = (secs, inp, probe, dt = 1 / 60) => { for (let i = 0, n = Math.round(secs / dt); i < n; i++) { step(...inp(i * dt), dt); probe && probe(i * dt); } };
const walk = (yaw, sprint = 0) => () => [1, 0, yaw, 0, sprint];
const idle = () => [0, 0, 0, 0, 0];

const BIG = [[-1e9, -1e9, -1e9], [1e9, 1e9, 1e9]]; // unbounded world box: no respawn trigger
export default async (t) => {
  const FL = synth((x, y) => -y, [320, 48, 64], [-30, -3, -8]); // a flat floor at y 0, x -30..50, z -8..8 (outside the grid is solid)
  const real = () => (setWorld(BIG, [0, 0, 0]), sdfInit(...FL)), syn = (...a) => (setWorld(BIG, [0, 0, 0]), sdfInit(...synth(...a)));
  const drain = (g) => { let r; while (!(r = g.next()).done); return r.value; };
  // The first three rooms of seed 1's main path as the page streams them (collideG + collideAdd), the maze box and the spawn point as main.js sets them
  const all = (sd = 1) => {
    const m = fix(sd).m, sp = roomInfo(m, m.spawn).spawn;
    m.path.slice(0, 3).forEach((id, k) => { const { s, D } = fix(sd, (mm) => mm.path[k]); collideAdd(s, drain(collideG(s, D)), k > 0); });
    setWorld([[-2, -3, -2], [m.W * 8 + 2, 9, m.H * 8 + 2]], [...sp.pos, sp.yaw]);
  };
  await t('sdf: metric near the surface, normals unit, outside the grid is solid', () => {
    real();
    let n = 0, s = 0;
    for (let x = -12; x < 12; x += 1.7) { const g = grad(x, 0.3, 0.7), c = sdf(x, 0.3, 0.7); assert.ok(Math.abs(Math.hypot(...g) - 1) < 1e-9); if (Math.abs(c) < 0.3) { n++; s += Math.abs(g[1]); } }
    assert.ok(sdf(-12, 1, 0) > 0.95 && sdf(-12, -0.3, 0) < 0, 'floor is below y 0');
    assert.ok(sdf(-40, 1, 0) < 0 && sdf(100, 100, 100) < -50 && Number.isFinite(sdf(1e6, -1e6, 0)), 'outside');
    syn((x, y) => -y);
    assert.ok(Math.abs(sdf(5, 1, 4) - 1) < 1e-6 && Math.abs(sdf(5, -0.5, 4) + 0.5) < 1e-6);
  });
  await t('walk: the maze spawn stands clear on a floor facing its door; a drop in a flat room lands and rests with no drift', () => {
    // clear() at the spawn is ~0 by construction: the spawn stands on the floor surface and the collision field is a +-1-2 mm trilinear grid quantisation of it, so its sign is noise and a strict > 0 on one seed proves nothing.
    // Swept over seeds 1..200 (measured 2026-12-08): min -0.00198 m (seeds 55, 75, 77, 96, 108, ...), max +0.00219, mean +0.00017, 93 of 200 below 0, none below -0.002; seed 1 is -0.00039, seed 4 +0.00072.
    // Bound -0.0025 m = the measured min with 0.5 mm headroom, so the ideal-input noise passes and a real penetration of a few mm fails. Tighten it if the measured min rises; the min is printed so drift is visible.
    let lo = 9, loSeed = 0;
    for (let sd = 1; sd <= 200; sd++) { all(sd); respawn(); const c = clear(); if (c < lo) { lo = c; loSeed = sd; } }
    console.log('  spawn clearance over seeds 1..200: min ' + lo.toFixed(5) + ' m (seed ' + loSeed + ')');
    assert.ok(lo > -0.0025, 'spawn clearance min ' + lo + ' at seed ' + loSeed);
    all(4);
    const m = fix(4).m, sp = roomInfo(m, m.spawn).spawn;
    respawn();
    assert.ok(P[0] === sp.pos[0] && P[2] === sp.pos[2]);
    run(2, idle); assert.ok(P[6] === 1 && Math.abs(P[1] - sp.pos[1]) < 0.06, 'rests on the spawn floor ' + P[1]);
    real();
    put(-12, 3, 1);
    run(3, idle);
    const y = P[1];
    assert.ok(y > -0.06 && y < 0.1 && P[6] === 1, 'grounded on the floor ' + y);
    run(3, idle);
    assert.ok(Math.abs(P[1] - y) < 1e-4 && Math.hypot(P[3], P[5]) < 1e-6 && P[6] === 1 && Math.abs(P[11] - P[1] - EYE) < 1e-3);
  });
  // synthetic room 12 x 6 m with a corner and a round pillar
  const ROOM = () => syn((x, y, z) => Math.max(Math.abs(x - 8) - 6, Math.abs(z - 4) - 3, -y, y - 6, 0.6 - Math.hypot(x - 8, z - 4)));
  await t('walk: straight into a wall and into a round pillar never penetrates', () => {
    ROOM();
    for (const [x0, z0, yaw] of [[3, 4, 0], [11, 1.5, Math.PI / 2], [10, 4, Math.PI]]) {
      put(x0, 0.05, z0); run(0.4, idle); let m = 9;
      run(8, walk(yaw), () => (m = Math.min(m, clear())));
      assert.ok(m > -0.03, 'clearance ' + m);
      assert.ok(P[6] === 1 && Math.hypot(P[3], P[5]) < 0.2, 'stopped at it ' + P[0] + ',' + P[2] + ' v ' + P[3] + ',' + P[5]);
    }
    assert.ok(P[0] > 8.6 + 0.25 && P[0] < 9.6, 'stopped at the pillar face ' + P[0]);
  });
  await t('walk: oblique approach slides along wall and pillar, corner does not stick', () => {
    let m = 9;
    syn((x, y, z) => Math.max(Math.abs(x - 8) - 6, Math.abs(z - 4) - 3, -y, y - 6, 0.6 - Math.hypot(x - 8, z - 4)));
    put(3, 0.05, 3.2); run(0.4, idle); m = 9;
    run(10, walk(0.15), () => (m = Math.min(m, clear())));
    assert.ok(m > -0.03 && P[0] > 13, 'slid around the pillar ' + P[0]);
    put(12, 0.05, 1.5); run(0.4, idle);
    run(12, walk(0.5), () => (m = Math.min(m, clear())));
    assert.ok(P[0] > 13.5 && P[2] > 6.5 && m > -0.03, 'pinned in the corner ' + P[0] + ',' + P[2]);
    const x = P[0];
    run(1.6, walk(Math.PI));
    assert.ok(x - P[0] > 1.2 && Math.hypot(P[3], P[5]) > 1, 'walks straight out of the corner');
  });
  const climb = (x0, yaw, sprint, z = 0.3) => {
    put(x0, 0.05, z); run(0.4, idle); let air = 0, maxAir = 0, m = 9;
    run(8, walk(yaw, sprint), () => { m = Math.min(m, clear()); air = P[6] ? 0 : air + 1 / 60; maxAir = Math.max(maxAir, air); });
    return [maxAir, m];
  };
  // a flight of 12 steps (0.175 m rise, 0.6 m tread, x 4 .. 11.2) up to a platform at 2.1 m, as a union of boxes (negative density = air)
  const bxd = (x, y, z, cx, cy, cz, hx, hy, hz) => { const q = [Math.abs(x - cx) - hx, Math.abs(y - cy) - hy, Math.abs(z - cz) - hz]; return Math.hypot(...q.map((v) => Math.max(v, 0))) + Math.min(Math.max(...q), 0); };
  const STEPS = (x, y, z) => { let d = bxd(x, y, z, 8, -1, 4, 9, 1, 5); for (let i = 0; i < 12; i++) { const h = 0.175 * (i + 1), x0 = 4 + 0.6 * i, x1 = i == 11 ? 16 : x0 + 0.6; d = Math.min(d, bxd(x, y, z, (x0 + x1) / 2, h / 2 - 0.5, 4, (x1 - x0) / 2, h / 2 + 0.5, 3)); } return -d; };
  await t('walk: up and down a flight of 12 steps (0.175 m rise) without jumping, stays snapped, across its width', () => {
    for (const z of [2, 4, 6]) for (const sp of [0, 1]) {
      syn(STEPS, [64, 48, 32], [0, -1, 0]); put(2, 0.05, z); run(0.4, idle); let air = 0, maxAir = 0, m = 9;
      run(sp ? 3.5 : 8, walk(0, sp), () => { m = Math.min(m, clear()); air = P[6] ? 0 : air + 1 / 60; maxAir = Math.max(maxAir, air); });
      assert.ok(P[1] > 2.05 && P[1] < 2.2 && P[6] === 1, `z ${z}: on the platform ${P[1]}`);
      assert.ok(maxAir < 0.05 && m > -0.03, `z ${z}: up: air ${maxAir} clearance ${m}`);
      put(14, 2.15, z); run(0.4, idle); air = maxAir = 0;
      run(sp ? 3.5 : 8, walk(Math.PI, sp), () => { air = P[6] ? 0 : air + 1 / 60; maxAir = Math.max(maxAir, air); });
      assert.ok(P[1] < 0.1 && P[1] > -0.06 && P[6] === 1 && P[0] < 4, `z ${z}: down at the floor ${P[1]} x ${P[0]}`);
      assert.ok(maxAir < 0.05, `z ${z}: down: no hopping, air ${maxAir}`);
    }
  });
  await t('camera helpers: bob target is 0 airborne, low-pass converges and is dt-independent', () => {
    real(); put(-12, 0.05, 0); run(0.5, idle); run(1, walk(0));
    assert.ok(P[6] === 1 && bobT() > 0.9);
    P[6] = 0; assert.equal(bobT(), 0);
    const f = (dt) => { let s = 0; for (let i = 0; i < 1 / dt; i++) s = lp(s, 1, dt, 0.02); return s; };
    assert.ok(f(1 / 60) > 0.999 && Math.abs(f(1 / 60) - f(1 / 144)) < 1e-9 && Math.abs(lp(0, 1, 0.02, 0.02) - (1 - Math.exp(-1))) < 1e-12);
  });
  await t('walk: steady speeds through the real step are ~1.6 m/s walking and ~4.5 m/s sprinting', () => {
    real();
    for (const [sp, v] of [[0, 1.6], [1, 4.5]]) { put(-22, 0.05, 0); run(0.5, idle); run(0.4, walk(0, sp)); const x = P[0]; run(1, walk(0, sp)); assert.ok(Math.abs(P[0] - x - v) < 0.05 && Math.abs(P[10] - v) < 0.05, 'speed ' + (P[0] - x)); }
  });
  await t('bob: vertical peak ~2 cm walking, ~3.5 cm sprinting, lateral <= 1 cm, one vertical cycle per step', () => {
    for (const [v, amp] of [[1.6, 0.02], [4.5, 0.035]]) {
      let mv = 0, ml = 0, up = 0, pv = 0;
      for (let i = 0; i < 2000; i++) { const [y, l] = bob(i / 1000, v, 1, 1, 1); mv = Math.max(mv, Math.abs(y)); ml = Math.max(ml, Math.abs(l)); if (pv <= 0 && y > 0) up++; pv = y; }
      assert.ok(Math.abs(mv - amp) < 0.002 && ml <= 0.01, `v ${v}: vertical ${mv} lateral ${ml}`);
      assert.ok(up === 2, 'two steps in two phase units ' + up);
    }
  });
  await t('bob: cadence from distance is ~1.8 steps/s walking and 2.8-3 steps/s sprinting', () => {
    assert.ok(Math.abs(1.6 / stride(1.6) - 1.8) < 0.02);
    const c = 4.5 / stride(4.5); assert.ok(c > 2.8 && c < 3, 'sprint ' + c);
    real(); put(-18, 0.05, 0); run(0.5, idle); run(1, walk(0)); // phase advances by distance: 10 m walked = 10 / stride(1.6) steps
    const s12 = P[12]; run(2, walk(0)); assert.ok(Math.abs(P[12] - s12 - 2 * 1.8) < 0.1, 'steps in 2 s ' + (P[12] - s12));
  });
  await t('bob: zero while airborne, zero when the setting is off, fades without a jump', () => {
    for (const ph of [0.1, 0.25, 0.6]) { assert.ok(bob(ph, 1.6, 1, 0, 1).every((x) => x === 0) && bob(ph, 4.5, 1, 1, 0).every((x) => x === 0)); }
    real(); put(-18, 0.05, 0); run(0.5, idle);
    let a = 0, pa = 0, pv = 0, mj = 0, ma = 0;
    const sim = (secs, inp) => run(secs, inp, () => { a = lp(a, bobT(), 1 / 60, P[6] ? 0.12 : 0.04); const y = bob(P[12], P[10], a, P[6], 1)[0]; mj = Math.max(mj, Math.abs(y - pv)); pv = y; ma = Math.max(ma, Math.abs(a - pa)); pa = a; });
    sim(3, walk(0)); assert.ok(a > 0.98, 'faded in ' + a); sim(1.5, idle);
    assert.ok(a < 0.01 && Math.abs(pv) < 1e-3, 'faded out ' + a);
    assert.ok(ma < 0.2 && mj < 0.006, 'no jump: fade step ' + ma + ' offset step ' + mj);
  });
  await t('bob: the landing dip is not part of the bob (stays when bob is off), main.js applies it unconditionally', async () => {
    const src = (await import('node:fs')).readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    assert.match(src, /dip = mmax\(lp\(dip, 0, dt, 0\.15\), mmin\(0\.06/);
    assert.match(src, /bob\(P\[12\], P\[10\], ba, P\[6\], F\.b\)/);
  });
  await t('walk: cannot climb a steep ramp or a wall, does climb a gentle one', () => {
    for (const [deg, up] of [[60, 0], [85, 0], [40, 1]]) {
      syn(ramp(deg)); put(2, 0.05, 4);
      run(8, walk(0), null);
      assert.ok(up ? P[1] > 2.5 : P[1] < 0.6, `ramp ${deg} deg: y ${P[1]}`);
    }
  });
  await t('walk: jump apex ~1 m, lands grounded at the start height', () => {
    syn((x, y) => -y); put(8, 0.05, 4); run(0.5, idle);
    const y0 = P[1]; let top = 0;
    run(2, (s) => [0, 0, 0, s < 1 / 60 ? 1 : 0, 0], () => (top = Math.max(top, P[1] - y0)));
    assert.ok(Math.abs(top - 1) < 0.06, 'apex ' + top);
    assert.ok(P[6] === 1 && Math.abs(P[1] - y0) < 0.01, 'landed ' + (P[1] - y0));
    run(0.1, (s) => [0, 0, 0, 1, 0]); // jump held: hops again, not stuck to the floor
    assert.ok(P[1] > y0);
  });
  await t('walk: ceiling bump stops the jump; landing impact reported', () => {
    syn((x, y) => Math.max(-y, y - 2.3)); put(8, 0.05, 4); run(0.5, idle);
    let top = 0, imp = 0;
    run(2, (s) => [0, 0, 0, s < 1 / 60 ? 1 : 0, 0], () => { top = Math.max(top, P[1] + 1.8); imp = Math.max(imp, P[8]); });
    assert.ok(top < 2.3 + 0.03, 'head stays under the ceiling ' + top);
    assert.ok(imp > 1 && P[6] === 1, 'landing impact ' + imp);
  });
  await t('walk: terminal-speed fall and sprint never tunnel (thin floor, low frame rate)', () => {
    syn((x, y) => Math.min(-y - 2, y + 2.4), [64, 100, 32], [0, -2.13, 0]); // a 0.4 m thick slab, top at y -2, air below
    for (const dt of [1 / 60, 1 / 20, 0.1]) {
      put(8, 20.5, 4); let vmin = 0;
      for (let i = 0; i < 60 / dt && P[6] < 1; i++) { step(0, 0, 0, 0, 0, dt); vmin = Math.min(vmin, P[4]); }
      assert.ok(P[1] > -2.1 && P[1] < -1.9 && P[6] === 1, `dt ${dt}: landed on the slab y ${P[1]}`);
      assert.ok(vmin >= -28.0001 && vmin < -26.9, 'terminal ' + vmin);
    }
    ROOM();
    for (const dt of [1 / 60, 0.1]) {
      put(5, 0.05, 1.5); let m = 9;
      run(6, walk(Math.PI, 1), () => (m = Math.min(m, clear())), dt);
      assert.ok(m > -0.05 && P[0] > 2.25, `sprint dt ${dt}: clearance ${m} x ${P[0]}`);
    }
  });
  await t('walk: 60 s random walk from the maze spawn (first three rooms) stays inside the map bounds and never ends inside rock', () => {
    all(); respawn();
    // bd = the shipped respawn box taken from src/main.js (y-max 9 + LH holds the upper level)
    const r = rng(5), mz = fix().m, bd = new Function('maze', 'worldBox', 'return ' + /bnd = (worldBox\(maze\))/.exec(readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'))[1])(mz, worldBox); let fw = 1, rt = 0, yaw = roomInfo(mz, mz.spawn).spawn.yaw, jump = 0, sp = 0, m = 9, last = [...P];
    run(60, (s) => {
      if (Math.abs(s % 0.5) < 1 / 60) { fw = r() < 0.8 ? 1 : -1; rt = r() < 0.5 ? 0 : r() * 2 - 1; yaw += (r() - 0.5) * 2.5; sp = r() < 0.4 ? 1 : 0; }
      jump = r() < 0.03 ? 1 : 0;
      return [fw, rt, yaw, jump, sp];
    }, () => {
      m = Math.min(m, clear());
      assert.ok(P.slice(0, 3).every((v, i) => v > bd[0][i] && v < bd[1][i]));
      assert.ok(Math.hypot(P[0] - last[0], P[2] - last[2]) < 1, 'no teleport (respawn)');
      last = [...P];
    });
    assert.ok(m > -0.06 && clear() > -0.03, 'min clearance ' + m);
  });
  await t('sdf: sdf/grad values on a real room grid equal the pinned implementation on a fixed point set (golden FNV hash)', () => {
    const { D, dims, origin, vox } = fix(); setWorld(BIG, [0, 0, 0]); sdfInit(D, dims, origin, vox); // a real room grid (seed 1)
    const r = rng(5), f = new Float64Array(1), u = new Uint32Array(f.buffer);
    let h = 2166136261;
    const mix = (v) => { f[0] = v; for (const w of u) h = Math.imul(h ^ w, 16777619) >>> 0; };
    for (let i = 0; i < 400; i++) { const [x, y, z] = origin.map((o, a) => o - 4 + r() * (dims[a] * vox + 8)); mix(sdf(x, y, z)); grad(x, y, z).forEach(mix); grad(x, y, z, 0.05).forEach(mix); }
    assert.equal(h, 2970618537); // re-pinned (S1 finale: END always east, spawn west, seed 1's path[1] room changed; was 50785922; src/sdf.js unchanged); earlier (slice B2: every maze now has a nave, so seed 1's layout and its path[1] room changed; before: slice 2: spawn room always the vaulted well room, door never east); earlier: the seed-1 fixture room's records changed (light patch on the doorway sightlines, urns, sunk paving); src/sdf.js is unchanged
  });
  await t('walk: one long frame runs at most 6 sub-steps (a slow frame cannot cascade)', () => {
    syn(() => -1, [64, 40, 32], [0, -6, 0]); put(8, 4, 4); P[4] = 0;
    step(0, 0, 0, 0, 0, 1);
    const n = Math.round(-P[4] / (18 / 120)); // each airborne sub-step adds exactly G*DT of fall speed
    assert.ok(n >= 1 && n <= 6, 'sub-steps ' + n);
    put(8, 4, 4); P[4] = 0; step(0, 0, 0, 0, 0, 0.05);
    assert.equal(Math.round(-P[4] / (18 / 120)), n);
  });
  await t('walk: falling out of the world box respawns at the spawn point', () => {
    syn(() => -1, [64, 40, 32], [0, -6, 0]); setWorld([[-1e3, -2.2, -1e3], [1e3, 1e3, 1e3]], [1.5, 2.5, 3.5]); put(8, -2.19, 4); P[4] = -3;
    step(0, 0, 0, 0, 0, 0.25);
    assert.ok(P[0] === 1.5 && P[1] === 2.5 && P[2] === 3.5 && P[3] === 0 && P[4] === 0);
  });
  await t('walk: deterministic, bit-identical state for identical inputs', () => {
    const go = () => { all(); respawn(); const r = rng(9); for (let i = 0; i < 1500; i++) step(r() * 2 - 0.5, r() - 0.5, i * 0.01, r() < 0.02, r() < 0.5, 1 / 60 + (i % 3) * 0.004); return [...P]; };
    assert.deepEqual(go(), go());
  });
  await t('walk: micro-benchmark (informational, soft)', () => {
    all(); respawn(); const n = 1200, t0 = performance.now();
    run(n / 60, (s) => [1, 0.3 * Math.sin(s), s * 0.2, s % 2 < 0.03, 0]);
    const ms = (performance.now() - t0) / n;
    console.log(`     controller ${ms.toFixed(3)} ms per 60 Hz frame (${n} frames)`);
    assert.ok(ms < 5);
  });
  await t('walk: main.js frame loop draws the camera every frame (regression: blank page when draw(cam) was dropped)', async () => {
    const src = (await import('node:fs')).readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    const fr = src.slice(src.indexOf('const frame = ('), src.indexOf('requestAnimationFrame(frame);'));
    assert.match(fr, /busy \? 0 : draw\(cam\)/);
    assert.ok(fr.indexOf('draw(cam)') < fr.indexOf('window.__ready = true'));
  });
  await t('walk: report lists the 5 worst cpuFrame frames (frame, ms, room, stage, slot state), DEV only, tolerant of unset fields', async () => {
    const src = (await import('node:fs')).readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), at = src.indexOf('walk.wc'), line = src.slice(src.lastIndexOf('\n', at), src.indexOf('\n', at));
    assert.ok(at > 0 && /if \(DEV && walk\)/.test(line), 'recorded inside the DEV walk guard');
    assert.ok(/__dtry\(\(\) => \{ const w = walk\.wc;/.test(line), 'a throw is counted by the probe, never breaks the frame');
    for (const k of ['frame: fr', 'ms:', 'room: jb ? jb.id : null', '(dbg.stage || 0)[1] ?? null', 'slot: { pre: dbg.pre, why: dbg.why, wait:', 'cpu: !!(jb && jb.c.cpu)']) assert.ok(line.includes(k), 'worst-frame field ' + k);
    assert.ok(/length > 5 && w\.pop\(\)/.test(line), 'top 5 only');
    assert.ok(/worstCpuFrames: W\.wc \|\| \[\]/.test(src) && /cpuC: \[\], pmC: \[\], wc: \[\]/.test(src), 'in the report; initialised with the walk');
  });
};
