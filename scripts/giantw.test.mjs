// The giant's frame wrapper (src/giantw.js) and the pin on the simulation module (src/giant.js, byte-identical to v1's). Pure, Node only.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as g from '../src/giant.js';
import * as w from '../src/giantw.js';
import { settle } from '../src/player.js';

const { X, EV, ST, LIMB, I } = g, DT = 1 / 60, FA = 5.8, E = 45 / 35, TAU = 2 * Math.PI;
const DS = [[0, 0, 0], [31.25, 0.25, -12.5], [-48.75, 3.75, 77.25], [1000.5, 19.25, -1000.25]]; // fy 0, .25 and larger values, with x / z far from the origin
const SCEN = (t) => t < 6 ? [80 + t * 0.7, FA, -6.3] : t < 8 ? [84.2 + (t - 6) * 2.1, FA, -6.3] : t < 40 ? [88.4, FA, -6.3] : [88.4 - (t - 40) * 0.6, FA, -6.3 + (t - 40) * 1.9];
const snap = () => Buffer.concat([X, ST, LIMB, EV].map((a) => Buffer.from(a.buffer.slice(0))));
const f32 = Math.fround;

export default async (t) => {
  await t('giant.js is pinned: sha256 of src/giant.js = the v1 module (97kb-giant@c3b3e4d) plus v2 slice G6 (the ending, mode 5); other differences for v2 go into giantw.js, not into this file', () => {
    const h = createHash('sha256').update(readFileSync(new URL('../src/giant.js', import.meta.url))).digest('hex');
    assert.equal(h, '83ca12a2c5fe06760dc6f7f79b456250c85d299e558bc54104dc274ef0262363');
  });
  await t('giantw: re-exports the very arrays of giant.js, adds no export to giant.js and changes no state shape', () => {
    assert.deepEqual(Object.keys(g).sort(), ['EV', 'I', 'IKA', 'JLIM', 'LIMB', 'RM', 'SH', 'ST', 'X', 'arenaGround', 'collide', 'near', 'reset', 'seek', 'setGround', 'step']);
    assert.ok(w.ST === g.ST && w.LIMB === g.LIMB && w.I === g.I && w.SH === g.SH && w.RM === g.RM);
    const len = [X.length, EV.length, ST.length, LIMB.length, g.SH.length, g.RM.length, g.IKA.length], types = [X, EV, ST, LIMB, g.SH, g.RM, g.IKA].map((a) => a.constructor.name);
    for (const d of DS) { w.setD(d); w.reset(); for (let k = 0; k < 600; k++) w.step(DT, d[0] + 88, d[1] + FA, d[2] - 6.3); w.masses(); w.events(); const p = [d[0] + 100, d[1] + FA, d[2]]; w.collide(p); w.near(p[0], p[2]); }
    assert.deepEqual([X.length, EV.length, ST.length, LIMB.length, g.SH.length, g.RM.length, g.IKA.length], len); assert.deepEqual([X, EV, ST, LIMB, g.SH, g.RM, g.IKA].map((a) => a.constructor.name), types);
    assert.equal(X.length, 17 * 7); assert.equal(w.XW.length, 17 * 7); assert.equal(w.EW.length, 8 * 5);
    w.setD([0, 0, 0]); w.reset();
  });
  await t('giantw: toLocal / toWorld round trip for x, y and z (fy 0, .25 and larger values), in place and fresh', () => {
    for (const d of DS) {
      w.setD(d);
      for (const p of [[0, 0, 0], [88.4, FA, -6.3], [d[0] + 123.456, d[1] + 5.8, d[2] - 9.87], [-3.5, 17.125, 250.75]]) {
        const l = w.toLocal(p), b = w.toWorld(l); for (let a = 0; a < 3; a++) { assert.ok(Math.abs(l[a] - (p[a] - d[a])) < 1e-12, 'local ' + a); assert.ok(Math.abs(b[a] - p[a]) < 1e-9, `round trip ${a} D ${d}`); }
        const o = Float64Array.from(p); w.toLocal(o, o); w.toWorld(o, o); for (let a = 0; a < 3; a++) assert.ok(Math.abs(o[a] - p[a]) < 1e-9, 'in place');
      }
    }
    w.setD([0, 0, 0]);
  });
  await t('giantw: with D = 0 the wrapper equals the bare module bit for bit (state after a long run, masses, events, collide, near)', () => {
    w.setD([0, 0, 0]);
    const run = (step) => { g.reset(); const o = []; for (let k = 0; k < 60 * 60; k++) { const p = SCEN(k * DT); step(DT, p[0], p[1], p[2]); if (k % 301 == 0) o.push(snap()); } o.push(snap()); return o; };
    const A = run(g.step), XA = Float32Array.from(X), B = run(w.step), XB = w.masses(), EB = w.events();
    assert.equal(A.length, B.length); for (let i = 0; i < A.length; i++) assert.ok(A[i].equals(B[i]), 'snapshot ' + i);
    assert.deepEqual(Array.from(XB), Array.from(XA)); assert.deepEqual(Array.from(EB), Array.from(EV));
    const REG = new Float64Array([108, 0, 25, 25 / E]);
    for (let x = 84; x < 124; x += 2.9) for (let z = -14; z < 14; z += 2.3) {
      const a = new Float64Array([x, FA, z]), b = new Float64Array([x, FA, z]), ra = g.collide(a, REG), rb = w.collide(b);
      assert.equal(ra, rb); assert.deepEqual(Array.from(b), Array.from(a), `collide ${x},${z}`); assert.equal(w.near(x, z), g.near(x, z));
    }
    g.reset();
  });
  await t('giantw: with any D the giant is the same giant: stepping at world = local + D gives the identical local state, masses() = X + D, events() = EV + D, near / collide / ground in world', () => {
    for (const d of DS.slice(1)) {
      w.setD(d);
      const Q = (k) => SCEN(k * DT).map((v) => Math.round(v * 64) / 64); // positions on a 1/64 m grid: p + D and - D are exact in f64, so the local state is bit-identical (a general p differs from p + D - D by <= 1 ulp, harmless)
      g.reset(); const A = []; for (let k = 0; k < 60 * 70; k++) { const p = Q(k); g.step(DT, p[0], p[1], p[2]); if (k % 307 == 0) A.push(snap()); } A.push(snap()); const XA = Float32Array.from(X), EA = Float32Array.from(EV);
      w.reset(); const B = []; for (let k = 0; k < 60 * 70; k++) { const p = Q(k); w.step(DT, p[0] + d[0], p[1] + d[1], p[2] + d[2]); if (k % 307 == 0) B.push(snap()); } B.push(snap());
      for (let i = 0; i < A.length; i++) assert.ok(A[i].equals(B[i]), `D ${d}: local snapshot ${i}`);
      const XW = w.masses(), EW = w.events();
      for (let i = 0; i < 17; i++) { for (let a = 0; a < 3; a++) assert.equal(XW[i * 7 + a], f32(XA[i * 7 + a] + d[a])); for (let a = 3; a < 7; a++) assert.equal(XW[i * 7 + a], XA[i * 7 + a]); }
      for (let i = 0; i < 8; i++) { for (let a = 0; a < 3; a++) assert.equal(EW[i * 5 + a], f32(EA[i * 5 + a] + d[a])); assert.equal(EW[i * 5 + 3], EA[i * 5 + 3]); assert.equal(EW[i * 5 + 4], EA[i * 5 + 4]); }
      assert.ok(ST[I.EVN] >= 8, 'the ring was used');
      const REG = new Float64Array([108, 0, 25, 25 / E]); let moved = 0;
      for (let x = 86; x < 130; x += 2.1) for (let z = -16; z < 16; z += 1.9) {
        assert.ok(Math.abs(w.near(x + d[0], z + d[2]) - g.near(x, z)) < 1e-9);
        const a = new Float64Array([x, FA, z]), b = new Float64Array([x + d[0], FA + d[1], z + d[2]]), ra = g.collide(a, REG), rb = w.collide(b);
        assert.equal(ra, rb); for (let q = 0; q < 3; q++) assert.ok(Math.abs(b[q] - d[q] - a[q]) < 1e-9, `collide axis ${q} at ${x},${z} D ${d}`);
        if (a[0] != x || a[2] != z) moved++; else assert.ok(b[0] === x + d[0] && b[1] === FA + d[1] && b[2] === z + d[2], 'an untouched walker is bit-identical (no round-trip rounding)');
      }
      assert.ok(moved > 10, 'the collider moved the walker ' + moved + ' times');
      assert.ok(Math.abs(w.groundAt(90 + d[0], 3 + d[2]) - (d[1] + FA)) < 1e-12 && Math.abs(w.groundAt(100 + d[0], 3 + d[2]) - (d[1] + FA)) < 1e-12);
    }
    w.setD([0, 0, 0]); w.reset();
  });
  await t('giantw: the wake rule in world terms: a walker whose ring radius (hall-local) drops below 24 on the arena floor wakes it on that very step, for every D; r >= 24 never does', () => {
    for (const d of DS) {
      w.setD(d);
      for (const [lx, lz, wake] of [[83.9, -6.3, 0], [84.4, -6.3, 0], [85.5, -6.3, 1], [108 + 23.9, 0, 1], [108 + 24.1, 0, 0], [108, 18.9, 0], [108, 18.5, 1]]) {
        const r = Math.hypot(lx - 108, lz * E); assert.equal(r < 24, !!wake, 'case ' + [lx, lz, r]);
        w.reset(); for (let k = 0; k < 120; k++) w.step(DT, d[0] + lx, d[1] + FA, d[2] + lz); assert.equal(ST[I.MODE] > 0, !!wake, `D ${d} local ${lx},${lz} r ${r.toFixed(2)}`);
      }
      w.reset(); w.step(DT, d[0] + 83.9, d[1] + FA, d[2] - 6.3); assert.equal(ST[I.MODE], 0); w.step(DT, d[0] + 87, d[1] + FA, d[2] - 6.3); assert.equal(ST[I.MODE], 1, 'wakes on the step onto the floor');
      // the walker's world height is irrelevant to the wake (only the ring radius) but a wrong D.y would shift the ground: feet sit on the giant's own floor
      for (let k = 0; k < 60 * 20; k++) w.step(DT, d[0] + 87, d[1] + FA, d[2] - 6.3); assert.ok(ST[I.MODE] >= 2, 'risen');
      assert.ok(Math.abs(ST[I.GA] - FA) < 0.05, 'the body stands on the local floor ' + ST[I.GA]);
    }
    w.setD([0, 0, 0]); w.reset();
  });
  await t('giantw.setGround: a WORLD ground function is seen by the giant as ground - D.y at local points; null restores the analytic arena floor', () => {
    for (const d of DS.slice(1)) {
      w.setD(d); const bump = (x, z) => d[1] + 5.8 + 0.5 * Math.sin((x - d[0]) * 0.35) * Math.cos((z - d[2]) * 0.3); w.setGround(bump); w.reset();
      for (let k = 0; k < 60 * 100; k++) w.step(DT, d[0] + 88, d[1] + FA, d[2] - 6.3);
      for (let i = 0; i < 4; i++) { const o = i * 12, y = LIMB[o + 11], wx = LIMB[o] + d[0], wz = LIMB[o + 1] + d[2]; assert.ok(Math.abs(y + d[1] - bump(wx, wz)) < 1e-9, `limb ${i} ground`); }
      w.setGround(null); w.reset(); for (let i = 0; i < 4; i++) assert.ok(Math.abs(LIMB[i * 12 + 11] - g.arenaGround(LIMB[i * 12], LIMB[i * 12 + 1])) < 1e-12);
    }
    w.setD([0, 0, 0]); w.reset();
  });
  await t('player.settle: exported (its behaviour against the real arena field is in giantwalk.test.mjs)', () => { assert.equal(typeof settle, 'function'); });
};
