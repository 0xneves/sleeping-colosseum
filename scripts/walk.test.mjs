import assert from 'node:assert/strict';
import { testHall } from '../src/layout.js';
import { evalGridCPU } from '../src/field.js';
import { VOX, S1_DIMS, S1_ORIGIN } from '../src/quality.js';
import { BOUNDS } from '../src/light.js';
import { rng } from '../src/util.js';
import { sdfInit, sdf, grad, stamp } from '../src/sdf.js';
import { P, step, respawn, spawn, EYE, lp, bobT, bob, stride } from '../src/player.js';
import { collideAll } from './map.test.mjs';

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

export default async (t) => {
  const hall = testHall(1), D = globalThis.__field || evalGridCPU(hall.prims, hall.count, S1_DIMS, S1_ORIGIN, VOX);
  const real = () => sdfInit(D, S1_DIMS, S1_ORIGIN, VOX), all = () => collideAll(), syn = (...a) => sdfInit(...synth(...a));
  await t('sdf: metric near the surface, normals unit, outside the grid is solid, stamp makes rock', () => {
    real();
    let n = 0, s = 0;
    for (let x = -12; x < 12; x += 1.7) { const g = grad(x, 0.3, 0.7), c = sdf(x, 0.3, 0.7); assert.ok(Math.abs(Math.hypot(...g) - 1) < 1e-9); if (Math.abs(c) < 0.3) { n++; s += Math.abs(g[1]); } }
    assert.ok(sdf(-12, 1, 0) > 0.95 && sdf(-12, -0.3, 0) < 0, 'floor is below y 0');
    assert.ok(sdf(-40, 1, 0) < 0 && sdf(100, 100, 100) < -50 && Number.isFinite(sdf(1e6, -1e6, 0)), 'outside');
    syn((x, y) => -y);
    assert.ok(Math.abs(sdf(5, 1, 4) - 1) < 1e-6 && Math.abs(sdf(5, -0.5, 4) + 0.5) < 1e-6);
    stamp(8, 1, 4, 0.5, 0.5, 0.5, 0.2);
    assert.ok(sdf(8, 1, 4) < -0.6 && Math.abs(sdf(8, 2.2, 4) - 0.5) < 0.06 && Math.abs(sdf(5, 1, 4) - 1) < 1e-6);
  });
  await t('walk: spawn stands at the west end of the entry corridor facing east; a drop in the nave lands and rests with no drift', () => {
    all();
    respawn();
    assert.ok(clear() > 0 && spawn[3] === 3.1416 && spawn[0] < -50);
    run(2, idle); assert.ok(P[6] === 1 && Math.abs(P[1] - spawn[1]) < 0.06, 'rests on the spawn floor ' + P[1]);
    real();
    put(-12, 3, 1);
    run(3, idle);
    const y = P[1];
    assert.ok(y > -0.06 && y < 0.1 && P[6] === 1, 'grounded on the floor ' + y);
    run(3, idle);
    assert.ok(Math.abs(P[1] - y) < 1e-4 && Math.hypot(P[3], P[5]) < 1e-6 && P[6] === 1 && Math.abs(P[11] - P[1] - EYE) < 1e-3);
  });
  await t('walk: straight into the end wall and into a column plinth never penetrates', () => {
    real();
    for (const [x0, z0, yaw] of [[-16, 3.9, Math.PI], [-7, 9.5, -Math.PI / 2]]) {
      put(x0, 0.05, z0); run(0.4, idle); let m = 9;
      run(8, walk(yaw), () => (m = Math.min(m, clear())));
      assert.ok(m > -0.03, 'clearance ' + m);
      assert.ok(P[6] === 1 && Math.hypot(P[3], P[5]) < 0.1, 'stopped at it ' + P[0] + ',' + P[2]);
    }
    assert.ok(P[2] > 7.4 + 0.25 && P[2] < 8.2, 'stopped at the plinth face ' + P[2]);
  });
  await t('walk: oblique approach slides along wall and column, corner does not stick', () => {
    real();
    put(-18, 0.05, 2.5); let m = 9;
    run(6.4, walk(Math.PI - 0.5), () => (m = Math.min(m, clear())));
    assert.ok(P[2] > 4.8 && m > -0.03, 'slid along the end wall z ' + P[2] + ' ' + m);
    put(-7.5, 0.05, 9.5); run(0.4, idle); m = 9; // oblique onto a plinth face: keeps sliding along it
    run(3.2, walk(-Math.PI / 2 + 0.4), () => (m = Math.min(m, clear())));
    assert.ok(m > -0.03 && P[0] > -6.2 && P[2] < 9, 'plinth slide ' + P[0] + ',' + P[2]);
    // synthetic room 12 x 6 m with a corner and a round pillar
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
  await t('walk: up and down the dais steps without jumping, stays snapped', () => {
    real();
    for (const sp of [0, 1]) {
      const [a, m] = climb(12.5, 0, sp);
      assert.ok(P[1] > 2.0 && P[1] < 2.2 && P[6] === 1, 'on the platform ' + P[1]);
      assert.ok(a < 0.05 && m > -0.03, 'up: air ' + a + ' clearance ' + m);
      put(22.2, 2.15, 0.3); run(0.4, idle);
      let air = 0, mx = 0;
      run(sp ? 3 : 7.4, walk(Math.PI, sp), () => { air = P[6] ? 0 : air + 1 / 60; mx = Math.max(mx, air); });
      assert.ok(P[1] < 0.1 && P[1] > -0.06 && P[6] === 1 && P[0] < 14 && P[0] > 5, 'down at the floor ' + P[1] + ' x ' + P[0]);
      assert.ok(mx < 0.05, 'down: no hopping, air ' + mx);
    }
  });
  await t('walk: dais steps across the width (z -3.5, 2, 4.2): up and down, snapped, no hopping', () => {
    real();
    for (const z of [-3.5, 2, 4.2]) {
      const [a, m] = climb(12.5, 0, 0, z);
      assert.ok(P[1] > 2.0 && P[1] < 2.2 && P[6] === 1, `z ${z}: on the platform ${P[1]}`);
      assert.ok(a < 0.05 && m > -0.03, `z ${z}: up: air ${a} clearance ${m}`);
      put(22.2, 2.15, z); run(0.4, idle);
      let air = 0, mx = 0;
      run(7.4, walk(Math.PI), () => { air = P[6] ? 0 : air + 1 / 60; mx = Math.max(mx, air); });
      assert.ok(P[1] < 0.1 && P[1] > -0.06 && P[6] === 1 && P[0] < 14 && P[0] > 5 && mx < 0.05, `z ${z}: down ${P[1]} x ${P[0]} air ${mx}`);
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
    real();
    for (const dt of [1 / 60, 0.1]) {
      put(-16, 0.05, 3.9); let m = 9;
      run(6, walk(Math.PI, 1), () => (m = Math.min(m, clear())), dt);
      assert.ok(m > -0.05 && P[0] > -23.5, `sprint dt ${dt}: clearance ${m} x ${P[0]}`);
    }
  });
  await t('walk: 60 s random walk from the spawn stays inside the map bounds and never ends inside rock', () => {
    all(); respawn();
    const r = rng(5); let fw = 1, rt = 0, yaw = spawn[3], jump = 0, sp = 0, m = 9, last = [...P];
    run(60, (s) => {
      if (Math.abs(s % 0.5) < 1 / 60) { fw = r() < 0.8 ? 1 : -1; rt = r() < 0.5 ? 0 : r() * 2 - 1; yaw += (r() - 0.5) * 2.5; sp = r() < 0.4 ? 1 : 0; }
      jump = r() < 0.03 ? 1 : 0;
      return [fw, rt, yaw, jump, sp];
    }, () => {
      m = Math.min(m, clear());
      assert.ok(P.slice(0, 3).every((v, i) => v > BOUNDS[0][i] && v < BOUNDS[1][i]));
      assert.ok(Math.hypot(P[0] - last[0], P[2] - last[2]) < 1, 'no teleport (respawn)');
      last = [...P];
    });
    assert.ok(m > -0.06 && clear() > -0.03, 'min clearance ' + m);
  });
  await t('sdf: sdf/grad values equal the pre-refactor implementation on a fixed point set (golden FNV hash)', () => {
    real();
    const r = rng(5), f = new Float64Array(1), u = new Uint32Array(f.buffer);
    let h = 2166136261;
    const mix = (v) => { f[0] = v; for (const w of u) h = Math.imul(h ^ w, 16777619) >>> 0; };
    for (let i = 0; i < 400; i++) { const x = r() * 90 - 45 + (i % 9 == 0) * 60, y = r() * 14 - 3, z = r() * 30 - 15; mix(sdf(x, y, z)); grad(x, y, z).forEach(mix); grad(x, y, z, 0.05).forEach(mix); }
    assert.equal(h, 1494875684); // was 2930607112 before the doorway stub was opened westward (map M1a)
  });
  await t('walk: one long frame runs at most 6 sub-steps (a slow frame cannot cascade)', () => {
    syn(() => -1, [64, 40, 32], [0, -6, 0]); put(8, 4, 4); P[4] = 0;
    step(0, 0, 0, 0, 0, 1);
    const n = Math.round(-P[4] / (18 / 120)); // each airborne sub-step adds exactly G*DT of fall speed
    assert.ok(n >= 1 && n <= 6, 'sub-steps ' + n);
    put(8, 4, 4); P[4] = 0; step(0, 0, 0, 0, 0, 0.05);
    assert.equal(Math.round(-P[4] / (18 / 120)), n);
  });
  await t('walk: falling out of the hall bounds respawns at the spawn point', () => {
    syn(() => -1, [64, 40, 32], [0, -6, 0]); put(8, -2.19, 4); P[4] = -3;
    step(0, 0, 0, 0, 0, 0.25);
    assert.ok(P[0] === spawn[0] && P[1] === spawn[1] && P[2] === spawn[2] && P[3] === 0 && P[4] === 0);
  });
  await t('walk: deterministic, bit-identical state for identical inputs', () => {
    const go = () => { all(); respawn(); const r = rng(9); for (let i = 0; i < 1500; i++) step(r() * 2 - 0.5, r() - 0.5, i * 0.01, r() < 0.02, r() < 0.5, 1 / 60 + (i % 3) * 0.004); return [...P]; };
    assert.deepEqual(go(), go());
  });
  await t('walk: micro-benchmark (informational)', () => {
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
};
