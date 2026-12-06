// The stone-giant capture set executor for `tools/shots.mjs --giant` (runs inside the harness's ONE hidden Chrome; no launch code here). Everything it captures comes from the plan in scripts/giantset.mjs: edit that file, never this one (the quiet-test stamp hashes tools/).
// R shots: RELEASE page, real input only (page.mouse click / move, keyboard W; the page's own __go only for the pause menu and as the fallback when Chrome refuses the pointer lock). D shots: DEV page, ?t= seek + window.__shot free camera, overlay hidden, governor off.
// The harness adds ONE thing to the pages: a frame counter window.__hc (sum of min(frame dt, 0.05 s) over requestAnimationFrame, like the game's own clock) so the walk / hold waits are in game seconds.
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const HC = () => { // evaluateOnNewDocument: the harness game clock (never touches the game)
  let l = performance.now(); window.__hc = 0; window.__hcOn = true;
  const f = (n) => { if (window.__hcOn) window.__hc += Math.min((n - l) / 1000, 0.05); l = n; requestAnimationFrame(f); };
  requestAnimationFrame(f);
};
const b64 = async (blob) => { const u = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const bmp = (s) => createImageBitmap(new Blob([Uint8Array.from(atob(s), (c) => c.charCodeAt(0))]));
// in-page image helpers (OffscreenCanvas; they never touch the DOM or the game)
export const diffPx = async (a, b, bmp, thr) => { const px = async (s) => { const m = await bmp(s), c = new OffscreenCanvas(m.width, m.height), x = c.getContext('2d'); x.drawImage(m, 0, 0); return x.getImageData(0, 0, m.width, m.height).data; }, A = await px(a), B = await px(b); let n = 0, big = 0, mx = 0, sum = 0; for (let i = 0; i < A.length; i += 4) { const d = Math.max(Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2])); if (d) n++; if (d > thr) big++; if (d > mx) mx = d; sum += d; } return { px: n, big, thr, total: A.length / 4, max: mx, mean: sum / (A.length / 4) }; }; // px: any difference, big: max channel delta > thr
export const sheetPng = async (frames, labels, o, bmp, b64) => {
  const rows = Math.ceil(frames.length / o.cols), W = o.cols * o.cw, H = rows * (o.ch + o.bar), c = new OffscreenCanvas(W, H), x = c.getContext('2d');
  x.fillStyle = '#05070a'; x.fillRect(0, 0, W, H); x.textBaseline = 'middle'; x.font = `bold ${Math.round(o.bar * 0.62)}px monospace`;
  for (let i = 0; i < frames.length; i++) {
    const cx = (i % o.cols) * o.cw, cy = Math.floor(i / o.cols) * (o.ch + o.bar), m = await bmp(frames[i]);
    x.fillStyle = '#16202c'; x.fillRect(cx, cy, o.cw, o.bar); x.fillStyle = '#f2e6c8'; x.fillText(labels[i], cx + 10, cy + o.bar / 2 + 1);
    x.drawImage(m, cx + 1, cy + o.bar, o.cw - 2, o.ch - 1);
  }
  return b64(await c.convertToBlob({ type: 'image/png' }));
};

