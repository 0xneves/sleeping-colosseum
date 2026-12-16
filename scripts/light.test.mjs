import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MOON, EL, lightMatrix, occ, bakeOpen, bakeGlow } from '../src/light.js';
import { fix } from './fixture.mjs';
import { gen, LH } from '../src/gen.js';
import * as LIGHT from '../src/light.js';
import { roomSector, roomInfo, TOP, BOT } from '../src/rooms.js';
import { evalDensityCPU } from '../src/field.js';
import { SOLID_WGSL, POST_WGSL } from '../src/shaders.js';

const run = async (t) => {
  const { s } = fix(); // a room of seed 1 (the frustum test)
  const deg = (r) => r * 180 / Math.PI;
  await t('light: moon is a unit vector, low and raking (28-40 deg)', () => {
    assert.ok(Math.abs(Math.hypot(...MOON) - 1) < 1e-12);
    assert.ok(Math.abs(deg(Math.asin(MOON[1])) - deg(EL)) < 1e-9);
    assert.ok(deg(EL) >= 28 && deg(EL) <= 40, 'elevation ' + deg(EL));
  });
  await t('light: the shadow frustum of a box contains all 8 corners in x,y and depth, and depth grows away from the moon', () => {
    const b = [s.origin, s.origin.map((o, a) => o + s.dims[a] * s.vox)], m = lightMatrix(MOON, b);
    for (let i = 0; i < 8; i++) {
      const p = [b[i & 1][0], b[i >> 1 & 1][1], b[i >> 2][2]];
      const c = [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
      assert.ok(Math.abs(c[0]) <= 1 + 1e-6 && Math.abs(c[1]) <= 1 + 1e-6 && c[2] >= -1e-6 && c[2] <= 1 + 1e-6, 'corner ' + i + ' ' + c);
    }
    const mid = b[0].map((v, a) => (v + b[1][a]) / 2), near = mid.map((v, a) => v + MOON[a] * 3), d = (p) => m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14];
    assert.ok(d(near) < d(mid), 'depth grows away from the moon');
  });
  // Synthetic, open-air density (negative = air): a floor at y 0, a roof slab (y > 2) over x > 1, a wall at z > 1.4; the rooms' own grids end below the sky, so open air needs a field that does not.
  const open = (x, y, z) => Math.max(-y, Math.min(y - 2, x - 1), z - 1.4);
  await t('light: openness is high in open air and low under a roof', () => {
    const a = occ(open, [-5, 0.05, 0], [0, 1, 0]), b = occ(open, [3, 0.05, 0], [0, 1, 0]);
    assert.ok(a[1] > b[1] + 0.15, `sky ${a[1]} vs ${b[1]}`);
    assert.ok(a[0] <= 1 && b[0] >= 0);
  });
  await t('light: baked openness is higher in open air than under a roof, and 0 in rock', () => {
    const sz = [3, 1.5, 3], st = 1.5, b = bakeOpen(open, [-6, 0.25, -1.5], sz, st), c = bakeOpen(open, [2, 0.25, -1.5], sz, st);
    const mx = (a, ch) => Math.max(...a.filter((_, i) => i % 4 === ch));
    assert.equal(b.length, 2 * 2 * 1 * 4);
    assert.ok(mx(b, 0) > mx(c, 0) + 40, `zenith ${mx(b, 0)} vs ${mx(c, 0)}`);
    assert.equal(bakeOpen(() => 1, [0, 0, 0], [1, 1, 1], 1).join(), '0,0,0,0');
  });
  await t('light: baked glow is brighter at a source than 5 m away, only in its own channel, and stops at rock', () => {
    const o = [-1.25, 0.25, -1.25], sz = [10, 2, 3], c = bakeGlow(bakeOpen(open, o, sz, 0.5), open, o, sz, 0.5, [[-3.2 + 6.4, 0.05, 0.25, 0, 1, 0, 0, 0.5]]), at = (x) => c[4 * (Math.floor((x - o[0]) / 0.5) + 20 * (1 + 6 * 2)) + 2];
    assert.ok(at(3.25) > 40 && at(3.25) > at(8.2) + 30, `glow ${at(3.25)} vs ${at(8.2)}`);
    assert.ok(c.every((v, i) => i % 4 != 3 || v == 0), 'violet channel untouched');
  });
  await t('light: LOWER LEVEL glow: one factor LOW_GLOW (and LOW_AMB), defined once; a cluster below BOT is baked K times brighter, a ground-level one is byte-identical; main.js applies it per cluster, the hall never', () => {
    const rd = (f) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8'), L = LIGHT;
    assert.equal(typeof L.LOW_GLOW, 'number'); assert.equal(typeof L.LOW_AMB, 'number'); assert.equal(typeof L.lowK, 'function');
    assert.equal(rd('light.js').split('LOW_GLOW =').length, 2); assert.equal(rd('light.js').split('LOW_AMB =').length, 2);
    for (const f of ['main.js', 'shaders.js', 'stream.js', 'rooms.js', 'flora.js', 'render.js']) assert.ok(!/LOW_(GLOW|AMB) =/.test(rd(f)), f + ' does not redefine the constants');
    assert.ok(/bakeGlow\(op, dens, origin, dims\.map\(\(d\) => d \* vox\), OS, \[c\], pd \? pd\.glow : undefined, pd \? 1 : lowK\(c\[1\]\)\)/.test(rd('main.js')), 'main.js: the lowK of the cluster height, 1 for the hall');
    assert.equal(L.lowK(BOT + 0.01), 1); assert.equal(L.lowK(0), 1); assert.equal(L.lowK(-0.25), 1); assert.equal(L.lowK(BOT - 0.01), L.LOW_GLOW); assert.equal(L.lowK(-8), L.LOW_GLOW);
    const o = [-1.25, 0.25, -1.25], sz = [10, 2, 3], cl = [[3.2, 0.05, 0.25, 0, 1, 0, 0, 0.1]], bake = (k) => bakeGlow(bakeOpen(open, o, sz, 0.5), open, o, sz, 0.5, cl, undefined, k);
    const a = bake(undefined), b = bake(1), c = bake(L.LOW_GLOW);
    assert.equal(a.join(), b.join(), 'K absent = K 1 = the old bake, byte for byte');
    let n = 0; for (let i = 2; i < a.length; i += 4) if (a[i] > 0) { n++; assert.ok(Math.abs(c[i] - Math.min(255, a[i] * L.LOW_GLOW)) <= L.LOW_GLOW, 'cell ' + i); }
    assert.ok(n > 10, 'cells lit');
    assert.ok(SOLID_WGSL.includes(`const AMBK=${L.LOW_AMB};`) && SOLID_WGSL.includes('let kl=mix(AMBK,1.,lw(p.y));') && SOLID_WGSL.includes('al*(amb*kl+gc+'), 'the below-ground ambient factor (LOW_AMB 1.7: a plain factor, 1 at ground level)');
  });
  await t('light: sky ambient bake: under a roof opening the zenith openness is non-zero, in a far corner ~0 (samples above the rock top are air; the sector box reads rock beyond itself)', () => {
    const probe = (m, id) => { // the room's zenith openness under the opening (under / oldMax) and far from it (far over fd cells)
    const f = roomInfo(m, id), sc = roomSector(m, id), [nx, ny, nz] = sc.dims;
    const hi = sc.origin.map((v, a) => v + sc.dims[a] * sc.vox), dens = (x, y, z) => x < sc.origin[0] || y < sc.origin[1] || z < sc.origin[2] || x > hi[0] || y > hi[1] || z > hi[2] ? 1 : evalDensityCPU(sc.prims, sc.n, x, y, z);
    const size = [nx, ny, nz].map((d) => d * sc.vox), o = bakeOpen(dens, sc.origin, size, 0.5, TOP), old = bakeOpen(dens, sc.origin, size, 0.5), n = size.map((v) => Math.round(v / 0.5));
    const at = (O, x, y, z) => O[4 * (Math.floor((x - sc.origin[0]) / 0.5) + n[0] * (Math.floor((y - sc.origin[1]) / 0.5) + n[1] * Math.floor((z - sc.origin[2]) / 0.5)))];
    let under = 0, oldMax = 0, ux = 0, uz = 0; // the vertical opening of a ceiling collapse (the light wells are slanted: nothing is straight above their patches)
    for (let x = f.cell[0]; x < f.cell[2]; x += 0.5) for (let z = f.cell[1]; z < f.cell[3]; z += 0.5) for (let y = f.fy + 1; y <= f.ch - 0.25; y += 0.5) { const v = at(o, x, y, z); if (v > under) (under = v, ux = x, uz = z); oldMax = Math.max(oldMax, at(old, x, y, z)); }
    let far = 255, fd = 0;
    for (let x = f.cell[0]; x < f.cell[2]; x += 0.5) for (let z = f.cell[1]; z < f.cell[3]; z += 0.5) { const q = at(o, x, f.fy + 1, z), d = Math.hypot(x - ux, z - uz); if (d > 5 && at(old, x, f.fy + 1, z) == 0 && dens(x, f.fy + 1, z) < 0) { far = Math.min(far, q); fd++; } }
    return { under, oldMax, far, fd };
    };
    let r, found = ''; // the first collapse room (ce 3) of seeds 1.. that has floor air more than 5 m from its opening: the precondition of the far-corner check (a 1x1 room often has none)
    for (let s = 1; s < 9 && !found; s++) { const m = gen(s); for (const o of m.rooms) if (!o.end && roomInfo(m, o.id).ce == 3 && (r = probe(m, o.id)).fd > 0) { found = s + ':' + o.id; break; } }
    assert.ok(found, 'no collapse room with a far corner in seeds 1-8 (the far-corner check would be vacuous)');
    const { under, oldMax, far, fd } = r;
    assert.ok(under > 60, `zenith under the opening ${under} (unfixed ${oldMax})`);
    assert.ok(fd > 0 && far < 8, `zenith far from the opening ${far} (${fd} cells)`);
    assert.ok(under > oldMax, `fixed ${under} vs unfixed ${oldMax}`);
  });
  await t('light: L2 look: a door plug (hit point outside every live room cell) loses its shaft in-scatter, rubble keeps an ambient fill, shafts keep far reach, a noise floor and fade near the lens, the moon edge is wide', () => {
    assert.match(POST_WGSL, /shf\(px,a\)\*\(1\.-\.55\*plg\(u\.cam\.xyz\+e\*a,\.1\+a\*a\*1e-4\)\*step\(a,100\.\)\)/);
    assert.doesNotMatch(SOLID_WGSL, /fn fv[^\n]*-1\./);
    assert.match(POST_WGSL, /l\*\(\.3\+2\.4\*nz\*nz\)/);
    assert.match(SOLID_WGSL, /sqrt\(\(f32\(k\)\+\.5\)\/6\.\)\*\.0052/);
    // the PCF kernel rotation is white noise (stipple); the interleaved-gradient hash (52.98 / .0671) is a structured diagonal weave on the wide penumbra floor
    assert.match(SOLID_WGSL, /let rot=6\.28\*fract\(sin\(dot\(PX,vec2\(12\.9898,78\.233\)\)\)\*43758\.5\);/);
    assert.doesNotMatch(SOLID_WGSL, /52\.98\*fract\(dot\(PX/);
    assert.match(POST_WGSL, /exp\(-w\.y\*\.09-\.012\*t\)\*\(\.35\+\.65\*ss\(\.5,4\.,t\)\)/);
    assert.match(SOLID_WGSL, /fn fi\([^]*?\+vec4\(u\.amb\.rgb\*\.12\*/);
  });
  await t('light: the second level is BELOW the roof plane: the shaft march, the sky-path clamp and the water-mirror visibility carry no level offset (the three LH ties are gone: the step on the camera / hit height above the plane was 0 for every camera and water surface below it)', () => {
    assert.ok(LH < 0);
    assert.ok(POST_WGSL.includes('let pm=RP[0].x+.25;') && POST_WGSL.includes('(pm-O.y)/e.y'), 'shaft march');
    assert.ok(POST_WGSL.includes('let rc=rt(u.cam.xyz);t=clamp((rc+1.-y0)/e.y'), 'sky-path clamp');
    assert.ok(SOLID_WGSL.includes('let rr=rt(p);let vis=ss(0.,.03,cl)*ss(rr-1.2,rr,p.y+rf.y*tq)'), 'water visibility');
    const src = readFileSync(new URL('../src/shaders.js', import.meta.url), 'utf8');
    assert.doesNotMatch(src, /\$\{LH\}|\d\.\*step\((RP\[0\]\.x|rc|rr)\+\.25,/, 'a level step / LH tie left in the source');
  });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('light.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 90)); } catch (x) { f++; console.log('FAIL', n.slice(0, 90), x.message.slice(0, 400)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
