import { initGPU } from './gpu.js';
import { getTier, VOX, S1_DIMS, S1_ORIGIN } from './quality.js';
import { testHall } from './layout.js';
import { computeField, evalDensityCPU } from './field.js';
import { surfaceNets } from './mesh.js';
import { getPose, POSES } from './poses.js';
import { makeRenderer, flyCam } from './render.js';

/* global DEV */
async function main() {
  const canvas = document.getElementById('c');
  const g = await initGPU(canvas);
  if (!g) return;
  const t0 = performance.now();
  const hall = testHall(1);
  const D = await computeField(g.device, hall.prims, hall.count, S1_DIMS, S1_ORIGIN, VOX);
  const mesh = surfaceNets(D, S1_DIMS, S1_ORIGIN, VOX);
  const ms = Math.round(performance.now() - t0), tris = mesh.idx.length / 3;
  console.log(`gen ${ms} ms, ${mesh.vcount} v, ${tris} t`);
  const dbg = DEV && (window.__dbg = { device: g.device, tier: getTier(), frames: 0, ms, tris, cells: 0 });
  if (DEV) {
    // GPU vs CPU density on a deterministic sample (every 89th cell).
    const [nx, ny] = S1_DIMS;
    let md = 0, n = 0;
    for (let c = 0; c < D.length; c += 89, n++) {
      const x = c % nx, y = ((c / nx) | 0) % ny, z = (c / (nx * ny)) | 0;
      md = Math.max(md, Math.abs(D[c] - evalDensityCPU(hall.prims, hall.count, S1_ORIGIN[0] + x * VOX, S1_ORIGIN[1] + y * VOX, S1_ORIGIN[2] + z * VOX)));
    }
    Object.assign(dbg, { maxdiff: md, samples: n, pass: md <= 1e-3 });
    const s = `gpu ok | gen ${ms} ms | maxdiff ${md.toExponential(2)} | ${md <= 1e-3 ? 'PASS' : 'FAIL'} | tris ${tris}`;
    console.log(s);
    document.body.append(Object.assign(document.createElement('pre'), { id: 'dbg', textContent: s, style: 'position:fixed;top:0;left:4px;margin:0;color:#8fb0c8;font:12px monospace' }));
    document.title = s;
  }
  const draw = await makeRenderer(g, canvas, mesh);
  const cam = flyCam(canvas);
  cam.set(getPose(new URLSearchParams(location.search).get('pose')));
  addEventListener('keydown', (e) => { const i = +e.key; if (i >= 1 && i <= POSES.length) cam.set(getPose(i)); });
  const iv = []; let ready = 0;
  const resize = () => {
    const r = devicePixelRatio || 1;
    canvas.width = Math.max(1, (canvas.clientWidth * r) | 0);
    canvas.height = Math.max(1, (canvas.clientHeight * r) | 0);
  };
  addEventListener('resize', resize);
  resize();
  let last = performance.now(), last0 = last;
  const frame = (now) => {
    cam.step(Math.min((now - last) / 1000, 0.1)); last = now;
    const k = draw(cam);
    iv.push(now - last0); last0 = now; if (iv.length > 60) iv.shift();
    window.__ms = iv.reduce((a, b) => a + b, 0) / iv.length;
    if (++ready >= 4) window.__ready = true;
    if (DEV) { dbg.frames++; dbg.cells = k; }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
main().catch((e) => { const m = document.getElementById('m'); m.textContent = 'Error: ' + e.message; m.style.display = 'flex'; });
