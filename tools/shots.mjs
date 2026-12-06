// --giant [--bench] [--only a,b] [--plan file.mjs] [--dry-run] (npm run shots:giant -- --label L): the stone giant's complete evidence set in ONE launch (release real-input shots R, dev free-camera shots D, contact sheets, manifest.json; --bench adds the v1 bench table and the giant's own frame cost, bench.json). Plan, camera and timing data: scripts/giantset.mjs (not tools/); executor: tools/giantset.mjs. --dry-run prints the plan and launches nothing (needs no stamp).
// GATE (first thing, before build/launch): needs a fresh `npm run shots:quiet-test` pass stamp (shots/.quiet-stamp.json, <= 12 h, hash of tools/ must match); otherwise prints why + the remedy and exits 3 (distinct code). Only quiet-test.mjs's own child skips it (internal env token, see stamp.mjs).
// Quiet real-GPU screenshot harness: node tools/shots.mjs [--label L] [--bench] [--probe] [--viewport=WxH[,WxH...]] [--no-build] [--server] [--poses a,b] [--cam "x,y,z,yaw,pitch[,fov];..."]... [--out name] [--menu[=start,pause,nave]] (PNGs land in shots/<label>/<name>.png)
// --menu: start screen, pause menu and the nave pose, or only the states named in --menu=a,b. --cam is repeatable and ';'-separated: one camera -> <out>.png (default cam.png), several -> cam-1.png, cam-2.png ... (written after the menu shots, same invocation).
// --probe (adds a bounded frame-cost probe AFTER every screenshot): menu / camera shots come from the RELEASE build (dist/index.html); the probe then loads the DEV page (dist/bench.html) in the same Chrome and prints adapter, visibility, canvas size, dpr first, then each row the moment it is measured
//   (rAF cadence + GPU-awaited frame time). Limits: --probe-states start,pause,play (default start; first viewport only), --probe-frames N (1..8, default 8), --probe-cap SECONDS (1..240, default 60: prints what it has and moves on). A probe failure never fails the run or loses the shots. --probe-dsf=2 adds a second pass of the same rows at deviceScaleFactor 2 (same CSS viewport, 2x backing store: 3200x1800 at 1600x900).
// --bench: every shot is taken from the DEV page (window.__bench), 120 frames each after warm-up; prints pose / p50 / p95 / worst per governor mode. Bench options: --dsf=1..3 (device scale factor, default 1; e.g. --viewport=1600x900 --dsf=2 = 3200x1800 device pixels), --tier=Low|Medium|High (default High in a bench), --gov=off,on (default both: off = native size x tier scale; on = pixel cap + the shipped governor settled on a virtual clock, then measured).
// --dsf / --tier also work for plain shots (release page).
// One hidden background Chrome per run (macOS only: `open -g -j -n`, never activated; no other launch path exists), own throwaway profile, one reused tab,
// always closed + profile removed (error, uncaught exception, SIGINT/SIGTERM/SIGHUP, hard timeout). A 250 ms watchdog kills it if it ever becomes the frontmost app.
// Only processes whose command line carries THIS run's user-data-dir (and their descendants) are ever signalled.
import puppeteer from 'puppeteer-core';
import { spawnSync, spawn } from 'node:child_process';
import { chromeTree, psRows, frontPid } from './procs.mjs';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { POSES } from '../src/poses.js';
import { gate, EXIT_NO_STAMP } from './stamp.mjs';
import { runGiantSet, giantBench, HC } from './giantset.mjs';
import { optArg, parseViewports, viewportArg, sizeSuffix, menuArg, camsArg, shotPlan, probeOpts, dsfArg, tierArg, govArg } from './viewport.mjs';

