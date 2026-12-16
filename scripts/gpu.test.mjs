import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fieldPipes } from '../src/field.js';
import { surfaceNets } from '../src/mesh.js';
import { VOX } from '../src/rooms.js';
import { SOLID_WGSL as SOLID0, POST_WGSL, DENS_WGSL, TEX_WGSL } from '../src/shaders.js';
import { GIANT_WGSL } from '../src/giantsh.js';
import { PMB, PDB } from '../src/giantgfx.js';
const SOLID_WGSL = SOLID0 + GIANT_WGSL; // the one module render.js compiles: the scene's shaders + the stone giant's entries

// Static WGSL binding walk: the @group(0) bindings an entry point reaches (through the functions it calls) must equal the entries of the bind group render.js builds for its pipeline (layout 'auto': an unused binding is not in the layout, an extra entry is an error). Locals that shadow a global name are excluded per function.
const reach = (src, entries) => {
  const code = src.replace(/\/\/[^\n]*/g, ''), bind = {}, fns = {};
  for (const m of code.matchAll(/@binding\((\d+)\)\s*var(?:<[^>]*>)?\s+(\w+)/g)) bind[m[2]] = +m[1];
  for (const m of code.matchAll(/\bfn\s+(\w+)\s*\(([^)]*)\)[^{]*\{/g)) {
    let d = 1, i = m.index + m[0].length; while (d && i < code.length) d += code[i] == '{' ? 1 : code[i] == '}' ? -1 : 0, i++;
    const body = code.slice(m.index + m[0].length, i), loc = new Set([...m[2].matchAll(/(\w+)\s*:/g)].map((x) => x[1]).concat([...body.matchAll(/\b(?:let|var)\s+(\w+)/g)].map((x) => x[1])));
    fns[m[1]] = { ids: [...body.matchAll(/\b[A-Za-z_]\w*\b/g)].map((x) => x[0]), loc };
  }
  const seen = new Set(), out = new Set(), go = (n) => { if (seen.has(n) || !fns[n]) return; seen.add(n); for (const id of fns[n].ids) { if (fns[id]) go(id); else if (id in bind && !fns[n].loc.has(id)) out.add(bind[id]); } };
  entries.forEach(go);
  return [...out].sort((a, b) => a - b);
};
const CE = [0, 1, 2, 3, 8, 9, 10, 11, 12, 13, 15, 16, 17, 18]; // 16 = the great hall's own shadow map (every pipeline that reads the maze map reads it too); 17 / 18 = the giant's uniform and shadow map (the scene's shade reads its shadow on the arena)

// GPU / load helpers. Pure checks only (no device): overlapping-grid meshing and the shared compute pipelines.
// WGSL forbids `a && b || c` without parentheses ("mixing '&&' and '||' requires parenthesis"): a compile error that kills the whole shader module, and Node never compiles WGSL. Returns the offending offsets (comments stripped).
const mixedLogic = (src) => {
  const code = src.replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length)), bad = [], st = [{ a: 0, o: 0 }];
  for (let i = 0; i < code.length; i++) {
    const c = code[i], top = st[st.length - 1];
    if (c == '(' || c == '[') st.push({ a: 0, o: 0 });
    else if (c == ')' || c == ']') { if (st.length > 1) st.pop(); }
    else if (c == ';' || c == '{' || c == '}' || c == ',') { top.a = 0; top.o = 0; }
    else if (c == '&' && code[i + 1] == '&') { top.a = 1; i++; if (top.o) bad.push(i); }
    else if (c == '|' && code[i + 1] == '|') { top.o = 1; i++; if (top.a) bad.push(i); }
  }
  return bad;
};
export default async (t) => {
  await t('gpu: no WGSL expression mixes && and || without parentheses (the bb24e16 inh() compile error that left the release page never ready)', () => {
    assert.ok(mixedLogic('fn inh(w:V3)->bool{return w.x>=1.&&w.z<=2.||ina(w);}').length == 1, 'the detector sees the old inh()');
    assert.ok(mixedLogic('fn inh(w:V3)->bool{return (w.x>=1.&&w.z<=2.)||ina(w);} fn g(){ let a=f(x&&y,z||w); if(a||b){x=c&&d;} }').length == 0, 'parenthesised and per-argument forms pass');
    for (const [n, s] of Object.entries({ DENS_WGSL, TEX_WGSL, SOLID_WGSL, POST_WGSL })) assert.deepEqual(mixedLogic(s).map((i) => s.slice(Math.max(0, i - 60), i + 40)), [], n);
  });
  await t('gpu: two overlapping grids with complementary cores mesh the union exactly once (no double-drawn overlap, no hole)', () => {
    const N = [44, 20, 22], full = new Float32Array(N[0] * N[1] * N[2]), o = [0.37, -0.21, 0.13];
    const fd = (x, y, z) => Math.min(Math.hypot(x - 5.4, y - 2.3, z - 2.7) - 2.2, Math.hypot(x - 8.6, y - 2.1, z - 2.9) - 1.9, 1.3 - y); // two merged blobs on a slab, the seam at x = 5.37..5.87 crosses the surface
    for (let k = 0; k < N[2]; k++) for (let j = 0; j < N[1]; j++) for (let i = 0; i < N[0]; i++) full[i + N[0] * (j + N[1] * k)] = -fd(o[0] + i * VOX, o[1] + j * VOX, o[2] + k * VOX);
    const sub = (i0, n) => { const D = new Float32Array(n * N[1] * N[2]); for (let k = 0; k < N[2]; k++) for (let j = 0; j < N[1]; j++) for (let i = 0; i < n; i++) D[i + n * (j + N[1] * k)] = full[i0 + i + N[0] * (j + N[1] * k)]; return D; };
    const key = (m) => { const p = new Float32Array(m.vbuf), r = []; for (let c = 0; c < m.idx.length; c += 3) r.push([0, 1, 2].map((e) => { const v = m.idx[c + e] * 4; return [p[v], p[v + 1], p[v + 2]].map((x) => Math.round(x * 1000)).join(','); }).sort().join('|')); return r; };
    const A = surfaceNets(sub(0, 24), [24, 20, 22], o, VOX, 8, [[0, 0, 0], [23, 20, 22]]); // grid A = samples 0..23, grid B = samples 22..43: two shared samples
    const B = surfaceNets(sub(22, 22), [22, 20, 22], [o[0] + 22 * VOX, o[1], o[2]], VOX, 8, [[1, 0, 0], [22, 20, 22]]);
    const F = surfaceNets(full, N, o, VOX), want = key(F).sort(), got = [...key(A), ...key(B)].sort();
    assert.ok(want.length > 500 && A.idx.length > 0 && B.idx.length > 0);
    assert.deepEqual(got, want);
    const dbl = surfaceNets(sub(0, 24), [24, 20, 22], o, VOX).idx.length + surfaceNets(sub(22, 22), [22, 20, 22], [o[0] + 22 * VOX, o[1], o[2]], VOX).idx.length;
    assert.ok(dbl > F.idx.length, 'without cores the overlap would be drawn twice');
  });
  await t('gpu: the density module and both compute pipelines are built once, whatever the sector count', async () => {
    const n = { mod: 0, pipe: 0 }, device = {
      createShaderModule: () => (n.mod++, { getCompilationInfo: async () => ({ messages: [] }) }),
      createComputePipelineAsync: async ({ compute }) => (n.pipe++, compute.entryPoint),
    };
    const p = await fieldPipes(device);
    assert.deepEqual(p, { main: 'main', proj: 'proj' });
    assert.deepEqual(n, { mod: 1, pipe: 2 });
  });
  await t('gpu: static guard: the entry points of every pipeline reach exactly the bindings of the bind group render.js creates for it (no browser)', () => {
    const rj = readFileSync(new URL('../src/render.js', import.meta.url), 'utf8');
    const S = (...a) => a.flat().sort((x, y) => x - y);
    const solid = [
      ['vs', 'fs', S(CE, 4, 5)], ['vl', 'fv', [0, 6]], ['vi', 'fi', S(CE, 6, 7)], ['vf', 'ff', [0, 6, 7, 8, 9, 11, 12, 13, 15, 16]], ['vk', 'fk', [0]], ['vq', 'fq', [0, 8, 9, 13, 16]], ['vs', 'fh', [0, 4, 5, 6]],
      ['vs', null, [0, 4, 5]], ['vi', null, [0, 6, 7]],
      ['vg', 'fg', S(PMB, 19, 20)], ['vd', 'fd', S(PDB, 20)], ['vg', null, [0, 19, 20]], // the stone giant (giantgfx.js: bind groups built from PMB / PDB + its own 19 / 20)
    ];
    for (const [v, f, want] of solid) {
      const gnt = v == 'vg' || v == 'vd';
      assert.match(gnt ? readFileSync(new URL('../src/giantgfx.js', import.meta.url), 'utf8') : rj, new RegExp(gnt ? "rp\\('" + v + "'" : "entryPoint: '" + v + "'"), v + ' is a pipeline entry in ' + (gnt ? 'giantgfx.js' : 'render.js'));
      assert.deepEqual(reach(SOLID_WGSL, [v, f].filter(Boolean)), want, v + '/' + f + ' bindings vs its bind group');
    }
    assert.deepEqual(reach(SOLID_WGSL, ['fv']).filter((b) => b == 2 || b == 3), [], 'door plug fragment uses no noise texture or sampler');
    const post = [['pv', 'pf', [0, 1, 3, 12, 13, 14, 15]], ['pv', 'sf', [1, 2, 3, 8, 9, 14, 15, 16]], ['pv', 'bd', [0, 3]], ['pv', 'bu', [0, 3]]];
    for (const [v, f, want] of post) assert.deepEqual(reach(POST_WGSL, [v, f]), want, v + '/' + f + ' bindings vs its bind group');
  });
  await t('gpu: 16-bit scene depth: the near / far of the projection (render.js) and the constants of dd() and the plg margin (shaders.js) agree; every scene pipeline uses the format of the depth target', async () => {
    const rj = readFileSync(new URL('../src/render.js', import.meta.url), 'utf8'), { rts } = await import('../src/render.js');
    const [, n, f] = rj.match(/n = ([\d.]+), z = ([\d.]+);/).map(Number), [, a1, a2, a3] = POST_WGSL.match(/(\d+)\.\/\((\d+)\.-([\d.]+)\*z\)/);
    assert.ok(Math.abs(+a1 - n * f) < 1e-9 && +a2 == f && Math.abs(+a3 - (f - n)) < 1e-9, `dd() constants ${a1}/(${a2}-${a3}z) vs near ${n} far ${f}`);
    const k = +POST_WGSL.match(/plg\(u\.cam\.xyz\+e\*a,\.1\+a\*a\*([\d.e-]+)\)/)[1]; assert.ok(Math.abs(k * n * 65535 - 1) < 0.05, 'plg margin = one depth step d*d/(near*65535): ' + k);
    assert.ok(n * Math.sqrt(1 + Math.tan(0.6) ** 2 * (1 + (16 / 9) ** 2)) < 0.3, 'near-plane corners stay inside the 0.3 m capsule at 16:9');
    assert.equal(rts(64, 64, 'rg11b10ufloat')[0].format, 'depth16unorm'); assert.ok(!/depth24plus/.test(rj), 'no pipeline left on depth24plus');
    assert.equal((rj.match(/depth16unorm/g) || []).length >= 6, true);
  });
};
