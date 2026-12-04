import { initGPU } from './gpu.js';
import { FOG, getTier } from './quality.js';

/* global DEV */
async function main() {
  const canvas = document.getElementById('c');
  const g = await initGPU(canvas);
  if (!g) return;
  const { device, ctx } = g;
  if (DEV) window.__dbg = { device, tier: getTier(), frames: 0 };
  const resize = () => {
    const r = devicePixelRatio || 1;
    canvas.width = Math.max(1, (canvas.clientWidth * r) | 0);
    canvas.height = Math.max(1, (canvas.clientHeight * r) | 0);
  };
  addEventListener('resize', resize);
  resize();
  const frame = () => {
    const enc = device.createCommandEncoder();
    enc.beginRenderPass({
      colorAttachments: [{ view: ctx.getCurrentTexture().createView(), clearValue: FOG, loadOp: 'clear', storeOp: 'store' }],
    }).end();
    device.queue.submit([enc.finish()]);
    if (DEV) window.__dbg.frames++;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
main().catch((e) => { const m = document.getElementById('m'); m.textContent = 'Error: ' + e.message; m.style.display = 'flex'; });
