// Quiet real-GPU screenshot harness: node tools/shots.mjs [--label L] [--bench] [--no-build] [--server] [--poses a,b] [--cam x,y,z,yaw,pitch[,fov]] [--out name] [--menu: start screen, pause menu, one pose] (PNGs land in shots/<label>/<pose>.png; ad-hoc close-up: file <name>.png, default cam.png)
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
import * as G from '../src/giant.js';

const root = resolve(import.meta.dirname || new URL('..', import.meta.url).pathname);
const A = process.argv.slice(2), flag = (k) => A.includes(k), arg = (k, d) => (A.includes(k) ? A[A.indexOf(k) + 1] : d);
const label = arg('--label', 'latest'), bench = flag('--bench');
const [W, H] = bench ? [2560, 1440] : [1600, 900];
const cam = arg('--cam', '');
const giant = flag('--giant'); // npm run shots:giant [-- --only a,b --label L]: the stone giant capture set (needs the DEV build for ?t=)
// The giant set (24 PNGs): cameras are placed relative to where giant.js' own seek() puts the giant at each time T (walker fixed at the wake point).
const WK = [86.5, 5.8, -6.3], MOUTH = [84.4, -6.3], FOV = { far: 0.55, mid: 0.8, near: 0.9 };
const gstate = (t) => { G.seek(t, ...WK); let cx = 0, cy = 0, cz = 0; for (let i = 0; i < 17; i++) { cx += G.X[i * 7] / 17; cy += G.X[i * 7 + 1] / 17; cz += G.X[i * 7 + 2] / 17; } return { cx, cy, cz, top: G.ST[G.I.HTOP] }; };
const aim = (p, t, fov) => [...p, Math.atan2(t[2] - p[2], t[0] - p[0]), Math.atan2(t[1] - p[1], Math.hypot(t[0] - p[0], t[2] - p[2])), fov].map((v) => +v.toFixed(4));
const walkerAt = (t, d) => { // where a walker coming from the arena mouth stands, d metres (horizontal) from the nearest mass, eye 1.7 m above the floor
  const g = gstate(t); let p = MOUTH;
  for (let k = 0; k <= 200; k++) { const x = MOUTH[0] + (g.cx - MOUTH[0]) * k / 200, z = MOUTH[1] + (g.cz - MOUTH[1]) * k / 200; p = [x, z]; if (G.near(x, z) <= d) break; }
  return [p[0], G.arenaGround(p[0], p[1]) + 1.7, p[1]];
};
const giantSet = () => {
  const out = [], SM = [['dormant', 0], ['rise', 6], ['stand', 12.5], ['stride', 20.2]];
  for (const [n, t] of SM) for (const [dn, d] of [['60m', 0], ['25m', 25], ['10m', 10]]) {
    const g = gstate(t), tgt = d == 10 ? [g.cx, Math.max(g.cy, g.top * 0.8), g.cz] : [g.cx, Math.max(g.cy, g.top * 0.55), g.cz];
    out.push({ name: `still-${n}-${dn}`, t, cam: aim(d ? walkerAt(t, d) : [66.4, 12.4, 5.7], tgt, d ? (d == 10 ? FOV.near : FOV.mid) : FOV.far) }); // 60 m = the west top tier (pose toptier): the farthest standpoint with a clear view of the whole floor
  }
  for (const t of [1, 3, 5, 7, 9, 11]) out.push({ name: `rise-t${String(t).padStart(2, '0')}`, t, cam: aim([86, 7.5, -9], [118, 13, 0], 0.65) });
  for (let k = 0; k < 6; k++) { const t = +(19.5 + k * 6.67 / 6).toFixed(3); out.push({ name: `stride-${k}-t${t}`, t, cam: aim([88, 7.5, 10], [112, 11, -1], 0.85) }); }
  const o = arg('--only', '');
  return o ? out.filter((s) => o.split(',').some((q) => s.name.includes(q))) : out;
};
const GS = giant ? giantSet() : [];
const menu = flag('--menu');
const names = giant ? GS.map((s) => s.name) : menu ? ['start', 'pause', 'nave'] : cam ? [arg('--out', 'cam')] : arg('--poses', '') ? arg('--poses').split(',') : POSES.map((p) => p.name);
if (process.platform !== 'darwin') { console.error(`HARNESS FAILED: unsupported platform ${process.platform}: the quiet harness only launches hidden Chrome on macOS (open -g -j); refusing to start a visible browser`); process.exit(2); }
const APP = process.env.CHROME || 'Google Chrome'; // only selects the app bundle given to `open -a`; Chrome is never spawned directly
const html = resolve(root, giant ? 'dist/giant.html' : bench ? 'dist/bench.html' : 'dist/index.html'); // bench needs the DEV build (window.__bench is not shipped in release)

