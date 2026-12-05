// Quiet real-GPU screenshot harness: node tools/shots.mjs [--label L] [--bench] [--probe] [--viewport=WxH[,WxH...]] [--no-build] [--server] [--poses a,b] [--cam x,y,z,yaw,pitch[,fov]] [--out name] [--menu: start screen, pause menu, one pose] (PNGs land in shots/<label>/<pose>.png; ad-hoc close-up: file <name>.png, default cam.png)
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
import { parseViewports, viewportArg, sizeSuffix } from './viewport.mjs';

const root = resolve(import.meta.dirname || new URL('..', import.meta.url).pathname);
const A = process.argv.slice(2), flag = (k) => A.includes(k), arg = (k, d) => (A.includes(k) ? A[A.indexOf(k) + 1] : d);
const label = arg('--label', 'latest'), bench = flag('--bench');
const probe = flag('--probe'), dev = bench || probe; // --probe: DEV build, per state: visibilityState, rAF cadence, GPU-awaited frame time, adapter, canvas size (needs a --menu run for the states)
const vps = parseViewports(viewportArg(A) ?? (bench ? '2560x1440' : '1600x900')); // --viewport=WxH[,WxH...]: every shot is taken at every size; files get a -WxH suffix unless it is the single default 1600x900
let [W, H] = vps[0];
const cam = arg('--cam', '');
const menu = flag('--menu');
const names = menu ? ['start', 'pause', 'nave'] : cam ? [arg('--out', 'cam')] : arg('--poses', '') ? arg('--poses').split(',') : POSES.map((p) => p.name);
if (process.platform !== 'darwin') { console.error(`HARNESS FAILED: unsupported platform ${process.platform}: the quiet harness only launches hidden Chrome on macOS (open -g -j); refusing to start a visible browser`); process.exit(2); }
const APP = process.env.CHROME || 'Google Chrome'; // only selects the app bundle given to `open -a`; Chrome is never spawned directly
const html = resolve(root, dev ? 'dist/bench.html' : 'dist/index.html'); // bench needs the DEV build (window.__bench is not shipped in release)

