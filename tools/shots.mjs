// Headed real-GPU screenshot harness: node tools/shots.mjs [--label L] [--bench] [--no-build] [--server] [--poses a,b] [--cam x,y,z,yaw,pitch[,fov]] [--out name] (ad-hoc close-up, file <name>.png, default cam.png)
import puppeteer from 'puppeteer-core';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { POSES } from '../src/poses.js';

const root = resolve(import.meta.dirname || new URL('..', import.meta.url).pathname);
const A = process.argv.slice(2), flag = (k) => A.includes(k), arg = (k, d) => (A.includes(k) ? A[A.indexOf(k) + 1] : d);
const label = arg('--label', 'latest'), bench = flag('--bench');
const [W, H] = bench ? [2560, 1440] : [1600, 900];
const cam = arg('--cam', '');
const names = cam ? [arg('--out', 'cam')] : arg('--poses', '') ? arg('--poses').split(',') : POSES.map((p) => p.name);
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const html = resolve(root, 'dist/index.html');

if (!flag('--no-build')) {
  const r = spawnSync(process.execPath, [resolve(root, 'build.mjs')], { cwd: root, stdio: 'inherit' });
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
const profile = mkdtempSync(join(tmpdir(), 'hypogeum-chrome-'));
const args = [
  '--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--no-first-run', '--no-default-browser-check',
  '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  `--window-size=${W},${H + 200}`, ...(bench ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
];
const browser = await puppeteer.launch({ executablePath: CHROME, headless: false, userDataDir: profile, args, defaultViewport: null, ignoreDefaultArgs: ['--enable-automation'], timeout: 60000 });
let code = 0;
try {
  const page = (await browser.pages())[0] || (await browser.newPage());
  const logs = [];
  page.on('console', (m) => { if (['error', 'warning', 'warn'].includes(m.type())) logs.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => logs.push('[pageerror] ' + e.message));
  const cdp = await page.createCDPSession();
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  let adapter = '';
  for (const n of names) {
    logs.length = 0;
    await page.goto(`${base}?${cam ? 'cam=' + encodeURIComponent(cam) : 'pose=' + encodeURIComponent(n)}`, { waitUntil: 'load' });
    try { await page.waitForFunction('window.__ready === true', { timeout: 60000, polling: 100 }); }
    catch { console.error(`TIMEOUT waiting for __ready on pose ${n}; page text: ${await page.evaluate(() => document.body.innerText.slice(0, 200))}`); throw new Error('ready timeout'); }
    if (!adapter) adapter = await page.evaluate(() => window.__gpu); // the PAGE's adapter
    await new Promise((r) => setTimeout(r, bench ? 2500 : 1500)); // let the 60-frame average settle
    let ms = await page.evaluate(() => window.__ms);
    if (bench) ms = await page.evaluate(() => window.__bench(120)); // GPU-awaited frame cost, not the rAF interval
    const hud = await page.evaluate(() => document.getElementById('m').textContent || document.getElementById('dbg')?.textContent || '');
    const file = join(out, `${n}.png`);
    await page.screenshot({ path: file, captureBeyondViewport: false, clip: { x: 0, y: 0, width: W, height: H } });
    console.log(`${n}: ${ms.toFixed(2)} ms/frame (${(1000 / ms).toFixed(0)} fps)${hud ? ' | ' + hud : ''} -> ${file}`);
    for (const l of logs) console.log('   ' + l);
  }
  console.log(`adapter: ${adapter}\nviewport ${W}x${H} dsf 1${bench ? ' (bench: window.__bench(120), each frame awaited on onSubmittedWorkDone)' : ''}`);
} catch (e) { console.error('HARNESS FAILED: ' + e.message); code = 1; }
await browser.close().catch(() => {});
server && server.close();
rmSync(profile, { recursive: true, force: true });
process.exit(code);
