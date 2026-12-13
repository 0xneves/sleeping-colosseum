// The great hall's light, shadow and fog (engine slice S3): the hall block against v1's constants, the hall-only shadow window (and the proof that the maze's window is untouched), the shadow-pass skip, the shaft roof plane, the interior rule of the shaft haze,
// the slot loops, and the leak of a hall build job dropped between its z slabs. Pure: no GPU, the shaders and the renderer are checked as source text, the leak on the REAL fieldG over a stub device.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gen as gen0, CELL, LH, HALL } from '../src/gen.js';
import { roomSector, roomInfo, hallD, hallRec, BOT } from '../src/rooms.js';
import { hallPrims } from '../src/hall.js';
import { ELL, CARVE, STRIDE } from '../src/layout.js';
import { MOON, lightMatrix, hallBlock, POOL, BREACH, OPEN_Y, NAVE_H, HALL_ROOF, HALL_HALF, V1, HALL_BLEND, HALL_PEN, LOW_CEIL } from '../src/light.js';
import { gate, CAP, mk, update, roomAt, shadowBox, hallWin, hallBox, gateQuad, plugsOf } from '../src/stream.js';
import { fieldG, zSlabs, SLAB } from '../src/field.js';
import { SOLID_WGSL, POST_WGSL, DENS_WGSL } from '../src/shaders.js';

const gen = (s) => gen0(s, 10, 10, 1); // the shipped configuration (src/main.js)
const src = (f) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
const SHADOW_Y = [-1.5, 6.5];
// The maze window exactly as src/stream.js had it at 5a34883 (the tip before this slice), the hall already filtered out: the reference the new function must equal for every maze position.
const shadowBox0 = (m, ids) => {
  let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
  ids = ids.filter((id) => id < m.rooms.length);
  for (const id of ids) { const r = m.rooms[id]; x0 = Math.min(x0, r.x); z0 = Math.min(z0, r.z); x1 = Math.max(x1, r.x + r.w); z1 = Math.max(z1, r.z + r.d); }
  return [[(x0 - 1) * CELL, SHADOW_Y[0] + (ids.some((id) => m.rooms[id].lv || m.rooms[id].arch == 'stair') ? LH : 0), (z0 - 1) * CELL], [(x1 + 1) * CELL, SHADOW_Y[1], (z1 + 1) * CELL]]; // the second level is |LH| m BELOW: the window reaches down, never up
};
const mid = (m, id) => { const r = m.rooms[id]; return [(r.x + r.w / 2) * CELL, (r.z + r.d / 2) * CELL]; };
const apply = (mt, p) => [0, 1, 2].map((r) => mt[r] * p[0] + mt[4 + r] * p[1] + mt[8 + r] * p[2] + mt[12 + r]); // the window's clip coordinates of a world point
const hallInfoOf = (m) => ({ ...roomInfo(m, m.rooms.length), hash: roomInfo(m, m.end).hash }); // what main.js build() hands to the renderer

