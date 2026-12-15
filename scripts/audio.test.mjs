import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { getFlag, setFlag } from '../src/quality.js';
import { score, S, LV, PAD, BELL } from '../src/music.js';

// Music (src/music.js): the score is a pure function of the maze seed; the audio graph is driven here against a recording fake of the Web Audio API (no real sound in Node).
const src = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const mem = (init) => { const d = { ...init }; return { d, getItem: (k) => (k in d ? d[k] : null), setItem: (k, v) => (d[k] = String(v)) }; };
const CEIL = 0.6, LOOK = 4; // design: master level never above 0.6 (and never above 1); notes are scheduled at most 4 s ahead on the audio clock
const freqs = (base) => { const a = []; for (const o of [0, 12]) for (const s of S) a.push(base * 2 ** ((s + o) / 12)); return a; };
const take = (seed, n) => { const nx = score(seed), a = []; while (n-- > 0) a.push(nx()); return a; };

// A recording fake of the parts of AudioContext the module touches. opts: { ctor: constructor throws, on: 'createGain' etc. throws on the nth call (opts.nth), resume: resume throws }
const world = (opts = {}) => {
  const log = [], nodes = [], T = { n: 0, iv: new Map(), to: new Map() }, W = { log, nodes, T, ctx: null };
  const param = (o, p) => {
    let v = 0; const q = { isParam: 1, o, p, get value() { return v; }, set value(x) { v = x; log.push({ op: 'value', o, p, a: [x] }); } };
    for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'setTargetAtTime']) q[m] = (...a) => log.push({ op: m, o, p, a });
    return q;
  };
  const node = (kind, ps = [], extra = {}) => { const o = { kind, to: [], connect(t) { this.to.push(t); }, ...extra }; for (const p of ps) o[p] = param(o, p); nodes.push(o); return o; };
  const calls = {}, may = (n) => { calls[n] = (calls[n] || 0) + 1; if (opts.on == n && calls[n] > (opts.nth || 0)) throw new Error('fake ' + n); };
  W.Ctx = class {
    constructor() { if (opts.ctor) throw new Error('fake ctor'); W.ctx = this; this.currentTime = 0; this.sampleRate = 800; this.destination = { kind: 'dest' }; }
    createGain() { may('createGain'); return node('gain', ['gain']); }
    createOscillator() { may('createOscillator'); return node('osc', ['frequency', 'detune'], { start: (t) => log.push({ op: 'start', t, now: W.ctx.currentTime }), stop: (t) => log.push({ op: 'stop', t }) }); }
    createBiquadFilter() { return node('filter', ['frequency', 'Q']); }
    createConvolver() { return node('conv'); }
    createBuffer(c, L) { return { getChannelData: () => new Float32Array(L) }; }
    suspend() { log.push({ op: 'suspend' }); return opts.rej ? Promise.reject(new Error('rej suspend')) : undefined; }
    resume() { if (opts.resume) throw new Error('fake resume'); log.push({ op: 'resume' }); return opts.rej ? Promise.reject(new Error('rej resume')) : undefined; }
    close() { log.push({ op: 'close' }); return opts.rej ? Promise.reject(new Error('rej close')) : undefined; }
  };
  const keep = ['AudioContext', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'].map((k) => [k, globalThis[k]]);
  W.install = () => {
    globalThis.AudioContext = opts.none ? undefined : W.Ctx;
    globalThis.setInterval = (f) => (T.iv.set(++T.n, f), T.n); globalThis.clearInterval = (i) => T.iv.delete(i);
    globalThis.setTimeout = (f) => (T.to.set(++T.n, f), T.n); globalThis.clearTimeout = (i) => T.to.delete(i);
  };
  W.restore = () => { for (const [k, v] of keep) globalThis[k] = v; };
  W.tick = () => { for (const f of [...T.iv.values()]) f(); }; // the 1 s interval
  W.timeouts = () => { for (const [i, f] of [...T.to]) (T.to.delete(i), f()); }; // every pending timeout fires (the 800 ms suspend)
  W.master = () => nodes.find((n) => n.kind == 'gain' && n.to.some((t) => t.kind == 'dest'));
  W.mlog = () => log.filter((e) => e.o && e.o === W.master());
  return W;
};
let uid = 0;
const load = () => import('../src/music.js?run=' + ++uid);
// One full session: prime, play 20 s, pause, 20 idle s, resume 10 s, ending fade 0.5 then 0, pause with a fade call, resume, restore.
const session = async (opts) => {
  const w = world(opts), m = await load(), mk = {};
  w.install();
  try {
    m.prime(7); mk.primed = w.log.length;
    m.mOn(1); for (let s = 1; s <= 20; s++) (w.ctx.currentTime = s), w.tick();
    mk.played = w.log.length;
    m.mOn(0); mk.pause = w.log.length; w.timeouts(); mk.suspended = w.log.length;
    for (let s = 21; s <= 40; s++) (w.ctx.currentTime = s), w.tick();
    mk.idle = w.log.length;
    m.mOn(1); mk.resume = w.log.length; for (let s = 41; s <= 50; s++) (w.ctx.currentTime = s), w.tick();
    mk.again = w.log.length;
    m.mFade(0.5); mk.half = w.log.length; m.mFade(0); mk.end = w.log.length;
    m.mOn(0); mk.p2 = w.log.length; m.mFade(0.3); mk.fadeWhilePaused = w.log.length; m.mOn(1); mk.back = w.log.length; m.mFade(1); mk.full = w.log.length;
  } finally { w.restore(); }
  return { w, m, mk };
};

