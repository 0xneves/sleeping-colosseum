// THE SET-PIECE SHADOW WINDOWS (slice A5): ONE set-piece shadow map, two windows. W_HU = the hall + undercroft box while the walker is in the hall, the undercroft or the lower ramp; W_A = the arena box once he is past the ramp's middle. stream.js windowFor (pure, with hysteresis), pieceBox (the box of the window), the light-matrix frustum, the texel sizes, the outside-window rule. Pure: no GPU.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gen } from '../src/gen.js';
import { hallD, hallId, uId, aId } from '../src/rooms.js';
import { gate, partBox, pieceBox, windowFor, WB, hallBox } from '../src/stream.js';
import { lightMatrix, MOON } from '../src/light.js';
import { Q } from '../src/quality.js';
import { SOLID_WGSL, POST_WGSL } from '../src/shaders.js';

const seedOf = (i) => (Math.imul(i + 1, 2654435761) ^ (i * 40503)) >>> 0, src = (f) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
const on = (a = 1) => { gate.hall = 1; gate.u = 1; gate.a = a; }, off = () => { gate.a = 0; gate.u = 0; gate.hall = 0; };
const U = (a, b) => [a[0].map((v, k) => Math.min(v, b[0][k])), a[1].map((v, k) => Math.max(v, b[1][k]))];
// texel size (metres) of a window's map at size `sm`: the light-space extent of the box on each of the two map axes / sm; the matrix scales NDC 2 over the extent, so extent = 2 / |axis column|
export const texel = (box, sm) => { const m = lightMatrix(MOON, box); return [0, 1].map((i) => 2 / Math.hypot(m[i], m[4 + i], m[8 + i]) / sm); };
const ndc = (m, [x, y, z]) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];

