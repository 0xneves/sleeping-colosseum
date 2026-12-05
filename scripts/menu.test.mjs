import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TIERS, Q, getTier, setTier, getFlag, setFlag } from '../src/quality.js';
import { next, TITLE, fpsTick } from '../src/ui.js';
import { makeFlora, CAP } from '../src/flora.js';
import { testHall } from '../src/layout.js';
import { evalGridCPU } from '../src/field.js';
import { collide } from '../src/sdf.js';
import { createHash } from 'node:crypto';
import { gridDens, makeDecor } from '../src/decor.js';
import { bakeOpen } from '../src/light.js';
import { VOX, S1_DIMS, S1_ORIGIN, OPEN_STEP } from '../src/quality.js';

const mem = (init) => { const d = { ...init }; return { d, getItem: (k) => (k in d ? d[k] : null), setItem: (k, v) => (d[k] = String(v)) }; };
const boom = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };

export default async (t) => {
  await t('menu.tiers: three tiers, every knob strictly Low < Medium < High, High is the shipped look', () => {
    assert.deepEqual(TIERS, ['Low', 'Medium', 'High']);
    for (const k of ['scale', 'steps', 'nmt', 'flora']) assert.ok(Q.Low[k] < Q.Medium[k] && Q.Medium[k] < Q.High[k], k);
    assert.deepEqual(Q.High, { scale: 1, steps: 24, nmt: 3600, flora: 1 });
  });
  await t('menu.tiers: flora factor 1 is the identical build, Low builds fewer plants within its caps', () => {
    const hall = testHall(1), D = globalThis.__field || evalGridCPU(hall.prims, hall.count, S1_DIMS, S1_ORIGIN, VOX), dens = gridDens(D, S1_DIMS, S1_ORIGIN, VOX);
    const O = bakeOpen(dens, S1_ORIGIN, S1_DIMS.map((d) => d * VOX), OPEN_STEP), dec = makeDecor(hall.prims, hall.count, dens);
    const a = makeFlora(dens, O, dec.inst), b = makeFlora(dens, O, dec.inst, 11, 1), lo = makeFlora(dens, O, dec.inst, 11, Q.Low.flora);
    assert.deepEqual(Array.from(b.inst), Array.from(a.inst));
    assert.ok(lo.inst.length < a.inst.length * 0.6);
    assert.ok(lo.draws.every((d, k) => d[2] <= Math.round(CAP[k] * Q.Low.flora)));
  });
  await t('menu.storage: valid value wins; missing, junk and throwing storage fall back to the device guess', () => {
    assert.equal(getTier(mem({ '97.q': 'Low' }), 8), 'Low');
    assert.equal(getTier(mem({}), 8), 'High');
    assert.equal(getTier(mem({}), 4), 'Medium');
    assert.equal(getTier(mem({}), 2), 'Low');
    assert.equal(getTier(mem({}), undefined), 'Medium');
    for (const j of ['', 'low', 'Med', '{}', 'null', '__proto__']) assert.equal(getTier(mem({ '97.q': j }), 8), 'High', j);
    assert.equal(getTier(boom, 8), 'High');
    assert.equal(getTier(null, 8), 'High');
  });
  await t('menu.storage: setTier round-trips and never throws', () => {
    const s = mem({}); setTier('Medium', s); assert.equal(getTier(s, 8), 'Medium');
    setTier('Low', boom); setTier('Low', null);
  });
  await t('menu.flags: fps defaults off and view bob on; both persist, junk and blocked storage give the default, keys derive from the tier key', () => {
    assert.equal(getFlag('f', 0, mem({})), 0); assert.equal(getFlag('b', 1, mem({})), 1);
    const s = mem({}); setFlag('f', 1, s); setFlag('b', 0, s);
    assert.equal(getFlag('f', 0, s), 1); assert.equal(getFlag('b', 1, s), 0);
    assert.deepEqual(Object.keys(s.d).sort(), ['97.b', '97.f'].sort());
    for (const j of ['', 'true', '2', '__proto__']) assert.equal(getFlag('b', 1, mem({ '97.b': j })), 1, j);
    assert.equal(getFlag('f', 0, boom), 0); assert.equal(getFlag('b', 1, null), 1); setFlag('f', 1, boom); setFlag('f', 1, null);
    setFlag('f', 0, s); assert.equal(getFlag('f', 1, s), 0);
  });
  await t('menu.fps: formatter yields a label at most ~4 times a second with correct fps and ms; main only calls it when on', async () => {
    const s = [0, 0]; let n = 0, last = '';
    for (let i = 1; i <= 600; i++) { const x = fpsTick(s, i * 1000 / 60); if (x) n++, last = x; } // 10 s at 60 fps
    assert.ok(n >= 38 && n <= 40, 'updates ' + n);
    assert.equal(last, '60 fps 16.7 ms');
    const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    assert.match(src, /if \(F\.f\) \{ const x = fpsTick\(/);
    assert.equal(src.split('fpsTick(').length, 2, 'one call site');
    assert.match(readFileSync(new URL('../template.html', import.meta.url), 'utf8'), /<div id=f hidden>/);
  });
  await t('menu.state: start -> playing -> paused -> playing; lock loss pauses; lock error stays', () => {
    assert.equal(next(0, 'lock'), 1);
    assert.equal(next(1, 'unlock'), 2);
    assert.equal(next(2, 'lock'), 1);
    assert.equal(next(0, 'unlock'), 0, 'blur / Esc on the start screen keeps it');
    assert.equal(next(2, 'unlock'), 2);
    for (const s of [0, 1, 2]) assert.equal(next(s, 'err'), s);
    assert.equal(next(2, 'err'), 2, 'refused resume: menu stays, a second click can retry');
  });
  await t('menu.collision: the walker field for the default seed is bit-identical to the golden hash (guards golf of src/sdf.js)', () => {
    const hall = testHall(1), D = globalThis.__field || evalGridCPU(hall.prims, hall.count, S1_DIMS, S1_ORIGIN, VOX), dens = gridDens(D, S1_DIMS, S1_ORIGIN, VOX);
    const c = collide(D, S1_DIMS, S1_ORIGIN, VOX, makeDecor(hall.prims, hall.count, dens));
    assert.equal(c.length, D.length);
    assert.equal(createHash('sha256').update(Buffer.from(c.buffer)).digest('hex').slice(0, 24), 'ec591be7f25bb3c1e65523d3');
  });
  await t('menu.title: the old name is gone everywhere; the working title is one line in one tracked file; template has no name', async () => {
    const { execSync } = await import('node:child_process'), { existsSync } = await import('node:fs');
    const old = new RegExp('hypo' + 'geum', 'i'), files = execSync('git ls-files', { encoding: 'utf8' }).split('\n').filter((f) => f && existsSync(f) && !/\.(png|jpg|ico)$/.test(f));
    const hits = [], named = [];
    for (const f of files) readFileSync(f, 'utf8').split('\n').forEach((l, i) => { if (old.test(l)) hits.push(f + ':' + (i + 1)); if (l.includes(TITLE)) named.push(f + ':' + (i + 1)); });
    assert.deepEqual(hits, []);
    assert.equal(named.length, 1, named.join(' '));
    assert.equal(named[0].split(':')[0], 'src/ui.js');
    if (existsSync('dist/index.html')) assert.ok(!old.test(readFileSync('dist/index.html', 'utf8')));
    assert.ok(!/<title/i.test(readFileSync('template.html', 'utf8')));
  });
};
