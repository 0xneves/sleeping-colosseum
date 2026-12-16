// G4: the giant is solid and felt, as the PAGE runs it (giantw.frame = v1 main.js 154-161, the footfall tremor = v1 main.js 169-173, the respawn reset). The page's per-frame block is the pure function giantw.frame, so these tests run the very code path main.js runs (collide, then settle, freeze / hold on failure); main.js itself is pinned by its text (the browser loop cannot run here).
// Ported / adapted from 97kb-giant/scripts/giantflow.test.mjs: release (the build ships the giant and no DEV entry), pause (the giant and its tremor only while no menu is open), tremor wiring. New: push, safety, bit-identity, respawn, tremor numbers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { gate } from '../src/stream.js';
import { sdfLid, sdfCap, sdfPlugs } from '../src/sdf.js';
import { SECTOR, FA } from '../src/arena.js';
import { respawnA, worldBox } from '../src/rooms.js';
import * as g from '../src/giant.js';
import * as gw from '../src/giantw.js';
import * as gx from '../src/giantgfx.js';
import * as pl from '../src/player.js';
import { world, picks } from './undercroft.test.mjs';
import { clear } from './giantwalk.test.mjs';

const { ST, I, EV } = g, DT = 1 / 60, main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const body = (s, at) => { let d = 0, i = s.indexOf('{', at); const a = i; for (; i < s.length; i++) { if (s[i] == '{') d++; else if (s[i] == '}' && !--d) break; } return s.slice(a, i + 1); }; // the {...} block opening at/after `at`
const place = (D, x, y, z) => { pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [D[0] + x, D[1] + y, D[2] + z]; pl.P[11] = pl.P[1] + pl.EYE; for (let i = 0; i < 40; i++) pl.step(0, 0, 0, 0, 0, DT); };
const frame = (run = 1, settle = pl.settle) => gw.frame(DT, pl.P, settle, run, pl.rc); // the page's call, the walker's own step excluded
const build = (...x) => spawnSync(process.execPath, ['build.mjs', '--out', 'dist/.giantpage.html', ...x], { encoding: 'utf8' });