const run = async (t) => {
  await t('windows: windowFor (hall-local x band 62 .. 66 inside the ramp tunnel): HU below, A above, the previous inside the band; a sweep out and back flips once each way, only outside the band; standing at the band edges never flips; jitter inside the band never flips (20 seeds)', () => {
    assert.deepEqual(WB, [62, 66]); assert.ok(WB[1] - WB[0] >= 4, 'a band of about 4 m');
    for (let i = 0; i < 20; i++) {
      const m = gen(seedOf(i)), D = hallD(m), at = (lx, prev) => windowFor(m, [D[0] + lx, D[1] + 5, D[2] - 6.3], prev);
      let w = 0; const flips = []; for (let lx = 20; lx <= 100; lx += 0.05) { const n = at(lx, w); n != w && flips.push([+lx.toFixed(2), n]); w = n; }
      assert.equal(flips.length, 1, 'one flip going east'); assert.equal(flips[0][1], 1); assert.ok(flips[0][0] > 66 && flips[0][0] < 66.1, 'at the band\'s east edge: ' + flips[0][0]); assert.equal(w, 1);
      const back = []; for (let lx = 100; lx >= 20; lx -= 0.05) { const n = at(lx, w); n != w && back.push([+lx.toFixed(2), n]); w = n; }
      assert.equal(back.length, 1, 'one flip coming back'); assert.equal(back[0][1], 0); assert.ok(back[0][0] < 62 && back[0][0] > 61.9, 'at the band\'s west edge: ' + back[0][0]); assert.equal(w, 0, 'round trip');
      for (const e of [62, 66, 64, 62.0001, 65.9999]) for (const p of [0, 1]) assert.equal(at(e, p), p, 'standing still at ' + e + ' keeps ' + p);
      for (let k = 0, x = 64; k < 400; k++, x = 64 + Math.sin(k * 1.7) * 1.9) { assert.equal(at(x, 0), 0); assert.equal(at(x, 1), 1); }
      { const naive = (x) => +(x > 64); let fl = 0, pv = naive(64 + Math.sin(0) * 1.9); for (let k = 1; k < 400; k++) { const n = naive(64 + Math.sin(k * 1.7) * 1.9); fl += n != pv; pv = n; } assert.ok(fl > 100, 'NEGATIVE CONTROL: a single threshold at 64 flips ' + fl + ' times under the same jitter'); }
      assert.equal(at(60, 1), 0); assert.equal(at(70, 0), 1); assert.equal(at(63, undefined), 0, 'no previous, inside the band: the nearer half'); assert.equal(at(65, undefined), 1); assert.equal(at(50, undefined), 0); assert.equal(at(90, undefined), 1);
      assert.equal(windowFor(m, [D[0] + 80, 0, 999], 0), 1, 'x alone decides (any z / y)'); assert.equal(windowFor(m, [D[0] + 30, 99, -999], 1), 0);
    }
  });
  await t('windows: pieceBox: window 0 = the union of the drawn hall + undercroft boxes (what win() did before: gate.a off identical), window 1 = the arena box; the arena not drawn falls back to hall + U; nothing drawn: 0', () => {
    for (let i = 0; i < 20; i++) {
      const m = gen(seedOf(i)), N = m.rooms.length;
      on(1); try {
        const hu = U(partBox(m, N), partBox(m, N + 1)), A = partBox(m, N + 2);
        assert.deepEqual(pieceBox(m, [N, N + 1, N + 2], 0), hu); assert.deepEqual(pieceBox(m, [N, N + 1, N + 2], 1), A); assert.deepEqual(pieceBox(m, [N, N + 1], 1), hu, 'arena not drawn yet: the hall + U window'); assert.deepEqual(pieceBox(m, [N], 0), partBox(m, N)); assert.deepEqual(pieceBox(m, [N], 1), partBox(m, N));
        assert.equal(pieceBox(m, [0, 1], 1), 0, 'no part drawn: no window'); assert.deepEqual(pieceBox(m, [3, N, N + 1, N + 2], 0), hu, 'maze ids are ignored');
      } finally { off(); }
      on(0); try { assert.deepEqual(pieceBox(m, [N, N + 1], 0), U(partBox(m, N), partBox(m, N + 1))); assert.deepEqual(pieceBox(m, [N], 0), hallBox(m)); } finally { off(); }
      gate.hall = 1; try { assert.deepEqual(pieceBox(m, [N], 1), hallBox(m), 'hall only (gate.u off): the hall box, as before'); } finally { off(); }
    }
  });
  await t('windows: the light-matrix frustum contains each window\'s box (8 corners: x, y in [-1, 1], depth in [0, 1]) for 20 seeds, the two windows differ, W_A is the arena box', () => {
    for (let i = 0; i < 20; i++) {
      const m = gen(seedOf(i)), N = m.rooms.length; on(1);
      try { for (const sel of [0, 1]) { const b = pieceBox(m, [N, N + 1, N + 2], sel), lm = lightMatrix(MOON, b); for (let c = 0; c < 8; c++) { const p = ndc(lm, [b[c & 1][0], b[c >> 1 & 1][1], b[c >> 2][2]]); assert.ok(Math.abs(p[0]) <= 1 + 1e-6 && Math.abs(p[1]) <= 1 + 1e-6 && p[2] >= -1e-6 && p[2] <= 1 + 1e-6, `seed ${i} window ${sel} corner ${c}: ${p}`); } }
        assert.notDeepEqual(pieceBox(m, [N, N + 1, N + 2], 0), pieceBox(m, [N, N + 1, N + 2], 1)); } finally { off(); }
    }
  });
  await t('windows: texel sizes derived from the light matrix (2048: Medium / High, 1024: Low): W_HU and W_A are bounded by their box sizes; the single window of the union of everything would be 2x coarser', () => {
    const m = gen(seedOf(0)), N = m.rooms.length; on(1);
    try {
      const HU = pieceBox(m, [N, N + 1, N + 2], 0), A = pieceBox(m, [N, N + 1, N + 2], 1), ALL = U(HU, A);
      for (const [name, b] of [['W_HU', HU], ['W_A', A], ['union', ALL]]) { const [a, c] = texel(b, 2048), [a1, c1] = texel(b, 1024); console.log(`     ${name}: box ${b[1].map((v, k) => (v - b[0][k]).toFixed(1)).join(' x ')} m; texel at 2048 ${(a * 100).toFixed(2)} x ${(c * 100).toFixed(2)} cm, at 1024 ${(a1 * 100).toFixed(2)} x ${(c1 * 100).toFixed(2)} cm`); }
      assert.equal(Q.Medium.sm, 2048); assert.equal(Q.Low.sm, 1024); assert.equal(Q.High.sm, 2048);
      const th = texel(HU, 2048), ta = texel(A, 2048), tu = texel(ALL, 2048);
      assert.ok(Math.max(...th) <= 0.046, 'W_HU at 2048: <= 4.6 cm on its long axis (' + th + ')'); assert.ok(Math.max(...ta) <= 0.055, 'W_A at 2048: <= 5.5 cm on its long axis (' + ta + ')'); assert.ok(Math.max(...tu) > 1.5 * Math.max(...th), 'one union window is much coarser than W_HU');
      assert.ok(Math.max(...texel(HU, 1024)) <= 0.092 && Math.max(...texel(A, 1024)) <= 0.11, 'at 1024 twice the 2048 sizes');
    } finally { off(); }
  });
  await t('windows: the outside-window rule: a set-piece fragment outside the CURRENT window is in full shadow (ambient only), never moonlit: msb is multiplied by the window clip, the shaft sample too; the maze map and its window are untouched', () => {
    assert.match(SOLID_WGSL, /return s\/6\.\*step\(abs\(c\.x\),1\.\)\*step\(abs\(c\.y\),1\.\)\*step\(0\.,c\.z\)\*step\(c\.z,1\.\)\*lw\(q\.y\);\}/, 'msb: x, y, depth clip');
    assert.ok(POST_WGSL.includes('*step(abs(c.x),1.)*step(abs(c.y),1.)*lw(w.y);'), 'the shaft sample: the same clip (no in-scatter outside the window)');
    // JS twin: a fragment's light factor = the tap (0..1) times the clip; outside the window = 0 whatever the clamped sampler returns
    const lit = (c, tap) => tap * (Math.abs(c[0]) <= 1 ? 1 : 0) * (Math.abs(c[1]) <= 1 ? 1 : 0) * (c[2] >= 0 ? 1 : 0) * (c[2] <= 1 ? 1 : 0);
    const m = gen(seedOf(2)), D = hallD(m), N = m.rooms.length; on(1);
    try {
      const HU = pieceBox(m, [N, N + 1, N + 2], 0), A = pieceBox(m, [N, N + 1, N + 2], 1), mHU = lightMatrix(MOON, HU), mA = lightMatrix(MOON, A);
      const tunnel = [D[0] + 45, D[1] + 4, D[2] - 6.3], arena = [D[0] + 100, D[1] + 6, D[2] + 20]; // a point of the undercroft (inside W_HU only) and one of the arena (inside W_A only: z + 20 is outside the hall band)
      assert.equal(lit(ndc(mA, tunnel), 1), 0, 'W_A: the undercroft is outside: shadow'); assert.equal(lit(ndc(mHU, arena), 1), 0, 'W_HU: the arena is outside: shadow'); assert.equal(lit(ndc(mHU, tunnel), 1), 1); assert.equal(lit(ndc(mA, arena), 1), 1);
    } finally { off(); }
    const mn = src('main.js'); assert.match(mn, /draw\.win\(shadowBox\(maze, ids\), hallWin\(maze, ids\) && pieceBox\(maze, ids, wsel\)\)/, 'the maze window argument is shadowBox as before; the set-piece window is pieceBox'); assert.match(mn, /const pc = cur, ws = windowFor\(maze, fx, wsel\);/); assert.match(mn, /pc != cur \|\| ws != wsel \? \(wsel = ws, win\(\)\) : 0/);
  });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('windows.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 90)); } catch (x) { f++; console.log('FAIL', n.slice(0, 90), x.stack.split('\n').slice(0, 4).join(' | ')); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
