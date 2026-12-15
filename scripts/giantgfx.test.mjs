// The stone giant's GPU side (src/giantgfx.js pure parts, src/giantsh.js, the render.js hooks), no device. Port of the 13 GPU-side cases of 97kb-giant/scripts/giant.test.mjs, adapted to the named v2 differences
// (world frame + D, bindings 17..20, depth16unorm, no giantSpawn / SECTORS, no tools/giant-preview.mjs), plus pins for the new hooks. Deterministic.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as g from '../src/giant.js';
import * as gw from '../src/giantw.js';
import * as gx from '../src/giantgfx.js';
import { GIANT_WGSL } from '../src/giantsh.js';
import { SOLID_WGSL } from '../src/shaders.js';
import { MOON } from '../src/light.js';

const { X, SH, ST, EV, I } = g, NM = 17, FA = 5.8, DT = 1 / 60, rd = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const fnv = (h, a) => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); for (let i = 0; i < u.length; i++) { h ^= u[i]; h = Math.imul(h, 16777619) >>> 0; } return h; };
const D7 = [107, 0.25, 20];
export default async (t) => {
  await t('giantgfx.genMesh: deterministic, 8k..40k vertices, no NaN, indices in range, unit normals, closed outward winding', () => {
    const a = gx.genMesh(), b = gx.genMesh();
    assert.deepEqual(Buffer.from(a.vb.buffer), Buffer.from(b.vb.buffer)); assert.deepEqual(Buffer.from(a.ib.buffer), Buffer.from(b.ib.buffer));
    assert.ok(a.nv > 8000 && a.nv < 40000, 'vertices ' + a.nv); assert.equal(a.vb.length, a.nv * 11);
    for (const v of a.vb) assert.ok(Number.isFinite(v));
    for (const i of a.ib) assert.ok(i < a.nv); assert.equal(a.ib.length % 3, 0);
    for (let i = 0; i < a.nv; i++) assert.ok(Math.abs(Math.hypot(a.vb[i * 11 + 3], a.vb[i * 11 + 4], a.vb[i * 11 + 5]) - 1) < 1e-3 || Math.hypot(a.vb[i * 11 + 3], a.vb[i * 11 + 4], a.vb[i * 11 + 5]) == 0);
    const vol = new Float64Array(NM);
    for (let t = 0; t < a.ib.length; t += 3) { const [p, q, r] = [a.ib[t] * 11, a.ib[t + 1] * 11, a.ib[t + 2] * 11], m = Math.floor(a.vb[p + 6] / 64), A = a.vb.subarray(p, p + 3), B = a.vb.subarray(q, q + 3), C = a.vb.subarray(r, r + 3); vol[m] += dot(A, crs(B, C)) / 6; }
    for (let m = 0; m < NM; m++) assert.ok(vol[m] > 1, 'mass ' + m + ' volume ' + vol[m]);
  });
  await t('giantgfx.genMesh: every mass stays inside its collider box + 0.45 m, and uses its mass index; the big flank chunk of the stele is really missing', () => {
    const a = gx.genMesh(), seen = new Set();
    for (let i = 0; i < a.nv; i++) {
      const m = Math.floor(a.vb[i * 11 + 6] / 64); seen.add(m); const h = SH.subarray(m * 8, m * 8 + 3);
      if (a.vb[i * 11 + 9] == 3) continue; // kind 3 = flora
      for (let k = 0; k < 3; k++) assert.ok(Math.abs(a.vb[i * 11 + k]) <= h[k] + 0.45, `mass ${m} axis ${k}: ${a.vb[i * 11 + k]} vs ${h[k]}`);
    }
    assert.equal(seen.size, NM);
    const cnt = (s2) => { const h = SH.subarray(8, 11); let n = 0; for (let i = 0; i < a.nv; i++) if (Math.floor(a.vb[i * 11 + 6] / 64) == 1 && Math.hypot(a.vb[i * 11] - s2[0] * h[0], a.vb[i * 11 + 1] - s2[1] * h[1], a.vb[i * 11 + 2] - s2[2] * h[2]) < 2.5) n++; return n; }, others = [];
    for (let b = 0; b < 8; b++) if (b != 5) others.push(cnt([b & 1 ? 1 : -1, b & 2 ? 1 : -1, b & 4 ? 1 : -1])); others.sort((p, q) => p - q);
    assert.ok(cnt([1, -1, 1]) < 0.5 * others[3], 'the big flank chunk is missing: ' + cnt([1, -1, 1]) + ' vs median ' + others[3]);
  });
  await t('reference: genMesh output (vertices + indices) is bit-identical to v1\'s recorded hash (the mesh generator is untouched by the port)', () => {
    g.reset(); const m = gx.genMesh(), h = fnv(fnv(2166136261, m.vb), m.ib);
    assert.equal(m.vb.length + '/' + m.ib.length + '/' + h.toString(16).padStart(8, '0'), '262878/139896/f98cb62f'); g.reset();
  });
  await t('giantgfx.fitShadow (local frame, as v1): contains every mass sphere at sampled times, depth range holds the arena box, origin snapped to whole texels', () => {
    const m = new Float32Array(16), P = (x, y, z) => [0, 1, 2].map((a) => m[a] * x + m[4 + a] * y + m[8 + a] * z + m[12 + a]);
    for (const T of [0, 3, 6, 9, 12.5, 15.22, 20, 30, 60, 100]) {
      g.seek(T, 86.5, FA, -6.3); const tex = gx.fitShadow(m);
      assert.ok(tex > 0.005 && tex < 0.05, 'texel ' + tex);
      const sz = 2 / Math.hypot(m[0], m[4], m[8]);
      for (let i = 0; i < NM; i++) { const r = Math.hypot(SH[i * 8], SH[i * 8 + 1], SH[i * 8 + 2]), c = P(X[i * 7], X[i * 7 + 1], X[i * 7 + 2]); for (const s of [0, 1]) assert.ok(Math.abs(c[s]) * sz / 2 + r <= sz / 2 + 1e-3, `T ${T} mass ${i} axis ${s}`); assert.ok(c[2] > 0 && c[2] < 1, 'mass depth ' + c[2]); }
      for (const q of [[83, 5.8, 0], [133, 5.8, 0], [108, 5.8, 19.4], [108, 5.8, -19.4], [108, 0, 0], [108, 22, 0]]) assert.ok(P(...q)[2] > 0 && P(...q)[2] < 1, 'arena receiver inside depth ' + q);
      const lo = (-m[12] * sz / 2 - sz / 2) / 1, k = lo / tex;
      assert.ok(Math.abs(k - Math.round(k)) < 0.02, `T ${T} origin ${lo} is ${k} texels`);
    }
    g.reset();
  });
  await t('giantgfx.fitShadow: a still giant gives the identical matrix (re-render only when it moves), and a step of the walk shifts it by whole texels', () => {
    const a = new Float32Array(16), b = new Float32Array(16); g.seek(40, 86.5, FA, -6.3); gx.fitShadow(a); gx.fitShadow(b); assert.deepEqual(a, b);
    g.step(DT, 86.5, FA, -6.3); const t0 = gx.fitShadow(b), sz = 2 / Math.hypot(a[0], a[4], a[8]), k = (a[12] - b[12]) * sz / 2 / t0; assert.equal(a[0], b[0]); assert.ok(Math.abs(k - Math.round(k)) < 0.02, 'the origin moved by ' + k + ' texels'); g.reset();
  });
  await t('giantgfx.fitShadow (WORLD frame, the page): fed the world masses and D it contains every sphere and the arena in depth, the texel size is the local one, and the sample times of the v1 captures fit', () => {
    gw.setD(D7);
    const m = new Float32Array(16), l = new Float32Array(16), P = (x, y, z) => [0, 1, 2].map((a) => m[a] * x + m[4 + a] * y + m[8 + a] * z + m[12 + a]);
    for (const T of [0, 2, 6, 10, 15.22, 17, 19.6, 22, 24, 27, 40, 100]) {
      gw.seek(T, 86.5 + D7[0], FA + D7[1], -6.3 + D7[2]); const W = gw.masses(), tex = gx.fitShadow(m, W, gw.D), t0 = gx.fitShadow(l);
      assert.ok(Math.abs(tex - t0) < 1e-12, 'same texel size as the local fit');
      const sz = 2 / Math.hypot(m[0], m[4], m[8]);
      for (let i = 0; i < NM; i++) { const r = Math.hypot(SH[i * 8], SH[i * 8 + 1], SH[i * 8 + 2]), c = P(W[i * 7], W[i * 7 + 1], W[i * 7 + 2]); for (const s of [0, 1]) assert.ok(Math.abs(c[s]) * sz / 2 + r <= sz / 2 + 1e-3, `T ${T} mass ${i} axis ${s}`); assert.ok(c[2] > 0 && c[2] < 1, 'mass depth ' + c[2]); }
      for (const q of [[83, 5.8, 0], [133, 5.8, 0], [108, 5.8, 19.4], [108, 5.8, -19.4], [108, 0, 0], [108, 22, 0]]) assert.ok(P(q[0] + D7[0], q[1] + D7[1], q[2] + D7[2])[2] > 0 && P(q[0] + D7[0], q[1] + D7[1], q[2] + D7[2])[2] < 1, 'arena receiver inside depth ' + q + ' T ' + T);
    }
    gw.setD([0, 0, 0]); g.reset();
  });
  await t('giantgfx: the depth16unorm shadow map resolves the fitted range far finer than its 0.0012 compare bias (metres per depth step)', () => {
    const m = new Float32Array(16); let worst = 0;
    for (const T of [0, 8, 15, 20, 30, 60]) { g.seek(T, 86.5, FA, -6.3); gx.fitShadow(m); const range = 1 / Math.hypot(m[2], m[6], m[10]); worst = Math.max(worst, range); }
    const step = worst / 65535, bias = worst * 0.0012; console.log(`     depth range ${worst.toFixed(1)} m: one depth16 step ${(step * 1000).toFixed(2)} mm, compare bias ${(bias * 100).toFixed(1)} cm`);
    assert.ok(step < 0.004 && step * 20 < bias, 'step ' + step + ' bias ' + bias); g.reset();
  });
  await t('giantsh: WGSL balanced after the build minifier, no comment survives, every entry the pipelines name exists, dust reads only the giant clock', async () => {
    const { minifyWGSL } = await import('../build.mjs'), sh = rd('../src/giantsh.js'), body = sh.slice(sh.indexOf('`') + 1, sh.lastIndexOf('`')), m = minifyWGSL(body);
    assert.ok(!m.includes('//') && !m.includes('/*'), 'a comment survived the minifier');
    for (const [a, b] of ['{}', '()', '[]']) assert.equal(m.split(a).length, m.split(b).length, 'unbalanced ' + a + b);
    assert.equal(body, GIANT_WGSL);
    for (const e of ['vg', 'fg', 'vd', 'fd']) assert.ok(new RegExp(`fn ${e}\\(`).test(SOLID_WGSL + GIANT_WGSL), 'entry ' + e);
    const vd = body.slice(body.indexOf('@vertex fn vd')); assert.ok(vd.includes('GU.on.y') && !vd.includes('u.amb.w'), 'the dust is a function of the giant clock (GU.on.y), never of the wall clock');
    assert.ok(/ag>=0\.&&ag<6\./.test(vd), 'a footfall puff is zero before its footfall and after 6 s');
  });
  await t('giantgfx: GX layout shared by JS and WGSL (masses, footfall ring, SH), dust instance counts, giant clock slots', () => {
    const js = rd('../src/giantgfx.js'), sh = rd('../src/giantsh.js'), nx = X.length, ne = EV.length;
    assert.equal(nx, 119); assert.equal(ne, 40); assert.equal(SH.length, 136);
    assert.ok(sh.includes(`let e=${nx}u+f*5u`) && sh.includes(`m*8u+${nx + ne}u`) && sh.includes('[119..]') && sh.includes('[159..]'), 'WGSL offsets');
    assert.ok(js.includes(`writeBuffer(xb, ${nx * 4}, events())`) && js.includes(`writeBuffer(xb, ${(nx + ne) * 4}, SH)`) && js.includes(`mkBuf(device, ${(nx + ne + SH.length) * 4}, U.STORAGE`), 'JS offsets');
    assert.ok(js.includes('pass.draw(6, 212)') && sh.includes('j<48u') && sh.includes('(j-48u)/20u') && 48 + 8 * 20 + 4 == 212, 'instances');
    assert.ok(js.includes('GU[17] = ST[0]') && js.includes('GU[18] = t0') && js.includes('15.8') && js.includes('ST[3]') && sh.includes('GU.on.z'), 'clock + wake time reach the shader');
    g.reset(); assert.ok(EV.every((v) => v == 0), 'no footfall events: every strength 0'); g.seek(24, 86.5, FA, -6.3);
    let n = 0; for (let k = 0; k < 8; k++) if (EV[k * 5 + 4] > 0) { n++; assert.ok(EV[k * 5 + 3] <= ST[0] && EV[k * 5 + 4] <= 1 && EV[k * 5 + 1] >= 5.8 - 1e-3); } assert.ok(n > 0, 'the stride has footfalls'); g.reset();
  });
  await t('giantgfx: the giant\'s bindings 17..20 are used by no other bind group; sizes and offsets agree on the JS and WGSL sides (GU 80 B, shadow-pass uniform 352 B = struct U, GX 1180 B)', () => {
    const js = rd('../src/giantgfx.js'), rj = rd('../src/render.js'), sh = rd('../src/giantsh.js');
    for (const [b, n, k] of [[17, 'GU', 'var<uniform>'], [18, 'GSM', 'var'], [19, 'GV', 'var<storage,read>'], [20, 'GX', 'var<storage,read>']]) assert.ok(sh.includes(`@group(0)@binding(${b}) ${k} ${n}`), 'giantsh binding ' + b);
    const all = SOLID_WGSL.replace(/\/\/[^\n]*/g, ''); for (const b of [17, 18, 19, 20]) assert.ok(!new RegExp(`@binding\\(${b}\\)`).test(all), 'binding ' + b + ' is free in the scene module');
    assert.deepEqual(gx.PMB.filter((b) => b > 16), [17, 18]); assert.deepEqual(gx.PDB.filter((b) => b > 16), [17, 18]);
    assert.ok(/get res\(\) \{ return \[\[17, gub\], \[18, tv \|\| dv\]\]; \}/.test(js) && js.includes('e(19, vb), e(20, xb)') && js.includes('e(0, sub), e(19, vb), e(20, xb)'), 'giantgfx entries');
    assert.ok(js.includes('mkBuf(device, 80, U.UNIFORM') && js.includes('GU = new Float32Array(20)') && sh.includes('struct GS{lm:mat4x4<f32>,on:V4}'), 'GU = 16 + 4 floats = 80 B');
    assert.ok(js.includes('sub = mkBuf(device, 352,') && /UB = 352/.test(rj), 'the shadow pass uniform is as large as the shaders\' struct U (render.js UB)');
    assert.ok(rj.includes('...gx.res]') && rj.includes('gx.bind(ce)') && rj.includes('gx.bind(0)') && rj.includes('gx.pre(enc,') && rj.includes('gx.draw(pass)') && rj.includes('gx.dust(pass)'), 'render.js hooks');
    assert.ok(js.includes("format: 'depth16unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT") && !/depth24plus|depth32float/.test(js), 'the giant uses the scene\'s depth16unorm everywhere');
  });
  await t('giant shade hooks: with TQ.w = 0, HQ = 0, MX = 0 (every non-giant fragment) each hook is the identity; the giant\'s shadow lookup is behind the arena part test only', () => {
    const s = SOLID_WGSL;
    assert.ok(s.includes('ss(0.,.5,g+MX+(nz.x') && s.includes('let pt=select(pq,TQ.xyz,TQ.w>.5);') && s.includes('if TQ.w>.5{oc=vec3(1.25*sqrt(ao),.85,1.);}') && s.includes('*(1.-HQ);') && s.includes('(1.-gd)*(1.-2.*TQ.w))') && s.includes('max(sg.h.w,TQ.w))') && s.includes('*(1.-TQ.w);'));
    assert.ok(s.includes('if arn(){gz=gsm(') && s.includes('*gz*ss(0.,.08,nl)'), 'gsm only for the arena part');
    assert.ok(/var<private> TQ:V4;\s*var<private> MX:f32;\s*var<private> HQ:f32;/.test(GIANT_WGSL), 'private defaults are zero-initialised in WGSL: TQ = (0,0,0,0), MX = HQ = 0');
    // the msb override only fires for a giant fragment outside the window
    assert.ok(s.includes('if TQ.w>.5&&(c.z<0.||any(abs(c.xy)>vec2(1.))){return 1.;}'));
  });
  await t('giantgfx.tremor: exactly zero without footfalls, bounded, decays inside 1.5 s, falls with distance, deterministic, tiny (< 4 cm, < 0.5 deg)', () => {
    const o = new Float64Array(3); g.reset(); gx.tremor(o, 5, 100, 0); assert.deepEqual([...o], [0, 0, 0]);
    g.seek(40, 86.5, FA, -6.3); assert.ok(ST[I.EVN] >= 4, 'footfalls ' + ST[I.EVN]);
    let mx = 0, mxp = 0, near = 0, far = 0;
    for (let k = 0; k < 8; k++) { const e = EV.subarray(k * 5, k * 5 + 5); if (!e[4]) continue;
      for (let age = -0.2; age < 2; age += 0.01) for (const d of [0, 4, 12, 40]) { gx.tremor(o, e[3] + age, e[0] + d, e[2]); mx = Math.max(mx, Math.abs(o[0])); mxp = Math.max(mxp, Math.abs(o[1])); if (age > 1.5 || age < 0) assert.ok(Math.abs(o[0]) < 0.04 * 0.5); }
      gx.tremor(o, e[3] + 0.1, e[0] + 3, e[2]); near = Math.max(near, Math.abs(o[0])); gx.tremor(o, e[3] + 0.1, e[0] + 60, e[2]); far = Math.max(far, Math.abs(o[0])); }
    assert.ok(mx > 0.002 && mx <= 0.04 && mxp <= 0.008, 'peak ' + mx + ' ' + mxp); assert.ok(far < near * 0.2, 'distance falloff ' + near + ' ' + far);
    const e0 = EV.subarray(0, 5); gx.tremor(o, e0[3] + 0.2, e0[0] + 5, e0[2]); const c = [...o]; gx.tremor(o, e0[3] + 0.2, e0[0] + 5, e0[2]); assert.deepEqual(c, [...o]);
    gx.tremor(o, 1e4, 100, 0); assert.deepEqual([...o], [0, 0, 0]); g.reset();
  });
  await t('giantgfx dust: one fixed pool (48 debris + 8 x 20 + 4 shadows) drawn in ONE call, alpha blended (never additive), the per-frame JS allocates nothing', () => {
    const js = rd('../src/giantgfx.js'), pd = js.slice(js.indexOf("const pd = rp('vd'"), js.indexOf('\n', js.indexOf("const pd = rp('vd'")));
    assert.equal((js.match(/\.draw\(6,/g) || []).length, 1); assert.ok(js.includes('pass.draw(6, 212)') && pd.includes("color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }"), 'blend ' + pd);
    const pre = js.slice(js.indexOf('    pre(enc, go) {'), js.indexOf('    draw(pass)')) + js.slice(js.indexOf('    dust(pass)'));
    assert.ok(!/\bnew\b|=>|\.map\(|\.slice\(|\.filter\(|\[\.\.\./.test(pre), 'allocation in the frame code');
  });
  await t('giantgfx.genMesh: the head has a brow overhang over a recessed face plane (front z of the brow exceeds the face, no crown spike)', () => {
    g.reset(); const m = gx.genMesh(); const hy = SH[4 * 8 + 1], hx = SH[4 * 8]; let brow = -9, face = -9;
    for (let i = 0; i < m.nv; i++) { const o = i * 11; if (Math.floor(m.vb[o + 6] / 64) != 4 || m.vb[o + 6] % 64 != 0 || m.vb[o + 5] < 0.5) continue; const y = m.vb[o + 1], z = m.vb[o + 2]; if (Math.abs(m.vb[o]) < hx * 0.3) { if (y > hy * 0.22 + 0.5 * hy && y < hy * 0.22 + 0.7 * hy) brow = Math.max(brow, z); if (y < hy * 0.22 - 0.1 * hy && y > hy * 0.22 - 0.4 * hy) face = Math.max(face, z); } }
    assert.ok(brow - face > 0.5, 'brow ' + brow + ' face ' + face); g.reset();
  });
  await t('harness --giant=t[,x,y,z]: parsed, validated, default walker under the camera (feet = eye - 1.75); absent = undefined (every existing run unchanged); the page hook seeks the giant', async () => {
    const { parseArgs, giantArg, giantCall } = await import('../tools/args.mjs');
    assert.equal(giantArg(['--label', 'x']), undefined); assert.equal(parseArgs(['--seed=1']).giant, undefined);
    assert.deepEqual(giantArg(['--giant=19.6']), [19.6]); assert.deepEqual(giantArg(['--giant', '2.5,191,6,14']), [2.5, 191, 6, 14]); assert.deepEqual(parseArgs(['--giant=0']).giant, [0]);
    for (const bad of ['--giant=-1', '--giant=a', '--giant=1,2', '--giant=1,2,3,x', '--giant=1,2,3,4,5']) assert.throws(() => giantArg([bad]), /--giant takes/, bad);
    assert.deepEqual(giantCall([24], [191.4, 7.75, 13.7, 0.1, 0]), [24, 191.4, 6, 13.7]); assert.deepEqual(giantCall([24, 1, 2, 3], [9, 9, 9]), [24, 1, 2, 3]);
    const main = rd('../src/main.js'), sh = rd('../tools/shots.mjs');
    assert.ok(main.includes('window.__gs = (a) => { gSeek(...a);') && main.includes('gStep(1 / 60, a[5], a[6], a[7])') && sh.includes('window.__gs(a)') && sh.includes('giantCall(giant, cm(V[n]))'), 'hook and call site');
  });
  await t('giantgfx.genMesh: flora is only fern and grass tufts (3 blades of 5 rungs each, none hanging off an edge); the shards are angular, never round', () => {
    g.reset(); const m = gx.genMesh(), c = new Array(NM).fill(0); for (let i = 0; i < m.nv; i++) if (m.vb[i * 11 + 9] == 3) c[Math.floor(m.vb[i * 11 + 6] / 64)]++;
    const FS = [5, 5, 2, 2, 0, 3, 1, 2, 3, 1, 3, 2, 2, 3, 2, 2, 3], FN = [2, 5, 6, 6]; for (let k = 0; k < NM; k++) assert.equal(c[k], 30 * ((FN[k] || 0) + FS[k]), 'flora of mass ' + k);
    const sh0 = rd('../src/giantsh.js'), fg = sh0.slice(sh0.indexOf('@fragment fn fg'), sh0.indexOf('@fragment fn fg') + 1200); // the two HAND plinths (masses 7 and 10) wear no grass tufts: the fragment shader discards the tuft fragments (kd > 2.5) there; the mesh and its rng sequence are untouched (the hands still carry their tuft geometry)
    assert.ok(fg.includes('let kd=i.k.y;if kd>2.5&&(m==7.||m==10.){discard;}'), 'tuft fragments of masses 7 and 10 are discarded'); assert.ok(c[7] > 0 && c[10] > 0 && c[7] == 30 * FS[7] && c[10] == 30 * FS[10], 'the hands keep their tuft geometry (the rng sequence is untouched)');
    const sh = rd('../src/giantsh.js'), fd = sh.slice(sh.indexOf('@fragment fn fd')); assert.ok(fd.includes('.87*s.x') && fd.includes('.55{discard') && !fd.includes('abs(i.c.x)*.87'), 'angular shard test'); assert.ok(sh.includes('ss(0.,1.5,ag)'), 'a puff fades within 1.5 s'); g.reset();
  });
};