export async function runGiantSet({ page, cdp, out, plan, base, devBase, W, H, sx, sleep, logs, shoot, tier }) {
  const man = [], checks = [], pngs = {}, want = new Set(plan.shots.map((s) => s.name)), by = (n) => plan.shots.find((s) => s.name == n), fn = (n) => n + sx + '.png';
  const snap = async () => Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 1 } })).data, 'base64'); // raw CDP: page.screenshot() would bring Chrome to the front
  const rec = (s, buf, extra = {}) => {
    writeFileSync(join(out, fn(s.name)), buf); pngs[s.name] = buf;
    man.push({ name: fn(s.name), id: s.id, build: s.build, kind: s.kind, recipe: s.recipe, t: s.t ?? null, cam: s.cam ?? null, viewport: s.kind == 'sheet' ? null : [W, H], tier, ...extra });
    console.log(`${s.id} ${s.build.padEnd(7)} ${fn(s.name)}${extra.gameTime != null ? ` (game ${extra.gameTime.toFixed(2)} s after W)` : s.t != null ? ` (t ${s.t})` : ''}${s.cam ? ' cam ' + s.cam.join(',') : ''}`);
  };
  const ready = async (url) => { await page.goto(url, { waitUntil: 'load' }); await page.waitForFunction('window.__ready === true', { timeout: 90000, polling: 25 }); };
  const hc = () => page.evaluate(() => window.__hc), waitHc = (x) => page.waitForFunction((v) => window.__hc >= v, { timeout: 180000, polling: 25 }, x);
  const cls = () => page.evaluate(() => document.getElementById('o')?.className);
  const sheet = async (s) => { // contact sheet from already captured frames, labels burned in by the harness (OffscreenCanvas in the page)
    const fr = s.of.map((n) => pngs[n]), lab = s.of.map((n) => by(n).label || n);
    if (fr.some((x) => !x)) return console.log(`${s.id} ${fn(s.name)}: skipped (a frame is missing)`);
    const data = await page.evaluate(`(async () => { const bmp = ${bmp}, b64 = ${b64}; return (${sheetPng})(${JSON.stringify(fr.map((x) => x.toString('base64')))}, ${JSON.stringify(lab.map((l, i) => `${s.build == 'dev' ? 'DEV' : 'REL'} ${l}`))}, ${JSON.stringify(plan.sheet)}, bmp, b64); })()`);
    rec(s, Buffer.from(data, 'base64'), { frames: s.of.map(fn), viewport: [plan.sheet.cols * plan.sheet.cw, Math.ceil(s.of.length / plan.sheet.cols) * (plan.sheet.ch + plan.sheet.bar)] });
  };
  const diff = (a, b, thr) => page.evaluate(`(async () => { const bmp = ${bmp}; return (${diffPx})(${JSON.stringify(a.toString('base64'))}, ${JSON.stringify(b.toString('base64'))}, bmp, ${thr}); })()`);
  const rel = plan.shots.filter((s) => s.build == 'release'), dev = plan.shots.filter((s) => s.build == 'dev'), R = plan.rel, dbgOk = [];
  const relCheck = async (n) => { // R6: the dev debug overlay (DOM <pre id=dbg>, dev only) and every dev hook are absent from what the release capture shows
    const r = await page.evaluate(() => ({ el: !!document.getElementById('dbg'), hooks: ['__dbg', '__shot', '__bench', '__gx', '__off'].filter((k) => k in window), txt: /sector \d|cull cells|rubble|plants|gen \d+ ms|maxdiff/i.test(document.body.innerText) }));
    dbgOk.push({ name: n, ok: !r.el && !r.hooks.length && !r.txt, ...r });
  };

  if (rel.length) {
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }); // the page keeps believing it is focused: no blur -> pause while the background window runs
    const relNames = (k) => rel.filter((s) => s.kind == k);
    if (want.has('title')) { await shoot({ name: 'title', kind: 'start' }); const b = readFileSync(join(out, fn('title'))); pngs.title = b; man.push({ name: fn('title'), id: 'R1', build: 'release', kind: 'title', recipe: by('title').recipe, t: null, cam: null, viewport: [W, H], tier }); await relCheck('title'); }
    if (rel.some((s) => s.kind != 'title')) {
      await ready(base + '?giant=1'); await sleep(800);
      const c0 = await page.evaluate(() => ({ cls: document.getElementById('o')?.className, focus: document.hasFocus(), lock: !!document.pointerLockElement }));
      await page.mouse.click(W / 2, H / 2); await sleep(900);
      let how = 'real click on the start screen', c1 = await cls();
      const lock = await page.evaluate(() => document.pointerLockElement ? 'canvas' : 'none');
      if (c1 != 'a1') { await page.evaluate(() => window.__go('lock')); await sleep(600); how = 'click refused (no state change) -> page __go(lock)'; c1 = await cls(); }
      console.log(`enter: ${how}; overlay class before ${c0.cls} after ${c1} (a1 = playing), hasFocus ${c0.focus}, pointer lock ${lock}`);
      if (c1 != 'a1') throw new Error('could not enter the game (overlay class ' + c1 + ')');
      await sleep(R.enterWaitMs);
      if (want.has('dormant-mouth')) { rec(by('dormant-mouth'), await snap(), { input: how }); await relCheck('dormant-mouth'); }
      // walk onto the floor: W down (game clock zero) until walkS game seconds, then W up; the giant wakes when the feet are inside r < 24
      const t0 = await hc(); await page.keyboard.down('KeyW'); let wDown = true;
      const until = async (x) => { if (wDown && x >= t0 + R.walkS) { await waitHc(t0 + R.walkS); wDown = false; await page.keyboard.up('KeyW'); } await waitHc(x); }; // every wait lets go of W on time
      const g = async (s, extra = {}) => { await until(t0 + s.at); const buf = await snap(), now = (await hc()) - t0; rec(s, buf, { gameTime: now, targetGameTime: s.at, input: 'W key down until ' + R.walkS + ' s' + (extra.input ? '; ' + extra.input : '') }); await relCheck(s.name); return buf; };
      for (const s of relNames('frame')) await g(s);
      for (const s of relNames('sheet')) await sheet(s);
      const pa = by('rel-pause-a'), pb = by('rel-pause-b');
      if (pa && pb) {
        await until(t0 + pa.at);
        await page.evaluate(() => { window.__hcOn = false; window.__go('unlock'); }); await sleep(500);
        const menu = await cls(), a = await snap(); rec(pa, a, { gameTime: (await hc()) - t0, input: `__go('unlock') at game ${pa.at} s; overlay class ${menu} (a2 = pause menu)` }); await relCheck(pa.name);
        await sleep(R.pauseGapMs);
        const b = await snap(); rec(pb, b, { gameTime: (await hc()) - t0, input: `__go('unlock'), ${R.pauseGapMs} ms after A` }); await relCheck(pb.name);
        const d = await diff(a, b, R.pauseDelta), ok = d.big <= pb.tol && menu == 'a2';
        const rb = await page.evaluate(() => { const r = document.querySelector('.r').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
        await page.mouse.click(rb[0], rb[1]); await sleep(700); let resume = 'real click on Resume';
        if ((await cls()) != 'a1') { await page.evaluate(() => window.__go('lock')); await sleep(500); resume = 'click refused (no pointer lock) -> page __go(lock)'; }
        await page.evaluate(() => { window.__hcOn = true; }); await sleep(400);
        const c1 = await snap(); await sleep(R.pauseGapMs); const cd = await diff(c1, await snap(), R.pauseDelta); // control: the same two captures while the game runs, to show the metric sees the giant move
        checks.push({ name: 'pause-freeze', ok, ...d, tol: pb.tol, overlay: menu, control: cd, resume });
        console.log(`PAUSE CHECK ${ok ? 'PASS' : 'FAIL'}: pause menu open (overlay ${menu}), captures A and B ${R.pauseGapMs} ms apart: ${d.big} of ${d.total} pixels differ by more than ${d.thr}/255 (tolerance ${pb.tol}); any difference ${d.px} px, max channel delta ${d.max}/255, mean ${d.mean.toFixed(3)} (backdrop sky / dust shimmer under the blur).\n  control, same ${R.pauseGapMs} ms while PLAYING: ${cd.big} px above ${cd.thr}/255, max delta ${cd.max}. resume: ${resume}`);
      }
      const hu = by('rel-hold-up');
      if (hu) {
        await until(t0 + hu.at); const before = await snap(), steps = Math.ceil(R.lookUpPx / R.lookStepPx), lockEl = () => page.evaluate(() => document.pointerLockElement === document.querySelector('canvas'));
        const moved = async () => { await sleep(R.lookSettleMs); const s2 = await snap(), d2 = await diff(before, s2, 40); return { s2, d2, ok: d2.big / d2.total > 0.1 }; }; // a real look-up changes most of the picture
        let how2 = 'no pointer lock (Chrome refuses it in the hidden window): page mousemove events (movementY) with document.pointerLockElement asserted as the canvas', r;
        if (await lockEl()) { for (let k = 1; k <= steps; k++) { await page.mouse.move(W / 2, H / 2 - k * R.lookStepPx); await sleep(40); } how2 = 'real mouse moves (pointer locked)'; r = await moved(); }
        if (!r || !r.ok) {
          if (r) how2 = 'real mouse moves had no effect; fallback: page mousemove events (movementY)';
          await page.evaluate(() => Object.defineProperty(document, 'pointerLockElement', { get: () => document.querySelector('canvas'), configurable: true }));
          for (let k = 0; k < steps; k++) { await page.evaluate((y) => window.dispatchEvent(new MouseEvent('mousemove', { movementX: 0, movementY: y })), -R.lookStepPx); await sleep(40); }
          r = await moved();
        }
        checks.push({ name: 'hold-look-up-applied', ok: r.ok, bigFraction: +(r.d2.big / r.d2.total).toFixed(3) }); console.log(`LOOK CHECK ${r.ok ? 'PASS' : 'FAIL'}: ${how2}; ${(100 * r.d2.big / r.d2.total).toFixed(0)}% of pixels changed by more than ${r.d2.thr}/255 against the level view`);
        const now = (await hc()) - t0; rec(hu, r.s2, { gameTime: now, targetGameTime: hu.at, input: `${how2}; ${R.lookUpPx} px up` }); await relCheck(hu.name);
      }
      if (relNames('pause').length && !pa) console.log('pause shots need both rel-pause-a and rel-pause-b: skipped');
    }
    const bad = dbgOk.filter((x) => !x.ok);
    checks.push({ name: 'no-debug-overlay', ok: !bad.length, captures: dbgOk.length }); console.log(`DEBUG OVERLAY CHECK ${bad.length ? 'FAIL' : 'PASS'}: ${dbgOk.length} release captures: no #dbg element, no dev hook on window (__dbg __shot __bench __gx __off), no dev text on the page${bad.length ? '; offenders ' + bad.map((x) => x.name + JSON.stringify(x)).join(' ') : ''}. (The overlay is DOM, not canvas-drawn, so the DOM check is complete.)`);
  }

  if (dev.length) {
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await ready(`${devBase}?t=0&cam=0,0,0,0,0`);
    const dinfo = await page.evaluate(() => { window.__off = true; window.dispatchEvent(new Event('resize')); const e = document.getElementById('dbg'); if (e) e.style.display = 'none'; return { hadOverlay: !!e }; }); // overlay hidden, governor off (native size x tier scale)
    await sleep(500);
    console.log(`dev page: debug overlay ${dinfo.hadOverlay ? 'hidden (display:none)' : 'absent'}, governor off (window.__off, native size x tier scale)`);
    const vis = [];
    for (const s of dev.filter((x) => x.kind != 'sheet')) {
      const st = await page.evaluate((a) => ({ s: window.__shot(...a), f: window.__dbg.frames }), [s.t, ...s.cam]);
      await page.waitForFunction((f) => window.__dbg.frames >= f + 6, { timeout: 30000, polling: 25 }, st.f); await sleep(300);
      const info = await page.evaluate(() => { const c = document.querySelector('canvas'); return { canvas: `${c.width}x${c.height}`, text: document.body.innerText.trim() }; });
      if (info.text) vis.push(s.name + ': ' + info.text.slice(0, 60));
      rec(s, await snap(), { body: st.s.slice(0, 2).map((v) => +v.toFixed(1)), headTop: +st.s[2].toFixed(1), mode: st.s[3], canvas: info.canvas, dist: s.dist, framing: s.framing });
    }
    checks.push({ name: 'dev-overlay-hidden', ok: !vis.length }); console.log(`DEV OVERLAY CHECK ${vis.length ? 'FAIL' : 'PASS'}: no visible page text over any dev capture${vis.length ? ': ' + vis.join(' | ') : ''}`);
    for (const s of dev.filter((x) => x.kind == 'sheet')) await sheet(s);
  }
  for (const l of logs) console.log('   ' + l);
  writeFileSync(join(out, 'manifest.json'), JSON.stringify({ viewport: [W, H], tier, checks, shots: man }, null, 1) + '\n');
  console.log(`manifest: ${man.length} PNGs -> ${join(out, 'manifest.json')}`);
  return { man, checks };
}