const root = resolve(import.meta.dirname || new URL('..', import.meta.url).pathname);
const A = process.argv.slice(2), flag = (k) => A.includes(k), arg = (k, d) => (A.includes(k) ? A[A.indexOf(k) + 1] : d);
const giant = flag('--giant');
let gplan; // the giant plan comes from scripts/giantset.mjs (or --plan file)
if (giant) {
  const P = await import('../scripts/giantset.mjs'), cfg = await P.loadCfg(arg('--plan', '') && resolve(arg('--plan')));
  gplan = P.filterPlan(P.buildPlan(cfg), arg('--only', ''));
  if (flag('--dry-run')) { console.log(P.planLines(gplan).join('\n')); process.exit(0); } // no stamp, no build, no browser
}
{ const g = gate(root); if (!g.ok) { console.error(g.message); process.exit(EXIT_NO_STAMP); } }
const label = arg('--label', 'latest'), bench = flag('--bench') && !giant, gbench = flag('--bench') && giant; // bench: v1 mode (every shot from the DEV page); gbench: the giant set's bench part (own pages)
const probe = flag('--probe'), pr = probe ? probeOpts(A) : null; // --probe: separate DEV page after all shots (see header); --bench: DEV page for the shots themselves
const dsf0 = dsfArg(A), tier = tierArg(A) ?? (bench ? 'High' : giant ? gplan.tier : undefined), govs = bench ? govArg(A) : gbench ? (optArg(A, '--gov') ? govArg(A) : [gplan.bench.gov]) : [], bdsf = gbench ? +(optArg(A, '--bench-dsf') ?? gplan.bench.dsf) : dsf0; // v1 bench table: giant mode default dsf 2, governor on (scripts/giantset.mjs bench)
const vps = parseViewports(viewportArg(A) ?? (bench ? '2560x1440' : giant ? gplan.viewport.join('x') : '1600x900')); // --viewport=WxH[,WxH...]: every shot is taken at every size; files get a -WxH suffix unless it is the single default 1600x900
let [W, H] = vps[0];
const plan = shotPlan({ menu: menuArg(A), cams: camsArg(A), out: arg('--out', 'cam'), poses: arg('--poses', '') ? arg('--poses').split(',') : POSES.map((p) => p.name) });
if (process.platform !== 'darwin') { console.error(`HARNESS FAILED: unsupported platform ${process.platform}: the quiet harness only launches hidden Chrome on macOS (open -g -j); refusing to start a visible browser`); process.exit(2); }
const APP = process.env.CHROME || 'Google Chrome'; // only selects the app bundle given to `open -a`; Chrome is never spawned directly
const relHtml = resolve(root, 'dist/index.html'), devHtml = resolve(root, 'dist/bench.html'); // the DEV build carries window.__bench (not shipped in release)
const html = bench ? devHtml : relHtml; // pages for the shots; the probe always uses devHtml

