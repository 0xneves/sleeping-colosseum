// Quiet real-GPU screenshot harness: node tools/shots.mjs [--label L] [--settle=<ms>] [--bench] [--probe] [--viewport=WxH[,WxH...]] [--no-build] [--server] [--poses a,b] [--cam "x,y,z,yaw,pitch[,fov];..."]... [--tp "x,y,z,yaw,pitch[,fov];..."] [--out name] [--menu[=start,pause]] (PNGs land in shots/<label>/<name>.png)
// --menu: start screen and pause menu, or only the states named in --menu=a,b. --cam is repeatable and ';'-separated: one camera -> <out>.png (default cam.png), several -> cam-1.png, cam-2.png ... (written after the menu shots, same invocation).
// --tp: same-page teleport poses (room = the END), taken after the --views of each seed on the SAME page (window.__tp + __ready), as seed<N>-tp<i>.png; a --cam is a cold start of its own page (a pose beyond the maze bounds resolves to the spawn room there).
// Room views (S3c): --seed=N[,M...] loads each maze (?seed=N; several seeds, one launch) and captures --views=spawn,lit,door,end (default all four; with neither --menu nor --cam nor --poses the default run is seed 1's four views) as seed<N>-<view>.png:
//   one page load per seed, then window.__tp teleports to each view and the shot waits for the page's own __ready (walker room + ring 1 drawable). The 200 ms wake capture runs from before the navigation through each view's whole preparation (ready, the frames after it, the waits below) and is stopped, in-flight capture awaited, right before the screenshot.
//   Every view line prints the canvas's internal size `canvas WxH (scale s.ss)` (canvas.width / (clientWidth x devicePixelRatio); `(expected e.ee)` when the page's own cap makes full size < 1: tier scale x min(dpr, 1920 / sqrt(w*h)), src/quality.js fit) and `(first reading scale s)`. Before the shot it waits until that scale reaches 0.999 of the expected full size (polled every 250 ms, at most --settle=<ms>, default 45000, ready ms not included):
//   `settled in N ms`, or `NOT SETTLED (scale s after N ms)` (the shot is taken anyway). --settle=0 disables ONLY this canvas wait; the frame-average catch-up always runs afterwards: window.__ms is polled until <= 50 ms/frame for at most 5000 ms (`ms/frame not recovered after N ms` if it runs out). ms/frame above 50 appends OVERLOADED (print only, the images are not comparable; the run never fails for it). --dev takes the shots from the DEV page and prints per-room build stages, first-walkable time and the
//   streaming pump cost; --walk[=N] (with --dev) also sprints the real walker through the first N (default 10) main-path rooms per seed and prints frame-gap / streaming / stall statistics.
// --measure=WxH[@dsf][,WxH[@dsf]...] (implies --dev; combine with --seed, --tier, --gov, --walk=N, default 10 rooms): ONE invocation measures every configuration (viewport + device scale factor) on a fresh page per seed and prints one `MEASURE {json}` line each: time to the first walkable room
// Plug visibility (door-plug work): every walk result carries walk.plugs {frames, visible, pct, maxRun, order} = frames with at least one UNBUILT door in view (src/measure.js plugVis: frustum, 40 m fog range, plan-view line of sight through built rooms only) and the longest run; --paces repeats each measurement at walk speed 3.2 m/s (?slow=1, no sprint; plugs.pace) after the sprint run, plugs.bands = % of frames whose nearest unbuilt door in view is < 12 m, 12-24 m, 24-40 m, and < 16 m; --vs-old repeats each measurement with the base distance-only build order (?old=1, order 'base') as the BEFORE column.
//   (ms from navigation start and from renderer-ready; the page is kept observed from before the navigation; a flag says if rAF may still have been throttled), the scripted walk through N main-path rooms with streaming (frame-time p50 / p95 / max, frames > 16.6 / 33.3 ms, total frames, final governor scale,
//   GPU timestamps or rAF intervals, pump ms per frame p95 / max, rooms built / evicted, room boundaries crossed) and a memory estimate at the peak live set (GPU buffers + textures by kind, CPU typed arrays per live room, JS heap if exposed). --gov (bare) keeps the shipped governor live, absent = off. Shots (if any) are taken first.
// --probe (adds a bounded frame-cost probe AFTER every screenshot): menu / camera shots come from the RELEASE build (dist/index.html); the probe then loads the DEV page (dist/bench.html) in the same Chrome and prints adapter, visibility, canvas size, dpr first, then each row the moment it is measured
//   (rAF cadence + GPU-awaited frame time). Limits: --probe-states start,pause,play (default start; first viewport only), --probe-frames N (1..8, default 8), --probe-cap SECONDS (1..240, default 60: prints what it has and moves on). A probe failure never fails the run or loses the shots. --probe-dsf=2 adds a second pass of the same rows at deviceScaleFactor 2 (same CSS viewport, 2x backing store: 3200x1800 at 1600x900).
// --bench: every shot is taken from the DEV page (window.__bench), 120 frames each after warm-up; prints pose / p50 / p95 / worst per governor mode. Bench options: --dsf=1..3 (device scale factor, default 1; e.g. --viewport=1600x900 --dsf=2 = 3200x1800 device pixels), --tier=Low|Medium|High (default High in a bench), --gov=off,on (default both: off = native size x tier scale; on = pixel cap + the shipped governor settled on a virtual clock, then measured).
// --dsf / --tier also work for plain shots (release page).
// --bench together with --measure is REFUSED (exit 4, nothing launched): the bench Chrome flags starve GPU readbacks, so walk figures under them are an artefact. --starved is the one override (only with both flags), prints a banner. --poses / --cam / --menu without --seed load seed 1 (printed).
// Run limit: max(READY_MS 300 s + SETTLE_MS x views + 60 s, 120 s + 60 s x page loads), the derivation printed at start; SHOTS_TIMEOUT_MS overrides. Pose-path pages get the same 200 ms wake capture as the walk until ready (stopped before any measured or saved frame). Ready times (navigation -> __ready) print per pose, per bench row and per measure walk.
// One hidden background Chrome per run (macOS only: `open -g -j -n`, never activated; no other launch path exists), own throwaway profile, one reused tab,
// always closed + profile removed (error, uncaught exception, SIGINT/SIGTERM/SIGHUP, hard timeout). A 250 ms watchdog kills it if it ever becomes the frontmost app.
// Only processes whose command line carries THIS run's user-data-dir (and their descendants) are ever signalled.
// GATE (first thing, before build/launch): needs a fresh `npm run shots:quiet-test` pass stamp (shots/.quiet-stamp.json, <= 12 h, hash of tools/ must match); otherwise prints why + the remedy and exits 3 (distinct code). Only quiet-test.mjs's own child skips it (internal env token, see stamp.mjs).
import puppeteer from 'puppeteer-core';
import { spawnSync, spawn } from 'node:child_process';
import { chromeTree, psRows, frontPid } from './procs.mjs';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { views as roomViews, VIEWS } from '../src/poses.js';
import { gen } from '../src/gen.js';
import { roomsOf } from '../src/rooms.js';
import { evalDensityCPU } from '../src/field.js';
import { extras } from '../scripts/views.mjs';
import { pngStats } from './pngstats.mjs';
import { gate, EXIT_NO_STAMP } from './stamp.mjs';
import { sizeSuffix, archViews, walkArg, govLive, measureReport } from './viewport.mjs';
import { parseArgs, giantCall, seedLabel, genText, rcLine, timeoutReport, READY_MS, diagLines, errLines, benchMeasureGate, EXIT_REFUSED, runLimitMs, runLimitLine, readyText, readyLine, errTally, canvasText, canvasScale, tierOf, expectedScale, expectedText, settleDecision, settleText, overloadTag, SETTLE_POLL_MS, msDecision, msText } from './args.mjs';