// Giant frame cost (dev page): the same camera and time as the plan's bench still, giant on / off / walking (shadow map forced every frame), governor off, interleaved rounds, GPU-awaited frames (window.__bench).
export async function giantBench({ page, plan, devBase, out, sleep }) {
  const b = plan.bench;
  await page.goto(`${devBase}?t=${b.t}&cam=${b.cam.join(',')}`, { waitUntil: 'load' }); await page.waitForFunction('window.__ready === true', { timeout: 90000, polling: 25 });
  await page.evaluate((a) => { const e = document.getElementById('dbg'); if (e) e.style.display = 'none'; window.__shot(...a); }, [b.t, ...b.cam]); await sleep(1500);
  const C = { on: { x: 0, f: 0 }, off: { x: 1, f: 0 }, walking: { x: 0, f: 1 } }, R = { on: [], off: [], walking: [] };
  for (let r = 0; r < b.rounds; r++) for (const [k, v] of Object.entries(C)) {
    await page.evaluate((v) => Object.assign(window.__gx, { x: 0, f: 0, s: 1, d: 1, u: 1 }, v), v); await sleep(200);
    R[k].push(await page.evaluate((a) => window.__bench(a[0], a[1], 0), [b.frames, b.warm])); // mode 0: governor off, native size x tier scale
  }
  await page.evaluate(() => Object.assign(window.__gx, { x: 0, f: 0, s: 1, d: 1, u: 1 }));
  const med = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }, avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const res = {}; for (const k in R) res[k] = { p50: med(R[k].map((r) => r.p50)), p50s: R[k].map((r) => +r.p50.toFixed(3)), mean: avg(R[k].map((r) => r.mean)), p95: med(R[k].map((r) => r.p95)), worst: Math.max(...R[k].map((r) => r.worst)), canvas: `${R[k][0].w}x${R[k][0].h}`, frames: R[k].length * b.frames };
  const g = { viewport: plan.bench.viewport, still: b.still, t: b.t, cam: b.cam, rounds: b.rounds, framesPerRound: b.frames, configs: res, giantMsP50: +(res.on.p50 - res.off.p50).toFixed(3), giantMsMean: +(res.on.mean - res.off.mean).toFixed(3), walkingExtraMsP50: +(res.walking.p50 - res.on.p50).toFixed(3),
    method: 'dev page, governor off, GPU-awaited back-to-back frames (onSubmittedWorkDone), p50 per round then median over rounds; on = giant drawn (shadow map static), off = window.__gx.x (giant not drawn, no shadow, no dust), walking = shadow map re-rendered every frame' };
  console.log(`\ngiant frame cost at ${plan.bench.viewport.join('x')} (canvas ${res.on.canvas}), still '${b.still}' t ${b.t}, ${b.rounds} interleaved rounds x ${b.frames} frames (GPU-awaited):\n${Object.entries(res).map(([k, r]) => `  giant ${k.padEnd(8)} p50 ${r.p50.toFixed(2)} ms  (rounds ${r.p50s.join(' ')})  mean ${r.mean.toFixed(2)}  p95 ${r.p95.toFixed(2)}  worst ${r.worst.toFixed(2)}`).join('\n')}\n  giant cost (on - off): p50 ${g.giantMsP50.toFixed(2)} ms, mean ${g.giantMsMean.toFixed(2)} ms | walking shadow re-render on top: ${g.walkingExtraMsP50.toFixed(2)} ms`);
  return g;
}