if (!flag('--no-build')) {
  const r = spawnSync(process.execPath, [resolve(root, 'build.mjs'), ...(giant ? ['--dev', '--out', 'dist/giant.html'] : bench ? ['--dev', '--out', 'dist/bench.html'] : [])], { cwd: root, stdio: 'inherit' });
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
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  let adapter = '';
  const benchRows = [];
  const shoot = async (n) => {
    logs.length = 0;
    const ui = menu && n != 'nave'; // menu shots load the page with no camera flags (start screen); 'pause' then opens the pause menu through the page's __go hook (no real pointer lock)
    const tl = performance.now(); // load time = navigation start -> window.__ready (works on the release page)
    await page.goto(`${base}${ui ? '' : '?' + (cam ? 'cam=' + encodeURIComponent(cam) : 'pose=' + encodeURIComponent(n))}`, { waitUntil: 'load' });
    try { await page.waitForFunction('window.__ready === true', { timeout: 60000, polling: 25 }); }
    catch (e) { if (/detached/i.test(e.message)) throw e; console.error(`TIMEOUT waiting for __ready on pose ${n}; page text: ${await page.evaluate(() => document.body.innerText.slice(0, 200)).catch(() => '?')}`); throw new Error('ready timeout'); }
    const load = Math.round(performance.now() - tl);
    if (n == 'pause') { await page.evaluate(() => { __go('lock'); __go('unlock'); }); await new Promise((r) => setTimeout(r, 500)); }
    if (!adapter) adapter = await page.evaluate(() => window.__gpu); // the PAGE's adapter
    await new Promise((r) => setTimeout(r, bench ? 2500 : 1500)); // let the 60-frame average settle
    let ms = await page.evaluate(() => window.__ms);
    if (bench) { const b = await page.evaluate(() => window.__bench(60, 10)); ms = b.mean; benchRows.push({ n, ...b }); } // GPU-awaited, rAF-independent
    const gen = bench && (await page.evaluate(() => { const d = window.__dbg; return d && `gen ${d.ms} ms, ${d.v} v, ${d.tris} t, ${d.cc} cull cells`; })); // DEV page only (the bench build)
    const hud = await page.evaluate(() => document.getElementById('m').textContent || document.getElementById('dbg')?.textContent || '');
    const file = join(out, `${n}.png`);
    writeFileSync(file, Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 1 } })).data, 'base64')); // raw CDP: page.screenshot() calls bringToFront (steals focus)
    console.log(bench ? `${n}: load ${load} ms | ${gen || 'no __dbg'} | bench ${ms.toFixed(2)} ms/frame -> ${file}` : `${n}: load ${load} ms | ${ms.toFixed(2)} ms/frame (${(1000 / ms).toFixed(0)} fps)${hud ? ' | ' + hud : ''} -> ${file}`);
    for (const l of logs) console.log('   ' + l);
  };
  const gshot = async (sh, first) => { // giant set: one page load (?t=&cam=), then the DEV hook __shot(T, camera) re-seeks and re-aims; the debug overlay is removed before the capture
    logs.length = 0;
    if (first) {
      await page.goto(`${base}?t=${sh.t}&cam=${sh.cam.join(',')}`, { waitUntil: 'load' });
      try { await page.waitForFunction('window.__ready === true', { timeout: 90000, polling: 25 }); }
      catch (e) { console.error(`TIMEOUT waiting for __ready; page text: ${await page.evaluate(() => document.body.innerText.slice(0, 600)).catch(() => '?')}\n${logs.join('\n')}`); throw e; }
      adapter = await page.evaluate(() => window.__gpu);
    }
    const st = await page.evaluate((a) => { const f = window.__dbg.frames; return { s: window.__shot(...a), f }; }, [sh.t, ...sh.cam]);
    await page.evaluate(() => document.getElementById('dbg')?.remove());
    await page.waitForFunction((f) => window.__dbg.frames >= f + 6, { timeout: 30000, polling: 25 }, st.f);
    await new Promise((r) => setTimeout(r, 300));
    const file = join(out, `${sh.name}.png`);
    writeFileSync(file, Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 1 } })).data, 'base64'));
    console.log(`${sh.name}: T ${sh.t} body (${st.s.slice(0, 2).map((v) => v.toFixed(1))}) head top ${st.s[2].toFixed(1)} mode ${st.s[3]} cam ${sh.cam.join(',')} -> ${file}`);
    for (const l of logs) console.log('   ' + l);
  };
  if (giant) for (const [i, sh] of GS.entries()) await gshot(sh, !i);
  else for (const n of names) {
    try { await shoot(n); } catch (e) { if (!/detached|Execution context|Target closed/i.test(e.message)) throw e; console.error(`retry ${n}: ${e.message}`); await shoot(n); } // one bounded retry
  }
  if (bench && benchRows.length) {
    const f = (x) => x.toFixed(2).padStart(8);
    console.log(`\nframe time at ${W}x${H}: unpresented back-to-back GPU-complete time (60 frames after 10 warm-up, each awaited on onSubmittedWorkDone; independent of rAF)\npose      mean ms  worst ms`);
    for (const b of benchRows) console.log(`${b.n.padEnd(9)}${f(b.mean)} ${f(b.worst)}`);
    console.log(`overall mean ${(benchRows.reduce((a, b) => a + b.mean, 0) / benchRows.length).toFixed(2)} ms`);
  }
  console.log(`adapter: ${adapter}\nviewport ${W}x${H} dsf 1`);
  console.log(`chrome: 1 launch, hidden (open -g -j), profile ${profile}`);
} catch (e) { console.error('HARNESS FAILED: ' + e.message); code = 1; }
await cleanup();
process.exit(code);