if (!flag('--no-build')) {
  const r = spawnSync(process.execPath, [resolve(root, 'build.mjs'), ...(dev ? ['--dev', '--out', 'dist/bench.html'] : [])], { cwd: root, stdio: 'inherit' });
  if (r.status) process.exit(r.status);
}
let server;
let base = pathToFileURL(html).href;
if (flag('--server')) {
  server = createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(readFileSync(html)); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}/`;
}
const out = resolve(root, 'shots', label);
mkdirSync(out, { recursive: true });
const HARD_MS = +(process.env.SHOTS_TIMEOUT_MS || 300000);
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
let browser, watch, hard, cleaning;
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
const die = (msg, c) => { console.error(msg); killTree(); cleanup().then(() => process.exit(c)); };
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
  const setVp = () => cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await setVp();
  const probeRows = [];
  const measure = (tag) => page.evaluate(async () => { // rAF cadence over 61 frames, then __bench (GPU-awaited, rAF-independent)
    const ts = await new Promise((ok) => { const t = []; const f = (x) => (t.push(x), t.length < 61 ? requestAnimationFrame(f) : ok(t)); requestAnimationFrame(f); });
    const d = ts.slice(1).map((x, i) => x - ts[i]), c = document.querySelector('canvas'), b = await window.__bench(60, 10);
    return { vis: document.visibilityState, focus: document.hasFocus(), rafMean: d.reduce((a, x) => a + x, 0) / d.length, rafWorst: Math.max(...d), gpuMean: b.mean, gpuWorst: b.worst, canvas: `${c.width}x${c.height}`, dpr: devicePixelRatio, ms: window.__ms };
  }).then((r) => probeRows.push({ tag, ...r }));
  let adapter = '';
  const benchRows = [];
  const shoot = async (n) => {
    const sx = sizeSuffix(vps, [W, H]);
    logs.length = 0;
    const ui = menu && n != 'nave'; // menu shots load the page with no camera flags (start screen); 'pause' then opens the pause menu through the page's __go hook (no real pointer lock)
    await page.goto(`${base}${ui ? '' : '?' + (cam ? 'cam=' + encodeURIComponent(cam) : 'pose=' + encodeURIComponent(n))}`, { waitUntil: 'load' });
    try { await page.waitForFunction('window.__ready === true', { timeout: 60000, polling: 100 }); }
    catch (e) { if (/detached/i.test(e.message)) throw e; console.error(`TIMEOUT waiting for __ready on pose ${n}; page text: ${await page.evaluate(() => document.body.innerText.slice(0, 200)).catch(() => '?')}`); throw new Error('ready timeout'); }
    if (n == 'pause') { await page.evaluate(() => { __go('lock'); __go('unlock'); }); await new Promise((r) => setTimeout(r, 500)); }
    if (!adapter) adapter = await page.evaluate(() => window.__gpu); // the PAGE's adapter
    await new Promise((r) => setTimeout(r, bench ? 2500 : 1500)); // let the 60-frame average settle
    let ms = await page.evaluate(() => window.__ms);
    if (probe) await measure(`${n}${sx}`);
    if (bench) { const b = await page.evaluate(() => window.__bench(60, 10)); ms = b.mean; benchRows.push({ n: n + sx, ...b }); } // GPU-awaited, rAF-independent
    const hud = await page.evaluate(() => document.getElementById('m').textContent || document.getElementById('dbg')?.textContent || '');
    const file = join(out, `${n}${sx}.png`);
    writeFileSync(file, Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 1 } })).data, 'base64')); // raw CDP: page.screenshot() calls bringToFront (steals focus)
    console.log(bench ? `${n}: bench ${ms.toFixed(2)} ms/frame -> ${file}` : `${n}: ${ms.toFixed(2)} ms/frame (${(1000 / ms).toFixed(0)} fps)${hud ? ' | ' + hud : ''} -> ${file}`);
    if (probe && n == 'pause') { await page.evaluate(() => __go('lock')); await new Promise((r) => setTimeout(r, 500)); await measure(`play${sx}`); } // playing state: __go('lock') needs no real pointer lock
    for (const l of logs) console.log('   ' + l);
  };
  for (const vp of vps) {
    [W, H] = vp; await setVp();
    for (const n of names) {
      try { await shoot(n); } catch (e) { if (!/detached|Execution context|Target closed/i.test(e.message)) throw e; console.error(`retry ${n}: ${e.message}`); await shoot(n); } // one bounded retry
    }
  }
  if (probeRows.length) {
    const f = (x) => x.toFixed(2).padStart(8);
    console.log('\nPROBE state-size        vis      focus  rAF mean  rAF max  GPU mean  GPU max  canvas  dpr');
    for (const p of probeRows) console.log(`${p.tag.padEnd(18)} ${p.vis.padEnd(8)} ${String(p.focus).padEnd(6)} ${f(p.rafMean)} ${f(p.rafWorst)} ${f(p.gpuMean)} ${f(p.gpuWorst)}  ${p.canvas} ${p.dpr}`);
  }
  if (bench && benchRows.length) {
    const f = (x) => x.toFixed(2).padStart(8);
    console.log(`\nframe time at ${W}x${H}: unpresented back-to-back GPU-complete time (60 frames after 10 warm-up, each awaited on onSubmittedWorkDone; independent of rAF)\npose      mean ms  worst ms`);
    for (const b of benchRows) console.log(`${b.n.padEnd(9)}${f(b.mean)} ${f(b.worst)}`);
    console.log(`overall mean ${(benchRows.reduce((a, b) => a + b.mean, 0) / benchRows.length).toFixed(2)} ms`);
  }
  console.log(`adapter: ${adapter}\nviewports ${vps.map((v) => v.join('x')).join(', ')} dsf 1`);
  console.log(`chrome: 1 launch, hidden (open -g -j), profile ${profile}`);
} catch (e) { console.error('HARNESS FAILED: ' + e.message); code = 1; }
await cleanup();
process.exit(code);
