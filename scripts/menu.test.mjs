import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TIERS, Q, getTier, setTier, getFlag, setFlag } from '../src/quality.js';
import { next, evt, menuKey, TITLE, fpsTick, initUI, seedUrl, promptText } from '../src/ui.js';
import { growG, roomCap } from '../src/flora.js';
import { collideG } from '../src/sdf.js';
import { createHash } from 'node:crypto';
import { fix } from './fixture.mjs';

const mem = (init) => { const d = { ...init }; return { d, getItem: (k) => (k in d ? d[k] : null), setItem: (k, v) => (d[k] = String(v)) }; };
const boom = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };

export default async (t) => {
  await t('menu.tiers: three tiers, every knob strictly Low < Medium < High, High is the shipped look', () => {
    assert.deepEqual(TIERS, ['Low', 'Medium', 'High']);
    for (const k of ['scale', 'steps', 'nmt', 'flora']) assert.ok(Q.Low[k] < Q.Medium[k] && Q.Medium[k] < Q.High[k], k);
    assert.deepEqual(Q.High, { scale: 1, steps: 24, nmt: 3600, flora: 1, sm: 2048 }); // sm: moon shadow map size (S3c: one sliding 2048 map; Low 1024)
    assert.ok(Q.Low.sm < Q.High.sm && Q.Low.sm == 1024);
  });
  await t('menu.tiers: flora factor 1 is the identical build, Low builds fewer plants within its caps', () => {
    const { info, dens } = fix(1, (m) => m.path[2]), drain = (g) => { let x; while (!(x = g.next()).done); return x.value; };
    const a = drain(growG(info, info.growth.kind, dens)), b = drain(growG(info, info.growth.kind, dens, 1)), lo = drain(growG(info, info.growth.kind, dens, Q.Low.flora));
    assert.deepEqual(Array.from(b.inst), Array.from(a.inst));
    assert.ok(a.inst.length > 0 && lo.inst.length < a.inst.length * 0.6);
    assert.ok(lo.draws.every((d, k) => d[2] <= roomCap(Q.Low.flora, !!info.sigil.ring)[k]));
  });
  await t('menu.storage: valid value wins; missing, junk and throwing storage fall back to the device guess', () => {
    assert.equal(getTier(mem({ '97.q': 'Low' }), 8), 'Low');
    assert.equal(getTier(mem({}), 8), 'High');
    assert.equal(getTier(mem({}), 4), 'Medium');
    assert.equal(getTier(mem({}), 2), 'Low');
    assert.equal(getTier(mem({}), undefined), 'High', 'no deviceMemory (Safari, Firefox) = High');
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
    for (let i = 1; i <= 600; i++) { const x = fpsTick(s, i * 1000 / 60, 0.8); if (x) n++, last = x; } // 10 s at 60 fps
    assert.ok(n >= 38 && n <= 40, 'updates ' + n);
    assert.equal(last, '60 fps · 16.7 ms · 0.80x');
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
  await t('menu.entry: click, Enter and Space all enter from the start screen; other keys do nothing; Esc pauses, resumes and never leaves the start screen', () => {
    for (const c of ['Enter', 'Space']) { assert.equal(evt(0, c), 'lock', c); assert.equal(next(0, evt(0, c)), 1, c); }
    assert.equal(next(0, 'lock'), 1, 'click / pointer lock');
    for (const c of ['KeyW', 'ShiftLeft', 'Tab', 'KeyF', 'ArrowDown']) assert.equal(evt(0, c), '', c);
    for (const s of [1, 2]) for (const c of ['Enter', 'Space']) assert.equal(evt(s, c), '', 'native button handles ' + c + ' in state ' + s);
    assert.equal(next(1, evt(1, 'Escape')), 2, 'Esc while playing pauses');
    assert.equal(evt(2, 'Escape'), 'lock', 'Esc in the pause menu asks for the lock back');
    assert.equal(next(2, evt(2, 'Escape')), 1);
    assert.equal(next(0, evt(0, 'Escape')), 0);
  });
  await t('menu.toggles: both segments of view bob and fps persist through storage and read back (the keys the menu uses)', () => {
    const s = mem({}), F = { b: getFlag('b', 1, s), f: getFlag('f', 0, s) };
    assert.deepEqual([F.b, F.f], [1, 0]);
    for (const [n, v] of [['b', 0], ['f', 1], ['b', 1], ['f', 0]]) { setFlag(n, (F[n] = v), s); assert.equal(getFlag(n, 1 - v, s), v, n + v); }
    assert.deepEqual(Object.keys(s.d).sort(), ['97.b', '97.f']);
    const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    assert.match(src, /\['Off', 'On'\]/, 'two fixed segments, labels never change');
    assert.match(src, /setFlag\(n, \(F\[n\] = v\)\)/);
  });
  await t('menu.motion: every animation is scoped to the start screen, the only transition to .a1 (fade-out into play), backdrop-filter to the pause state; reduced motion switches all of it off', () => {
    const css = readFileSync(new URL('../template.html', import.meta.url), 'utf8').match(/<style>(.*)<\/style>/s)[1], rules = [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)];
    const anim = rules.filter((r) => /animation:(?!none)/.test(r[2])).map((r) => r[1].trim()).sort();
    assert.deepEqual(anim, ['.a0 .g', 'body:has(.a0:not(.c)) canvas'], 'only the start-state canvas fade-in and the prompt pulse animate (drift, sigil and vignette-open are cut for the byte budget)');
    assert.match(rules.find((r) => r[1].trim() == '.a0 .g')[2], /animation:b 2s infinite alternate/); assert.match(css, /@keyframes b\{to\{opacity:\.85\}\}/, 'the pulse never dims below .85');
    assert.deepEqual(rules.filter((r) => /backdrop-filter/.test(r[2])).map((r) => r[1]), ['#o.a2']);
    assert.match(css, /@media\(prefers-reduced-motion\)\{\*\{animation:none!important\}\.a1\{transition:none\}\}/);
    const tr = rules.filter((r) => /transition:(?!none)/.test(r[2])).map((r) => r[1].trim());
    assert.deepEqual(tr, ['.a1'], 'only the playing state fades');
    assert.equal([...css.matchAll(/infinite/g)].length, 1, 'the prompt pulse is the only endless animation'); assert.ok(!/animation[^;}]*(\.a[12]|#o\.a2)/.test(css) && !/\.p\{[^}]*(animation|transition)/.test(css), 'nothing animates in the playing / paused state');
  });
  await t('menu.pause: the paused state appears instantly (no transition, no animation on it or on #o) while the playing state fades out', () => {
    const css = readFileSync(new URL('../template.html', import.meta.url), 'utf8').match(/<style>(.*)<\/style>/s)[1], rules = [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)];
    for (const r of rules) if (/\ba2\b|^#o$/.test(r[1].trim())) assert.ok(!/transition|animation/.test(r[2]), 'paused / base state: ' + r[1]);
    assert.match(rules.find((r) => r[1].trim() == '.a1')[2], /transition:\.8s;opacity:0;visibility:hidden/);
    assert.match(rules.find((r) => r[1].trim() == '#o.a2')[2], /background:#0006;backdrop-filter:blur\(2px\)/);
    assert.match(readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8'), /o\.className = 'a' \+ s/, 'state class set synchronously, no timer');
  });
  await t('menu.keys: pause controls tab in DOM order (Resume, then each segment row by row), no tabindex, Resume gets focus on open', () => {
    let html = '', focused = 0;
    const btn = { children: [], focus() { focused++; } }, o = { set innerHTML(h) { html = h; }, querySelector: () => btn, querySelectorAll: () => [btn] };
    globalThis.document = { title: '' };
    const show = initUI(o, () => {}, [['View bob', ['Off', 'On'], 1, () => {}], ['FPS', ['Off', 'On'], 0, () => {}], ['Quality', TIERS, 2, () => {}]], ['WASD:Move']);
    show(0); assert.equal(focused, 0, 'start screen does not steal focus'); show(1); assert.equal(focused, 0); show(2); assert.equal(focused, 1, 'Resume focused on open');
    delete globalThis.document;
    assert.ok(!/tabindex/i.test(html), 'nothing reorders the tab sequence');
    const panel = html.slice(html.indexOf('<div class=p>')), order = [...panel.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
    assert.deepEqual(order, ['Resume', 'Off', 'On', 'Off', 'On', 'Low', 'Medium', 'High']);
    assert.match(panel, /<button class=r>Resume/);
    assert.deepEqual([...html.matchAll(/aria-pressed=(\w+)/g)].map((m) => m[1]), ['false', 'true', 'true', 'false', 'false', 'false', 'true']);
    assert.ok(html.indexOf('<button class=g>') < html.indexOf('<div class=p>'), 'the start prompt precedes the panel (hidden in the paused state)');
  });
  await t('menu.prompt: the start prompt reads "Click to enter" on the first visit and "Click to continue" once the game was played (also after Esc fell back to it); the canvas fade-in (.a0 without .c) does not replay then', () => {
    const g = { textContent: '' }, btn = { children: [], focus() {} }, o = { set innerHTML(h) {}, className: '', querySelector: (q) => q == '.g' ? g : btn, querySelectorAll: () => [btn] };
    globalThis.document = { title: '' };
    const show = initUI(o, () => {}, [['Quality', TIERS, 2, () => {}]], ['WASD:Move']);
    delete globalThis.document;
    show(0); assert.equal(g.textContent, 'Click to enter'); assert.equal(o.className, 'a0');
    show(1); show(2); show(0); assert.equal(g.textContent, 'Click to continue', 'mid-game'); assert.equal(o.className, 'a0 c');
    show(2); show(0); assert.equal(g.textContent, 'Click to continue');
    assert.equal(promptText(0), 'Click to enter'); assert.equal(promptText(1), 'Click to continue');
    const css = readFileSync(new URL('../template.html', import.meta.url), 'utf8');
    assert.match(css, /body:has\(\.a0:not\(\.c\)\) canvas\{animation:z 1s\}/); assert.ok(!/body:has\(\.a0\) canvas/.test(css));
    assert.ok(!/the menu stays and the next click/.test(readFileSync(new URL('../src/main.js', import.meta.url), 'utf8')));
  });
  await t('menu.panel: pause panel is two columns (settings, then controls legend) under a title header and a full-width Resume (header not focusable), controls in the required DOM order', () => {
    let html = ''; globalThis.document = { title: '' };
    initUI({ set innerHTML(h) { html = h; }, querySelector: () => ({}), querySelectorAll: () => [] }, () => {}, [['View bob', ['Off', 'On'], 1, () => {}], ['Quality', TIERS, 2, () => {}]], ['WASD:Move', 'Esc:Pause']);
    delete globalThis.document;
    const p = html.slice(html.indexOf('<div class=p>')), cols = p.split('<div><h3>').slice(1);
    assert.equal(cols.length, 2, 'two column blocks'); assert.ok(p.startsWith(`<div class=p><h1>${TITLE}</h1><button class=r>Resume</button><div><h3>Settings`)); assert.match(cols[1], /^Controls<\/h3><div class=w><kbd>WASD<\/kbd><span>Move<\/span>/);
    assert.ok(cols[0].indexOf('<button aria-pressed') > 0 && !/<button/.test(cols[1]), 'every settings button sits in column one, the legend has none');
    assert.deepEqual([...p.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]), ['Resume', 'Off', 'On', 'Low', 'Medium', 'High']);
  });
  await t('menu.arrows: in the pause menu arrows walk the controls in DOM order and wrap both ways, preventDefault, no effect in states 0 and 1', () => {
    let cur;
    const b = Array.from({ length: 8 }, (_, i) => ({ i, focus() { cur = this; } })), o = { querySelectorAll: (q) => (q == '.p button' ? b : []) };
    cur = b[0];
    const press = (s, code) => { let pd = 0; menuKey(o, s, { code, target: cur, preventDefault: () => pd++ }, () => {}, () => {}); return pd; };
    const walk = (code, n) => { const r = []; for (let k = 0; k < n; k++) { assert.equal(press(2, code), 1, code + ' prevents scrolling'); r.push(cur.i); } return r; };
    assert.deepEqual(walk('ArrowDown', 9), [1, 2, 3, 4, 5, 6, 7, 0, 1], 'down wraps last -> first');
    assert.deepEqual(walk('ArrowRight', 8), [2, 3, 4, 5, 6, 7, 0, 1]);
    assert.deepEqual(walk('ArrowUp', 3), [0, 7, 6], 'up wraps first -> last');
    assert.deepEqual(walk('ArrowLeft', 7), [5, 4, 3, 2, 1, 0, 7]);
    cur = null; assert.equal(press(2, 'ArrowDown'), 1); assert.equal(cur.i, 0, 'nothing focused: down starts at Resume');
    cur = b[3];
    for (const s of [0, 1]) for (const c of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']) { assert.equal(press(s, c), 0, c + s); assert.equal(cur.i, 3, 'focus untouched in state ' + s); }
    let ev = ''; menuKey(o, 1, { code: 'Escape', preventDefault() {} }, () => {}, (v) => (ev = v)); assert.equal(ev, 'unlock', 'Esc while playing is handed to go');
  });
  await t('menu.esc-close: Esc in the open menu closes it: a refused lock falls to the click-to-continue state (idle), a granted lock never does', async () => {
    assert.equal(next(2, 'idle'), 0, 'idle from the menu = the click prompt, scene visible'); assert.equal(next(1, 'idle'), 1); assert.equal(next(0, 'idle'), 0);
    assert.ok('idle' < 'u', 'idle must not sort as unlock');
    const o = { querySelectorAll: () => [] }, esc = async (lock) => { const g = []; let pd = 0; menuKey(o, 2, { code: 'Escape', preventDefault: () => pd++ }, lock, (v) => g.push(v)); await new Promise((r) => setTimeout(r, 0)); assert.equal(pd, 1); return g; };
    assert.deepEqual(await esc(() => Promise.resolve(0)), ['idle'], 'refused (resolves 0)');
    assert.deepEqual(await esc(() => Promise.resolve()), [], 'granted: no idle, the lock change resumes play');
    const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    assert.match(main, /addEventListener\('pointerlockerror', \(\) => go\('idle'\)\)/, 'browsers without a lock promise');
  });
  await t('menu.fps-visible: the #f readout is fixed with an explicit top-left, so it cannot fall below the full-height canvas; it paints after (above) #o and never takes clicks', () => {
    const tpl = readFileSync(new URL('../template.html', import.meta.url), 'utf8'), css = tpl.match(/<style>(.*)<\/style>/s)[1], rules = [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)];
    const f = rules.filter((r) => r[1].split(',').map((x) => x.trim()).includes('#f')).map((r) => r[2]).join(';');
    assert.match(f, /position:fixed/); assert.match(f, /(^|;)top:0/, 'top'); assert.match(f, /(^|;)left:0/, 'left'); assert.match(f, /pointer-events:none/); assert.ok(!/display:/.test(f), 'the hidden attribute still hides it');
    assert.ok(tpl.indexOf('<div id=f') > tpl.indexOf('<div id=o>'), 'DOM order: #f after #o, both fixed without z-index');
    assert.ok(!/z-index/.test(css));
  });
  await t('menu.lock-once: click, Enter and Space each request the pointer lock exactly once, button focused or not', () => {
    const o = { querySelectorAll: () => [] };
    for (const how of ['click', 'Enter', 'Space']) for (const focused of [0, 1]) {
      let n = 0; const lock = () => n++, cur = 0, onclick = () => cur || lock(); // the overlay's click handler (ui.js: o.onclick = () => cur || lock())
      if (how == 'click') onclick();
      else { let pd = 0; menuKey(o, 0, { code: how, preventDefault: () => pd++ }, lock, () => {}); if (focused && !pd) onclick(); } // the browser's synthesized click on the focused prompt button only fires when keydown was not default-prevented
      assert.equal(n, 1, how + (focused ? ' focused' : ' unfocused'));
    }
    assert.match(readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8'), /o\.onclick = \(\) => cur \|\| lock\(\)/, 'the model mirrors the real handler');
  });
  await t('menu.structure: data-driven rows and legend, native buttons, no tooltips or copy handlers, start camera is the title pose', () => {
    const ui = readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8'), tpl = readFileSync(new URL('../template.html', import.meta.url), 'utf8'), main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    for (const f of [ui, tpl, main]) assert.ok(!/\btitle=|oncopy|'copy'|clipboard/i.test(f));
    assert.match(ui, /rows\.map\(/); assert.match(ui, /keys\.join\(/);
    assert.match(main, /place\(V\.spawn\)/, 'start camera = the spawn view of the generated maze, fov applied through place()'); assert.match(main, /cam\.fov = o\.fov/);
    assert.match(main, /'WASD:Move'/); assert.match(main, /'Esc:Pause'/);
    assert.match(tpl, /\[aria-pressed=true\]/); assert.match(tpl, /focus-visible/);
    assert.match(ui, /<small>[^<]*moonlit[^<]*<\/small>/, 'subtitle under the title');
    assert.match(main, /tog\('f', 'FPS'\),\s*tog\('m', 'Music'\),[^\n]*\n\s*\['Quality'/, 'Quality is the last row: the reload note under the list belongs to it');
    assert.match(tpl, /\.p\{[^}]*max-height:85vh;overflow:auto/, 'panel scrolls on short viewports');
    assert.match(tpl, /\.p\{[^}]*width:min\(34em,84vw\)/, 'wide on desktop, about 8% margin each side at 390 px'); assert.match(tpl, /\.p\{[^}]*font-size:14px/); assert.match(tpl, /\.p\{[^}]*display:flex;flex-wrap:wrap/, 'columns wrap (stack) on narrow screens'); assert.match(tpl, /\.p>div\{flex:1 1 13em\}/);
    assert.match(tpl, /\.q\{[^}]*font-size:\.9em/, 'segments fit three across a column'); assert.match(tpl, /\.w\{[^}]*gap:\.95em/);
    const kbd = tpl.match(/kbd\{([^}]*)\}/)[1]; assert.match(kbd, /border-radius/); assert.ok(!/monospace|border:1px solid(?! #abd)/.test(kbd), 'soft key caps: rounded, palette fill, UI font');
    assert.match(tpl, /button:hover\{/, 'hover state'); assert.match(tpl, /#o\{[^}]*radial-gradient\(#0000 60%,#0006\),linear-gradient\(#0000 35%,#0008\)/, 'start vignette and a light lower scrim (no near-black band)'); assert.match(tpl, /\.g\{font-size:clamp\(16px,1\.5vw,24px\)/); assert.match(tpl, /small\{[^}]*font-size:clamp\(15px,1\.5vw,18px\)/, 'scale: title 64 > prompt 24 > subtitle 18 at desktop');
    assert.match(tpl, /\ba\{[^}]*text-shadow:0 0 12px #000/, 'start text keeps contrast on the bright floor');
    assert.match(tpl, /\.w\{[^}]*grid-template-columns:4\.5em 1fr/);
    assert.match(tpl, /small\{[^}]*margin-top:1em/, 'gap between title and subtitle'); assert.match(tpl, /\.p h1\{[^}]*font-size:1\.2em/, 'small panel header'); assert.match(tpl, /\.p\{[^}]*background:#123c/, 'translucent blue-slate panel'); assert.match(tpl, /kbd\{[^}]*font:\.85em system-ui/, 'key caps in the UI font');
    assert.match(main, /if \(n == 1\) cam\.fov = 0/, 'the title fov does not leak into play');
  });
  await t('menu.collision: the walker field of a room (seed 1) is bit-identical to the golden hash (guards golf of src/sdf.js)', () => {
    const { s, D } = fix(), g = collideG(s, D); let r; while (!(r = g.next()).done);
    const c = r.value;
    assert.equal(c.length, D.length);
    assert.equal(createHash('sha256').update(Buffer.from(c.buffer)).digest('hex').slice(0, 24), '3f06c0d31df57a2eae318758');
  });
  await t('menu.scale: menu states render at ratio 1, playing at devicePixelRatio, and every state change re-sizes the canvas', () => {
    const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    assert.match(main, /const p = st == 1;[^\n]*\n\s*\[canvas\.width, canvas\.height\] = fit\(canvas\.clientWidth, canvas\.clientHeight, p \? devicePixelRatio \|\| 1 : 1, q\.scale,/, 'state 1 uses the real ratio, 0 (start) and 2 (pause) use 1');
    assert.match(main, /if \(n != st\) \{ st = n; ui\(n\); resize\(\);/, 'the canvas is re-sized right after the state changes');
    assert.match(main, /addEventListener\('resize', resize\);\s*resize\(\);/, 'and on window resize and once at load');
  });
  await t('menu.title: the old name is gone everywhere; the working title is one line in one tracked file; template has no name', async () => {
    const { execSync } = await import('node:child_process'), { existsSync } = await import('node:fs');
    const old = new RegExp('hypo' + 'geum', 'i'), files = execSync('git ls-files', { encoding: 'utf8' }).split('\n').filter((f) => f && existsSync(f) && !/\.(png|jpg|ico)$/.test(f));
    const hits = [], named = [];
    for (const f of files) readFileSync(f, 'utf8').split('\n').forEach((l, i) => { if (old.test(l)) hits.push(f + ':' + (i + 1)); if (l.includes(TITLE) && !f.startsWith('releases/') && f != 'README.md') named.push(f + ':' + (i + 1)); });
    assert.deepEqual(hits, []);
    assert.equal(named.length, 1, named.join(' '));
    assert.equal(named[0].split(':')[0], 'src/ui.js');
    for (const f of ['releases/README.md', 'releases/sleeping-colosseum-v1.html', 'releases/sleeping-colosseum.html']) assert.ok(readFileSync(f, 'utf8').includes(TITLE), f + ' carries the title');
    if (existsSync('dist/index.html')) assert.ok(!old.test(readFileSync('dist/index.html', 'utf8')));
    assert.ok(!/<title/i.test(readFileSync('template.html', 'utf8')));
  });
  await t('menu.seedUrl: the quality-change reload replays the current seed, keeps other params, replaces an old seed, works on file://', () => {
    const u = (href, s) => new URL(seedUrl({ href }, s));
    assert.equal(u('http://h/a/index.html', 7).search, '?seed=7');
    assert.equal(u('http://h/i.html?pose=lit&x=1', 4000000000).search, '?pose=lit&x=1&seed=4000000000');
    assert.equal(u('http://h/i.html?seed=3&pose=lit#v', 9).href, 'http://h/i.html?seed=9&pose=lit');
    assert.equal(seedUrl({ href: 'file:///C:/d/dist/index.html' }, 0), 'file:///C:/d/dist/index.html?seed=0');
    assert.match(readFileSync('src/main.js', 'utf8'), /location\.href = seedUrl\(location, seed\)/, 'wired into the Quality row');
  });
};
