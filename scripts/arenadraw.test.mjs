// THE ARENA DRAWN (slices A4 / A5, gate.a): the zone boxes (the v1-look zone hf = hall + undercroft, the arena's own af), the uniform block (352 B), the part plugs, the shadow windows. Pure: no GPU; the shaders and the renderer are read as text, the rules are checked on their JS twins.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gen, CELL, HALL } from '../src/gen.js';
import { hallD, hallId, uId, aId, partInfo, roomInfo } from '../src/rooms.js';
import { gate, unit, partPlugs, mk, update } from '../src/stream.js';
import { SOLID_WGSL, POST_WGSL } from '../src/shaders.js';
import { UB, HF_AT, AF_AT } from '../src/render.js';

const seedOf = (i) => (Math.imul(i + 1, 2654435761) ^ (i * 40503)) >>> 0, src = (f) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
const on = (a = 1) => { gate.hall = 1; gate.u = 1; gate.a = a; }, off = () => { gate.a = 0; gate.u = 0; gate.hall = 0; };
// JS twin of the shaders' zone tests: box = [x0, z0, x1, z1] (a box with x0 > x1 matches nothing: the "empty" box NOHF = [1, 1, -1, -1])
export const inb = (b, x, z) => x >= b[0] && x <= b[2] && z >= b[1] && z <= b[3];
export const inh = (hf, af, x, z) => inb(hf, x, z) || inb(af, x, z); // shaders.js inh: the set-piece map and the v1-look sample zone
export const zones = (m) => { on(); try { return { hf: partInfo(m, uId(m)).cell, hall: partInfo(m, hallId(m)).cell, af: partInfo(m, aId(m)).ab }; } finally { off(); } };