export default async (t) => {
  const A = picks()[0], w = world(A.m, 2), D = w.D, rs = respawnA(A.m); gw.setD(D); gw.setGround(null); gw.reset(); pl.setWorld(worldBox(A.m), [3, 1, 4], rs.p, rs.x);
  const wake = () => { place(D, 88, FA, -6.3); gw.reset(); for (let k = 0; k < 60 * 30; k++) assert.equal(frame(1), 1, 'unfrozen while the walker waits at the mouth'); assert.ok(ST[I.MODE] >= 1, 'woken'); };
  await t('giantpage push: a walker standing inside a plinth of the standing giant is pushed out by the page\'s own block (collide, then settle): clear of every mass, not in rock, the giant keeps running', () => {
    wake(); gw.seek(60, D[0] + 100, D[1] + FA, D[2]); gw.masses(); let n = 0;
    for (let i = 0; i < 4; i++) {
      const b = (7 + 3 * i) * 7; place(D, 88, FA, -6.3); frame(1); // a valid spot first (GP)
      pl.P[0] = gw.XW[b]; pl.P[1] = D[1] + FA; pl.P[2] = gw.XW[b + 2]; pl.P[3] = pl.P[4] = pl.P[5] = 0; // the walker's step put it in the plinth
      const T0 = ST[I.T], p0 = [pl.P[0], pl.P[2]], r = frame(1); gw.masses(); n++;
      assert.equal(r, 1, 'resolved, not frozen'); assert.ok(ST[I.T] > T0, 'the giant ran');
      assert.ok(Math.hypot(pl.P[0] - p0[0], pl.P[2] - p0[1]) > 0.3 || pl.P[1] > D[1] + FA + 0.1, 'pushed out (sideways) or lifted onto it: plinth ' + i);
      assert.ok(clear(pl.P[0], pl.P[1], pl.P[2]) > -0.01, 'clear of every mass: ' + clear(pl.P[0], pl.P[1], pl.P[2]).toFixed(3));
      assert.equal(pl.settle(), 0, 'not in rock after the push (settle is a fixed point)');
    }
    assert.equal(n, 4);
  });
  await t('giantpage safety: an unresolved push (settle fails) puts the walker back on its last valid spot with no speed and freezes the giant for that frame (v1: gok = 0), then it runs again; the push is only resolved through settle', () => {
    wake(); place(D, 88, FA, -6.3); frame(1); const gp = [...gw.GP]; gw.seek(60, D[0] + 88.4, D[1] + FA, D[2] - 6.3); gw.masses(); const b = 7 * 7; // the walker the giant held at (hall-local 100, 0) is under 4 m of it at 60 s, which now begins the one-way ending (it does not freeze on a bad frame, see giantend.test.mjs): a walker held at 10 m keeps the giant in its hold
    pl.P[0] = gw.XW[b]; pl.P[2] = gw.XW[b + 2]; pl.P[3] = 3; pl.P[4] = 0; pl.P[5] = 2; let calls = 0;
    assert.equal(frame(1, () => (calls++, 1)), 0, 'frozen'); assert.equal(calls, 1, 'settle is asked exactly once when the collider moved the walker');
    assert.deepEqual([pl.P[0], pl.P[1], pl.P[2], pl.P[3], pl.P[4], pl.P[5]], [gp[0], gp[1], gp[2], 0, 0, 0], 'the last valid spot, no speed');
    const T0 = ST[I.T]; assert.equal(frame(1, () => assert.fail('no push, no settle')), 1); assert.equal(ST[I.T], T0, 'the frozen frame does not step the giant'); frame(1); assert.ok(ST[I.T] > T0, 'it runs again');
    let calls2 = 0; place(D, 88, FA, -6.3); frame(1, () => (calls2++, 0)); assert.equal(calls2, 0, 'settle is not called when nothing moved the walker');
  });
  await t('giantpage identity: while the giant does not run (hall, maze, a clear walker) the block leaves the walker bit-identical (no collide round trip), tracks the last valid spot, and a frozen flag is dropped', () => {
    place(D, 88, FA, -6.3); const s = [...pl.P]; gw.reset(); assert.equal(frame(0), 0); assert.deepEqual([...pl.P], s); assert.deepEqual([...gw.GP], s.slice(0, 3), 'GP follows the walker');
    wake(); gw.seek(60, D[0] + 100, D[1] + FA, D[2]); place(D, 88, FA, -6.3); const q = [...pl.P]; assert.ok(gw.near(pl.P[0], pl.P[2]) > 3, 'clear of the giant: ' + gw.near(pl.P[0], pl.P[2])); assert.equal(frame(1), 1); assert.deepEqual([...pl.P], q, 'a walker the giant cannot touch is untouched, bit for bit');
    pl.P[0] = gw.XW[7 * 7]; pl.P[2] = gw.XW[7 * 7 + 2]; frame(1, () => 1); assert.equal(frame(0), 0); assert.equal(frame(1), 1, 'the freeze does not outlive the frames the giant ran');
  });
  await t(`giantpage respawn: a walker thrown out of the world box respawns at the arena pose (beyond hall-local x ${respawnA(A.m).x - D[0]}) or the maze spawn; either way the giant is dormant again on the next block, the arena pose is ring r >= 24 (outside the wake radius, 15..30 m from the nearest mass) and does not wake it`, () => {
    wake(); gw.seek(60, D[0] + 100, D[1] + FA, D[2]); assert.ok(ST[I.MODE] >= 1); const rc0 = pl.rc;
    pl.P[0] = D[0] + 100; pl.P[1] = 99; pl.step(0, 0, 0, 0, 0, DT); assert.ok(pl.rc > rc0, 'the player counts the respawn'); // far above the box: respawn beyond ra.x
    assert.deepEqual([pl.P[0], pl.P[1], pl.P[2]].map((v, i) => +(v - D[i]).toFixed(3)), SECTOR.A.rs, 'arena pose');
    assert.equal(frame(1), 1); assert.equal(ST[I.MODE], 0, 'dormant'); assert.equal(ST[I.P], 0); const rr = Math.hypot(pl.P[0] - D[0] - 108, (pl.P[2] - D[2]) * 45 / 35); assert.ok(rr >= 24 && rr < 25, 'ring ' + rr);
    const nr = gw.near(pl.P[0], pl.P[2]); assert.ok(nr > 15 && nr < 30, 'nearest mass ' + nr);
    const s = [...pl.P]; for (let k = 0; k < 240; k++) frame(1); assert.equal(ST[I.MODE], 0, 'standing at the arena pose does not wake it'); assert.deepEqual([...pl.P], s, 'and nothing shoved the walker');
    wake(); pl.P[0] = D[0] + 10; pl.P[1] = 99; pl.step(0, 0, 0, 0, 0, DT); assert.deepEqual([pl.P[0], pl.P[1], pl.P[2]], [3, 1, 4], 'maze spawn'); // the giant does not run there (x < 60), the reset still happens
    assert.equal(frame(0), 0); assert.equal(ST[I.MODE], 0, 'dormant after a maze respawn'); assert.equal(ST[I.T], 0, 'a fresh clock');
    const rcN = pl.rc; frame(1); frame(1); assert.equal(pl.rc, rcN, 'no further resets without a respawn'); // (a reset every frame would hold the clock at 0)
    assert.ok(ST[I.T] > 0);
  });
  await t('giantpage tremor: the numbers (peak camera offset at 5 m and 20 m of a footfall, 6.5 Hz for ~1.2 s, never beyond 1.75 x gain), never moves the walker, harmless to the camera (eye 1.7 m above the feet)', () => {
    wake(); for (let k = 0; k < 60 * 40; k++) frame(1); // the standing walker is circled by the walking giant: footfalls fill the ring
    const o = new Float64Array(3), ev = []; for (let k = 0; k < 8; k++) if (EV[k * 5 + 4] > 0) ev.push(k);
    assert.ok(ev.length >= 4, 'footfalls in the ring: ' + ev.length); const peak = { 5: [0, 0, 0], 20: [0, 0, 0] }, S = [];
    for (const k of ev) { S.push(EV[k * 5 + 4]); for (const d of [5, 20]) for (let age = 0; age < 1.5; age += 0.002) { gx.tremor(o, EV[k * 5 + 3] + age, EV[k * 5] + d, EV[k * 5 + 2]); for (let j = 0; j < 3; j++) peak[d][j] = Math.max(peak[d][j], Math.abs(o[j])); } }
    console.log(`     giantpage tremor: footfall strengths ${S.map((s) => s.toFixed(2)).join(' ')}; peak at 5 m: ${(peak[5][0] * 1000).toFixed(1)} mm vertical, ${(peak[5][1] * 57.3).toFixed(3)} deg pitch, ${(peak[5][2] * 57.3).toFixed(3)} deg yaw; at 20 m: ${(peak[20][0] * 1000).toFixed(1)} mm, ${(peak[20][1] * 57.3).toFixed(3)} deg, ${(peak[20][2] * 57.3).toFixed(3)} deg`);
    assert.ok(peak[5][0] > 0.004 && peak[5][0] <= 0.022 * 1.75 + 1e-12, 'felt at 5 m: ' + peak[5][0]); assert.ok(peak[20][0] < peak[5][0] * 0.5 && peak[20][0] > 0, 'falls with distance: ' + peak[20][0]);
    for (const d of [5, 20]) { assert.ok(peak[d][0] <= 0.0385 + 1e-12 && peak[d][1] <= 0.00788 + 1e-9 && peak[d][2] <= 0.004375 + 1e-9, 'inside the clamp'); }
    assert.ok(pl.EYE - 0.0385 > 1.6, 'the eye cannot reach the floor or the capsule top');
    const s = [...pl.P]; gx.tremor(o, ST[I.T], pl.P[0] - D[0], pl.P[2] - D[2]); assert.deepEqual([...pl.P], s, 'tremor reads the walker, never writes it');
    g.reset(); gx.tremor(o, 1e3, 100, 0); assert.deepEqual([...o], [0, 0, 0], 'zero with no footfall');
  });
  await t('giantpage wiring: main.js runs gw.frame once, inside the unpaused non-fly walker branch, after the walker\'s own step, with the arena-drawn and x > 60 condition and the respawn count; the tremor is applied around draw only, from the LOCAL camera, never to the walker, zero when paused / flying / frozen; no raw giant step in the page', () => {
    const fr = body(main, main.indexOf('const frame = (now)')), ip = fr.indexOf('if (!paused) {'), ib = body(fr, ip);
    assert.equal((fr.match(/gFrame\(/g) || []).length, 1, 'one giant block'); assert.ok(ib.includes('gFrame('), 'it sits inside if (!paused)'); assert.ok(!/gStep\(/.test(main.replace(/window\.__gs = .*\n/, '')), 'no unguarded raw giant step (the harness hook __gs, outside the loop, is the one allowed use)');
    assert.ok(ib.indexOf('gFrame(') > ib.indexOf('sr0 && step(') && ib.indexOf('gFrame(') < ib.indexOf('ba = lp('), 'after the walker step, before the camera is built');
    assert.ok(ib.slice(ib.indexOf('} else {')).includes('gFrame('), 'in the walking (not flying) branch');
    assert.match(ib, /gl = gFrame\(dt, P, settle, sr0 && rooms\.has\(aid\) && P\[0\] - gD\[0\] > 60, rc\);/, 'condition + settle + respawn count');
    assert.match(fr, /gl && !paused && !fly \? tremor\(TR, ST\[GI\.T\], cam\.p\[0\] - gD\[0\], cam\.p\[2\] - gD\[2\]\) : TR\.fill\(0\);/, 'the LOCAL camera, zero otherwise');
    const a = fr.indexOf('cam.p[1] += TR[0]; cam.pitch += TR[1]; cam.yaw += TR[2];'), d = fr.indexOf('const k = busy ? 0 : draw(cam);'), u = fr.indexOf('cam.p[1] -= TR[0]; cam.pitch -= TR[1]; cam.yaw -= TR[2];');
    assert.ok(a > 0 && a < d && d < u, 'offset, draw, undo'); assert.ok(!/P\[\d\][^;\n]*TR\[/.test(fr), 'the tremor never touches the walker');
    assert.ok(fr.indexOf('tremor(') > ip + ib.length, 'computed after the simulation branch');
    assert.match(fr, /const dt = mmin\(\(now - last\) \/ 1000, 0\.05\); last = now;/, 'dt capped; the clock advances every frame, menus included: no jump on resume'); assert.ok(fr.indexOf('last = now') < ip);
    assert.match(main, /paused = \+!dbgc/, 'the page starts paused (the start screen)'); assert.match(main, /paused = \+\(n != 1\)/, 'paused whenever the menu state is not "playing"'); assert.match(main, /addEventListener\('blur', \(\) => go\('unlock'\)\)/);
    const gsrc = readFileSync(new URL('../src/giant.js', import.meta.url), 'utf8'); assert.equal((gsrc.match(/S\[0\] \+= /g) || []).length, 1, 'the giant clock advances in step() only (the tremor reads nothing else)');
    assert.match(main, /import \{ P, step, setWorld, settle, rc,/); assert.match(main, /import \{ tremor \} from '\.\/giantgfx\.js'/);
  });
  await t('giantpage ending (T10, by text: the page logic is inline, factoring it would cost bytes): freeze, fade 6..9, one navigation after 9.5, clear, all inside the unpaused non-fly branch after the giant\'s frame call, reading only ST[1] and ST[56]', () => {
    const fr = body(main, main.indexOf('const frame = (now)')), ip = fr.indexOf('if (!paused) {'), pb = body(fr, ip), fi = pb.indexOf('if (fly) {'), nf = pb.slice(pb.indexOf('} else {', fi)), gi = nf.indexOf('gFrame('), ei = nf.indexOf('const E = ST[1] > 4 ? ST[56] : -1;');
    assert.ok(ip > 0 && gi > 0 && ei > gi, 'the ending block sits in the non-fly branch of if (!paused), after gFrame');
    assert.ok(pb.indexOf('if (fly) {') < pb.indexOf('const E = ST[1]') && !body(pb, fi).includes('ST[56]'), 'not in the fly branch');
    const st = [...nf.matchAll(/ST\[([^\]]+)\]/g)].map((m) => m[1]).filter((x) => x != 'GI.T'); assert.deepEqual([...new Set(st)].sort(), ['1', '56'], 'only the literals');
    assert.match(nf, /canvas\.style\.opacity = E < 0 \? '' : mmax\(0, mmin\(1, \(9 - E\) \/ 3\)\)/, 'opacity 1 up to E = 6, linear to 0 at E = 9, cleared outside the ending');
    assert.match(nf, /if \(E > 9\.5 && !nv\) nv = location\.href = seedUrl\(location, crypto\.getRandomValues\(new Uint32Array\(1\)\)\[0\]\)/, 'once, E > 9.5, a fresh seed');
    assert.match(nf, /if \(E >= 0 \|\| canvas\.style\.opacity\)/, 'the style is written only while the ending runs or a fade has to be cleared');
    assert.match(main, /addEventListener\('pageshow', \(e\) => e\.persisted && location\.reload\(\)\);/, 'Back from the new maze restores this page from the back/forward cache black and frozen: a restored page reloads');
    assert.match(pb, /const en = ST\[1\] > 4, fw = en \? 0 : .*rt = en \? 0 : /); assert.match(pb, /cam\.yaw, !en && keys\.Space, !en && \(keys\.ShiftLeft \|\| keys\.ShiftRight\), dt\)/, 'the walker\'s input is zero in the ending');
    const mm = main.indexOf("addEventListener('mousemove'"); assert.ok(mm > 0); const mh = main.slice(mm, main.indexOf('});', mm)); assert.match(mh, /if \(document\.pointerLockElement !== canvas\) return;/, 'mouse look needs the pointer lock and nothing else'); assert.ok(!mh.includes('ST['), 'mouse look is free in the ending: the handler does not read the giant (the walker\'s move, run and jump stay frozen, asserted above)');
    assert.ok(!/setTimeout|setInterval/.test(nf), 'no timers'); assert.match(readFileSync(new URL('../template.html', import.meta.url), 'utf8'), /html,body\{[^}]*background:#000[;}]/, 'black behind the canvas');
  });
  await t('giantpage release: the release build ships the giant (sim, wrapper, gfx, shader) with collision and tremor, none of the DEV entries (v1\'s list, v2\'s names); the dev build still has them', () => {
    const r = build(), h = readFileSync(new URL('../dist/.giantpage.html', import.meta.url), 'utf8');
    assert.equal(r.status, 0, r.stderr); assert.ok(/total .*\(release/.test(r.stdout), r.stdout.slice(-200));
    for (const m of ['giant.js', 'giantw.js', 'giantgfx.js', 'giantsh.js']) assert.ok(new RegExp('src/' + m + ': [1-9]\\d*').test(r.stdout), m + ' is in the bundle');
    for (const bad of [/__bench/, /__dbg/, /__off/, /__dtry/, /["']dbg["']/, /\bFRZ\b/, /\bEVN\b/, /\bHTOP\b/, /\bNEAR\b/]) assert.ok(!bad.test(h), String(bad) + ' must not ship'); // (the harness hooks __tp / __go / __gs / __ready are shipped by design since the hall slices)
    assert.ok(/ST\[1\]>4/.test(h.replace(/\s/g, '')) || /\[1\] ?> ?4/.test(h), 'the ending freeze ships'); assert.ok(/\[1\]>4\?\w+\[56\]:-1;/.test(h) && /\.style\.opacity=\w+<0\?"":/.test(h) && /\w+>9\.5&&!\w+&&\(\w+=location\.href=\w+\(location,crypto\.getRandomValues\(new Uint32Array\(1\)\)\[0\]\)\)/.test(h), 'the fade and the once-guarded navigation ship (minified shape)'); assert.ok(!/<[^>]*>[^<]*(game over|the end|you win)[^<]*</i.test(h), 'no words added');
    const d = build('--dev'), hd = readFileSync(new URL('../dist/.giantpage.html', import.meta.url), 'utf8');
    assert.equal(d.status, 0, d.stderr); assert.ok(/\bFRZ\b/.test(hd) && /__dbg/.test(hd) && hd.length > h.length, 'the dev build keeps the DEV slots'); build(); // leave the release build in the scratch file
  });
  await t('giantpage __gs hook (the harness reaches the ending): the page\'s own hook source, run on the real giantw, seeks to t1 with the walker at point 1, goes on to t2 in 1/60 s steps with the walker at point 2, ends in mode 5 at the asked clock E, writes the same fade as the loop (1 up to E 6, 0.5 at 7.5, 0 at 9, \'\' outside the ending), returns [mode, E], never navigates, and sits outside the frame loop', () => {
    const m = /window\.__gs = (\(a\) => \{.*?\}); \/\/ harness/.exec(main); assert.ok(m, 'the hook is one line'); const src = m[1];
    assert.ok(main.indexOf('window.__gs') < main.indexOf('const frame = (now)'), 'outside the frame loop (it runs only when the harness calls it)');
    assert.ok(!/location|seedUrl|\bnv\b|gFrame|fly/.test(src), 'no navigation, no loop');
    assert.match(main, /import \{[^}]*\bstep as gStep\b[^}]*\} from '\.\/giantw\.js'/);
    const D0 = [...gw.D], D = [107, 0.25, 20]; gw.setD(D); gw.setGround(null);
    const canvas = { style: { opacity: 'x' } }, hook = new Function('gSeek', 'gStep', 'mround', 'mmax', 'mmin', 'ST', 'canvas', 'return ' + src)(gw.seek, gw.step, Math.round, Math.max, Math.min, gw.ST, canvas);
    const W1 = [195.4, 6.05, 13.7], W2 = [201.844, 6.05, 15.17], T0 = 80 + 25 / 60; // mode 5 begins at T0 (checked below), found by hand-stepping
    gw.seek(80, ...W1); let k = 0; while (gw.ST[1] != 5 && k < 600) { gw.step(DT, ...W2); k++; } assert.equal(k, 25, 'the ending starts 25 frames after the walker comes near'); assert.ok(Math.abs(80 + k * DT - T0) < 1e-9);
    for (const [e, op] of [[1.5, 1], [5.5, 1], [6, 1], [7.5, 0.5], [9, 0]]) {
      const r = hook([80, ...W1, T0 + e, ...W2]); assert.equal(r[0], 5); assert.ok(Math.abs(r[1] - e) < 0.02, 'E ' + e + ' got ' + r[1]); assert.ok(Math.abs(+canvas.style.opacity - op) < 0.02, 'opacity at E ' + e + ': ' + canvas.style.opacity);
      gw.seek(80, ...W1); for (let i = 0; i < 25 + Math.round(e * 60); i++) gw.step(DT, ...W2); assert.equal(gw.ST[56], r[1], 'the hook equals hand stepping bit for bit');
    }
    assert.deepEqual(hook([80, ...W1]), [4, 0]); assert.equal(canvas.style.opacity, '', 'a giant not in the ending clears the fade'); assert.equal(hook([80, ...W1, 80 + 25 / 60 - 0.1, ...W2])[0], 4, 'just before the ending the mode is still 4'); assert.equal(hook([5, ...W1, 5, ...W2])[0] < 4, true, 'a t2 equal to t1 steps nothing');
    gw.setD(D0); gw.reset();
  });
  await t('giantpage: the switches and the walker\'s world are put back for the suites that follow', () => { gate.a = 0; gate.u = 0; gate.hall = 0; sdfLid(0, 0); sdfCap(0); sdfPlugs([]); pl.setWorld([[-1e9, -1e9, -1e9], [1e9, 1e9, 1e9]], [0, 0, 0]); gw.setD([0, 0, 0]); gw.setGround(null); gw.reset(); assert.equal(gate.a, 0); });
};