const run = async (t) => {
  await t('hall light: the hall block is v1\'s descriptor placed at D (every value against its giant-tree source), 36 finite floats', () => {
    for (const s of [1, 5, 9]) {
      const m = gen(s), D = hallD(m), i = hallInfoOf(m), b = hallBlock(i);
      assert.equal(b.length, 36); assert.ok(b.every(Number.isFinite));
      assert.deepEqual([POOL, BREACH, OPEN_Y, NAVE_H, HALL_ROOF, HALL_HALF], [[-6.3, 0, -3.6], [16, 0.5], 17, 11.5, 14.5, [7, 4]], 'v1: light.js:9 POOL, light.js:6 BREACH, shaders.js:402 mote anchor y 17 and 14 x 8 cross-section, layout.js:24 YN, shaders.js:449 roof plane');
      const near = (a, c) => assert.ok(Math.abs(a - c) < 1e-9, `${a} vs ${c}`);
      [0, 1, 2].forEach((k) => near(b[k], D[k] + POOL[k])); near(b[3], 7); // lit patch centre = the pool, half x 7
      near(b[4], D[0] + 16); near(b[5], D[1] + 17); near(b[6], D[2] + 0.5); near(b[7], 4); // roof opening = the breach at the beam's cross-section height, half z 4
      near(b[8], D[1]); near(b[9], D[1] + 11.5); assert.equal(b[10], (i.hash >>> 0) % 65521); assert.equal(b[11], 17, 'flags: 1 live + 16 hall, never the END (2), never main (4)');
      assert.deepEqual(b.slice(12, 20), [0, -1e3, 0, 0, 0, 1, 0, 0.5], 'the sigil is far below the world: the glyph test never reaches it'); assert.deepEqual(b.slice(20, 24), [0, 0, 0, 0], 'no flies'); assert.deepEqual(b.slice(24, 28), i.cell); assert.deepEqual(b.slice(28, 36), new Array(8).fill(0), 'no growth, no guide');
      assert.equal(b[1], D[1] + POOL[1], 'the pool lies on the nave floor'); assert.equal(D[2], m.fin.z); assert.equal(i.cell[0], m.W * CELL, 'the cell box starts at the seam plane (the plg() interior test and the stone tint ramp read it)');
    }
  });
  await t('hall light: the inlined anchors agree with the hall\'s own breach prim and the moon ray from the opening lands on the pool', () => {
    const m = gen(1), P = hallPrims({ top: 3.25, apse: 0, w: 4 }).prims, big = [];
    for (let k = 0; k < P.length / STRIDE; k++) { const r = P.subarray(k * STRIDE, k * STRIDE + STRIDE); if (r[0] == ELL && r[1] == CARVE && r[5] == 17) big.push(r); }
    assert.equal(big.length, 1, 'the large breach ellipsoid at y 17');
    assert.ok(Math.abs(big[0][4] - BREACH[0]) <= 0.4 + 1e-6 && Math.abs(big[0][6] - BREACH[1]) <= 0.4 + 1e-6, 'its centre is BREACH +- the .4 m seeded jitter');
    const t = OPEN_Y / MOON[1], x = BREACH[0] - MOON[0] * t, z = BREACH[1] - MOON[2] * t;
    assert.ok(Math.hypot(x - POOL[0], z - POOL[2]) < 2, `the beam through (16, 17, .5) lands at (${x.toFixed(1)}, ${z.toFixed(1)}), v1's pool is (-6.3, -3.6)`);
    const b = hallBlock(hallInfoOf(m)), D = hallD(m);
    assert.ok(b[4] - b[0] > 15 && b[5] > b[1] + 16, 'the opening is up the beam from the patch');
    assert.equal(D[1], roomInfo(m, m.end).fy);
  });
  await t('maze window: stream.shadowBox is byte for byte the 6222f86 maze window for every live set (around every room, the END included), gate on or off, hall id in the set or not (20 seeds x every room; shadowBox takes no current room since 4f79252)', () => {
    let n = 0;
    for (const on of [0, 1]) for (let s = 0; s < 20; s++) {
      gate.hall = on; const m = gen(s * 7 + 1), N = m.rooms.length;
      for (const o of m.rooms) {
        const [x, z] = mid(m, o.id), ids = update(mk(), m, x, z).live, ref = shadowBox0(m, ids);
        assert.deepEqual(shadowBox(m, ids), ref, `seed ${s} room ${o.id} gate ${on}`); assert.deepEqual(shadowBox(m, [...ids, N]), ref, 'the hall in the set: no part of the maze window'); n++;
      }
    }
    gate.hall = 0; assert.ok(n >= 1000, 'cases ' + n);
  });
  await t('hall window: hallWin = gate on and the hall in the drawable set (no cur); hallBox = the 6222f86 hall window, the hall sector box rounded out to .1 m, y span the nave + breach, for 20 seeds; the same box wherever the walker is', () => {
    for (let s = 0; s < 20; s++) { const m = gen(s * 7 + 1), N = m.rooms.length, q = roomSector(m, N), ids = [...m.path.slice(0, 4), m.end, N];
      assert.deepEqual(hallBox(m), [q.origin.map((c) => Math.floor(c * 10) / 10), q.origin.map((c, a) => Math.ceil((c + q.dims[a] * q.vox) * 10) / 10)], `seed ${s}: the 6222f86 hall window`);
      gate.hall = 0; assert.ok(!hallWin(m, ids), 'gate off: never'); gate.hall = 1; assert.ok(hallWin(m, ids)); assert.ok(!hallWin(m, ids.slice(0, -1)), 'hall not drawable yet'); gate.hall = 0; }
    const m = gen(1), N = m.rooms.length, ids = [...m.path.slice(0, 4), m.end, N], X = m.W * CELL;
    gate.hall = 1;
    assert.equal(roomAt(m, X + 1, m.fin.z), N, 'the walker 1 m past the seam is in the hall'); assert.equal(roomAt(m, X - 1, m.fin.z), m.end, '1 m before it, in the END court');
    const b = hallBox(m), mw = shadowBox0(m, ids), h = b;
    assert.ok(b[1][1] - b[0][1] >= 24 - 1e-9 && b[1][1] - b[0][1] <= 24.3, 'y span 24 m: the nave (11.5), the roof slab to 19.5 and the sky above it');
    const D = hallD(m), mt = lightMatrix(MOON, b);
    for (const p of [[D[0] + 16, D[1] + 17, D[2] + 0.5], [D[0] + POOL[0], D[1], D[2] + POOL[2]], [D[0] - 23, D[1] + 1.7, D[2]], [D[0] + 23, D[1] + 1, D[2] + 5], [D[0], D[1] + 11.5, D[2]], [D[0] + 16, D[1] + HALL_ROOF, D[2] + 0.5]]) {
      const c = apply(mt, p); assert.ok(Math.abs(c[0]) <= 1 && Math.abs(c[1]) <= 1 && c[2] >= 0 && c[2] <= 1, `inside the hall window: ${p} -> ${c}`);
    }
    assert.equal(D[0], X - HALL.x0, 'D is the seam offset'); gate.hall = 0;
  });
  await t('two windows: walking the seam in the real update(): the maze window (the 6222f86 one) and the hall box are the same at every step across the door and everywhere else (no switch at all)', () => {
    gate.hall = 1;
    for (const s of [1, 5, 9]) {
      const m = gen(s), N = m.rooms.length, X = m.W * CELL, z = m.fin.z, st = mk(), rows = [], ids = [...m.path.slice(0, 4), m.end, N];
      for (let x = X - 6; x <= X + 6; x += 1) { const r = update(st, m, x, z, new Set(), undefined, 0, 1.95); rows.push([x, r.cur, hallWin(m, ids), JSON.stringify(shadowBox(m, ids, r.cur)), JSON.stringify(hallBox(m))]); }
      assert.ok(rows.every(([x, c]) => c == (x >= X ? N : m.end)));
      assert.ok(rows.every((r) => r[2] && r[3] == JSON.stringify(shadowBox0(m, ids)) && r[4] == rows[0][4]), `seed ${s}: the same two windows at every step across the door`);
      const w = update(mk(), m, mid(m, m.end)[0] - 2 * CELL, mid(m, m.end)[1], new Set(), undefined, 0, 1.95); // somewhere west of the END
      assert.deepEqual(shadowBox(m, ids, w.cur), shadowBox0(m, ids), 'a neighbour room: the same maze window');
    }
    gate.hall = 0;
  });
  await t('shadow passes: render.js draws every room but the hall into the MAZE map (smv, lm) and ONLY the hall mesh into the HALL map (smhv, lh, own uniform ub3, rendered when it arrives or its box changes); draw.win keeps the two windows apart', () => {
    const r = src('render.js');
    assert.match(r, /\[\[dirty, smv, ub2, lm, 0\], \[hd && hbx && hp, smhv, ub3, lh, 1\]\]/, 'one pass per map: maze (dirty), hall (hd, drawable)');
    assert.match(r, /for \(const r of R\.values\(\)\) if \(\(r\.part >= 0\) == !!h\) sp\.setPipeline\(ps\)/, 'maze pass (h = 0): no hall; hall pass (h = 1): only the hall (the set-piece parts)');
    assert.match(r, /sm: bg1\(ps, \[0, pt >= 0 \? ub3 : ub2\]/, 'the hall mesh is drawn with the hall map\'s matrix'); assert.match(r, /pt >= 0 \? \(hd \|= 1 << pt\) : \(dirty = 1\)/, 'a hall arrival re-renders only the hall map');
    assert.match(r, /R\.set\(id, \{ slot: s, hall: i\.hall, part: pt,/, 'the entry knows it is the hall (and which part)');
    assert.match(r, /draw\.win = \(box, hb = 0\) => \{ const k = box\.join\(\), h = hb \? hb\.join\(\) : ''; if \(k != wk\) wk = k, \(lm = lightMatrix\(MOON, box\)\), \(dirty = 1\); if \(h != hk\) hk = h, \(hbx = hb\), hb && \(\(lh = lightMatrix\(MOON, hb\)\), \(hd = 1\)\); \};/, 'the maze window never reads the hall box');
    assert.match(r, /U\.set\(lh, 64\); U\.set\(hbx && hp & 1 \? rpd\.subarray\(4 \+ CAP \* RPS \+ 24, 4 \+ CAP \* RPS \+ 28\) : NOHF, HF_AT\); U\.set\(hbx && hp & 4 && hcell\[2\] \? hcell\[2\] : NOHF, AF_AT\)/, 'the set-piece matrix and the hall + undercroft footprint (the RP hall block cell box) and the arena footprint (af) reach the shaders; empty while not drawable'); // A4: hf keeps its text, + the af box
    assert.ok(!/rpd\[0\] =/.test(r), 'the header roof plane is the maze\'s always'); assert.ok(!/\bhw\b/.test(r), 'no union flag any more');
    assert.match(r, /park\(s, pt >= 0 \? hallBlock\(i, pt \? 0 : NFF\) : roomBlock\(i, main\)\)/, 'every part carries the hall block (U: no fireflies)'); assert.match(r, /new Float32Array\(ANB \+ 256\)/, 'the PARTS slots past the CAP room slots (the hall\'s offsets are unchanged), then the hall\'s 64 firefly anchors');
    assert.match(r, /pass\.draw\(6, CAP \* \(FPR \+ MPR\) \+ \(hp & 1\) \* \(NFF \+ q\.nmt\)\)/, 'rooms: CAP * (FPR + MPR) as before; the hall adds v1\'s NFF fireflies and q.nmt motes');
    assert.match(r, /pt == 0 && fl\.an && rpd\.set\(fl\.an, ANB\);[^\n]*\n\s*park\(s,/, 'the anchors are in rpd before park() uploads it'); assert.match(r, /rpd\.set\(\[TOP, CAP, FPR, MPR\]\)/, 'the maze header is unchanged');
  });
  await t('hall slot loops: every WGSL loop over room slots stops at CAP (the maze is drawn as before); the one hall term in plg() reads slot CAP behind a live flag; the hall motes are numbered after every other mote', () => {
    const w = SOLID_WGSL + POST_WGSL, cap = (w.match(/r<u32\(RP\[0\]\.y\)/g) || []).length;
    assert.equal(cap, 4, 'endk, plg, and the two shaft-pass loops'); assert.ok(!/r<=u32\(RP\[0\]\.y\)/.test(w));
    assert.match(POST_WGSL, /let B=1u\+u32\(RP\[0\]\.y\)\*9u;let c=RP\[B\+6u\];return k\*\(1\.-step\(\.5,RP\[B\+2u\]\.w\)\*step\(c\.x-m,w\.x\)\*step\(w\.x,c\.z\+m\)\*step\(c\.y-m-1\.2,w\.z\)\*step\(w\.z,c\.w\+m\+1\.2\)\)\*\(1\.-step\(u\.af\.x-m,w\.x\)\*step\(w\.x,u\.af\.z\+m\)\*step\(u\.af\.y-m,w\.z\)\*step\(w\.z,u\.af\.w\+m\)\);\}/, 'plg: (+ the arena term, A4) the hall slot (flags > 0) is an interior, its z extent 1.2 m wider each side (the aisle niches)');
    // the vertex stage's instance decode in JS (twin of vq's first line): a room instance j < T = CAP * (FPR + MPR) is exactly what it was (fireflies j < nf, slot j / FPR; motes slot (j - nf) / MPR);
    // from T on the hall owns them: 260 fireflies (hj < 260), then its motes, always slot CAP
    const FPR = 21, MPR = 300, nf = CAP * FPR, T = CAP * (FPR + MPR), HM = 3600, dec = (j) => { const ha = j >= T, hj = ha ? j - T : j, fz = j < nf || (ha && hj < 260), m = j < nf ? j : j - nf; return { fz, sl: ha ? CAP : (m / (j < nf ? FPR : MPR)) | 0, ha }; };
    const old = (j) => { const fz = j < nf, m = fz ? j : j - nf; return { fz, sl: (m / (fz ? FPR : MPR)) | 0 }; };
    for (let j = 0; j < T; j += 7) { const a = dec(j), b = old(j); assert.ok(!a.ha && a.fz == b.fz && a.sl == b.sl, 'room instance ' + j + ' moved'); } // every room's index range and slot: unchanged
    assert.deepEqual(dec(T - 1), { fz: false, sl: CAP - 1, ha: false }); assert.deepEqual(dec(T), { fz: true, sl: CAP, ha: true }); assert.deepEqual(dec(T + 259), { fz: true, sl: CAP, ha: true });
    assert.deepEqual(dec(T + 260), { fz: false, sl: CAP, ha: true }); assert.deepEqual(dec(T + 260 + HM - 1), { fz: false, sl: CAP, ha: true });
    assert.equal(T, 3852, 'the rooms\' instance count is the pinned CAP * (FPR + MPR) (12 * (21 + 300))');
    assert.ok(SOLID_WGSL.includes('let T=u32(H.y*(H.z+H.w));let ha=j>=T;let hj=j-select(0u,T,ha);let m=select(j-nf,j,j<nf);let sl=select(m/select(u32(H.w),u32(H.z),j<nf),u32(H.y),ha);let B=1u+sl*9u;let fz=j<nf||(ha&&hj<u32(RP[B+5u].w));'), 'vq decode: T and the hall range');
    assert.match(SOLID_WGSL, /let nf=u32\(H\.y\*H\.z\)/);
  });
  await t('hall light: the moon lookup is 0 outside its window (msb), the END court tint fades into the entrance passage (flag 16), the fog tail is the maze\'s', () => {
    assert.match(SOLID_WGSL, /return s\/6\.\*step\(abs\(c\.x\),1\.\)\*step\(abs\(c\.y\),1\.\)\*step\(0\.,c\.z\)\*step\(c\.z,1\.\)\*lw\(q\.y\);\}/); // lw(q.y): the lower level's cut (the lower-level test below pins it)
    assert.match(SOLID_WGSL, /al=al\*mix\(vec3\(1\.\),vec3\(\.6,\.7,\.88\),max\(select\(0\.,1\.,\(fg&2u\)>0u\),select\(0\.,1\.-ss\(hx\+\.3,hx\+3\.7,p\.x\),\(fg&16u\)>0u\)\)\)/);
    assert.ok(SOLID_WGSL.includes('let hx=RP[rb()+6u].x;'), 'the ramp starts at the hall cell box x0 = the seam plane');
    assert.ok(!/\bhq\b/.test(POST_WGSL + SOLID_WGSL), 'the frame-wide hq switch is gone');
    const rtf = 'fn rt(w:V3)->f32{let B=1u+u32(RP[0].y)*9u;let c=RP[B+6u];return select(RP[0].x,RP[B+2u].x+14.25,RP[B+2u].w>.5&&w.x>=c.x&&w.x<=c.z&&w.z>=c.y&&w.z<=c.w);}';
    assert.ok(POST_WGSL.includes(rtf) && SOLID_WGSL.includes(rtf), 'rt(w): the hall plane (floor + 14.25) inside the drawn hall\'s cell box, the maze header elsewhere');
    assert.ok(POST_WGSL.includes('*step(w.y,rt(w)));}}return k;}'), 'endk: the ceiling is the roof plane at the position (per-position rule)');
    assert.ok(POST_WGSL.includes('let rc=rt(u.cam.xyz);'), 'hook: the sky clamp uses the camera position\'s plane'); assert.ok(SOLID_WGSL.includes('let rr=rt(p);'), 'the pool reflection uses the surface\'s plane');
    assert.ok(POST_WGSL.includes('let pl=select(select(pm,rh,ih),ra,ina(w));'), 'shaft pass: the roof plane per position (arena box: its own high plane ra; hall + U box: the hall\'s; maze elsewhere)');
    assert.ok(POST_WGSL.includes('*kx*ky;}}') && POST_WGSL.includes('let ky=(1.-max(hs,ar)*(1.-step(w.y,pl)));') && POST_WGSL.includes('let hu=step(u.hf.x,u.hf.z);'), 'the per-position cut multiplies the march (now ky, with hs = the ray can reach the hall); hu = the hall is drawn (non-empty footprint)');
    const inh = 'fn inh(w:V3)->bool{return (w.x>=u.hf.x&&w.x<=u.hf.z&&w.z>=u.hf.y&&w.z<=u.hf.w)||ina(w);}', sxf = 'fn sx(h:bool,uv:V2,z:f32)->f32{if h{return textureSampleCompareLevel(SMH,CS,uv,z);}return textureSampleCompareLevel(SM,CS,uv,z);}';
    assert.ok(SOLID_WGSL.includes(inh) && POST_WGSL.includes(inh) && SOLID_WGSL.includes(sxf) && POST_WGSL.includes(sxf), 'the footprint test (the rt() cell box) and the one-map tap, in both modules');
    assert.ok(SOLID_WGSL.includes('let h=inh(q);var M=u.lm;if h{M=u.lh;}let c=M*vec4(q,1.);') && SOLID_WGSL.includes('s=s+sx(h,uv+vec2(cos(a),sin(a))'), 'surface term (msb, so msh and every caller): the map and its matrix by position');
    assert.ok(POST_WGSL.includes('let ih=inh(w);var M=u.lm;if ih{M=u.lh;}let c=M*vec4(w,1.);') && POST_WGSL.includes('sx(ih,sq,c.z-.002)*.5+.25*sx(ih,sq+vec2(.012,.008),c.z-.002)+.25*sx(ih,sq-vec2(.012,.008),c.z-.002)'), 'shaft march: the map and its matrix by position, every tap');
    assert.ok(!/textureSampleCompareLevel\(SMH?,CS/.test((SOLID_WGSL + POST_WGSL).split(sxf).join('')), 'no direct maze-map tap outside sx()'); assert.ok(!/RP\[hB\+7u\]\.x|\bhw\b|union/i.test(SOLID_WGSL + POST_WGSL), 'no union rule left in the shaders');
    assert.ok(SOLID_WGSL.includes('lm:mat4x4<f32>,F:V4,R:V4,Q:V4,lh:mat4x4<f32>,hf:V4,af:V4}') && /@binding\(16\) var SMH:texture_depth_2d;/.test(SOLID_WGSL) && /@binding\(16\) var SMH:texture_depth_2d;/.test(POST_WGSL), 'u.lh / u.hf / u.af (A4: 352 B) and the hall map binding');
    assert.match(POST_WGSL, /let ke=max\(endk\(u\.cam\.xyz\),endk\(u\.cam\.xyz\+e\*t\*\.5\)\)/, 'endk (thin fog in a live END court) is untouched: the hall is no END court'); assert.match(POST_WGSL, /let pm=RP\[0\]\.x\+\.25;let rh=RP\[hB\+2u\]\.x\+14\.25\+\.25;/, 'the maze plane of the camera\'s level is unchanged; the hall\'s is its own value, never the header\'s');
  });
  // F1 (hall fidelity): v1's light, beam, fog, sky and grade on the hall only. WGSL float literal of a JS number: 1 -> "1.", .3 -> ".3".
  const wf = (x) => Number.isInteger(x) ? x + '.' : String(x).replace(/^0\./, '.'), v3 = (a) => `vec3(${a.map(wf)})`;
  // norm: the lighting terms are mix(maze, v1, hb) (hb = hbw(p), the hall weight, 0 in the maze); read back as the select(maze, v1, hl) they replaced (balanced parentheses), so every pin and strip below keeps its meaning (hb = 0: the first argument, hb = 1: the second)
  const norm = (s) => {
    for (let i, f = 0; (i = s.indexOf('mix(', f)) >= 0;) {
      let d = 0, j = i + 4, a = [], from = j;
      for (; ; j++) { const c = s[j]; if (c == '(') d++; else if (c == ')') { if (!d) break; d--; } else if (c == ',' && !d) { a.push(s.slice(from, j)); from = j + 1; } }
      a.push(s.slice(from, j));
      if (a.length == 3 && (a[2] == 'hb' || a[2] == 'hbw(p)')) s = s.slice(0, i) + `select(${a[0]},${a[1]},hl)` + s.slice(j + 1); else f = i + 4;
    }
    return s;
  };
  await t('hall fidelity: light.js V1 holds v1\'s constants (the design table: key, ambient, bounce, fog, sky, shaft, grade)', () => {
    assert.deepEqual(V1, { OCC: 0.85, MC: [1.27, 1.23, 1.18], AMB: [0.11, 0.19, 0.29], AMB_K: [1.85, 0.5], AMB2: [0.4, 0.6], BOUNCE: 0.4, BOUNCE_COL: [0.82, 0.9, 1], BOUNCE_FALL: 0.004, FOG: 0.03, FOG_COL: [0.022, 0.05, 0.08], SKY_TOP: 11.4, SHAFT: [0.35, 1.3], SHAFT_DECAY: 0.03, SHAFT_K: 0.0185, EXPOSURE: 1.95, GRADE: [0.84, 1.03, 1.1], CONTRAST: 0.3, BLOOM: 0.05, SPEC: [0.05, 0.14], SKY_BAND: [0.35, 0.8, 0.5], GLOWK: 3.3, GLOW_R: 5, SM_R: 0.0013, SM_BOX: [[-63.4, -2.2, -40.2], [156.9, 22.2, 40.9]] }); // F3b added GLOWK, GLOW_R (v1 shaders.js:176, light.js:55); F3a added SPEC, SKY_BAND, SM_R, SM_BOX (v1 shaders.js:338, :418, :205, light.js:10)
    assert.ok(Math.abs(V1.SKY_TOP - (NAVE_H - 0.1)) < 1e-12 && HALL_BLEND === 1.5);
  });
  await t('hall fidelity: key colour, ambient and bounce switch on the hall flag (bit 16); the maze branch is byte-identical to 4f79252; the hall branch carries V1', () => {
    const W = norm(SOLID_WGSL), sel = (a, b) => `select(${a},${b},hl)`;
    assert.ok(W.includes('let hl=(fg&16u)>0u;'));
    for (const x of [sel('u.mc.rgb', v3(V1.MC)), sel('u.amb.rgb', v3(V1.AMB) + '*aw'), sel(`1.4+.9*oc.y`, `${wf(V1.AMB_K[0])}+${wf(V1.AMB_K[1])}*oc.y`), sel('vec3(1.,.96,.88)', v3(V1.BOUNCE_COL)), sel('u.fog.w', wf(V1.BOUNCE)), sel('.6', wf(V1.BOUNCE_FALL)), sel('.55+.45*oc.x', `${wf(V1.AMB2[0])}+${wf(V1.AMB2[1])}*oc.x`)]) assert.ok(W.includes(x), x);
    // take every select(maze, hall, hl) back to its first argument: what is left must be the 4f79252 text, so a maze fragment (flag without bit 16) runs exactly its old expressions
    const arg = '(?:[^(),]|\\([^()]*\\))+', maze = W.replace(new RegExp(`select\\((${arg}),${arg},hl\\)`, 'g'), (_, a) => /\+/.test(a) ? `(${a})` : a /* a selected sum is a parenthesised coefficient */).replace('let hl=(fg&16u)>0u;', '').replace('let kc=u.mc.rgb;', '').replace(/\bkc\b/g, 'u.mc.rgb');
    for (const x of ['let key=u.mc.rgb*max(l,0.)*sh*(.3+.7*oc.x)*(.72+.56*hr(bd.y,21.,3.));let ab=mix(u.amb.rgb,vec3(.19),.55*sg.h.w);', 'let amb=ab*((1.4+.9*oc.y)*mix(vec3(.85,.76,.7),vec3(1.),n.y*.5+.5)*(1.+.3*dot(n,hz))+1.2*oc.y*pow(1.-max(dot(n,v),0.),4.))*oc.x*oc.x*(.45+.55*oc.x);',
      'let bo=u.mc.rgb*vec3(1.,.96,.88)*u.fog.w*clamp(dot(n,pc)/pl*.8+.2,0.,1.)/(1.+pl*pl*.6)*oc.x;', 'sg.h.w*ab*(.55+.45*oc.x)*(.8+.4*n.y))+u.mc.rgb*sp;']) assert.ok(maze.includes(x), 'maze expression changed: ' + x);
  });
  await t('hall fidelity F3a: specular scale, no key+bounce desaturation and the pool\'s ambient follow the hall flag; the maze text is the pinned reference; the shadow kernel and the shaft tap are the hall\'s only', () => {
    const W = norm(SOLID_WGSL), P = POST_WGSL, sel =(a, b) => `select(${a},${b},hl)`;
    for (const x of [`mix(${sel('.022', wf(V1.SPEC[0]))},${sel('.12', wf(V1.SPEC[1]))},ws)`, `.2))),${sel('.55', '0.')})+`, `let ha=${sel('u.amb.rgb', v3(V1.AMB))};`]) assert.ok(W.includes(x), x);
    const arg = '(?:[^(),]|\\([^()]*\\))+', maze = W.replace(new RegExp(`select\\((${arg}),${arg},hl\\)`, 'g'), (_, a) => /\+/.test(a) ? `(${a})` : a).replace('let hl=(fg&16u)>0u;', '').replace('let kc=u.mc.rgb;', '').replace('let ha=u.amb.rgb;', '').replace(/\bha\b/g, 'u.amb.rgb').replace(/\bkc\b/g, 'u.mc.rgb');
    for (const x of ['*mix(.022,.12,ws)*(.4+1.2*sC.g)', 'var col=mix(kb,vec3(dot(kb,vec3(.3,.5,.2))),.55)+', 'let rs=(sky(rf,u.F.w)+u.amb.rgb*.5)*vis+(u.amb.rgb*1.1*(.4+.6*oc.y)+vec3(.03,.05,.08)*(.4+gz))*(1.-vis);']) assert.ok(maze.includes(x), 'maze expression changed: ' + x);
    assert.equal(W.split('select(.55,0.,hl)').length, 2); assert.equal(W.split('.14,hl)').length, 2);
    // the shadow kernel: the maze multiplies by vec2(1.) (its .0052 uv, the pinned text in light.test.mjs), the hall by v1's world radius over its own map scale
    assert.ok(W.includes('var kr=vec2(1.);if h{kr=vec2(' + HALL_PEN[0] + ',' + HALL_PEN[1] + ')*vec2(length(vec3(M[0].x,M[1].x,M[2].x)),length(vec3(M[0].y,M[1].y,M[2].y)))*(.5/.0052);}') && W.includes('*sqrt((f32(k)+.5)/6.)*.0052*kr,'), 'hall-only kernel');
    const pen = (b) => { const m = lightMatrix(MOON, b); return [[0, 4, 8], [1, 5, 9]].map(([i, j, k]) => V1.SM_R * 2 / Math.hypot(m[i], m[j], m[k])); }, v1 = pen(V1.SM_BOX);
    assert.ok(HALL_PEN.every((p, i) => Math.abs(p - v1[i]) < 6e-4) && v1[0] > 0.1 && v1[0] < 0.3 && v1[1] > 0.1 && v1[1] < 0.4, `HALL_PEN ${HALL_PEN} = v1's ${v1} m`);
    for (const hb of [hallBox(gen(1)), [[-27, 0, -11.6], [29, 24, 11.6]]]) { // the kernel in metres on the hall's actual map = v1's, for any hall box: the shader's uv radius (.0052 x kr, kr = PEN x |row| x .5 / .0052) must equal the uv distance the real matrix puts between a point and the point HALL_PEN metres away along that map axis (the uv maps clip x by .5)
      const m = lightMatrix(MOON, hb), clip = (r, p) => m[r] * p[0] + m[r + 4] * p[1] + m[r + 8] * p[2] + m[r + 12], p0 = [3, 5, -2];
      for (const ax of [0, 1]) {
        const row = [m[ax], m[ax + 4], m[ax + 8]], len = Math.hypot(...row), uvr = 0.0052 * (HALL_PEN[ax] * len * (0.5 / 0.0052)), p1 = p0.map((c, i) => c + HALL_PEN[ax] * row[i] / len), duv = 0.5 * (clip(ax, p1) - clip(ax, p0));
        assert.ok(Math.abs(duv - uvr) < 1e-9 * Math.max(1, len), `map axis ${ax}: kernel uv radius ${uvr} vs HALL_PEN ${HALL_PEN[ax]} m on the real matrix (${duv})`);
      } }
    const r = src('render.js'); assert.ok(/const smh = device\.createTexture\(\{ size: \[SMS, SMS\], format: 'depth16unorm'/.test(r), 'the hall map keeps Q.sm: v1\'s world penumbra is reproduced by the kernel, not by a bigger map (no extra GPU memory)');
    const tap3 = '(sx(ih,sq,c.z-.002)*.5+.25*sx(ih,sq+vec2(.012,.008),c.z-.002)+.25*sx(ih,sq-vec2(.012,.008),c.z-.002))';
    assert.ok(P.includes(`let l=select(${tap3},sx(ih,sq,c.z-.002),ih)*step(abs(c.x),1.)*step(abs(c.y),1.)*lw(w.y);`), 'the maze keeps its 3 taps, the hall samples one (v1 shaders.js:453)');
    const m = src('main.js'); assert.ok(m.includes('pd ? pd.top(origin, ny, vox) : TOP, pd ? pd.step : 2);') && m.includes('top: (o, n, v) => o[1] + n * v, step: 1,'), 'F3a: the openness bake is untouched (v1\'s has no top plane but only differs above grid top - 11.6 m, where v2 is lighter, never darker)');
  });
  await t('hall fidelity F3a: the sky\'s milky band axis blends to v1\'s by the camera factor (hkf is in the shared block, so the sky pass and the post pass read the same)', () => {
    assert.ok(SOLID_WGSL.includes(`mix(normalize(vec3(-u.moon.z*.7,.75,u.moon.x*.7)),${v3(V1.SKY_BAND)},max(hkf(),hka()))`), 'sky band axis'); assert.ok(SOLID_WGSL.includes('fn hkf()->f32{') && POST_WGSL.includes('fn hkf()->f32{') && SOLID_WGSL.split('fn hkf()').length == 2 && POST_WGSL.split('fn hkf()').length == 2);
  });
  await t('hall fidelity: the camera-in-hall factor hk is exactly 0 outside the hall footprint by more than the blend distance (so a maze frame is today\'s); fog, sky clamp and grade blend by it', () => {
    const P = POST_WGSL, m = P.match(/fn hkf\(\)->f32\{let c=u\.cam\.xz;return step\(u\.hf\.x,u\.hf\.z\)\*\(1\.-ss\(0\.,([\d.]+),length\(max\(max\(u\.hf\.xy-c,c-u\.hf\.zw\),vec2\(0\.\)\)\)\)\);\}/);
    assert.ok(m, 'hkf text'); assert.equal(+m[1], HALL_BLEND);
    const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, hf = [100, 10, 140, 30];
    const hk = (c) => (hf[0] <= hf[2] ? 1 : 0) * (1 - ss(0, +m[1], Math.hypot(Math.max(hf[0] - c[0], c[0] - hf[2], 0), Math.max(hf[1] - c[1], c[1] - hf[3], 0))));
    assert.equal(hk([120, 20]), 1); assert.equal(hk([99.9, 20]) < 1 && hk([99.9, 20]) > 0.95, true); assert.ok(hk([99.25, 20]) > 0.4 && hk([99.25, 20]) < 0.6);
    for (const c of [[98.5, 20], [60, 20], [100 - HALL_BLEND, 10 - HALL_BLEND], [141.6, 20], [120, 31.5], [0, 0], [98.5, 8.5]]) assert.ok(Object.is(hk(c), 0), 'camera ' + c);
    for (const x of [`ftau(y0,e.y,t,mix(.011,${wf(V1.FOG)},hk)*(1.-.75*ha))`, `mix(vec3(.014,.034,.056),${v3(V1.FOG_COL)},hk)`, `mix(.06,${wf(V1.BLOOM)},hk)`, `mix(.4,${wf(V1.CONTRAST)},hk)`, `mix(1.9,${wf(V1.EXPOSURE)},hk)`, `mix(vec3(.88,1.02,1.07),${v3(V1.GRADE)},hk)`, 'mix(vec3(1.04,1.,.94),vec3(1.),hk)', 't=mix(t,clamp((RP[1u+u32(RP[0].y)*9u+2u].y-.1-y0)/e.y,0.,70.),hk);']) assert.ok(P.includes(x), x);
    assert.ok(P.includes('t=clamp((rc+1.-y0)/e.y,0.,t);t=mix('), 'the maze sky clamp is untouched (no level term: the second level is below), the hall one blends after it');
  });
  await t('hall fidelity: the shaft uses v1\'s beam only for samples inside the hall footprint (inh), today\'s elsewhere', () => {
    const P = POST_WGSL, hall = `if ih{sH=sH+l*(${wf(V1.SHAFT[0])}+${wf(V1.SHAFT[1])}*nz)*exp(-w.y*.09-${wf(V1.SHAFT_DECAY)}*t)*(1.-.78*step(u.af.x+1.63,w.x)*f32(ina(w)))*dt*kx*ky;}else{s=s+l*(.3+2.4*nz*nz)*exp(-w.y*.09-.012*t)*(.35+.65*ss(.5,4.,t))*dt*kx*ky;}`;
    assert.ok(P.includes(hall), 'v1 beam in the inh branch, the maze beam in the else'); assert.equal(P.split('1.3*nz').length, 2, 'v1\'s density appears once'); assert.equal(P.split(`-${wf(V1.SHAFT_DECAY)}*t`).length, 2);
    assert.ok(P.includes(`${v3(V1.MC)}*vec3(.95,1.15,1.5)*sH*${wf(V1.SHAFT_K)}*ph+`) && P.includes('*s*.022*ph+'), 'v1 scale on the hall samples only, .022 on the rest'); assert.equal(P.split(wf(V1.SHAFT_K)).length, 2);
  });
  await t('shaft march: the farther roof plane only for a ray that can reach the hall footprint (slab test), a maze ray away from the hall keeps its old march end', () => {
    const P = POST_WGSL;
    assert.ok(P.includes('let ie=1./vec2(select(e.x,1e-6,abs(e.x)<1e-6),select(e.z,1e-6,abs(e.z)<1e-6));let t0=(u.hf.xy-O.xz)*ie;let t1=(u.hf.zw-O.xz)*ie;let hs=hu*step(max(max(min(t0.x,t1.x),min(t0.y,t1.y)),0.),min(min(max(t0.x,t1.x),max(t0.y,t1.y)),tm))*max(step(u.hf.x,O.x)*step(O.x,u.hf.z)*step(u.hf.y,O.z)*step(O.z,u.hf.w),step(0.,e.x)*step(0.,t0.x)*step(t0.x,tm)*step(abs(O.z+e.z*t0.x-(u.hf.y+u.hf.w)*.5),2.2)*step(O.y+e.y*t0.x-RP[hB+2u].x,3.5));'), 'hs: the slab test AND (the origin inside the footprint OR the door crossing of the seam plane)');
    assert.ok(P.includes('tm=min(tm,select(select(cm,max(cm,(rh-O.y)/e.y),hs>.5),max(cm,(ra-O.y)/e.y),ar>.5));') && !P.includes(',hu>.5)'), 'the extension is gated by hs (hall) and ar (arena), not by hu alone'); // A4: + the arena arm
    // the same slab test in JS: the footprint [100,10,140,30]; the walk: a ray from the maze (x 60) pointing +x reaches it; pointing -x, or too short, or passing beside it, does not; the camera inside does
    // JS twin of the shader's hs: hsOld = the slab test alone (the expression before the door rule); hs = slab AND (origin inside OR the door crossing: seam plane x = hf[0] going east before tm, |z - centre z| <= 2.2, y - floor <= 3.5); the hall floor is y 0, the footprint [100, 10, 140, 30] (centre z 20)
    const hf = [100, 10, 140, 30], FL = 0, hsOld = (O, e, tm) => { const ie = [e[0], e[2]].map((v) => 1 / (Math.abs(v) < 1e-6 ? 1e-6 : v)), t0 = [(hf[0] - O[0]) * ie[0], (hf[1] - O[2]) * ie[1]], t1 = [(hf[2] - O[0]) * ie[0], (hf[3] - O[2]) * ie[1]]; return Math.max(Math.min(t0[0], t1[0]), Math.min(t0[1], t1[1]), 0) <= Math.min(Math.max(t0[0], t1[0]), Math.max(t0[1], t1[1]), tm) ? 1 : 0; };
    const hs = (O, e, tm) => { const t0 = (hf[0] - O[0]) / (Math.abs(e[0]) < 1e-6 ? 1e-6 : e[0]), inside = O[0] >= hf[0] && O[0] <= hf[2] && O[2] >= hf[1] && O[2] <= hf[3] ? 1 : 0, door = e[0] >= 0 && t0 >= 0 && t0 <= tm && Math.abs(O[2] + e[2] * t0 - (hf[1] + hf[3]) / 2) <= 2.2 && O[1] + e[1] * t0 - FL <= 3.5 ? 1 : 0; return hsOld(O, e, tm) * Math.max(inside, door); };
    const tmOf = (O, e, tm, h, pm = 6, rh = 14.5) => { if (e[1] > 0.01) { const cm = (pm - O[1]) / e[1]; tm = Math.min(tm, h ? Math.max(cm, (rh - O[1]) / e[1]) : cm); } return tm; }, d30 = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), 0];
    assert.equal(hs([60, 2, 20], [1, 0, 0], 70), 1, 'a level ray from the maze through the door line'); assert.equal(hs([60, 2, 20], [-1, 0.05, 0], 70), 0); assert.equal(hs([60, 2, 20], [1, 0, 0], 30), 0, 'a wall 30 m ahead stops the ray before the hall'); assert.equal(hs([60, 2, 50], [1, 0.05, 0], 70), 0, 'beside the hall');
    assert.equal(hs([120, 2, 20], [0, 0.05, 1], 70), 1, 'camera inside'); assert.equal(hs([60, 2, 20], [0, 0.05, 1], 70), 0, 'looking along z at x 60, never entering');
    // the clamp cases: (1) from the END court up and east at 30 degrees: the old slab test said 1 (march extended, dt coarser), now 0 and tm is the pre-hall value; (2) level through the door: 1; (3) inside: 1; (4) 1 m beside the door (z 20 + 2 + 1) and 1 m above its top (3.25 + 1): 0; (5) a maze ray 40 m from the hall: unchanged
    const C = [96, 1.7, 20]; assert.equal(hsOld(C, d30, 70), 1, 'the old expression took the bait'); assert.equal(hs(C, d30, 70), 0); assert.equal(tmOf(C, d30, 70, hs(C, d30, 70)), Math.min(70, (6 - 1.7) / d30[1]), '(1) tm = the pre-hall value'); assert.ok(tmOf(C, d30, 70, hsOld(C, d30, 70)) > tmOf(C, d30, 70, 0), 'the old march end was extended to the hall roof plane, so dt grew');
    assert.equal(hs(C, [1, 0, 0], 70), 1, '(2) level through the door'); assert.equal(hs(C, [1, 0.05, 0], 70), 1, '(2) slightly up, still below the top'); assert.equal(hs([120, 2, 20], d30, 70), 1, '(3) inside');
    assert.equal(hs([96, 1.7, 23], [1, 0, 0], 70), 0, '(4) 1 m beside the door'); assert.equal(hs([96, 4.25, 20], [1, 0, 0], 70), 0, '(4) 1 m above the door top'); assert.equal(hs([96, 1.7, 17], [1, 0, 0], 70), 0, '(4) the other side');
    assert.equal(hs([60, 2, 20], [0.8, 0, 0.6], 70), 0, '(5) a maze ray 40 m away, slanted past the door'); assert.equal(tmOf([60, 2, 20], d30, 70, hs([60, 2, 20], d30, 70)), tmOf([60, 2, 20], d30, 70, 0), '(5) tm as before');
  });
  await t('main.js: the window follows the walker\'s room; the hall block gets the END hash; the DEV room-distance report no longer reads maze.rooms[hall id]; a parked job keeps its original start meta', () => {
    const s = src('main.js');
    assert.match(s, /const win = \(\) => \{ const ids = \[\.\.\.rooms\.keys\(\)\]; draw\.win\(shadowBox\(maze, ids\), hallWin\(maze, ids\) && pieceBox\(maze, ids, wsel\)\)/); // A5: the set-piece box is pieceBox (stream.js): the union of the drawable hall + U boxes, or the arena's when chosen (wsel, windowFor); the same box with the hall alone (setpiece.test, windows.test)
    assert.match(s, /; win\(\); \}; \/\/ door plugs/, 'refresh ends in win()'); assert.match(s, /const pc = cur, ws = windowFor\(maze, fx, wsel\); cur = r\.cur; pc != cur \|\| ws != wsel \? \(wsel = ws, win\(\)\) : 0;/); // A5: also when the walker crosses the ramp band
    assert.match(s, /hash: roomInfo\(maze, pd\.pal\(maze\)\)\.hash/); assert.match(s, /pal: \(m\) => m\.end/); // the palette source of part 0 = the END room
    const a = s.indexOf('window.__dg ='), b = s.indexOf('window.__walk ='); assert.ok(a > 0 && b > a);
    assert.ok(!/maze\.rooms\[id\]/.test(s.slice(a, b)), 'the report reads no maze.rooms[id]'); assert.match(s.slice(a, b), /R = \(id\) => \{ if \(id < 0\) return 0; const c = roomInfo\(maze, id\)\.cell;/);
    assert.match(s, /dbg\.jb = s\.jb\.m \|\| jm\(s\.jb\.id\)/); assert.match(s, /dbg\.jb = jb\.m = \{ id, f0: fr,/, 'the job meta is kept on the job');
    assert.ok(!/\bctl\.big\b|\bc\.big\b/.test(src('field.js') + s), 'the dead ctl.big flag is gone');
  });
  // LEAK: the hall's density comes in z slabs, each its own dispatch + readback over four buffers reused for every slab (field.js fieldSlabG). A hall build job that stream.js `urgent` / `slot` drops between slabs calls g.return(): the finally must free all four.
  const slabStub = () => {
    globalThis.GPUBufferUsage ??= { UNIFORM: 1, COPY_DST: 2, STORAGE: 4, COPY_SRC: 8, MAP_READ: 16 }; globalThis.GPUMapMode ??= { READ: 1 };
    const R = { bufs: [], subs: 0 }, pass = { setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} }, enc = { beginComputePass: () => pass, copyBufferToBuffer() {}, finish: () => ({}) };
    R.device = { createBuffer: ({ size }) => { const b = { size, destroyed: 0, destroy() { b.destroyed++; }, mapAsync: () => new Promise(() => {}), getMappedRange: (o, n) => new Float32Array(n / 4).buffer, unmap() {} }; R.bufs.push(b); return b; }, queue: { writeBuffer() {}, submit: () => R.subs++ }, createBindGroup() {}, createCommandEncoder: () => enc };
    return R;
  };
  await t('hall LEAK: a hall build job dropped BETWEEN z slabs (g.return() at any readback wait) frees all four slab buffers exactly once; a finished one frees them too; a job never started owns nothing', () => {
    const m = gen(1), sc = roomSector(m, m.rooms.length), sl = zSlabs(sc.dims), pipe = { main: { getBindGroupLayout() {} } };
    assert.ok(sl.length >= 4, 'the hall is cut into slabs: ' + sl.length);
    const start = () => { const R = slabStub(), c = {}, g = fieldG(R.device, pipe, sc.prims, sc.n, sc.dims, sc.origin, sc.vox, c); return { R, c, g }; };
    for (let k = 1; k <= sl.length; k++) { // drop at the k-th wait: k = 1 is the first slab's wait, k = sl.length the last (between slabs = 1 .. sl.length - 1 of them have been read)
      const { R, c, g } = start(); for (let i = 0; i < k; i++) assert.ok(!g.next().done);
      assert.equal(R.subs, k, 'k slabs submitted'); assert.equal(R.bufs.length, 4); assert.ok(R.bufs.every((b) => !b.destroyed), 'live while waiting');
      assert.ok(g.return().done); assert.ok(R.bufs.every((b) => b.destroyed == 1), `dropped at wait ${k} of ${sl.length}: every buffer destroyed exactly once`); assert.equal(c.rd, 0, 'no readback left marked in flight');
    }
    { const { R, g } = start(); let r; while (!(r = g.next()).done); assert.ok(R.bufs.every((b) => b.destroyed == 1), 'completed: freed'); assert.equal(R.subs, sl.length); }
    { const { R, g } = start(); assert.ok(g.return().done); assert.equal(R.bufs.length, 0, 'not started: nothing allocated'); }
    assert.ok(Math.max(...slabStub().bufs.map((b) => b.size), 0) <= SLAB * 4);
  });
  // F2b: the hall's rubble shading, moss terms and puddles are v1's (hall flag only); the maze text, selects taken back to their first argument, is the 1941771 text
  await t('hall fidelity F2b: decor shading (mr .3, no lift, no normal noise), moss tint / joint / floor-edge / pool-wall terms and puddle constants switch on the hall flag; the maze text is the old one', () => {
    const W = norm(SOLID_WGSL), strip = (s) => { // balanced-parenthesis select(a,b,hl) -> a (a sum or difference stays parenthesised)
      for (let i; (i = s.indexOf('select(')) >= 0;) {
        let d = 0, j = i + 7, a = [], from = j;
        for (; ; j++) { const c = s[j]; if (c == '(') d++; else if (c == ')') { if (!d) break; d--; } else if (c == ',' && !d) { a.push(s.slice(from, j)); from = j + 1; } }
        a.push(s.slice(from, j));
        if (a[2] == 'hl') s = s.slice(0, i) + (/[+-]/.test(a[0].replace(/\([^()]*\)/g, '')) ? `(${a[0]})` : a[0]) + s.slice(j + 1);
        else s = s.slice(0, i) + 'sELECT(' + s.slice(i + 7); // a select on something else: leave it
      }
      return s.replace(/sELECT\(/g, 'select(');
    };
    const hall = ['let gc=glc(GL)*select(GLOWK,3.3,hl)*oc.x;', 'mix(select(vec3(.07,.11,.045),vec3(.09,.14,.035),hl),select(vec3(.11,.115,.05),vec3(.17,.14,.045),hl),mh)', 'select(.1+.5*h1,.5,hl)*j*(1.-.5*fl)', '*select(1.,0.,hl)+fl*select(.12*ss(.54,.68,nz.x)*(.3+.7*h2),.25*ss(.48,.62,nz.x),hl);',
      'select(select(.81+.14*(hr(RP[rb()+2u].z,4.,9.)-.5),.69,hl)', 'ss(select(1.,5.,hl),select(4.5,13.,hl),length(p.xz-RP[rb()].xz))', '+.05*ss(6.,7.5,abs(p.z-(hbx.y+hbx.w)*.5))*select(0.,1.,hl),-1.,k8)',
      'n=normalize(n+((tx(p,6.).rgb-.5)*.6+(tx(p,25.).rgb-.5)*.3)*select(1.,0.,hl));', 'mix(select(vec3(.03,.075,.038),vec3(.016,.05,.026),hl),select(vec3(.1,.12,.04),vec3(.07,.09,.026),hl),fract(tn*3.1+hh*.5)*(.4+.5*h))', `let fk=select(u.mc.rgb,${v3(V1.MC)},hl);let fa=select(u.amb.rgb,${v3(V1.AMB)},hl);`, 'let key=fk*sh*(', 'let amb=mix(fa,vec3(.17),.55)*', 'return vec4(key+amb+fk*sp+al*(glc(og)*select(GLOWK,3.3,hl)+sg.h.w*fa*(', 'select(ss(.5,1.8,length(a.xyz-u.cam.xyz)),1.,hl)', 'let em=select(select(select(.05,.08,hl),select(.07+.06*h,.14+.14*h,hl),mt>.5),select(.15,.34,hl),mt>1.5)*', '*ao*al*select(2.6,1.8,hl)*mix(AMBK,1.,lw(p.y));', 'al*(glc(og)*select(GLOWK,3.3,hl)+sg.h.w', 'return vec3(select(max(1.-1.2*a,.06),1.-.85*a,hl),max(o.x,o.y),o.y);}', '*mix(vec3(1.),(.86+.28*hr(RP[rb()+2u].z,4.,5.))*mix(vec3(1.,.97,.92),vec3(.93,.98,1.06),hr(RP[rb()+2u].z,5.,5.)),select(1.,0.,hl));', 'shade(p+vec3(0.,select(.2,0.,hl),0.),','damp(p)*select(.5,1.,hl),mix(select(.5,.3,hl),1.,ss(0.,select(.3,.9,hl),p.y-i.m.y)),select(.9,.3,hl))+vec4(u.amb.rgb*.12*.42*(.6+.4*n.y)*select(1.,0.,hl),0.)'];
    for (const x of hall) assert.ok(W.includes(x), x);
    const maze = strip(W);
    assert.equal(V1.OCC, 0.85, 'v1 contact occlusion 1 - .85 a');
    for (const x of ['let gc=glc(GL)*GLOWK*oc.x;', 'return vec3(max(1.-1.2*a,.06),max(o.x,o.y),o.y);}', '*mix(vec3(1.),(.86+.28*hr(RP[rb()+2u].z,4.,5.))*mix(vec3(1.,.97,.92),vec3(.93,.98,1.06),hr(RP[rb()+2u].z,5.,5.)),1.);','var al=mix(vec3(.03,.075,.038),vec3(.1,.12,.04),fract(tn*3.1+hh*.5)*(.4+.5*h));', 'let em=select(select(.05,(.07+.06*h),mt>.5),.15,mt>1.5)*','*ao*al*2.6*mix(AMBK,1.,lw(p.y));', 'al*(glc(og)*GLOWK+sg.h.w','mix(vec3(.07,.11,.045),vec3(.11,.115,.05),mh)', '(.1+.5*h1)*j*(1.-.5*fl)+.3*h*(1.-ss(1.5,6.,length(p.xz-RP[rb()].xz)))*1.+fl*.12*ss(.54,.68,nz.x)*(.3+.7*h2);', 'let h1=hr(RP[rb()+2u].z,3.,9.);let h2=hr(RP[rb()+2u].z,5.,9.);',
      '(.81+.14*(hr(RP[rb()+2u].z,4.,9.)-.5))-.5*u0-.2*d-.1*j+.3*(1.-ss(1.,4.5,length(p.xz-RP[rb()].xz)))+.3*ss(.1,.45,mo)+.05*ss(6.,7.5,abs(p.z-(hbx.y+hbx.w)*.5))*0.,-1.,k8)', 'n=normalize(n+((tx(p,6.).rgb-.5)*.6+(tx(p,25.).rgb-.5)*.3)*1.);', 'return shade(p+vec3(0.,.2,0.),n,d,max(length(a),length(b)),vec4(v.x*.45,hr(i.m.x,v.y,3.),0.,0.),1.,false,damp(p)*.5,mix(.5,1.,ss(0.,.3,p.y-i.m.y)),.9)+vec4(u.amb.rgb*.12*.42*(.6+.4*n.y)*1.,0.);'])
      assert.ok(maze.includes(x), 'maze expression changed: ' + x);
    // the plants (v1 shaders.js:368-386): no arena desaturation in the hall (v1 applies it only to sg.o.x > 60, never in the hall: the statement is gone), v1's key colour and ambient by the flag (fk, fa), no near-eye shrink in the hall; the maze arm, the old text
    assert.ok(!W.includes('al=mix(al,V3(dot(al,vec3(.3,.5,.2))),.4)*.8') && !/if select\(false,true,hl\)/.test(W), 'foliage: no desaturation statement');
    const fm = maze.replace('let fk=u.mc.rgb;let fa=u.amb.rgb;', '').replace(/\bfk\b/g, 'u.mc.rgb').replace(/\bfa\b/g, 'u.amb.rgb');
    for (const x of ['let key=u.mc.rgb*sh*(al*max(df,0.)+al*vec3(.9,1.4,.5)*1.3*tr);\nlet amb=mix(u.amb.rgb,vec3(.17),.55)*(1.9+.6*o.x)*mix(.7,1.,n.y*.5+.5)*(.4+.6*max(o.x,o.y))*ao*al*2.6*mix(AMBK,1.,lw(p.y));\nlet sp=pow(max(dot(n,normalize(L-e)),0.),24.)*.12*sh;\nreturn vec4(key+amb+u.mc.rgb*sp+al*(glc(og)*GLOWK+sg.h.w*u.amb.rgb*(.4+.6*o.x)),dl);}', 'g.xyz*vec3(s.x,s.y,s.x)*ss(.5,1.8,length(a.xyz-u.cam.xyz)))+wv;'])
      assert.ok(fm.includes(x), 'maze foliage expression changed: ' + x);
    assert.equal(W.split('let hl=(u32(RP[rb()+2u].w)&16u)>0u;').length, 7, 'mossM, wetM, the decor fragment, the foliage vertex and fragment and the solid fragment read the flag the way shade does (occ takes hbw)'); // the six functions
    for (const x of ['let pL=p-select(vec3(0.),RP[rb()].xyz-vec3(-6.3,0.,-3.6),hl);', 'q=vec2(pL.z,pL.y);', 'q=pL.xz;', 'q=pL.xy;', 'vor(pL/.7)', 'let pq=p-hD;', 'let pt=select(pq,TQ.xyz,TQ.w>.5);let sA=tx(pt,.09);let pw=pt+(sA.rgb-.5)*.9;', 'ss(.15,.35,pq.y)', 'ss(0.,2.5,pq.y)', 'mossM(p-vec3(0.,hD.y,0.)', 'wetM(p-vec3(0.,hD.y,0.)', 'vor((p-select(vec3(0.),RP[rb()].xyz-vec3(-6.3,0.,-3.6),hl))*2.2)']) assert.ok(W.includes(x), 'hall local frame: ' + x); // P2: the procedural stone position is world - D for the hall flag, p for rooms (the maze text under the strip above only gains `p - vec3(0.)`)
    assert.ok(DENS_WGSL.includes('let pn=p-u.n.xyz;let n=fb(pn);') && DENS_WGSL.includes('vn(pn*.6+vec3(7.))') && DENS_WGSL.includes('struct U{d:vec4<u32>,o:V4,n:V4}'), 'density noise sampled at p - u.n (the hall job: D, rooms: 0)');
  });
  // F3b: v1's fungus glow light, fireflies and motes in the hall (v1 97kb-giant/src: shaders.js:176 GLOWK 3.3, 339 gc = glc(GL) * GLOWK * oc.x, 394-409 vq; light.js:55 GLOW_R 5; flora.js:192-198 anchors)
  await t('hall fidelity F3b: the glow term is keyed on the hall flag with v1\'s constants (GLOWK 3.3, splat radius 5 baked for the hall only); the fireflies and motes use v1\'s rules after every room instance', async () => {
    const W = norm(SOLID_WGSL), mn = src('main.js'), { bakeGlow, GLOW_R } = await import('../src/light.js');
    assert.equal(V1.GLOWK, 3.3); assert.equal(V1.GLOW_R, 5); assert.equal(GLOW_R, 4, 'the rooms keep their radius'); assert.ok(W.includes('const GLOWK=1.6;'), 'the rooms keep their GLOWK');
    assert.equal(W.split(`select(GLOWK,${V1.GLOWK},hl)`).length, 3, 'two glow terms (stone, plants), keyed on hl, with v1\'s 3.3'); assert.equal(W.split('GLOWK').length, 5, 'four mentions (constant, glc comment, the hall-keyed stone term, the plant term): nothing else took the hall constant');
    assert.ok(mn.includes('OS, [c], pd ? pd.glow : undefined, pd ? 1 : lowK(c[1]))') && mn.includes('step: 1, grow: growHall, glow: V1.GLOW_R,'), 'the hall bake takes v1\'s radius, rooms the default');
    const air = () => -1, c = [[0, 1, 0, 0, 1, 0, 0, 1]];
    const cnt = (GR) => bakeGlow(new Uint8Array(4 * 40 * 3 * 3), air, [-10, 0, -1.5], [20, 1.5, 1.5], 0.5, c, GR).reduce((n, v, i) => n + (i % 4 == 2 && v > 0), 0);
    assert.ok(cnt(V1.GLOW_R) > cnt(), 'radius 5 lights more cells than the default 4'); assert.equal(cnt(GLOW_R), cnt(), 'the default is the room radius');
    // sprites: v1's fireflies (anchor table after the hall block, 260), motes (centre, spread, moon ray length, window), fade and size
    for (const x of ['hj<u32(RP[B+5u].w)', 'RP[1u+(u32(H.y)+3u)*9u+hj%64u].xyz', 'vec3(16.+(h1(j,6u)-.5)*14.,17.,.5+(h1(j,7u)-.5)*8.)-u.moon.xyz*h1(j,8u)*28.+D', 'let D=vec3(O.x-16.,RP[B+2u].x,O.z-.5);', 'step(.2,q.y)*step(q.y,17.)*step(abs(q.x),23.)', 'select(3.,2.,ha)', 'ss(select(1.8,.25,ha),select(5.,1.6,ha),ds)', 'pw*select(2.6,1.4,ha)'])
      assert.ok(W.includes(x), x);
    assert.equal(src('quality.js').match(/NFF = (\d+)/)[1], '260', 'v1 NFF'); assert.ok(W.includes('cl=vec3(1.,.62,.2)') && W.includes('b=7.*ss(.3,.9,'), 'v1 firefly colour and blink');
  });
  // F5b: the hall's sprites (v1 shaders.js:404 fade near rock, :413 shape): the hall's instances (j >= every room's) carry a flat flag to the fragment stage, which selects v1's shape; the motes fade with an analytic clearance of the hall's real section
  await t('hall fidelity F5b: hall sprites use v1\'s fragment shape (flag on exactly the hall instance range) and v1\'s ss(1,2.8) fade with the hall\'s own section constants', () => {
    const W = SOLID_WGSL, rn = src('render.js');
    assert.ok(W.includes('@location(1) @interpolate(flat) k:V3,@location(2) @interpolate(flat) h:f32}') && W.includes('let ha=j>=T;') && W.includes('let T=u32(H.y*(H.z+H.w));'), 'ha = every instance after the rooms\' CAP * (fireflies + motes)');
    assert.ok(W.includes('c,cl*b,select(0.,1.,ha));') && W.includes('return vec4(i.k*select(pow(m,8.)*4.+m*m*1.1,pow(m,2.5),i.h>.5),0.);}'), 'the flag is ha; the maze keeps its shape, the hall takes pow(m,2.5)');
    assert.equal(W.split('pow(m,2.5)').length, 2); assert.ok(rn.includes('pass.draw(6, CAP * (FPR + MPR) + (hp & 1) * (NFF + q.nmt))'), 'the room instances are CAP * (FPR + MPR), the hall\'s NFF + nmt follow');
    assert.ok(W.includes('step(abs(q.x),23.)*ss(1.,2.8,rc),ha)') && W.includes('let rc=min(min(max(min(11.5+sqrt(max(28.6225-q.z*q.z,0.))-q.y,5.35-abs(q.z)),(1.-length((q-vec3(16.,17.,.5))/vec3(7.4,6.,5.2)))*5.2),23.5-abs(q.x)),q.y);'), 'clearance (vault, walls, ends, breach AND the floor, v1 -dd(w)) fade on the hall motes only (inside the ha branch)');
    // the section constants against the hall's own records (nave box, barrel vault, the large breach ellipsoid)
    const { prims, count } = hallPrims({ top: 3.25, apse: 0.9, seed: 1 }), rec = (i) => Array.from(prims.slice(i * STRIDE, i * STRIDE + STRIDE)), near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
    assert.ok(near(rec(0).slice(4, 7), [0, 5.75, 0]) && near(rec(0).slice(8, 11), [23.5, 5.75, 5.35]), 'nave box: half length 23.5, half width 5.35, height 11.5');
    assert.ok(near(rec(1).slice(4, 7), [0, 11.5, 0]) && near(rec(1).slice(8, 11), [5.35, 0, 23.5]) && Math.abs(28.6225 - 5.35 * 5.35) < 1e-9, 'barrel vault: centre y 11.5, radius 5.35');
    let br = null; for (let i = 0; i < count; i++) { const r = rec(i); if (r[0] == ELL && near(r.slice(8, 11), [7.4, 6, 5.2])) br = r; }
    assert.ok(br && Math.abs(br[4] - 16) <= 0.4 + 1e-9 && br[5] == 17 && Math.abs(br[6] - 0.5) <= 0.4 + 1e-9, 'the breach ellipsoid centre (16 +- .4, 17, .5 +- .4), radii 7.4 6 5.2');
  });
  // F5a: the hall's stone terms are v1's (97kb-giant/src/shaders.js: 265 bond, 269 rubble mr .5, 279 sB .9, 288 groove -.04, 294 crack .3, 307-309 stain, 321 tint, 324 groove albedo, 302 wet): keyed on the hall flag, the maze keeps its retuned values
  await t('hall fidelity F5a: rubble roughness, bond scale, sB scale, groove depth, crack step, stain mask and tint, groove albedo and the wet gate carry v1\'s values on the hall flag; the maze text is unchanged', () => {
    const W = SOLID_WGSL, strip = (s) => {
      for (let i; (i = s.indexOf('select(')) >= 0;) {
        let d = 0, j = i + 7, a = [], from = j;
        for (; ; j++) { const c = s[j]; if (c == '(') d++; else if (c == ')') { if (!d) break; d--; } else if (c == ',' && !d) { a.push(s.slice(from, j)); from = j + 1; } }
        a.push(s.slice(from, j));
        if (a[2] == 'hl') s = s.slice(0, i) + `(${a[0]})` + s.slice(j + 1);
        else s = s.slice(0, i) + 'sELECT(' + s.slice(i + 7);
      }
      return s.replace(/sELECT\(/g, 'select(');
    };
    const hall = ['select(1.,select(.8,.5,hl),t==3u)', 'select(vec2(1.05+.9*hr(RP[rb()+2u].z,1.,5.),.9+.9*hr(RP[rb()+2u].z,2.,5.)),vec2(1.),hl)', 'tx(pw,select(.7+.5*hr(RP[rb()+2u].z,8.,5.),.9,hl))', '-select(.07,.04,hl)*(1.-ss(0.,.07,e2))', 'step(select(.25+.5*hr(RP[rb()+2u].z,7.,5.),.3,hl),hr(bd.y,4.,8.))',
      'ss(select(.46+.16*hr(RP[rb()+2u].z,3.,5.),.55,hl),.78,sE.g)', '(.15+.8*dm+select(0.,.6*ss(8.8,11.2,pq.y)*(1.-ss(11.2,11.5,pq.y)),hl))', 'select(vec3(.46,.48,.52),vec3(.55,.57,.6),hl),st)', 'select(.6+1.3*hr(RP[rb()+2u].z,6.,5.),1.,hl),gd*amp)', 'select(select(0.,1.,mr>.35&&abs(mr-.9)>.01),1.,hl)'];
    for (const x of hall) assert.equal(W.split(x).length, 2, x);
    const maze = strip(W);
    for (const x of ['select(1.,(.8),t==3u)', 'L*(vec2(1.05+.9*hr(RP[rb()+2u].z,1.,5.),.9+.9*hr(RP[rb()+2u].z,2.,5.))),sk)', 'tx(pw,(.7+.5*hr(RP[rb()+2u].z,8.,5.)))', '-(.07)*(1.-ss(0.,.07,e2))', 'step((.25+.5*hr(RP[rb()+2u].z,7.,5.)),hr(bd.y,4.,8.))',
      'ss((.46+.16*hr(RP[rb()+2u].z,3.,5.)),.78,sE.g)', '(.15+.8*dm+(0.))', 'mix(vec3(1.),(vec3(.46,.48,.52)),st)', 'mix(1.,(.1+.15*sg.h.w)*(.6+1.3*hr(RP[rb()+2u].z,6.,5.)),gd*amp)', '*(select(0.,1.,mr>.35&&abs(mr-.9)>.01));'])
      assert.ok(maze.includes(x), 'maze expression changed: ' + x);
    assert.ok(W.includes('let fg=u32(RP[rb()+2u].w);let hl=(fg&16u)>0u;let sB=') && W.split('let hl=(fg&16u)>0u;').length === 2, 'shade reads the flag once, before its first use');
  });
  // HB: the hall's LIGHTING (key colour, ambient, bounce, desaturation, specular, pool ambient, contact occlusion, fungi glow, palette factor) blends by one weight hb = hbw(p); the DETAIL terms (noise frame, bond, seeds, stain, groove, crack, rubble, wet gate, material ids, moss colours, the END tint) stay on the flag
  await t('hall lighting weight hb: 0 unless the hall flag; the passage ramp hx+.3 .. hx+3.7 times 0 on the outer north / south skins; every lighting term is mix(maze, v1, hb) with v1\'s arm unchanged and reads as the old hall arm at hb = 1', () => {
    const W = SOLID_WGSL, fn = 'fn hbw(p:V3)->f32{let hx=RP[rb()+6u].x;return select(0.,ss(hx+.3,hx+3.7,p.x)*max(1.-step(13.4,abs(p.z-RP[rb()].z-3.6)),step(hx+88.,p.x)),(u32(RP[rb()+2u].w)&16u)>0u);}'; // A4: the skin cut ends at hall-local x 61 (the arena)
    assert.ok(W.includes(fn), '(i) 0. unless the hall flag, (ii) the ramp and the |z| envelope'); assert.equal(W.split('fn hbw(').length, 2);
    assert.ok(W.includes('let hx=RP[rb()+6u].x;let hb=hbw(p);') && W.includes('mix(1.,0.,hb));') && W.includes('return vec3(mix(max(1.-1.2*a,.06),1.-.85*a,hbw(p)),max(o.x,o.y),o.y);}'), 'shade takes hb, the palette factor and occ the same weight');
    for (const x of ['let kc=mix(u.mc.rgb,' + v3(V1.MC) + ',hb);', 'mix(mix(u.amb.rgb,' + v3(V1.AMB) + '*aw,hb),vec3(.19),.55*sg.h.w)', 'mix(1.4+.9*oc.y,' + wf(V1.AMB_K[0]) + '+' + wf(V1.AMB_K[1]) + '*oc.y,hb)', 'mix(vec3(1.,.96,.88),' + v3(V1.BOUNCE_COL) + ',hb)', 'mix(u.fog.w,' + wf(V1.BOUNCE) + ',hb)', 'mix(.6,' + wf(V1.BOUNCE_FALL) + ',hb)', 'mix(mix(.022,' + wf(V1.SPEC[0]) + ',hb),mix(.12,' + wf(V1.SPEC[1]) + ',hb),ws)', 'mix(.55,0.,hb)', 'mix(.55+.45*oc.x,' + wf(V1.AMB2[0]) + '+' + wf(V1.AMB2[1]) + '*oc.x,hb)','let ha=mix(u.amb.rgb,' + v3(V1.AMB) + ',hb);', 'mix(GLOWK,' + wf(V1.GLOWK) + ',hb)'])
      assert.ok(W.includes(x), '(iii) ' + x);
    assert.ok(!/select\([^;]*,hl\)\*oc\.x;|let kc=select/.test(W), 'no lighting term left on the flag in the stone path');
    // (iv) at hb = 1 every scalar pair reads as v1's old hall arm, at 0 as the maze arm; the weight twin
    const mx = (a, b, t) => a * (1 - t) + b * t, ss = (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
    for (const [a, b] of [[.022, .05], [.12, .14], [.55, 0], [.6, .004], [1, 0]]) { assert.equal(mx(a, b, 1), b); assert.equal(mx(a, b, 0), a); }
    const hbw = (hall, hx, x, z, D) => hall ? ss(hx + .3, hx + 3.7, x) * (1 - (Math.abs(z - D) >= 13.4 ? 1 : 0)) : 0;
    assert.equal(hbw(false, 100, 120, 0, 0), 0); assert.equal(hbw(true, 100, 100.3, 0, 0), 0); assert.equal(hbw(true, 100, 103.7, 0, 0), 1); assert.equal(hbw(true, 100, 130, 5, 0), 1, 'the nave: v1 unchanged');
    assert.equal(hbw(true, 100, 130, 13.5, 0), 0, 'north skin: lit like the maze'); assert.equal(hbw(true, 100, 130, -13.5, 0), 0, 'south skin'); assert.equal(hbw(true, 100, 100.25, 0, 0), 0, 'the west skin at hx + .25');
    for (const x of [100.5, 101, 102, 103]) assert.equal(mx(1, 0, hbw(true, 100, x, 0, 0)), 1 - ss(100.3, 103.7, x), 'the palette factor is the old 1 - ramp inside the passage');
  });
  // E1: no direct moonlight in the END's door tunnel while the hall stands behind it: the END east door's plug quad is drawn into the MAZE shadow map (and only there) while the hall is drawable; no shader patch
  await t('door tunnel: the END east door plug quad closes the tunnel in the maze shadow pass iff the hall is drawable; the colour pass never draws it; no tnl in the shaders', () => {
    assert.ok(!/\btnl\b/.test(SOLID_WGSL + POST_WGSL), 'the shader patch is gone');
    const r = src('render.js');
    assert.ok(r.includes('const go = +!!(ng && hp & 1); if (go != gs) gs = go, dirty = 1;'), 'the maze map re-renders when the occluder appears / goes (hall drawable and a quad given)');
    assert.ok(r.includes('if (!h && go) sp.setPipeline(pgs), sp.setBindGroup(0, bgg), sp.draw(6, 1);'), 'the maze shadow pass (not the hall pass) draws it, only while go');
    assert.equal(r.split('pgs').length - 1, 3, 'pgs: its pipeline, and the one shadow-pass use'); assert.equal(r.split('bgg').length - 1, 2, 'bgg: its bind group, and the one shadow-pass use (the colour pass never binds it)'); assert.ok(r.includes('[0, ub2], [6, gbuf]'), 'on the maze shadow uniform');
    assert.ok(src('main.js').includes('...partPlugs(maze, rooms)], gateQuad(maze, f, rooms.keys(), rooms));'), 'main hands it to draw.plugs (the shell plugs and the part plugs)');
    const m = gen(7), E = m.end, N = m.rooms.length, info = (id) => roomInfo(m, id), on = gate.hall;
    try {
      gate.hall = 0; assert.deepEqual(gateQuad(m, info, [E], new Set([E, N])), [], 'gate off: nothing');
      gate.hall = 1;
      assert.deepEqual(gateQuad(m, info, [E], new Set([E])), [], 'hall not built: the colour plug stands, no occluder'); assert.deepEqual(gateQuad(m, info, [], new Set([N])), [], 'END not drawable: none');
      const q = gateQuad(m, info, [E], new Set([E, N])), p = plugsOf(m, info, [E], new Set([E])).quads;
      assert.equal(q.length, 8); assert.deepEqual(q, p.slice(-8), 'the occluder is exactly the plug quad of that door (the last one plugsOf pushes)');
      const seam = hallRec(m).gate; assert.ok(q[3] >= 2.4, 'wider than the 4 m opening (jambs)'); assert.ok(Math.abs(q[0] - info(N).doors[0].p[0]) < 0.25 && q[0] > info(N).doors[0].p[0], '0.2 m past the seam, inside the tunnel carve'); assert.ok(seam);
    } finally { gate.hall = on; }
  });
  // E3: the hall's wet-floor sky mirror (the `wa` blend: Fresnel sky + ambient reflection, its roof-plane visibility, its ambient) fades in along the entrance passage with hb
  await t('wet mirror: wa carries select(1.,hb,hl): the maze arm multiplies by 1 (the old text with that factor stripped), the hall arm is the old wa at hb = 1 and 0 at the seam; hb is defined before it', () => {
    const S = SOLID_WGSL, old = 'let wa=ss(.12,.9,wt.x);', now = 'let wa=ss(.12,.9,wt.x)*select(1.,hb,hl);';
    assert.ok(S.includes(now), 'the factor'); assert.equal(S.split(now).length, 2); assert.ok(!S.includes(old));
    assert.equal(S.replace(now, old).includes(old + ' //') || S.replace(now.replace(/ \/\/.*/, ''), old).includes(old), true, 'stripping the factor gives the old text');
    assert.ok(S.indexOf('let hb=hbw(p);') > 0 && S.indexOf('let hb=hbw(p);') < S.indexOf(now), 'hb is in scope');
    assert.ok(S.includes('let ha=mix(u.amb.rgb,vec3(.11,.19,.29),hb);let rs=(sky(rf,u.F.w)+ha*.5)*vis+') && S.includes('col=mix(col,(rs+glc(GL)*.8)*fr+col*(1.-fr)*.6,wa);}'), 'the reflection terms themselves are unchanged');
    const wa = (w, hb, hl) => w * (hl ? hb : 1); assert.equal(wa(.7, 0.3, false), .7, 'maze'); assert.equal(wa(.7, 1, true), .7, 'nave: the old value'); assert.equal(wa(.7, 0, true), 0, 'the seam: none');
  });
  // E2: the hall term of plg() reaches the aisle niches (|z| 12.7 against the cell box's 11.6)
  await t('plg hall term: z extent widened by 1.2 m each side in the hall term only; JS twin: 0 at z1 + 1.1, 1 at z1 + 1.4, unchanged beyond 2 m and with the hall block off; the room term is the old text', () => {
    assert.ok(POST_WGSL.includes('let c=RP[B+6u];return k*(1.-step(.5,RP[B+2u].w)*step(c.x-m,w.x)*step(w.x,c.z+m)*step(c.y-m-1.2,w.z)*step(w.z,c.w+m+1.2))*(1.-step(u.af.x-m,w.x)*step(w.x,u.af.z+m)*step(u.af.y-m,w.z)*step(w.z,u.af.w+m));}'), 'hall term text (+ the arena term)'); assert.ok(POST_WGSL.includes('let c=RP[1u+r*9u+6u];k=k*(1.-step(c.x-m,w.x)*step(w.x,c.z+m)*step(c.y-m,w.z)*step(w.z,c.w+m));}'), 'the room term is unchanged');
    const st = (a, b) => (b >= a ? 1 : 0), hall = (w, c, on, mm = 0.1) => 1 - (on ? 1 : 0) * st(c[0] - mm, w[0]) * st(w[0], c[2] + mm) * st(c[1] - mm - 1.2, w[2]) * st(w[2], c[3] + mm + 1.2), c = [100, 10, 140, 30];
    assert.equal(hall([120, 1, 30 + 1.1], c, 1), 0); assert.equal(hall([120, 1, 30 + 1.4], c, 1), 1); assert.equal(hall([120, 1, 10 - 1.1], c, 1), 0); assert.equal(hall([120, 1, 10 - 1.4], c, 1), 1);
    assert.equal(hall([120, 1, 20], c, 1), 0); assert.equal(hall([120, 1, 33], c, 1), 1, 'more than 2 m beyond: as before'); assert.equal(hall([120, 1, 30 + 1.1], c, 0), 1, 'hall block off');
  });
  // E3: the hall's MESH starts one sample column before its core (its passage overlaps the END tunnel's last cell: no crack at the joint; the shared strip spans up to two cells, about 0.5 m of vertex span, not one 0.25 m column); coreOf, the sector core, collision, growth and the shadow maps keep CORE_X0
  await t('hall mesh overlap: main.js hands the mesher the hall core minus one column; coreOf / hall.js keep CORE_X0 (END core hi = hall core lo)', () => {
    const mn = src('main.js'); assert.ok(mn.includes('surfaceNetsG(D, dims, origin, vox, 8, pd ? [[core[0][0] - pd.x0, core[0][1], core[0][2]], core[1]] : core)') && mn.includes('{ slab: 6, x0: 1,'), 'hall: one column earlier, rooms: their core');
    assert.ok(mn.includes('const core = coreOf(sc, o);') && src('hall.js').includes('core: [[CORE_X0, 0, 0], S1_DIMS]') && src('hall.js').includes('CORE_X0 = 13'), 'the ownership core is unchanged');
  });
  // LOWER LEVEL LIGHT: no moon below the ground grid's rock (BOT), the fog height datum of a lower room = its own floor's.
  const ssj = (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); }, num = (S, re) => { const m = S.match(re); assert.ok(m, 'shader text has ' + re); return +m[1]; };
  await t('lower level light: the moon (shadow-map visibility in msb, shaft in-scatter in the march) is multiplied by lw(y), 0 below BOT, 1 from the lowest ground floor up; the shader number is rooms.js BOT', () => {
    for (const S of [SOLID_WGSL, POST_WGSL]) {
      assert.ok(Math.abs(num(S, /const LB=(-?[\d.]+);/) - BOT) < 1e-9, 'the shader LB is rooms.js BOT');
      assert.ok(S.includes('fn lw(y:f32)->f32{return ss(LB,LB+.5,y);}'), 'lw: 0 at and below LB, 1 from LB + .5 (= -.63) up');
    }
    assert.ok(SOLID_WGSL.includes('*step(0.,c.z)*step(c.z,1.)*lw(q.y);}'), 'msb (every scene moon term: surfaces, pool, glints) is cut by the receiver height');
    assert.ok(POST_WGSL.includes('*step(abs(c.x),1.)*step(abs(c.y),1.)*lw(w.y);'), 'the shaft march: the in-scatter at a sample is cut by its height (both the maze and the hall branch use l)');
    const lw = (y) => ssj(BOT, BOT + 0.5, y);
    assert.equal(lw(BOT), 0); assert.equal(lw(BOT - 5), 0); assert.equal(lw(-8), 0);
    const lowest = Math.min(...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((s) => { const m = gen(s); return m.rooms.filter((o) => !o.lv && o.arch != 'stair').map((o) => roomInfo(m, o.id).fy - (o.arch == 'cistern' ? 0.25 : 0)); }));
    assert.ok(lowest >= -0.25 - 1e-9 && lowest > BOT + 0.5, 'the lowest ground-level floor (sunk cistern) ' + lowest + ' is above the ramp top');
    for (const y of [lowest, -0.25, 0, 0.25, 1.8, 3.5, 4.75]) assert.equal(lw(y), 1, 'ground level unchanged at y ' + y);
  });
  await t('lower level light: the fog height term fgy(y) = y above BOT (identical), and a lower room\'s floor and eye read like a ground room\'s', () => {
    { const lo = [1, 3, 7].flatMap((s) => { const m = gen0(s, 10, 10, 1); return m.rooms.filter((r) => r.lv).map((r) => roomInfo(m, r.id)); }); assert.ok(lo.length > 0 && lo.every((i) => i.ch <= LH + LOW_CEIL + 1e-9) && lo.some((i) => Math.abs(i.ch - (LH + LOW_CEIL)) < 1e-9), 'LH + LOW_CEIL is the lower rooms\' highest ceiling (rooms.js ch)'); }
    for (const S of [SOLID_WGSL, POST_WGSL]) assert.ok(S.includes(`fn fgy(y:f32)->f32{return y+${-LH}.*(1.-ss(${LH + LOW_CEIL},LB,y));}`) && S.includes('exp(-FB*fgy(y0))'), 'ftau reads the height through fgy');
    const fh = (y) => y + -LH * (1 - ssj(LH + LOW_CEIL, BOT, y));
    for (let y = BOT; y <= 12; y += 0.37) assert.equal(fh(y), y, 'old term for y ' + y);
    for (const f of [0, 0.25]) { assert.ok(Math.abs(fh(LH + f) - f) < 0.03, 'floor'); assert.ok(Math.abs(fh(LH + f + 1.6) - (f + 1.6)) < 1e-9, 'eye'); assert.ok(Math.abs(fh(LH + 3.5) - 3.5) < 1e-9, 'ceiling'); }
    let prev = fh(BOT); for (let y = BOT; y >= LH; y -= 0.01) { assert.ok(Math.abs(fh(y) - prev) < 0.1, 'continuous at y ' + y); prev = fh(y); }
  });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('halllight.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 110)); } catch (x) { f++; console.log('FAIL', n.slice(0, 110), x.message.slice(0, 500)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
