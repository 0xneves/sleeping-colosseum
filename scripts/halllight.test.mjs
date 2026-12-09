// The great hall's light, shadow and fog (engine slice S3): the hall block against v1's constants, the hall-only shadow window (and the proof that the maze's window is untouched), the shadow-pass skip, the shaft roof plane, the interior rule of the shaft haze,
// the slot loops, and the leak of a hall build job dropped between its z slabs. Pure: no GPU, the shaders and the renderer are checked as source text, the leak on the REAL fieldG over a stub device.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gen as gen0, CELL, LH, HALL } from '../src/gen.js';
import { roomSector, roomInfo, hallD, hallRec } from '../src/rooms.js';
import { hallPrims } from '../src/hall.js';
import { ELL, CARVE, STRIDE } from '../src/layout.js';
import { MOON, lightMatrix, hallBlock, hallTop, POOL, BREACH, OPEN_Y, NAVE_H, HALL_ROOF, HALL_HALF } from '../src/light.js';
import { gate, CAP, mk, update, roomAt, shadowBox, hallWin } from '../src/stream.js';
import { fieldG, zSlabs, SLAB } from '../src/field.js';
import { SOLID_WGSL, POST_WGSL } from '../src/shaders.js';

const gen = (s) => gen0(s, 10, 10, 1); // the shipped configuration (src/main.js)
const src = (f) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
const SHADOW_Y = [-1.5, 6.5];
// The maze window exactly as src/stream.js had it at 5a34883 (the tip before this slice), the hall already filtered out: the reference the new function must equal for every maze position.
const shadowBox0 = (m, ids) => {
  let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
  ids = ids.filter((id) => id < m.rooms.length);
  for (const id of ids) { const r = m.rooms[id]; x0 = Math.min(x0, r.x); z0 = Math.min(z0, r.z); x1 = Math.max(x1, r.x + r.w); z1 = Math.max(z1, r.z + r.d); }
  return [[(x0 - 1) * CELL, SHADOW_Y[0], (z0 - 1) * CELL], [(x1 + 1) * CELL, SHADOW_Y[1] + (ids.some((id) => m.rooms[id].lv || m.rooms[id].arch == 'stair') ? LH : 0), (z1 + 1) * CELL]];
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
    assert.equal(hallTop(0.25), 14.5, 'the header carries the roof plane minus the .25 the shaft pass adds back'); assert.equal(hallTop(0), 14.25); assert.equal(D[1], roomInfo(m, m.end).fy);
  });
  await t('hall window: stream.shadowBox for any maze position is byte for byte the 5a34883 function, gate on or off, hall id in the set or not (20 seeds x every room)', () => {
    let n = 0;
    for (const on of [0, 1]) for (let s = 0; s < 20; s++) {
      gate.hall = on; const m = gen(s * 7 + 1), N = m.rooms.length;
      for (const o of m.rooms) {
        const [x, z] = mid(m, o.id), r = update(mk(), m, x, z), ids = r.live;
        const un = on && o.id == m.end && ids.includes(N); // the END with the hall live: the union window (next test)
        assert.equal(hallWin(m, ids, r.cur), !!un); if (!un) assert.deepEqual(shadowBox(m, ids, r.cur), shadowBox0(m, ids), `seed ${s} room ${o.id} gate ${on}`); assert.deepEqual(shadowBox(m, ids), shadowBox0(m, ids), 'no cur');
        if (o.id != m.end) assert.deepEqual(shadowBox(m, [...ids, N], r.cur), shadowBox0(m, ids), 'the hall in the drawable set but the walker in the maze (not the END): the maze window'); assert.deepEqual(shadowBox(m, ids, -1), shadowBox0(m, ids));
        n++;
      }
    }
    gate.hall = 0; assert.ok(n >= 400);
  });
  await t('union window: used only with the gate on, the walker in the END court or the hall and the hall drawable; it is the box hull of the maze window and the hall sector box (rounded out to .1 m), y span the nave + breach; identical for cur = END and cur = hall; the maze window for every other cur', () => {
    const m = gen(1), N = m.rooms.length, ids = [...m.path.slice(0, 4), m.end, N], sc = roomSector(m, N), X = m.W * CELL;
    gate.hall = 0; assert.ok(!hallWin(m, ids, N), 'gate off: never'); assert.deepEqual(shadowBox(m, ids, N), shadowBox0(m, ids)); assert.deepEqual(shadowBox(m, ids, m.end), shadowBox0(m, ids));
    gate.hall = 1;
    assert.equal(roomAt(m, X + 1, m.fin.z), N, 'the walker 1 m past the seam is in the hall'); assert.equal(roomAt(m, X - 1, m.fin.z), m.end, '1 m before it, in the END court');
    assert.ok(hallWin(m, ids, N)); assert.ok(hallWin(m, ids, m.end), 'the END court is the union window too'); assert.ok(!hallWin(m, ids.slice(0, -1), N), 'hall not drawable yet: the maze window'); assert.ok(!hallWin(m, ids.slice(0, -1), m.end));
    assert.deepEqual(shadowBox(m, ids.slice(0, -1), m.end), shadowBox0(m, ids.slice(0, -1)), 'END court, hall not drawable: the maze window');
    const b = shadowBox(m, ids, N), mw = shadowBox0(m, ids), h = [sc.origin.map((c) => Math.floor(c * 10) / 10), sc.origin.map((c, a) => Math.ceil((c + sc.dims[a] * sc.vox) * 10) / 10)];
    assert.deepEqual(shadowBox(m, ids, m.end), b, 'ONE window on both sides of the seam: nothing can switch at the door');
    assert.deepEqual(b, [mw[0].map((c, a) => Math.min(c, h[0][a])), mw[1].map((c, a) => Math.max(c, h[1][a]))], 'the box hull of the maze window and the hall box');
    for (const o of m.rooms) if (o.id != m.end) assert.deepEqual(shadowBox(m, ids, o.id), mw, `cur ${o.id}: the maze window`);
    assert.ok(b[0].every((c, a) => c <= h[0][a] && c <= mw[0][a]) && b[1].every((c, a) => c >= h[1][a] && c >= mw[1][a]));
    assert.ok(b[1][1] - b[0][1] >= 24 - 1e-9 && b[1][1] - b[0][1] <= 24.3, 'y span 24 m: the nave (11.5), the roof slab to 19.5 and the sky above it');
    const D = hallD(m), mt = lightMatrix(MOON, b);
    for (const p of [[D[0] + 16, D[1] + 17, D[2] + 0.5], [D[0] + POOL[0], D[1], D[2] + POOL[2]], [D[0] - 23, D[1] + 1.7, D[2]], [D[0] + 23, D[1] + 1, D[2] + 5], [D[0], D[1] + 11.5, D[2]], [D[0] + 16, D[1] + HALL_ROOF, D[2] + 0.5]]) {
      const c = apply(mt, p); assert.ok(Math.abs(c[0]) <= 1 && Math.abs(c[1]) <= 1 && c[2] >= 0 && c[2] <= 1, `inside the hall window: ${p} -> ${c}`);
    }
    assert.equal(D[0], X - HALL.x0, 'D is the seam offset'); gate.hall = 0;
  });
  await t('union window: walking the seam in the real update(): the window is the same box on both sides (no switch), and it flips only when the walker leaves the END westward into a neighbour room', () => {
    gate.hall = 1;
    for (const s of [1, 5, 9]) {
      const m = gen(s), N = m.rooms.length, X = m.W * CELL, z = m.fin.z, st = mk(), rows = [], ids = [...m.path.slice(0, 4), m.end, N];
      for (let x = X - 6; x <= X + 6; x += 1) { const r = update(st, m, x, z, new Set(), undefined, 0, 1.95); rows.push([x, r.cur, hallWin(m, ids, r.cur), JSON.stringify(shadowBox(m, ids, r.cur))]); }
      assert.ok(rows.every(([x, c]) => c == (x >= X ? N : m.end)));
      assert.ok(rows.every((r) => r[2] && r[3] == rows[0][3]), `seed ${s}: the same union window at every step across the door`);
      const w = update(mk(), m, mid(m, m.end)[0] - 2 * CELL, mid(m, m.end)[1], new Set(), undefined, 0, 1.95); // somewhere west of the END
      if (w.cur != m.end && w.cur != N) assert.deepEqual(shadowBox(m, ids, w.cur), shadowBox0(m, ids), 'a neighbour room: the maze window again');
    }
    gate.hall = 0;
  });
  await t('hall shadow pass: render.js draws the hall mesh into the shadow map only under the hall window; the header roof plane and the window travel together (draw.win)', () => {
    const r = src('render.js');
    assert.match(r, /for \(const r of R\.values\(\)\) if \(!r\.hall \|\| hw\) sp\.setPipeline\(ps\)/, 'the shadow loop skips the hall unless hw');
    assert.match(r, /R\.set\(id, \{ slot: s, hall: i\.hall,/, 'the entry knows it is the hall');
    assert.match(r, /draw\.win = \(box, un = 0\) => \{ const k = box\.join\(\) \+ \+!!un; if \(k != wk\) wk = k, \(lm = lightMatrix\(MOON, box\)\), \(hw = \+!!un\), \(rpd\[4 \+ CAP \* RPS \+ 28\] = hw\), device\.queue\.writeBuffer\(rpb, 0, rpd\), \(dirty = 1\);/, 'hw (the hall mesh in the shadow pass) and the shader flag travel with the window; the header is never rewritten');
    assert.ok(!/rpd\[0\] =/.test(r), 'the header roof plane is the maze\'s always'); assert.match(r, /f && s == CAP && \(rpd\[4 \+ CAP \* RPS \+ 28\] = hw\)/, 'a hall parked after the window keeps the flag');
    assert.match(r, /park\(s, i\.hall \? hallBlock\(i\) : roomBlock\(i, main\)\)/); assert.match(r, /new Float32Array\(4 \+ \(CAP \+ 1\) \* RPS\)/, 'one slot past the CAP room slots');
    assert.match(r, /pass\.draw\(6, CAP \* \(FPR \+ MPR\) \+ hp \* MPR\)/); assert.match(r, /rpd\.set\(\[TOP, CAP, FPR, MPR\]\)/, 'the maze header is unchanged');
  });
  await t('hall slot loops: every WGSL loop over room slots stops at CAP (the maze is drawn as before); the one hall term in plg() reads slot CAP behind a live flag; the hall motes are numbered after every other mote', () => {
    const w = SOLID_WGSL + POST_WGSL, cap = (w.match(/r<u32\(RP\[0\]\.y\)/g) || []).length;
    assert.equal(cap, 4, 'endk, plg, and the two shaft-pass loops'); assert.ok(!/r<=u32\(RP\[0\]\.y\)/.test(w));
    assert.match(POST_WGSL, /let B=1u\+u32\(RP\[0\]\.y\)\*9u;let c=RP\[B\+6u\];return k\*\(1\.-step\(\.5,RP\[B\+2u\]\.w\)\*step\(c\.x-m,w\.x\)\*step\(w\.x,c\.z\+m\)\*step\(c\.y-m,w\.z\)\*step\(w\.z,c\.w\+m\)\);\}/, 'plg: the hall slot (flags > 0) is an interior');
    // the vertex stage's slot arithmetic in JS: motes j >= nf are slot (j - nf) / MPR; the hall's extra MPR instances come last
    const FPR = 21, MPR = 300, nf = CAP * FPR, slot = (j) => (j - nf) / MPR | 0, last = CAP * (FPR + MPR) - 1;
    assert.equal(slot(last), CAP - 1); assert.equal(slot(last + 1), CAP); assert.equal(slot(last + MPR), CAP); assert.equal(slot(nf), 0);
    assert.match(SOLID_WGSL, /let sl=m\/select\(u32\(H\.w\),u32\(H\.z\),fz\)/); assert.match(SOLID_WGSL, /let nf=u32\(H\.y\*H\.z\)/);
  });
  await t('hall light: the moon lookup is 0 outside its window (msb), the END court tint fades into the entrance passage (flag 16), the fog tail is the maze\'s', () => {
    assert.match(SOLID_WGSL, /return s\/6\.\*step\(abs\(c\.x\),1\.\)\*step\(abs\(c\.y\),1\.\)\*step\(0\.,c\.z\)\*step\(c\.z,1\.\);\}/);
    assert.match(SOLID_WGSL, /al=al\*mix\(vec3\(1\.\),vec3\(\.6,\.7,\.88\),max\(select\(0\.,1\.,\(fg&2u\)>0u\),select\(0\.,1\.-ss\(hx\+\.3,hx\+3\.7,p\.x\),\(fg&16u\)>0u\)\)\)/);
    assert.ok(SOLID_WGSL.includes('let hx=RP[rb()+6u].x;'), 'the ramp starts at the hall cell box x0 = the seam plane');
    assert.ok(!/\bhq\b/.test(POST_WGSL + SOLID_WGSL), 'the frame-wide hq switch is gone');
    const rtf = 'fn rt(w:V3)->f32{let B=1u+u32(RP[0].y)*9u;let c=RP[B+6u];return select(RP[0].x,RP[B+2u].x+14.25,RP[B+2u].w>.5&&w.x>=c.x&&w.x<=c.z&&w.z>=c.y&&w.z<=c.w);}';
    assert.ok(POST_WGSL.includes(rtf) && SOLID_WGSL.includes(rtf), 'rt(w): the hall plane (floor + 14.25) inside the drawn hall\'s cell box, the maze header elsewhere');
    assert.ok(POST_WGSL.includes('*step(w.y,rt(w)));}}return k;}'), 'endk: the ceiling is the roof plane at the position (per-position rule)');
    assert.ok(POST_WGSL.includes('let rc=rt(u.cam.xyz);'), 'hook: the sky clamp uses the camera position\'s plane'); assert.ok(SOLID_WGSL.includes('let rr=rt(p);'), 'the pool reflection uses the surface\'s plane');
    assert.ok(POST_WGSL.includes('let ih=step(.5,RP[hB+2u].w)*step(hb.x,w.x)*step(w.x,hb.z)*step(hb.y,w.z)*step(w.z,hb.w);let g=max(hu,ih);let pl=select(pm,select(-1000.,rh,hu>.5),ih>.5);'), 'shaft pass: the roof plane per position (hall inside its footprint, maze elsewhere)');
    assert.ok(POST_WGSL.includes('*(1.-g*(1.-step(w.y,pl)));}') && POST_WGSL.includes('step(.5,RP[hB+7u].x)'), 'the per-position cut multiplies the march; hu reads the hall slot\'s window flag');
    assert.match(POST_WGSL, /let ke=max\(endk\(u\.cam\.xyz\),endk\(u\.cam\.xyz\+e\*t\*\.5\)\)/, 'endk (thin fog in a live END court) is untouched: the hall is no END court'); assert.match(POST_WGSL, /let pm=RP\[0\]\.x\+\.25\+\d+\.\*step\(RP\[0\]\.x\+\.25,O\.y\);let rh=RP\[hB\+2u\]\.x\+14\.25\+\.25;/, 'the maze plane of the camera\'s level is unchanged; the hall\'s is its own value, never the header\'s');
  });
  await t('main.js: the window follows the walker\'s room; the hall block gets the END hash; the DEV room-distance report no longer reads maze.rooms[hall id]; a parked job keeps its original start meta', () => {
    const s = src('main.js');
    assert.match(s, /const win = \(\) => \{ const ids = \[\.\.\.rooms\.keys\(\)\]; draw\.win\(shadowBox\(maze, ids, cur\), hallWin\(maze, ids, cur\)\); \};/);
    assert.match(s, /; win\(\); \}; \/\/ door plugs/, 'refresh ends in win()'); assert.match(s, /const pc = cur; cur = r\.cur; pc != cur && win\(\);/);
    assert.match(s, /hash: roomInfo\(maze, maze\.end\)\.hash/);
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
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('halllight.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 110)); } catch (x) { f++; console.log('FAIL', n.slice(0, 110), x.message.slice(0, 500)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
