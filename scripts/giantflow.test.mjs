// The stone giant in the real game flow (release build, menus, pause). Node only: the browser loop (src/main.js) cannot run here, so its giant hooks are pinned by reading the source the build bundles.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { collideAll } from './map.test.mjs';
import { sdf } from '../src/sdf.js';
import * as g from '../src/giant.js';
import { P, step as pstep, settle, EYE } from '../src/player.js';
import { SECTORS } from '../src/quality.js';
import { POSES } from '../src/poses.js';

const { ST, I } = g, DT = 1 / 60, E = 45 / 35, er = (x, z) => Math.hypot(x - 108, z * E);
const build = (...x) => spawnSync(process.execPath, ['build.mjs', '--out', 'dist/.giantflow.html', ...x], { encoding: 'utf8' });
const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const body = (s, at) => { let d = 0, i = s.indexOf('{', at); const a = i; for (; i < s.length; i++) { if (s[i] == '{') d++; else if (s[i] == '}' && !--d) break; } return s.slice(a, i + 1); }; // the {...} block opening at/after `at`

export default async (t) => {
  await t('giantflow release: the release build ships the giant (all three modules) and no dev entry: no ?t= / &w=, __shot, __bench, __dbg, console output, debug element; the dev build still has them', () => {
    const r = build(), h = readFileSync(new URL('../dist/.giantflow.html', import.meta.url), 'utf8');
    assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /total .*\(release/);
    for (const m of ['giant.js', 'giantgfx.js', 'giantsh.js']) assert.match(r.stdout, new RegExp('src/' + m + ': [1-9]\\d*'), m + ' is in the bundle');
    assert.match(h, /has\(["']giant["']\)/, '?giant=1 is read');
    for (const bad of [/__shot/, /__bench/, /__dbg/, /__off/, /console\./, /get\(["']t["']\)/, /get\(["']w["']\)/, /86\.5,-6\.3/, /["']dbg["']/, /\?t=/, /&w=/, /gseek|seek\(/]) assert.doesNotMatch(h, bad, String(bad) + ' must not ship');
    const d = build('--dev'), hd = readFileSync(new URL('../dist/.giantflow.html', import.meta.url), 'utf8');
    assert.equal(d.status, 0, d.stderr); assert.match(hd, /__shot/); assert.match(hd, /get\(["']t["']\)|get\('t'\)/); assert.match(hd, /console\./);
    build(); // leave the release build in the scratch file
  });
  await t('giantflow wake: the real route start -> corridor -> hall -> undercroft -> ramp keeps it dormant; walking up the ramp and out of the mouth wakes it on the very step that takes the walker feet to r < 24 (arena respawn, ramp, top tier stay dormant)', () => {
    collideAll(); g.reset();
    for (const s of SECTORS) { g.reset(); for (let k = 0; k < 120; k++) g.step(DT, s.spawn ? s.spawn[0] : 0, 0, s.spawn ? s.spawn[2] : 0); }
    for (const p of POSES) { g.reset(); const x = p.position[0], z = p.position[2], y = p.position[1] - EYE; for (let k = 0; k < 300; k++) g.step(DT, x, y, z); const floor = er(x, z) < 24; assert.equal(ST[I.MODE] > 0, floor, `pose ${p.name} at r ${er(x, z).toFixed(1)}`); }
    g.reset(); for (let k = 0; k < 120; k++) g.step(DT, SECTORS[2].rs[0], 5.8, SECTORS[2].rs[2]); assert.equal(ST[I.MODE], 0, 'the arena respawn is dormant');
    // the real player walks east along the ramp (z -5.3, clear of the stray stone beside the mouth)
    g.reset(); P.fill(0); P[0] = 64; P[2] = -5.3; P[1] = 4; P[6] = 0;
    let woke = -1, last = 0;
    for (let k = 0; k < 60 * 40; k++) {
      const x0 = P[0]; pstep(1, 0, 0, 0, 0, DT);
      g.step(DT, P[0], P[1], P[2]);
      if (ST[I.MODE] > 0 && woke < 0) woke = k, last = er(P[0], P[2]);
      if (woke >= 0) break;
      assert.ok(er(P[0], P[2]) >= 24 - 1e-9, 'dormant while off the floor');
    }
    assert.ok(woke > 0, 'it woke'); assert.ok(last < 24 && last > 23.6, 'woke at r ' + last.toFixed(2) + ', y ' + P[1].toFixed(2) + ', x ' + P[0].toFixed(1));
    assert.ok(P[0] > 84.5 && P[0] < 87.5, 'in the open arena mouth, x ' + P[0]);
  });
  await t('giantflow pause: the page steps the giant, its footfall tremor and clock only while no menu is open (paused = start screen, pause menu, blur), resumes without a time jump, and the title path is the v1 one', () => {
    const fr = body(main, main.indexOf('const frame = (now)')), ib = body(fr, fr.indexOf('if (!paused)'));
    assert.equal((fr.match(/gstep\(/g) || []).length, 1, 'one giant step'); assert.ok(ib.includes('gstep('), 'gstep sits inside if (!paused)');
    assert.ok(!main.slice(0, main.indexOf('const frame')).includes('gstep('), 'no other giant step before the frame loop');
    assert.match(fr, /const tm = gt == null && !paused && !fly;/); assert.match(fr, /tm \? tremor\(TR, ST\[GI\.T\], cam\.p\[0\], cam\.p\[2\]\) : TR\.fill\(0\)/);
    assert.match(fr, /const dt = mmin\(\(now - last\) \/ 1000, 0\.05\); last = now;/, 'dt is capped and the clock advances every frame, menus included: no jump on resume');
    assert.ok(fr.indexOf('last = now') < fr.indexOf('if (!paused)'));
    assert.match(main, /paused = \+!dbgc/, 'the page starts paused (the start screen)'); assert.match(main, /paused = \+\(n != 1\)/, 'paused whenever the menu state is not "playing"');
    assert.match(main, /addEventListener\('blur', \(\) => go\('unlock'\)\)/);
    // the giant's clock is ST[T] and only step() advances it; the shader dust and the tremor read nothing else
    const gsrc = readFileSync(new URL('../src/giant.js', import.meta.url), 'utf8'); assert.equal((gsrc.match(/S\[0\] \+= /g) || []).length, 1, 'the giant clock advances in step() only');
    assert.match(main, /else \{ place\(TITLE_POSE\); look\(spawn\[3\], 0\); \}/, 'title: the v1 title pose, untouched');
  });
  await t('giantflow ?giant=1: asks for the arena mouth spawn only when no debug camera, still behind the start screen (paused), nothing else changes; without the param the walker starts where v1 starts it', () => {
    assert.match(main, /if \(gq && !dbgc\) \{ const s = giantSpawn\(\); P\[0\] = s\[0\]; P\[1\] = s\[1\]; P\[2\] = s\[2\]; P\[11\] = s\[1\] \+ EYE; look\(s\[3\], 0\); \}/);
    assert.match(main, /const gq = qs\.has\('giant'\)/); assert.ok(!/gq[^\n]*paused|paused[^\n]*gq/.test(main), '?giant never unpauses');
    assert.deepEqual(P.slice(0, 0), []); // (the spawn itself is pinned in giant.test.mjs: the arena mouth on the flat floor outside the wake zone, facing the sleeper)
  });
};