export default async (t) => {
  await t('audio.score.determinism: one score per seed, different seeds differ, odd seeds are fine', () => {
    assert.deepEqual(take(7, 200), take(7, 200));
    assert.notDeepEqual(take(7, 40), take(8, 40));
    assert.notDeepEqual(take(0, 40), take(4294967295, 40));
    for (const s of [0, 1, 4294967295, NaN, 2 ** 40]) for (const e of take(s, 300)) assert.ok(Number.isFinite(e.f) && Number.isFinite(e.t), String(s));
  });
  await t('audio.score.time: events in time order; pad gaps in [7, 11), bell gaps in [3, 8); a pad at 0 and a bell at 3 begin', () => {
    for (const seed of [1, 2, 99, 123456]) {
      const ev = take(seed, 600), last = [null, null], gaps = [[], []];
      for (let i = 0; i < ev.length; i++) { if (i) assert.ok(ev[i].t >= ev[i - 1].t, 'ordered'); const p = last[ev[i].v]; if (p !== null) gaps[ev[i].v].push(ev[i].t - p); last[ev[i].v] = ev[i].t; }
      assert.deepEqual([ev.find((e) => e.v == 0).t, ev.find((e) => e.v == 1).t], [0, BELL[1]]);
      for (const [v, [, lo, sp]] of [[0, PAD], [1, BELL]]) { assert.ok(gaps[v].length > 50); for (const g of gaps[v]) assert.ok(g >= lo - 1e-9 && g < lo + sp + 1e-9, 'voice ' + v + ' gap ' + g); }
      assert.deepEqual([PAD.slice(1), BELL.slice(1)], [[7, 4], [3, 5]], 'the designed gaps: pad 7-11 s, bell 3-8 s');
    }
  });
  await t('audio.score.notes: every note in the A minor pentatonic over two octaves, both octaves reached, a voice never repeats a note', () => {
    for (const seed of [1, 5, 77, 31337]) {
      const ev = take(seed, 2000), ok = [freqs(PAD[0]), freqs(BELL[0])], last = [0, 0], oct = [new Set(), new Set()];
      for (const e of ev) {
        assert.ok(ok[e.v].some((f) => Math.abs(f / e.f - 1) < 1e-9), 'voice ' + e.v + ' note ' + e.f + ' is out of the scale');
        assert.notEqual(e.f, last[e.v], 'immediate repeat'); last[e.v] = e.f; oct[e.v].add(e.f >= [PAD[0], BELL[0]][e.v] * 2 - 1e-9);
      }
      assert.deepEqual([oct[0].size, oct[1].size], [2, 2], 'low and high octave are both visited');
    }
    assert.deepEqual(S, [0, 3, 5, 7, 10]);
  });
  await t('audio.graph.ceiling: the master level never above 0.6 (cap 1), every voice gain at most 1 (the LFO depth, a pitch amount, excepted)', async () => {
    const { w } = await session(), m = w.master();
    assert.ok(m && LV <= CEIL && LV <= 1);
    const lfo = w.nodes.filter((n) => n.kind == 'gain' && n.to.some((x) => x.isParam));
    assert.equal(lfo.length, 1);
    let nset = 0;
    for (const e of w.log) if (e.p == 'gain' && e.o !== lfo[0]) for (const a of e.a.slice(0, 1)) { if (typeof a != 'number') continue; nset++; assert.ok(a >= 0 && a <= (e.o === m ? CEIL : 1) + 1e-12, e.op + ' ' + a + ' on ' + (e.o === m ? 'master' : 'a voice')); }
    for (const e of w.log) if (e.p == 'gain' && e.op == 'linearRampToValueAtTime') assert.ok(e.a[0] <= 0.05, 'voice peak');
    assert.ok(nset > 20, 'level settings seen: ' + nset);
  });
  await t('audio.graph.ramps: the master is created silent, then every level change is a ramp (no direct step while sounding)', async () => {
    const { w } = await session(), ml = w.mlog();
    assert.deepEqual([ml[0].op, ml[0].a[0]], ['value', 0], 'created at 0');
    assert.ok(ml.length > 5);
    for (const e of ml.slice(1)) assert.equal(e.op, 'setTargetAtTime', 'no direct set');
    for (const e of ml.slice(1)) assert.ok(e.a[2] >= 0.05 && e.a[2] <= 0.8, 'time constant ' + e.a[2] + ': slow enough for no click');
    assert.equal(w.log.indexOf(ml[0]) < w.log.findIndex((e) => e.op == 'start'), true, 'silent before anything sounds');
  });
  await t('audio.schedule.lookahead: notes start on the audio clock at most 4 s ahead, in the future, every oscillator is stopped, voices are many', async () => {
    const { w, mk } = await session(), st = w.log.filter((e) => e.op == 'start' && e.t !== undefined), sp = w.log.filter((e) => e.op == 'stop');
    assert.ok(st.length > 10, 'oscillators started ' + st.length);
    for (const e of st) assert.ok(e.t > e.now && e.t <= e.now + LOOK + 1e-9, 'start ' + e.t + ' at clock ' + e.now);
    assert.equal(sp.length, st.length, 'every voice oscillator stops by itself (the one LFO runs for the life of the context)'); assert.ok(sp.every((e) => e.t > 0));
    assert.ok(mk.played > mk.primed);
  });
  await t('audio.pause: pause ramps to 0 then suspends; nothing is scheduled while paused; resume wakes it and the music goes on', async () => {
    const { w, mk } = await session(), at = (a, b) => w.log.slice(a, b);
    const down = at(mk.played, mk.pause).filter((e) => e.o === w.master()); assert.deepEqual([down.length, down[0].op, down[0].a[0]], [1, 'setTargetAtTime', 0]);
    assert.ok(at(mk.pause, mk.suspended).some((e) => e.op == 'suspend'), 'suspend after the ramp');
    assert.equal(at(mk.played, mk.pause).filter((e) => e.op == 'suspend').length, 0, 'not before the ramp has run');
    assert.equal(at(mk.suspended, mk.idle).filter((e) => e.op == 'start').length, 0, '20 clock seconds paused: no note scheduled');
    assert.equal(at(mk.idle, mk.resume).filter((e) => e.op == 'resume').length, 1);
    assert.ok(at(mk.resume, mk.again).filter((e) => e.op == 'start').length > 0, 'after resume the music is scheduled again');
    assert.equal(at(mk.idle, mk.resume).filter((e) => e.o === w.master())[0].a[0], LV, 'back to the normal level');
    assert.equal(w.log.filter((e) => e.op == 'close').length, 0, 'a healthy session never closes the context');
  });
  await t('audio.ending: the fade follows the screen (0 means silence, 1 restores), a paused page is not raised by it', async () => {
    const { w, mk } = await session(), at = (a, b) => w.log.slice(a, b).filter((e) => e.o === w.master());
    const h = at(mk.again, mk.half), z = at(mk.half, mk.end);
    assert.deepEqual([h.length, h[0].op, +h[0].a[0].toFixed(9)], [1, 'setTargetAtTime', LV * 0.5]);
    assert.deepEqual([z.length, z[0].op, z[0].a[0]], [1, 'setTargetAtTime', 0]); assert.ok(z[0].a[2] <= 0.1, 'it goes quiet within a few frames');
    assert.equal(at(mk.p2, mk.fadeWhilePaused).length, 0, 'a fade value while paused changes nothing on the master');
    assert.equal(+at(mk.fadeWhilePaused, mk.back)[0].a[0].toFixed(9), +(LV * 0.3).toFixed(9), 'resume plays at the level the ending has reached');
    assert.equal(at(mk.back, mk.full)[0].a[0], LV, 'a respawn (fade 1) restores the normal level');
  });
  await t('audio.safety.runtime: no AudioContext, a throwing constructor, a graph that fails half way, a failing resume: nothing throws and the context is closed or never made', async () => {
    for (const [n, o] of [['none', { none: 1 }], ['ctor', { ctor: 1 }], ['graph', { on: 'createGain', nth: 2 }], ['osc', { on: 'createOscillator' }], ['resume', { resume: 1 }]]) {
      const w = world(o), m = await load(); w.install();
      try {
        m.prime(3); m.mOn(1); for (let s = 1; s < 6; s++) (w.ctx && (w.ctx.currentTime = s)), w.tick(); m.mFade(0.4); m.mOn(0); w.timeouts(); m.mOn(1); m.mFade(1); m.prime(4);
      } catch (e) { assert.fail(n + ' threw: ' + e.message); } finally { w.restore(); }
      assert.equal(w.T.iv.size, 0, n + ': no interval left running');
      if (w.ctx) assert.ok(w.log.some((e) => e.op == 'close'), n + ': a broken context is closed (silence, not a stuck tone)');
    }
  });
  await t('audio.safety.promises: resume, suspend and close that REJECT leave no unhandled rejection (the harness counts them as failures); a non-promise return is fine too', async () => {
    const seen = [], h = (e) => seen.push(String(e && e.message)); process.on('unhandledRejection', h);
    try {
      for (const o of [{ rej: 1 }, { rej: 1, on: 'createOscillator' }]) { // healthy session with rejecting resume/suspend; then a failure whose close() rejects
        const w = world(o), m = await load(); w.install();
        try { m.prime(2); m.mOn(1); (w.ctx.currentTime = 1), w.tick(); m.mOn(0); w.timeouts(); m.mOn(1); } finally { w.restore(); }
        assert.ok(w.log.some((e) => e.op == (o.on ? 'close' : 'suspend')), 'the rejecting call really ran');
      }
      await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
    } finally { process.off('unhandledRejection', h); }
    assert.deepEqual(seen, []);
  });
  await t('audio.safety.entry (by text: main.js is one top-level-await module, no seam): prime is the first of a comma expression in lock, so the lock request always runs; every export is wrapped', () => {
    const main = src('src/main.js'), mu = src('src/music.js');
    assert.match(main, /const lock = \(\) => \(prime\(seed\), Promise\.resolve\(canvas\.requestPointerLock\(\)\)\.catch\(\(\) => 0\)\);/);
    for (const f of ['prime', 'mOn', 'mFade']) assert.match(mu, new RegExp('export const ' + f + ' = sf\\('), f + ' is wrapped');
    assert.match(mu, /const tick = sf\(/); assert.match(mu, /setTimeout\(sf\(/);
    assert.match(mu, /const sf = \(f\) => \(\.\.\.a\) => \{ try \{ return f\(\.\.\.a\); \} catch \{/);
    const go = main.slice(main.indexOf('const go = (e) => {'), main.indexOf('window.__tp'));
    assert.ok(go.indexOf('st = n;') > 0 && go.indexOf('st = n;') < go.indexOf('mOn('), 'the state is already playing when the music is asked for');
  });
  await t('audio.menu: one Music row, after FPS and before Quality, Off | On, default On, stored under 97.m; the FPS key still reads row 1', () => {
    const main = src('src/main.js'), rows = main.slice(main.indexOf('const ui = initUI('), main.indexOf("['WASD:Move'"));
    assert.equal((main.match(/tog\('m', 'Music'\)/g) || []).length, 1);
    const [b, f, m, q] = ["tog('b'", "tog('f'", "tog('m', 'Music')", "['Quality'"].map((s) => rows.indexOf(s));
    assert.ok(b >= 0 && b < f && f < m && m < q, 'order: bob, FPS, Music, Quality');
    assert.match(main, /m: getFlag\('m', 1\)/); assert.match(main, /o\.querySelectorAll\('\.q'\)\[1\]\.children/, 'FPS is still row index 1');
    const s = mem({}); assert.equal(getFlag('m', 1, s), 1); setFlag('m', 0, s); assert.deepEqual(s.d, { '97.m': '0' }); assert.equal(getFlag('m', 1, s), 0); setFlag('m', 1, s); assert.equal(getFlag('m', 0, s), 1);
    assert.equal((main.match(/'Music'/g) || []).length, 1, 'the one new word on screen');
  });
  await t('audio.wiring: the on/off call sits in the state change of go (after paused is set), the ending hook sits next to the opacity write in the non-fly branch', () => {
    const main = src('src/main.js');
    assert.match(main, /if \(n != st\) \{ st = n; ui\(n\); resize\(\);[^\n]*if \(\(paused = \+\(n != 1\)\)\) document\.exitPointerLock\(\); mOn\(F\.m && !paused\); \}/);
    const fr = main.slice(main.indexOf('const frame = (now)')), ip = fr.indexOf('if (!paused) {'), pb = fr.slice(ip), nf = pb.slice(pb.indexOf('} else {', pb.indexOf('if (fly) {')));
    const w = nf.indexOf("canvas.style.opacity = E < 0 ? ''"), h = nf.indexOf('mFade(+(canvas.style.opacity || 1));');
    assert.ok(w > 0 && h > w && h - w < 160 && nf.indexOf('ba = lp(') > h, 'right after the opacity write, before the bob');
    assert.equal((main.match(/mFade\(/g) || []).length, 1); assert.equal((main.match(/mOn\(/g) || []).length, 1); assert.equal((main.match(/prime\(/g) || []).length, 1);
    assert.match(main, /import \{ prime, mOn, mFade \} from '\.\/music\.js';/);
  });
  await t('audio.rules: music.js has no script processor, worklet, fetch, element audio, network or per-frame call, no text of its own; the only repeating timer is one 1 s interval; the build carries it', () => {
    const mu = src('src/music.js'), code = mu.replace(/\/\/.*$/gm, '');
    for (const w of ['ScriptProcessor', 'createScriptProcessor', 'AudioWorklet', 'fetch', 'new Audio(', 'http', 'requestAnimationFrame', 'XMLHttpRequest', 'document', 'window']) assert.ok(!code.includes(w), w);
    assert.equal((code.match(/setInterval\(/g) || []).length, 1); assert.match(code, /setInterval\(tick, 1e3\)/);
    assert.deepEqual(code.match(/['"`]/g), ["'", "'"], 'only the import path is a string: no word the visitor could read');
    assert.ok(LV <= CEIL);
    if (existsSync(new URL('../dist/index.html', import.meta.url))) { const h = src('dist/index.html'); assert.ok(h.includes('2654435761') && h.includes('Music'), 'the release carries the module and the row'); }
  });
};