const root = resolve(import.meta.dirname || new URL('..', import.meta.url).pathname);
const A = process.argv.slice(2), flag = (k) => A.includes(k);
// REFUSAL first of all (before the stamp gate, build, server, Chrome): --bench + --measure starves the walk (see benchMeasureGate in tools/args.mjs); --starved is the one explicit override.
const bm = benchMeasureGate(A);
if (!bm.ok) { console.error(bm.message); process.exit(EXIT_REFUSED); }
{ const g = gate(root); if (!g.ok) { console.error(g.message); process.exit(EXIT_NO_STAMP); } }
if (bm.banner) console.log(bm.banner);
// The option parsing lives in tools/args.mjs (testable without launching). probe: separate DEV page after all shots (see header); --bench: DEV page for the shots themselves; --viewport: every shot at every size, -WxH suffix unless the single default 1600x900;
// --seed=N[,M...] (several mazes, one launch; --poses without --seed uses seed 1), --views=spawn,lit,door,end, --dev (shots from the DEV page: build timings in the output); default run = the room views of seed 1.
const { budget, settle, label, bench, probe, pr, dsf0, tier, govs, vps, seeds, menu, cams, tps, vn, measure, devPage, plan, wantViews, seedList, giant } = parseArgs(A);
let [W, H] = vps[0];
const viewNames = vn || VIEWS, seedTxt = seedLabel(seedList);
if (process.platform !== 'darwin') { console.error(`HARNESS FAILED: unsupported platform ${process.platform}: the quiet harness only launches hidden Chrome on macOS (open -g -j); refusing to start a visible browser`); process.exit(2); }
const APP = process.env.CHROME || 'Google Chrome'; // only selects the app bundle given to `open -a`; Chrome is never spawned directly
const relHtml = resolve(root, 'dist/index.html'), devHtml = resolve(root, 'dist/bench.html'); // the DEV build carries window.__bench (not shipped in release)
const html = bench || devPage ? devHtml : relHtml; // pages for the shots; the probe always uses devHtml