const run = async (t) => {
  await t('arena draw: the uniform block is 352 B: lh at 256, hf at 320, af at 336 (WGSL struct offsets computed from the text = the JS constants), the three buffers and the float array are UB', () => {
    const sz = { 'mat4x4<f32>': 64, V4: 16 }, st = /struct U\{([^}]*)\}/.exec(SOLID_WGSL)[1].split(',').map((f) => f.split(':')), off_ = {}; let o = 0;
    for (const [n, ty] of st) off_[n] = o, o += sz[ty];
    assert.equal(o, 352); assert.equal(UB, 352); assert.equal(off_.lh, 256); assert.equal(off_.hf, 320); assert.equal(off_.af, 336); assert.equal(HF_AT * 4, off_.hf); assert.equal(AF_AT * 4, off_.af);
    assert.ok(POST_WGSL.length && /struct U\{vp/.test(SOLID_WGSL) && !/struct U\{vp[^}]*\}[^]*struct U\{vp/.test(POST_WGSL.split('fn ')[0]), 'one struct U (the shared UD text)');
    const r = src('render.js'); assert.equal((r.match(/mkBuf\(device, UB, BU\.UNIFORM \| BU\.COPY_DST\)/g) || []).length, 3, 'ub, ub2, ub3'); assert.match(r, /new Float32Array\(UB \/ 4\)/); assert.ok(!/\b336\b/.test(r.replace(/\/\/[^\n]*/g, '')), 'no stale 336 in the code of render.js');
    assert.match(r, /U\.set\(hbx && hp & 1 \? rpd\.subarray\(4 \+ CAP \* RPS \+ 24, 4 \+ CAP \* RPS \+ 28\) : NOHF, HF_AT\); U\.set\(hbx && hp & 4 && hcell\[2\] \? hcell\[2\] : NOHF, AF_AT\)/);
    assert.match(r, /for \(let k = 1; k < PARTS - 1; k\+\+\) hp >> k & 1 && hcell\[k\]/, 'the hall block\'s box is the union of the parts 0..1 only: the arena is never in it'); assert.match(r, /hcell\[pt\] = i\.ab \|\| i\.cell/);
  });
  await t('arena draw: the zone test (JS twin of inh) for 20 seeds: hall / U / arena points are inside the right box, EVERY maze east-edge point (world x W*CELL-3 .. W*CELL, any z) is outside both, and a single union box would swallow them', () => {
    let swallowed = 0;
    for (let i = 0; i < 20; i++) {
      const m = gen(seedOf(i)), D = hallD(m), { hf, af, hall } = zones(m), W = m.W * CELL, H = m.H * CELL;
      assert.equal(hf[0], W, 'the hall block\'s west edge is the maze seam plane'); assert.equal(hall[2], D[0] + HALL.x1, 'the hall box ends at the hall\'s far wall'); assert.ok(hf[2] > hall[2], 'hf is widened to U\'s far end'); assert.equal(hf[2], D[0] + 62.37, 'with the arena, U\'s footprint ends on the U / A plane (rooms.js uRec)'); assert.equal(af[0], hf[2], 'the two zone boxes meet on that plane');
      const un = [Math.min(hf[0], af[0]), Math.min(hf[1], af[1]), Math.max(hf[2], af[2]), Math.max(hf[3], af[3])];
      for (let z = -3; z <= H + 3; z += 1.5) for (const dx of [3, 2, 1, 0.5, 0.01, 0, -0.1, -0.5, -1]) { const x = W - dx; if (x >= W && z >= hf[1] && z <= hf[3]) continue; /* the END door band: hf by today's design */ assert.ok(!inh(hf, af, x, z), `maze point ${x},${z}`); !inb(un, x, z) || swallowed++; } // x up to W + 1: the last column's outer skin (the room grid's 1 m skirt)
      assert.ok(inh(hf, af, D[0], D[2]) && !inb(af, D[0], D[2]), 'the nave: hf only'); assert.ok(inh(hf, af, D[0] + 40, D[2]) && !inb(af, D[0] + 40, D[2]), 'the undercroft: hf only');
      assert.ok(inb(hf, D[0] + 62, D[2] - 6.3) && !inb(af, D[0] + 62, D[2] - 6.3), 'the ramp tunnel x 62: hf'); assert.ok(inb(af, D[0] + 62.5, D[2] - 6.3) && !inb(hf, D[0] + 62.5, D[2] - 6.3), 'x 62.5: af');
      for (const [x, z] of [[108, 0], [100, 35], [100, -38], [150, 0], [70, 30]]) assert.ok(inb(af, D[0] + x, D[2] + z) && !inb(hf, D[0] + x, D[2] + z), `arena point ${x},${z}`);
      assert.ok(!inh(hf, af, D[0] + 160, D[2]) && !inh(hf, af, D[0] + 100, D[2] + 42), 'beyond the arena box: neither');
      assert.equal(D[0] + 61, W + 88, 'hbw\'s arena cut step(hx+88., p.x) is hall-local x 61 (hx = the hall block x0 = W*CELL)');
    }
    assert.ok(swallowed > 100, 'NEGATIVE CONTROL: one union box of hf and af (z -40 .. 41, x to 157) contains maze east-edge points (' + swallowed + '): the two-box design is what keeps them out');
  });
  await t('arena draw: the west-end terms keep the hall + U box (hkf / rt / plg / hbw read hf, the hall block), and only inh / the shaft march / plg\'s arena term read af', () => {
    for (const W of [SOLID_WGSL, POST_WGSL]) { const body = W.replace(/\/\/[^\n]*/g, ''); for (const fn of ['hkf', 'rt', 'hbw']) { const m = new RegExp('fn ' + fn + '\\([^]*?\\n').exec(body); if (m) assert.ok(!/u\.af/.test(m[0]), fn + ' must not read u.af'); } }
    const uses = (SOLID_WGSL + POST_WGSL).replace(/\/\/[^\n]*/g, '').split('\n').filter((l) => /u\.af/.test(l)).map((l) => l.slice(0, 40)); assert.ok(uses.length >= 3 && uses.length <= 8, 'af is read by ina, plg and the shaft march only: ' + uses.length + ' lines');
    assert.match(SOLID_WGSL, /fn hkf\(\)->f32\{let c=u\.cam\.xz;return step\(u\.hf\.x,u\.hf\.z\)/); assert.ok(/fn rt\(w:V3\)->f32\{let B=1u\+u32\(RP\[0\]\.y\)\*9u;let c=RP\[B\+6u\];/.test(SOLID_WGSL), 'rt reads the hall block box');
  });
  await t('arena look (A6a): the camera in the arena is simply "in v1": hka = 1 inside the drawn arena box and 0 beyond 1.5 m (continuous at the west edge, hkf untouched); sky x .4, fog x .25 (v1 x > 27.5), ambient x .34 (v1 sector origin x > 60), the haze march cut at the HALL\'s plane with v1\'s x > 64 weight .22; JS twins + text pins', () => {
    const P = POST_WGSL, body = (W) => W.replace(/\/\/[^\n]*/g, '');
    const m = /fn hka\(\)->f32\{let c=u\.cam\.xz;return step\(u\.af\.x,u\.af\.z\)\*\(1\.-ss\(0\.,([\d.]+),length\(max\(max\(u\.af\.xy-c,c-u\.af\.zw\),vec2\(0\.\)\)\)\)\);\}/.exec(body(P));
    assert.ok(m && +m[1] === 1.5, 'hka text: the hkf shape on the arena box, margin 1.5'); assert.ok(/fn hka\(\)/.test(body(SOLID_WGSL)) && body(SOLID_WGSL).split('fn hka()').length == 2 && body(P).split('fn hka()').length == 2);
    const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, ka = (af, c) => (af[0] <= af[2] ? 1 : 0) * (1 - ss(0, +m[1], Math.hypot(Math.max(af[0] - c[0], c[0] - af[2], 0), Math.max(af[1] - c[1], c[1] - af[3], 0))));
    for (let i = 0; i < 20; i++) {
      const mz = gen(seedOf(i)), D = hallD(mz), { af } = zones(mz), c = (x, z) => [D[0] + x, D[2] + z];
      assert.equal(ka(af, c(100, 0)), 1); assert.equal(ka(af, c(62.37, -6.3)), 1, 'the arena mouth'); assert.equal(ka(af, c(150, 35)), 1);
      assert.ok(ka(af, c(62.2, -6.3)) > 0.9 && ka(af, c(62.2, -6.3)) < 1, 'just west of the plane: still nearly 1 (the fog step is continuous)'); assert.ok(ka(af, c(61.62, -6.3)) > 0.4 && ka(af, c(61.62, -6.3)) < 0.6, 'half way at 0.75 m');
      assert.ok(Object.is(ka(af, c(60.8, -6.3)), 0), 'exactly 0 beyond 1.5 m: the hall and the undercroft up to x 60.8 are today\'s'); assert.ok(Object.is(ka([1, 1, -1, -1], c(100, 0)), 0), 'no arena drawn: 0'); assert.ok(Math.abs(af[3] - (D[2] + 40.87)) < 1e-9 && Math.abs(ka(af, c(100, 42)) - (1 - ss(0, 1.5, 42 - 40.87))) < 1e-12 && ka(af, c(100, 42)) > 0.1 && ka(af, c(100, 42)) < 0.2, 'outside the box (1.13 m past its north edge): exactly the ramp value'); assert.ok(Object.is(ka(af, c(100, 43)), 0), 'and exactly 0 from 1.5 m');
      const { hf } = zones(mz); assert.equal(hf[2], af[0], 'the hall + undercroft box ends where the arena box begins: max(hkf, hka) never dips');
      assert.ok(Math.abs(af[0] + 1.63 - (D[0] + 64)) < 1e-9, 'the shaft weight\'s literal u.af.x + 1.63 is v1\'s hall-local x 64');
    }
    // the camera-level terms and the per-fragment terms read the arena as v1 does (text pins; each fails if the term is taken back out)
    assert.ok(P.includes('let ha=max(hka(),hku());let hk=max(hkf(),ha);') && SOLID_WGSL.includes('fn hku()->f32{return ss(0.,1.5,u.cam.x-u.cam.w);}') && P.includes('let hk=max(hkf(),hka());var c=hook('), 'hook + pf: the camera-level factor is max(hall, arena)');
    assert.ok(P.includes('mix(.011,.03,hk)*(1.-.75*ha)'), 'fog: v1 x .25 (shaders.js:133)'); assert.ok(SOLID_WGSL.includes('u.Q.xyz),u.F.w)*(1.-.6*max(hka(),hku())),120.)'), 'sky x .4 (v1 shaders.js:428), once for the undercroft and the arena (max)'); assert.ok(SOLID_WGSL.includes('let aw=1.-.66*f32(arn());let kc=') && SOLID_WGSL.includes('mix(u.amb.rgb,vec3(.11,.19,.29)*aw,hb)'), 'ambient x .34 (v1 shaders.js:333), in the v1 arm: a maze fragment keeps its text (halllight pins it)');
    assert.ok(P.includes('let ra=rh;'), 'the arena arm cuts at the hall\'s plane (v1 shaders.js:447: one plane, 14.5 m above the nave floor)'); assert.ok(!/RP\[hB\+2u\]\.x\+24\.5/.test(P), 'no plane above the hall\'s');
    assert.ok(P.includes('(1.-.78*step(u.af.x+1.63,w.x)*f32(ina(w)))'), 'the v1 x > 64 weight .22 (shaders.js:455), arena samples only');
  });
  await t('arena draw: partPlugs (A4): the apse plug while the hall is built and U not; U\'s east plug while U is drawn and the arena is NOT (also with gate.a on and the arena still building); no plug once the arena is drawn; none with the gates off', () => {
    const m = gen(seedOf(3)), N = m.rooms.length, D = hallD(m), east = (q, a) => q.length == 8 && Math.abs(q[0] - (D[0] + (a ? 62.57 : 63.57))) < 1e-9, /* gate.a: U's mesh core ends at 62.37 (the plug 0.2 m past it) */ apse = (q) => q.length == 8 && Math.abs(q[0] - (D[0] + 27.7)) < 1e-9;
    for (const a of [0, 1]) { on(a); try {
      assert.deepEqual(partPlugs(m, new Set([])), []); assert.ok(apse(partPlugs(m, new Set([N]))), 'hall alone: the apse'); assert.ok(east(partPlugs(m, new Set([N, N + 1])), a), 'hall + U, arena not drawn (gate.a ' + a + '): the east plug'); assert.ok(east(partPlugs(m, new Set([N + 1])), a));
      assert.equal(unit.parts(m).length, 2 + a); } finally { off(); } }
    on(1); try { assert.deepEqual(partPlugs(m, new Set([N, N + 1, N + 2])), [], 'the arena drawn: the plug goes'); } finally { off(); }
    assert.deepEqual(partPlugs(m, new Set([N, N + 1])), [], 'gates off');
    assert.match(src('stream.js'), /built\.has\(N \+ 1\) \? built\.has\(N \+ 2\) \? \[\] : q\(gate\.a \? 62\.57 : 63\.57, 5\.75, -6\.3, 1\.75, 1\.7\)/);
  });
  await t('arena draw (d): main.js ships the arena: gate.a = 1 right after gate.u (same line: the gate order test), the world box and the respawn rule come from rooms.js (worldBox with the arena, respawnA -> setWorld s2 / x2), PD has a descriptor for every part, the three parts are resident', async () => {
    const mn = src('main.js'); assert.match(mn, /async function main\(\) \{\s*gate\.u = 1; gate\.a = 1;[^\n]*\n\s*gate\.hall = 1;/); assert.match(mn, /bnd = worldBox\(maze\), ra = respawnA\(maze\);/); assert.match(mn, /setWorld\(bnd, SPW, ra\.p, ra\.x\);/); assert.match(mn, /partInfo, respawnA \} from '\.\/rooms\.js'/);
    const { respawnA, worldBox } = await import('../src/rooms.js'); on(1);
    try { const m = gen(seedOf(5)), D = hallD(m), ra = respawnA(m), b = worldBox(m); assert.deepEqual(ra.p, [D[0] + 84.4, D[1] + 5.8, D[2] - 6.3]); assert.equal(ra.x, D[0] + 60); assert.ok(b[1][0] >= D[0] + 156.87 + 2 - 1e-9 && b[1][1] > D[1] + 22 && b[0][2] <= D[2] - 40 - 2 + 1e-9, 'the world box contains the arena'); assert.equal(unit.parts(m).length, 3);
      const st = mk(), have = new Set(), r = update(st, m, D[0] + 120, D[2], have, undefined, undefined, D[1] + 6); assert.equal(r.cur, m.rooms.length + 2, 'the walker on the arena floor is in part 2'); assert.deepEqual(r.res, [m.rooms.length, m.rooms.length + 1, m.rooms.length + 2], 'all three parts resident'); } finally { off(); }
  });
  await t('arena place terms (A6b): the arena part\'s own test (arn: sg origin minus D > 60) drives moss x .75, plant desaturation, ambient x .34 and the ramp block scale; the undercroft wet floor is shifted by D.y; below-ground plant ambient and fog moon lobe; the fog / sky factor is one max()', () => {
    const S = SOLID_WGSL, R = src('render.js');
    assert.ok(S.includes('fn arn()->bool{return (u32(RP[rb()+2u].w)&16u)>0u&&sg.o.x-RP[rb()].x-6.3>60.;}'), 'arn: hall-block part whose sg origin is past v1\'s hall-local 60');
    assert.ok(S.includes('mc*select(1.,.75,arn())') && S.includes('if arn(){al=mix(al,vec3(dot(al,vec3(.3,.5,.2))),.4)*.8;}') && S.includes('abs(pL.z+6.3)<2.3&&pL.y<9.5'), 'v1 shaders.js:328, :376, :250');
    assert.ok(S.includes('p.y-3.3*u0-select(0.,RP[rb()].y,(u32(RP[rb()+2u].w)&16u)>0u&&u0>0.)'), 'the undercroft floor: v1 shaders.js:192 in the hall-local y');
    assert.ok(S.includes('*select(2.6,1.8,hl)*mix(AMBK,1.,lw(p.y));') && POST_WGSL.includes('m*.3*lw(u.cam.y)'), 'plant ambient x kl; the fog moon lobe cut below ground');
    assert.ok(R.includes('U[19] = hbx && hp & 1 ? rpd[4 + CAP * RPS] + 6.3 + 27.5 : 1e9'), 'cam.w = world x of hall-local 27.5');
    const ss = (x) => { const t = Math.min(1, Math.max(0, x / 1.5)); return t * t * (3 - 2 * t); }, ka = (cx, w) => ss(cx - w);
    assert.equal(ka(10, 27.5 + 10), 0); assert.equal(ka(100, 37.5), 1); assert.ok(ka(28.2, 27.5) > 0 && ka(28.2, 27.5) < 1, 'a ramp, not a step'); assert.equal(ka(5, 1e9), 0, 'no hall drawn: 0');
  });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('arenadraw.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 90)); } catch (x) { f++; console.log('FAIL', n.slice(0, 90), x.stack.split('\n').slice(0, 4).join(' | ')); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
