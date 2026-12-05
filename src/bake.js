import { TEX_WGSL } from './shaders.js';
// Bakes the 64^3 detail volume (rgba16f, 7 mips) on the GPU. Returns a sampleable 3D texture view.
export async function bakeNoise(device) {
  const mod = device.createShaderModule({ code: TEX_WGSL });
  const err = (await mod.getCompilationInfo()).messages.filter((m) => m.type === 'error');
  if (err.length) throw new Error('bake WGSL: ' + err.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('; '));
  const pipe = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: mod, entryPoint: 'g' } });
  const R = 64, N = 7;
  const tex = device.createTexture({ size: [R, R, R], dimension: '3d', format: 'rgba16float', mipLevelCount: N, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING });
  const ub = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  for (let l = 0; l < N; l++) {
    const r = R >> l;
    device.queue.writeBuffer(ub, 0, new Uint32Array([r, 0, 0, 0]));
    const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: tex.createView({ dimension: '3d', baseMipLevel: l, mipLevelCount: 1 }) }, { binding: 1, resource: { buffer: ub } }] });
    const e = device.createCommandEncoder(), p = e.beginComputePass();
    p.setPipeline(pipe); p.setBindGroup(0, bg); p.dispatchWorkgroups(Math.ceil(r / 4), Math.ceil(r / 4), Math.ceil(r / 4)); p.end();
    device.queue.submit([e.finish()]);
  }
  return tex.createView({ dimension: '3d' });
}