if (!flag('--no-build')) {
  for (const dv of [false, true]) {
    if (dv ? !(bench || probe || giant) : bench) continue; // release for the shots (unless --bench), DEV for --bench / --probe / --giant (both builds)
    const r = spawnSync(process.execPath, [resolve(root, 'build.mjs'), ...(dv ? ['--dev', '--out', 'dist/bench.html'] : [])], { cwd: root, stdio: 'inherit' });
    if (r.status) process.exit(r.status);
  }
}
let server;
let base = pathToFileURL(html).href, devBase = pathToFileURL(devHtml).href;
if (flag('--server')) {
  server = createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(readFileSync(q.url.startsWith('/dev') ? devHtml : html)); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}/`; devBase = base + 'dev';
}
const out = resolve(root, 'shots', label);
mkdirSync(out, { recursive: true });
const HARD_MS = +(process.env.SHOTS_TIMEOUT_MS || (giant ? 540000 : 300000));
const profile = mkdtempSync(join(tmpdir(), `97kb-${process.env.SHOTS_MARK || ''}`));
const marker = `--user-data-dir=${profile}`;
const win = { width: W, height: H };
const args = [
  '--remote-debugging-port=0', marker,
  '--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--no-first-run', '--no-default-browser-check',
  '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  '--disable-features=CalculateNativeWinOcclusion', '--disable-session-crashed-bubble', '--noerrdialogs',
  ...(bench || gbench ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
  '--no-startup-window', // a startup window makes Chrome activate itself; the one tab is created later with background:true
];
const mine = () => chromeTree(psRows(), marker); // { main, tree }: only this run's profile marker
let browser, watch, hard, cleaning, fail = 0; // fail: the first die() code, so a hard timeout / watchdog / signal always exits non-zero
const killTree = () => { for (const p of mine().tree) { try { process.kill(p, 'SIGKILL'); } catch {} } }; // only our marker's tree
const wipe = () => rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
function cleanup() { // idempotent: every caller (and any later signal) awaits the same run, so it always finishes
  return cleaning ||= (async () => {
    clearInterval(watch); clearTimeout(hard);
    try { if (browser) await Promise.race([(await browser.target().createCDPSession()).send('Browser.close'), new Promise((r) => setTimeout(r, 5000))]); } catch {}
    for (let i = 0; i < 40 && mine().tree.length; i++) await new Promise((r) => setTimeout(r, 100));
    killTree(); wipe();
    server && server.close();
  })();
}
const die = (msg, c) => { console.error(msg); fail ||= c; killTree(); cleanup().then(() => process.exit(c)); };
process.on('exit', () => { try { killTree(); wipe(); } catch {} }); // last resort if anything exits early
for (const sg of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sg, () => die(`harness: ${sg}, closing chrome`, 130));
process.on('uncaughtException', (e) => die(`HARNESS FAILED: uncaught exception: ${e?.stack || e}`, 1));
process.on('unhandledRejection', (e) => die(`HARNESS FAILED: unhandled rejection: ${e?.stack || e}`, 1));
hard = setTimeout(() => die(`HARNESS FAILED: hard timeout ${HARD_MS} ms`, 124), HARD_MS);
const startFront = frontPid();
watch = setInterval(() => { // H4: if the frontmost app is part of our Chrome tree, kill it now
  const f = frontPid();
  if (f && f !== startFront && mine().tree.includes(f)) die(`HARNESS FAILED: harness Chrome (pid ${f}) became the frontmost app; killed it`, 3);
}, 250);
let code = 0;
try {
  spawn('open', ['-g', '-j', '-n', '-a', APP, '--args', ...args], { stdio: 'ignore' }).unref();
  let ws;
  for (let i = 0; i < 300 && !ws; i++) { // bounded 30 s
    try { const [port, path] = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n'); if (path) ws = `ws://127.0.0.1:${port}${path}`; } catch {}
    if (!ws) await new Promise((r) => setTimeout(r, 100));
  }
  if (!ws) throw new Error('chrome did not expose its debugging port');
  browser = await puppeteer.connect({ browserWSEndpoint: ws, defaultViewport: null });
  const bs = await browser.target().createCDPSession(); // the single reused tab, created in the background (no activation)
  const { targetId } = await bs.send('Target.createTarget', { url: 'about:blank', newWindow: true, background: true, ...win });
  const page = await (await browser.waitForTarget((t) => t._targetId === targetId, { timeout: 30000 })).page();
  const logs = [];
  page.on('console', (m) => { if (['error', 'warning', 'warn'].includes(m.type())) logs.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => logs.push('[pageerror] ' + e.message));
  const cdp = await page.createCDPSession();
  let dsf = dsf0;
  if (tier) await page.evaluateOnNewDocument((t) => { try { localStorage.setItem('97.q', t); } catch {} }, tier); // forced tier, before the page's scripts run
  const setVp = () => cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: dsf, mobile: false });
  await setVp();
  let adapter = '';
  const benchRows = [];
  const benchTable = () => { // the v1 bench table (also used by the giant set's bench part)
    if (!benchRows.length) return;
    const f = (x) => (x == null ? '     n/a' : x.toFixed(2).padStart(8)), ts = benchRows[0][govs[0]].ts;
    console.log(`\nframe time at ${W}x${H} CSS px, device scale factor ${bdsf}, tier ${tier}: unpresented back-to-back GPU-complete time (120 frames after 10 warm-up, each awaited on onSubmittedWorkDone; independent of rAF)\nGPU timestamp-query signal: ${ts ? 'ACTIVE' : 'NOT active (governor would use the wall-clock signal)'}`);
    for (const m of govs) {
      console.log(`\ngovernor ${m.toUpperCase()}${m == 'on' ? ' (cap + shipped controller, settled on a virtual clock)' : ' (native size x tier scale, no cap)'}\npose        p50 ms   p95 ms  worst ms  mean ms  canvas      gov n/20  eff.scale  gpu-ts mean ms (n)`);
      for (const b of benchRows) { const r = b[m]; console.log(`${b.n.padEnd(10)}${f(r.p50)} ${f(r.p95)} ${f(r.worst)} ${f(r.mean)}  ${(r.w + 'x' + r.h).padEnd(10)}  ${m == 'on' ? String(r.n).padStart(2) + '/20' : '  - '}      ${(r.w / (W * bdsf)).toFixed(3)}   ${r.gpu == null ? 'n/a' : r.gpu.toFixed(2) + ' (' + r.gpuN + ')'}`); }
      console.log(`overall mean ${(benchRows.reduce((a, b) => a + b[m].mean, 0) / benchRows.length).toFixed(2)} ms`);
    }
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const shoot = async ({ name: n, kind, cam }, bm = bench) => { // bm: this shot is a bench row (v1 --bench: every shot; giant --bench: the pose table after the set)
    const sx = sizeSuffix(vps, [W, H]);
    logs.length = 0;
    // start / pause load the page with no camera flags (start screen); 'pause' then opens the pause menu through the page's __go hook (no real pointer lock)
    const tl = performance.now(); // load time = navigation start -> window.__ready (works on the release page)
    await page.goto(`${bm && !bench ? devBase : base}${kind == 'start' || kind == 'pause' ? '' : '?' + (kind == 'cam' ? 'cam=' + encodeURIComponent(cam) : 'pose=' + encodeURIComponent(n))}`, { waitUntil: 'load' });
    try { await page.waitForFunction('window.__ready === true', { timeout: 60000, polling: 25 }); }
    catch (e) { if (/detached/i.test(e.message)) throw e; console.error(`TIMEOUT waiting for __ready on pose ${n}; page text: ${await page.evaluate(() => document.body.innerText.slice(0, 200)).catch(() => '?')}`); throw new Error('ready timeout'); }
    const load = Math.round(performance.now() - tl);
    if (kind == 'pause') { await page.evaluate(() => { __go('lock'); __go('unlock'); }); await sleep(500); }
    if (!adapter) adapter = await page.evaluate(() => window.__gpu); // the PAGE's adapter
    await sleep(bm ? 2500 : 1500); // let the 60-frame average settle
    let ms = await page.evaluate(() => window.__ms);
    if (bm) { const r = { n: n + sx }; for (const m of govs) r[m] = await page.evaluate((m) => window.__bench(120, 10, m == 'on' ? 1 : 0), m); ms = r[govs[0]].mean; benchRows.push(r); } // GPU-awaited, rAF-independent
    const gen = bm && (await page.evaluate(() => { const d = window.__dbg; return d && `gen ${d.ms} ms, ${d.v} v, ${d.tris} t, ${d.cc} cull cells`; })); // DEV page only (the bench build)
    const hud = await page.evaluate(() => document.getElementById('m').textContent || document.getElementById('dbg')?.textContent || '');
    const file = join(out, `${bm && !bench ? 'bench-' : ''}${n}${sx}.png`);
    writeFileSync(file, Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 1 } })).data, 'base64')); // raw CDP: page.screenshot() calls bringToFront (steals focus)
    console.log(bm ? `${n}: load ${load} ms | ${gen || 'no __dbg'} | bench ${ms.toFixed(2)} ms/frame -> ${file}` : `${n}: load ${load} ms | ${ms.toFixed(2)} ms/frame (${(1000 / ms).toFixed(0)} fps)${hud ? ' | ' + hud : ''} -> ${file}`);
    for (const l of logs) console.log('   ' + l);
  };
  if (giant) { // the giant's evidence set (plan: scripts/giantset.mjs), then the optional bench part; the default shot plan is not used
    if (vps.length != 1) throw new Error('--giant takes exactly one --viewport');
    await page.evaluateOnNewDocument(HC); // harness game clock window.__hc (frame counter only)
    [W, H] = vps[0]; await setVp();
    const sx = sizeSuffix(vps, [W, H]), g = await runGiantSet({ page, cdp, out, plan: gplan, base, devBase, W, H, sx, sleep, logs, shoot, tier });
    adapter ||= await page.evaluate(() => window.__gpu).catch(() => '');
    if (gbench) { // B: (1) the v1 bench table exactly as `--bench` prints it (every pose, DEV page, governor per --gov, default on, dsf 2), (2) the giant's own frame cost
      [W, H] = gplan.bench.viewport; dsf = bdsf; await setVp();
      for (const n of POSES.map((p) => p.name)) await shoot({ name: n, kind: 'pose' }, true);
      benchTable();
      dsf = 1; await setVp();
      const gb = await giantBench({ page, plan: gplan, devBase, out, sleep });
      writeFileSync(join(out, 'bench.json'), JSON.stringify({ label, adapter, v1: { viewport: [W, H], dsf: bdsf, tier, govs, rows: benchRows.map(({ n, ...r }) => ({ pose: n, ...r })) }, giant: gb }, (k, v) => (k == 'ts' && typeof v == 'object' ? undefined : v), 1) + '\n');
      console.log(`bench: ${join(out, 'bench.json')}`);
    }
  } else for (const vp of vps) {
    [W, H] = vp; await setVp();
    for (const n of plan) {
      try { await shoot(n); } catch (e) { if (!/detached|Execution context|Target closed/i.test(e.message)) throw e; console.error(`retry ${n.name}: ${e.message}`); await shoot(n); } // one bounded retry
    }
  }
  // Probe: strictly after every screenshot, on the DEV page, bounded by pr.frames per row and the pr.capMs wall clock; never throws (the shots are already on disk).
  if (probe) try {
    const t0 = Date.now(), left = () => Math.max(0, pr.capMs - (Date.now() - t0)), f = (x) => (x == null ? '     n/a' : x.toFixed(2).padStart(8));
    for (const d of pr.dsf) {
    if (!left()) { console.log(`PROBE cap reached: skipped the devicePixelRatio ${d} pass`); break; }
    [W, H] = vps[0]; dsf = d; await setVp(); // dsf 2: the same CSS viewport with a 2x backing store (what a Retina display gives)
    await page.goto(devBase, { waitUntil: 'load' });
    await page.waitForFunction('window.__ready === true', { timeout: Math.max(1000, Math.min(60000, left())), polling: 100 });
    const i = await page.evaluate(() => { const c = document.querySelector('canvas'); return { adapter: window.__gpu, vis: document.visibilityState, focus: document.hasFocus(), canvas: `${c.width}x${c.height}`, dpr: devicePixelRatio }; });
    console.log(`PROBE adapter: ${i.adapter}\nPROBE visibilityState ${i.vis}, hasFocus ${i.focus}, canvas ${i.canvas}, devicePixelRatio ${i.dpr} (deviceScaleFactor ${d}), viewport ${W}x${H}, cap ${pr.capMs / 1000} s, ${pr.frames} frames per row\nPROBE state  rAF mean  rAF max  GPU mean  GPU max  canvas   (ms; rAF n/a = no rAF while hidden)`);
    for (const st of pr.states) {
      if (!left()) { console.log(`PROBE cap reached: skipped ${st} and after`); break; }
      if (st != 'start') { await page.evaluate((s) => { s == 'pause' ? (__go('lock'), __go('unlock')) : __go('lock'); }, st); await sleep(500); } // no real pointer lock needed
      const n = pr.frames; // one timed row: rAF cadence over n frames (3 s guard, a hidden window never fires rAF), then n GPU-awaited frames after 2 warm-up
      const row = await Promise.race([page.evaluate(async (n) => {
        const ts = await new Promise((ok) => { const t = []; const g = (x) => (t.push(x), t.length <= n ? requestAnimationFrame(g) : ok(t)); requestAnimationFrame(g); setTimeout(() => ok(t), 3000); });
        const d = ts.slice(1).map((x, k) => x - ts[k]), b = await window.__bench(n, 2);
        return { rafMean: d.length ? d.reduce((a, x) => a + x, 0) / d.length : null, rafWorst: d.length ? Math.max(...d) : null, gpuMean: b.mean, gpuWorst: b.worst, canvas: `${document.querySelector('canvas').width}x${document.querySelector('canvas').height}` };
      }, n).catch(() => null), sleep(left()).then(() => null)]);
      if (!row) { console.log(`PROBE cap reached (or the page went away) while timing ${st}; stopping with the rows above`); break; }
      console.log(`PROBE ${st.padEnd(6)} ${f(row.rafMean)} ${f(row.rafWorst)} ${f(row.gpuMean)} ${f(row.gpuWorst)}  ${row.canvas}`);
    }
    }
  } catch (e) { console.log(`PROBE FAILED (screenshots are unaffected): ${e.message}`); }
  if (bench) benchTable();
  console.log(`adapter: ${adapter}\nviewports ${vps.map((v) => v.join('x')).join(', ')} dsf ${dsf0}`);
  console.log(`chrome: 1 launch, hidden (open -g -j), profile ${profile}`);
} catch (e) { console.error('HARNESS FAILED: ' + e.message); code = 1; }
await cleanup();
process.exit(fail || code);