if (!flag('--no-build')) {
  for (const dv of [false, true]) {
    if (dv ? !(bench || probe || devPage) : bench || devPage) continue; // release for the shots (unless --bench), DEV for --bench / --probe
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
const nLoads = plan.length * vps.length, nViewShots = (wantViews ? seedList.length * vps.length * ((vn || VIEWS).length + tps.length) : 0) + nLoads, HARD_MS = runLimitMs(nLoads, process.env.SHOTS_TIMEOUT_MS, nViewShots, settle); // whole-run limit: READY_MS + settle per view + margin, grows with the page count (tools/args.mjs runLimitMs)
console.log(runLimitLine(HARD_MS, nLoads, process.env.SHOTS_TIMEOUT_MS !== undefined && HARD_MS === Number(process.env.SHOTS_TIMEOUT_MS), nViewShots, settle));
const profile = mkdtempSync(join(tmpdir(), `97kb-${process.env.SHOTS_MARK || ''}`));
const marker = `--user-data-dir=${profile}`;
const win = { width: W, height: H };
const args = [
  '--remote-debugging-port=0', marker,
  '--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--no-first-run', '--no-default-browser-check',
  '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  '--disable-features=CalculateNativeWinOcclusion', '--disable-session-crashed-bubble', '--noerrdialogs',
  ...(bench ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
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
const tally = errTally(); // whole run: unhandled rejections (page-side listener) and page errors (pageerror), one event counted once (tools/args.mjs errTally); hoisted so EVERY exit path can print them
let errPrinted = false;
const printErr = () => { if (errPrinted) return; errPrinted = true; try { for (const l of errLines(tally.snapshot())) console.log(l); } catch {} }; // once per run, an explicit 0 when none
const die = (msg, c) => { console.error(msg); printErr(); fail ||= c; killTree(); cleanup().then(() => process.exit(c)); };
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
  const logs = [], blogs = []; // blogs: browser Log-domain entries, shown only by a ready timeout
  page.on('console', (m) => { if (['error', 'warning', 'warn'].includes(m.type())) logs.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => { tally.note('err', e.message); logs.push('[pageerror] ' + e.message); }); // page errors (uncaught exceptions; Chrome may report a rejection here too: errTally counts that once)
  await page.exposeFunction('__harnessRej', (t) => tally.note('rej', t)); // unhandled promise rejections (page-side 'unhandledrejection' listener, survives navigations)
  await page.evaluateOnNewDocument(() => { addEventListener('unhandledrejection', (e) => { try { window.__harnessRej(String(e.reason && e.reason.stack || e.reason)); } catch {} }); });
  const cdp = await page.createCDPSession();
  try { await cdp.send('Log.enable'); cdp.on('Log.entryAdded', ({ entry: e }) => { if (e && (e.level == 'error' || e.level == 'warning')) blogs.push(`[log:${e.source}] ${e.text}`); }); } catch {} // browser-side entries (GPU / device messages): their own list, cleared with `logs` between shots; only the ready-timeout report reads it (the per-shot log dump prints `logs` alone)
  let dsf = dsf0;
  if (tier) await page.evaluateOnNewDocument((t) => { try { localStorage.setItem('97.q', t); } catch {} }, tier); // forced tier, before the page's scripts run
  const setVp = () => cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: dsf, mobile: false });
  await setVp();
  let adapter = '';
  const benchRows = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // THE wake capture (one mechanism for the walk, the measure walk and the pose / cam / menu / bench page loads): a hidden page's rAF runs at ~1 Hz until something captures it, so a tiny 32x18 jpeg capture every 200 ms keeps it observed.
  // keepAwake() starts it and returns an async stop() that clears the timer AND awaits the capture still in flight (bounded 2 s), so no capture can straddle whatever is measured or saved after stop().
  const keepAwake = () => {
    let busy = Promise.resolve();
    const tw = setInterval(() => { busy = cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 10, clip: { x: 0, y: 0, width: 32, height: 18, scale: 1 } }).catch(() => 0); }, 200);
    return async () => { clearInterval(tw); await Promise.race([busy, sleep(2000)]); };
  };
  // Every wait for window.__ready: one limit (READY_MS). On a timeout it prints `what` and which ready condition was false (window.__rc() on the DEV page; plain note on the release page), then fails the run as before.
  const rcText = async () => rcLine(await page.evaluate(() => (typeof window.__rc == 'function' ? window.__rc() : null)).catch(() => null));
  const waitReady = async (what, polling, extra = () => '', keepDetached = true) => {
    try { await page.waitForFunction('window.__ready === true', { timeout: READY_MS, polling }); }
    catch (e) {
      if (keepDetached && /detached/i.test(e.message)) throw e;
      console.error(`TIMEOUT waiting for __ready on ${what}${await extra()}\n${await rcText()}`);
      const facts = await page.evaluate(() => { const c = document.querySelector('canvas'); return { canvas: c && { w: c.width, h: c.height, cw: c.clientWidth, ch: c.clientHeight }, gpu: !!navigator.gpu, adapter: window.__gpu, ms: window.__ms, ready: window.__ready, state: document.readyState }; }).catch(() => null);
      for (const l of timeoutReport([...logs, ...blogs], facts)) console.error(l); // ONLY here: what the page logged (WebGPU compile / validation messages included) and a few page facts
      throw new Error('ready timeout');
    }
  };
  const shoot = async ({ name: n, kind, cam }) => {
    const sx = sizeSuffix(vps, [W, H]);
    logs.length = blogs.length = 0;
    // start / pause load the page with no camera flags (start screen); 'pause' then opens the pause menu through the page's __go hook (no real pointer lock)
    const tl = performance.now(); // load time = navigation start -> window.__ready (works on the release page)
    const qp = [seedList.length ? 'seed=' + seedList[0] : '', kind == 'cam' ? 'cam=' + encodeURIComponent(cam) : kind == 'pose' ? 'pose=' + encodeURIComponent(n) : '', budget ? 'b=' + budget : ''].filter(Boolean).join('&');
    // Wake capture from before the navigation until the page is ready, and ONLY then: it is stopped (and its in-flight capture awaited) before the settle wait, the 120 measured bench frames, the HUD read and the saved screenshot, so none of those can contain a wake capture.
    const stopWake = keepAwake();
    let load;
    try {
      await page.goto(`${base}${qp ? '?' + qp : ''}`, { waitUntil: 'load' });
      await waitReady(`pose ${n} (seed ${seedTxt})`, 25, async () => `; page text: ${await page.evaluate(() => document.body.innerText.slice(0, 200)).catch(() => '?')}`);
      load = Math.round(performance.now() - tl); // read before the stop: the in-flight wait is not part of the ready time
    } finally { await stopWake(); }
    if (kind == 'pause') { await page.evaluate(() => { __go('lock'); __go('unlock'); }); await sleep(500); }
    if (!adapter) adapter = await page.evaluate(() => window.__gpu); // the PAGE's adapter
    await sleep(bench ? 2500 : 1500); // let the 60-frame average settle
    let ms = await page.evaluate(() => window.__ms);
    if (bench) { const r = { n: n + sx, seed: seedTxt, ready: load }; for (const m of govs) r[m] = await page.evaluate((m) => window.__bench(120, 10, m == 'on' ? 1 : 0), m); ms = r[govs[0]].mean; benchRows.push(r); } // GPU-awaited, rAF-independent
    const gen = bench ? genText(await page.evaluate(() => { const d = window.__dbg; return d && { ms: d.ms, v: d.v, tris: d.tris, cc: d.cc }; })) : ''; // DEV page only (the bench build); only the fields the page reports
    const hud = await page.evaluate(() => document.getElementById('m').textContent || document.getElementById('dbg')?.textContent || '');
    const file = join(out, `${n}${sx}.png`);
    writeFileSync(file, Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 1 } })).data, 'base64')); // raw CDP: page.screenshot() calls bringToFront (steals focus)
    console.log(bench ? `${n}: seed ${seedTxt} | ready ${readyText(load)}${gen ? ' | ' + gen : ''} | bench ${ms.toFixed(2)} ms/frame -> ${file}` : `${n}: seed ${seedTxt} | ready ${readyText(load)} | ${ms.toFixed(2)} ms/frame (${(1000 / ms).toFixed(0)} fps)${hud ? ' | ' + hud : ''} -> ${file}`);
    for (const l of logs) console.log('   ' + l);
  };
  // Room views: per seed ONE page load at the spawn view, then window.__tp teleports to each other view and waits for the page's own __ready (walker room + ring 1 drawable) before the shot. Views are computed in Node from gen / rooms (with the CPU density twin, so none stands in rock).
  const extraViews = (seed) => { // pass / cross / seam1..3 from scripts/views.mjs (its ?cam= strings x,y,z,yaw,pitch,fov -> view records)
    const V = {}; for (const [k, v] of Object.entries(extras(seed).out)) if (v?.cam) { const c = v.cam.split(',').map(Number); V[k] = { name: k, room: v.room, position: c.slice(0, 3), yaw: c[3], pitch: c[4], fov: c[5] }; }
    return V;
  };
  const shootViews = async (seed) => {
    const m = gen(seed, 10, 10, 1), c = roomsOf(m), dn = (x, y, z) => evalDensityCPU(c.recs, c.n, x, y, z), V = { ...roomViews(m, dn), ...archViews(m, dn), ...extraViews(seed) }, viewNames = [...(vn || VIEWS).filter((n) => V[n] || console.log(`seed ${seed}: no ${n} view (archetype absent)`) || 0), ...tps.map((t, i) => { const c = t.split(',').map(Number); V['tp' + (i + 1)] = { name: 'tp' + (i + 1), room: m.end, position: c.slice(0, 3), yaw: c[3], pitch: c[4], fov: c[5] ?? 0.7 }; return 'tp' + (i + 1); })], r4 = (v) => +v.toFixed(4), cm = (v) => [...v.position, v.yaw, v.pitch, v.fov].map(r4), sx = sizeSuffix(vps, [W, H]);
    logs.length = blogs.length = 0;
    const tl = performance.now();
    // Same mechanism as the pose / walk page loads (see shoot, walkSeed): the wake capture starts before the navigation and runs through ready, the frames after it, the settle and frame-average waits; it is stopped (in-flight capture awaited) only right before the real screenshot, and restarted after it for the next view's teleport.
    let stopWake = keepAwake();
    try {
    await page.goto(`${base}?seed=${seed}&cam=${encodeURIComponent(cm(V[viewNames[0]]).join(','))}${budget ? '&b=' + budget : ''}`, { waitUntil: 'load' });
    for (const [i, n] of viewNames.entries()) {
      const t1 = performance.now();
      if (!stopWake) stopWake = keepAwake();
      if (i) await page.evaluate((a) => window.__tp(a), cm(V[n]));
      await waitReady(`seed ${seed} view ${n}`, 50, () => '', false); // any failure here ends as a ready timeout (as before: no detached retry)
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))); // a few frames after ready
      let gr = null; // --giant: the page's [mode, ending clock E] right after the seek (printed with the shot, together with the canvas opacity and the URL read AFTER the shot)
      if (giant) { gr = await page.evaluate((a) => window.__gs(a), giantCall(giant, cm(V[n]))); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))); } // --giant: seek the giant's simulation (window.__gs), then a few frames draw it
      const readyMs = Math.round(performance.now() - (i ? t1 : tl)); // ready ms stays the time to __ready (plus the few frames), taken before the settle wait
      if (!adapter) adapter = await page.evaluate(() => window.__gpu);
      // Internal resolution: read the canvas (read-only), and wait (--settle ms, polled every SETTLE_POLL_MS) until its backing store is back at full size; the wake capture runs during the wait and is stopped before the shot. Not part of the ready ms.
      const readCanvas = () => page.evaluate(() => { const c = document.querySelector('canvas'); return c && { w: c.width, h: c.height, cw: c.clientWidth, ch: c.clientHeight, dpr: devicePixelRatio }; }).catch(() => null);
      let cv = await readCanvas(); const firstScale = canvasScale(cv), ts = performance.now(), rd = [{ t: 0, scale: firstScale }];
      // Full size = the page's idle-governor scale for its tier and device scale (src/quality.js fit), not always 1: the forced --tier, else the page's own pick read-only (localStorage '97.q' + navigator.deviceMemory through its getTier).
      const tn = tier || tierOf(...(await page.evaluate(() => { let s = null; try { s = localStorage.getItem('97.q'); } catch {} return [s, navigator.deviceMemory]; }).catch(() => [null, undefined]))), target = expectedScale(cv, tn);
      let sd = settleDecision(rd, settle, target);
      while (!sd.done) { await sleep(SETTLE_POLL_MS); cv = await readCanvas(); rd.push({ t: performance.now() - ts, scale: canvasScale(cv) }); sd = settleDecision(rd, settle, target); }
      // Then let the 60-frame average catch up (at most MS_SETTLE_MS), so OVERLOADED means the page really was slow at the shot.
      const tm = performance.now(), mr = [{ t: 0, ms: await page.evaluate(() => window.__ms) }];
      let md = msDecision(mr);
      while (!md.done) { await sleep(SETTLE_POLL_MS); mr.push({ t: performance.now() - tm, ms: await page.evaluate(() => window.__ms) }); md = msDecision(mr); }
      await stopWake(); stopWake = null;
      const file = join(out, `seed${seed}-${n}${sx}.png`), png = Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 1 } })).data, 'base64'), st = pngStats(png);
      writeFileSync(file, png);
      const gp = gr && await page.evaluate(() => [document.querySelector('canvas').style.opacity || '-', location.search]), gt = gr ? ` | giant mode ${gr[0]} E ${gr[1].toFixed(3)} opacity ${gp[0]} url ${gp[1]}` : '';
      const msf = await page.evaluate(() => window.__ms), st2 = settleText(sd), ov = overloadTag(msf), mt = msText(md);
      console.log(`seed ${seed} ${n}: room ${V[n].room} | ready ${readyMs} ms | ${canvasText(cv)}${expectedText(target)}${st2 ? ' ' + st2 : ''}${Number.isFinite(firstScale) ? ` (first reading scale ${firstScale.toFixed(2)})` : ''} | mean ${st.mean.toFixed(1)} std ${st.std.toFixed(1)}${gt} | ${msf.toFixed(1)} ms/frame${mt ? ' (' + mt + ')' : ''}${ov ? ' ' + ov : ''} -> ${file}`);
    }
    } finally { if (stopWake) await stopWake(); }
    const d = await page.evaluate(() => { const b = window.__dbg; return b && { ttfw: b.ttfw, frames: b.frames, pumpAvg: b.pump / b.pumpN, pumpMax: b.pumpMax, rooms: b.rooms.map((r) => ({ id: r.id, arch: r.arch, v: r.v, t: r.t, frames: r.frames, st: r.stages.map((x) => x.join(':')).join(' ') })) }; });
    if (d) { console.log(`seed ${seed} DEV: first walkable ${d.ttfw?.[0]} ms after navigation (${d.ttfw?.[1]} ms after the renderer was ready) | pump per frame avg ${d.pumpAvg.toFixed(2)} max ${d.pumpMax.toFixed(2)} ms over ${d.frames} frames | ${d.rooms.length} rooms built`); for (const r of d.rooms) console.log(`   room ${r.id} ${r.arch}: ${r.v} v ${r.t} t, ${r.frames} frames | stage:frames:ms ${r.st}`); }
    for (const l of logs) console.log('   ' + l);
  };
  // --walk[=N] (needs --dev): per seed a fresh page, then the page's own walker sprints through the first N rooms of the main path (window.__walk); prints the statistics.
  const walkN = walkArg(A) || (measure.length ? 10 : 0);
  const walkSeed = async (seed) => {
    logs.length = blogs.length = 0;
    await page.goto(`${base}?seed=${seed}`, { waitUntil: 'load' });
    // A hidden page's rAF runs at ~1 Hz until something captures it: keep it observed with a tiny capture every 200 ms (from before __ready until the walk ends).
    const stopWake = keepAwake();
    try {
      await waitReady(`seed ${seed} walk`, 50, () => '', false);
      const r = await Promise.race([page.evaluate((n) => window.__walk(n), walkN).catch((e) => 'evaluate failed: ' + e.message), sleep(100000).then(() => 'harness timeout (100 s)')]);
      console.log(`seed ${seed} WALK ${walkN} rooms: ${JSON.stringify(r)}`);
    } finally { await stopWake(); }
    for (const l of logs) console.log('   ' + l);
  };
  for (const vp of vps) {
    [W, H] = vp; await setVp();
    for (const seed of seedList) if (wantViews) { try { await shootViews(seed); } catch (e) { if (!/detached|Execution context|Target closed/i.test(e.message)) throw e; console.error(`retry seed ${seed}: ${e.message}`); await shootViews(seed); } }
    if (walkN && !measure.length) for (const seed of seedList.length ? seedList : [1]) await walkSeed(seed);
    for (const n of plan) {
      try { await shoot(n); } catch (e) { if (!/detached|Execution context|Target closed/i.test(e.message)) throw e; console.error(`retry ${n.name}: ${e.message}`); await shoot(n); } // one bounded retry
    }
  }
  // --measure: per configuration (viewport + device scale factor) and seed, a fresh page, the shipped start screen until the first room is walkable, then __go('lock') (play state: the governor and the device pixel ratio apply) and the page's own walker through walkN rooms
  // of the main path (window.__walk). The hidden page is kept observed from BEFORE the navigation (a 200 ms capture), so rAF is not throttled. One `MEASURE {json}` line per configuration.
  const measureOne = async (cfg, seed, gov, old = 0, slow = 0) => { // old: the page keeps the base (distance-only) build order, ?old=1 (DEV), for the BEFORE column of walk.plugs
    [W, H] = [cfg.w, cfg.h]; dsf = cfg.dsf; await setVp(); logs.length = blogs.length = 0;
    const stopWake = keepAwake(), tn = performance.now();
    try {
      await page.goto(`${base}?seed=${seed}${old ? '&old=1' : ''}${slow ? '&slow=1' : ''}`, { waitUntil: 'load' });
      await waitReady(`seed ${seed} measure`, 50, () => '', false);
      const readyMs = performance.now() - tn; // navigation -> window.__ready of this walk page
      const first = await page.evaluate(() => { const d = window.__dbg; return { ttfw: d.ttfw, preN: d.preN, preMax: d.preMax }; });
      await page.evaluate(() => { window.__go('lock'); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); }); // enter play (what a click does, without a real pointer lock), then two frames at the play size
      const walk = await Promise.race([page.evaluate((n) => window.__walk(n), walkN).catch((e) => ({ error: 'evaluate failed: ' + e.message })), sleep(slow ? 170000 : 100000).then(() => ({ error: 'harness timeout' }))]);
      const env = await page.evaluate(() => ({ adapter: window.__gpu, visibility: document.visibilityState, devicePixelRatio, viewport: [innerWidth, innerHeight], canvas: [document.querySelector('canvas').width, document.querySelector('canvas').height], css: [document.querySelector('canvas').clientWidth, document.querySelector('canvas').clientHeight] }));
      if (walk.error) throw new Error(walk.error);
      if (env.devicePixelRatio !== cfg.dsf) console.log(`WARNING: requested device scale factor ${cfg.dsf} but the page reports devicePixelRatio ${env.devicePixelRatio}`);
      const { diag, ...walkRest } = walk; // A1 stall probe: the walk's diag block (src/main.js `__dg`) goes on its own lines, MEASURE stays as before and is printed first
      if (bm.banner) console.log(bm.banner);
      console.log('MEASURE ' + JSON.stringify(measureReport({ cfg, seed, tier, gov, walkN, first, walk: walkRest, env })));
      console.log(readyLine(`measure seed ${seed} ${cfg.w}x${cfg.h}@${cfg.dsf}${old ? ' old-order' : ''}${slow ? ' slow-pace' : ''}`, readyMs));
      // diagLines (tools/args.mjs, pure, tested): one JSON document per line plus the stand / cancel / cpuFrame / per-room lines and the legend. Never throws; MEASURE is already out.
      for (const l of diagLines(diag)) console.log(l);
    } finally { await stopWake(); }
    for (const l of logs) console.log('   ' + l);
  };
  if (measure.length) {
    const gov = govLive(A), off = gov ? null : await page.evaluateOnNewDocument(() => { window.__off = true; }); // no governor: native size x tier scale
    for (const cfg of measure) for (const seed of seedList.length ? seedList : [1]) { for (const sl of flag('--paces') ? [0, 1] : [0]) { await measureOne(cfg, seed, gov, 0, sl); if (flag('--vs-old')) await measureOne(cfg, seed, gov, 1, sl); } } // --vs-old: every measurement is repeated with the base build order (walk.plugs.order 'base')
    if (off) await page.removeScriptToEvaluateOnNewDocument(off.identifier);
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
  if (bench && benchRows.length) {
    const f = (x) => (x == null ? '     n/a' : x.toFixed(2).padStart(8)), ts = benchRows[0][govs[0]].ts;
    console.log(`\nframe time at ${W}x${H} CSS px, device scale factor ${dsf0}, tier ${tier}: unpresented back-to-back GPU-complete time (120 frames after 10 warm-up, each awaited on onSubmittedWorkDone; independent of rAF)\nGPU timestamp-query signal: ${ts ? 'ACTIVE' : 'NOT active (governor would use the wall-clock signal)'}`);
    for (const m of govs) {
      console.log(`\ngovernor ${m.toUpperCase()}${m == 'on' ? ' (cap + shipped controller, settled on a virtual clock)' : ' (native size x tier scale, no cap)'}\npose        p50 ms   p95 ms  worst ms  mean ms  canvas      gov n/20  eff.scale  gpu-ts mean ms (n)  seed  page ready (navigation -> __ready)`);
      for (const b of benchRows) { const r = b[m]; console.log(`${b.n.padEnd(10)}${f(r.p50)} ${f(r.p95)} ${f(r.worst)} ${f(r.mean)}  ${(r.w + 'x' + r.h).padEnd(10)}  ${m == 'on' ? String(r.n).padStart(2) + '/20' : '  - '}      ${(r.w / (W * dsf0)).toFixed(3)}   ${r.gpu == null ? 'n/a' : r.gpu.toFixed(2) + ' (' + r.gpuN + ')'}  ${b.seed}  ${readyText(b.ready)}`); }
      console.log(`overall mean ${(benchRows.reduce((a, b) => a + b[m].mean, 0) / benchRows.length).toFixed(2)} ms`);
    }
  }
  printErr(); // always printed, an explicit 0 when none (the failure path prints them from the catch below)
  console.log(`adapter: ${adapter}\nviewports ${vps.map((v) => v.join('x')).join(', ')} dsf ${dsf0}`);
  console.log(`chrome: 1 launch, hidden (open -g -j), profile ${profile}`);
} catch (e) { console.error('HARNESS FAILED: ' + e.message); printErr(); code = 1; }
await cleanup();
process.exit(fail || code);
