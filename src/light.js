// Pure light set-up shared by the renderer and the tests: the fixed raking moon, the orthographic shadow view of a box and the per-room params block.
import { cross, norm, dot } from './util.js';
import { mceil, mfloor, mhypot, mmax, mmin, mround, mcos, msin, F32 } from './quality.js';
import { HALL } from './gen.js';
import { BOT } from './rooms.js';
export const LOW_CEIL = 3.75; // a lower room's ceiling above its own floor datum (rooms.js: LH + .25 floor + 3.5 ceiling = -4.25): the top of shaders.js fgy's fog ramp
export const LOW_GLOW = 4, LOW_AMB = 1.7; // the two retune knobs of the LOWER level (below BOT, the ground grid's floor: the lower rooms and the stair's deep part): fungi glow baked x LOW_GLOW (lowK), sky ambient x LOW_AMB (shaders.js AMBK)
export const lowK = (y) => y < BOT ? LOW_GLOW : 1; // the glow factor of a cluster at height y: ground level (y >= BOT) is 1, so its bake is the old one
export const EL = 38 * Math.PI / 180, AZ = 12 * Math.PI / 180; // moon elevation / azimuth (from +x toward +z)
export const MOON = [mcos(AZ) * mcos(EL), msin(EL), msin(AZ) * mcos(EL)]; // unit vector toward the moon
// Orthographic moon view of a box. m: column-major 4x4, world -> (x,y in [-1,1], z in [0,1] with 0 nearest the moon).
export function lightMatrix(L, b) {
  const a = norm([L[2], 0, -L[0]]), c = cross(L, a), ax = [a, c, L];
  const r = ax.map((v) => { let lo = 1e9, hi = -1e9; for (let i = 0; i < 8; i++) { const d = dot(v, [b[i & 1][0], b[i >> 1 & 1][1], b[i >> 2][2]]); lo = mmin(lo, d); hi = mmax(hi, d); } return [lo, hi]; });
  const m = new F32(16);
  ax.forEach((v, i) => {
    const [lo, hi] = r[i], s = (i < 2 ? 2 : -1) / (hi - lo), t = i < 2 ? -(hi + lo) / (hi - lo) : hi / (hi - lo);
    for (let k = 0; k < 3; k++) m[k * 4 + i] = v[k] * s;
    m[12 + i] = t;
  });
  m[15] = 1;
  return m;
}
// Guide sigil (rooms.js info.gd) as a vec4: pos xyz + code (0 none = unplaced; a wall 1 + the heading atan2(n.z, n.x) mod 2pi, in [1, 7.29); the floor 9).
export const guidePack = (g) => g?.n && (g.n[0] || g.n[1] || g.n[2]) ? [...g.pos, g.n[1] > 0.5 ? 9 : 1 + (Math.atan2(g.n[2], g.n[0]) + 6.283185307179586) % 6.283185307179586] : [0, 0, 0, 0];
// Room-params block of a rooms.js descriptor (36 floats = 9 vec4, uploaded to RP by render.js; the layout is documented in shaders.js SOLID_WGSL). main = the room is on the main path. Seeds are folded below 65521 (exact in f32).
// The well a room PUBLISHES to the renderer (the block below and the far-room shell's well buffer): the lit patch centre, its size [w, d] and the roof opening centre. A room with a real opening to the sky (its moon well carved: nl > 0, or the END's open court) publishes its own; any other room (a lower room, a stair whose top-landing well was skipped) publishes NOWELL: parked far outside the world with zero size, so no patch, shaft, glow or bounce reaches any pixel (the descriptor's lit / open stay as placement anchors for rubble and plants).
export const NOWELL = { p: [-1e5, -1e5, -1e5], size: [0, 0], open: [-1e5, -1e5, -1e5] };
export const wellOf = (i) => i.nl || i.sigil.ring ? { p: i.lit, size: [i.litBox[2] - i.litBox[0], i.litBox[3] - i.litBox[1]], open: i.open } : NOWELL;
export const roomBlock = (i, main) => {
  const gp = guidePack(i.gd), h = (v) => (v >>> 0) % 65521, e =!!i.sigil.ring, fl = i.flies, w = wellOf(i), fm = [0, 1, 2].map((a) => fl.reduce((t, f) => t + f[a], 0) / (fl.length || 1));
  return [...w.p, w.size[0] / 2, ...w.open, w.size[1] / 2, i.fy, i.ch, h(i.hash), 1 + 2 * e + 4 * !!main + 8 * (i.arch == 'cistern'), ...i.sigil.pos, h(i.sigil.seed), ...i.sigil.n, e ? 0.5 : i.sigil.size ?? 0.5, ...fm,
    fl.length ? 1.3 + mmax(0, ...fl.map((f) => mhypot(f[0] - fm[0], f[2] - fm[2]))) : 0, ...i.cell, h(i.growth.seed), i.growth.kind, i.growth.density, 0, ...gp];
};
// THE GREAT HALL's light descriptor (the v1 hall was the one sector of the giant tree, 97kb-giant/src; its numbers, all in the hall's local frame, y 0 = nave floor, placed at D = [Dx, END floor, Dz]):
// BREACH [16, .5] roof breach centre = light.js:6 (and layout.js:66, inlined in the hall's prim list); POOL [-6.3, 0, -3.6] the moon pool (the beam's landing patch) = light.js:9 (v1's u.fog anchor: render.js:51);
// the dust-mote beam = shaders.js:402: cross-section 14 m (x) by 8 m (z) at the breach centre x 16, z .5, y 17, carried down the moon ray (v2 `vq`: patch half x 7 at POOL, opening half z 4 at (16, 17, .5)); the shaft roof plane 14.5 = shaders.js:449;
// the nave ceiling YN 11.5 = layout.js:24. The moon DIRECTION is the one MOON above (v1 light.js:4-5, same EL / AZ). v1's key colour [1.27, 1.23, 1.18], ambient [.11, .19, .29] and bounce .4 (render.js:11-13) are NOT page-wide uniforms in v2 (MC [2.2, 2.13, 2.05],
// AMB [.08, .128, .18], .3, render.js: retuned for the maze); the hall takes them by its room flag (V1 below).
export const BREACH = [16, 0.5], POOL = [-6.3, 0, -3.6], RUBBLE = [-6, -1], AISLE = [-17.3, 7.2], OPEN_Y = 17, NAVE_H = 11.5, HALL_ROOF = 14.5, HALL_HALF = [7, 4];
// v1's HALL LIGHT (97kb-giant/src, read-only). shaders.js carries these as literals (the guard in stream.test bans v1's absolute 11.4), keyed on the hall only: per fragment on the room flag (bit 16: key, ambient, bounce), per camera on HALL_BLEND (fog, sky clamp, grade), per shaft sample on inh().
export const V1 = {
  MC: [1.27, 1.23, 1.18], // key colour: render.js:11 (v2 page-wide: 2.2, 2.13, 2.05)
  AMB: [0.11, 0.19, 0.29], // night-sky ambient: render.js:12 (v2: .08, .128, .18)
  AMB_K: [1.85, 0.5], // ambient openness multiplier (1.85 + .5 * oc.y): shaders.js:336 (v2: 1.4 + .9 * oc.y)
  AMB2: [0.4, 0.6], // second ambient term, ab * (.4 + .6 * oc.x): shaders.js:340 (v2: .55 + .45 * oc.x)
  BOUNCE: 0.4, // bounce strength: render.js:13 (u.fog.w) (v2: .3)
  BOUNCE_COL: [0.82, 0.9, 1], // bounce colour factor: shaders.js:337 (v2: 1, .96, .88)
  BOUNCE_FALL: 0.004, // bounce falloff 1 / (1 + .004 pl^2): shaders.js:337 (v2: .6)
  FOG: 0.03, // fog density: shaders.js:133 ftau (v2: .011)
  FOG_COL: [0.022, 0.05, 0.08], // fog colour: shaders.js:475 (v2: .014, .034, .056)
  SKY_TOP: 11.4, // sky-path fog clamp height above the nave floor: shaders.js:473 (= NAVE_H - .1; the shader reads the hall block's ceiling)
  SHAFT: [0.35, 1.3], // shaft density .35 + 1.3 * nz: shaders.js:455 (v2: .3 + 2.4 nz^2 and x(.35 + .65 ss(.5, 4, t)))
  SHAFT_DECAY: 0.03, // shaft distance decay exp(-.03 t): shaders.js:455 (v2: .012)
  SHAFT_K: 0.0185, // shaft in-scatter scale: shaders.js:458 (v2: .022)
  EXPOSURE: 1.95, // shaders.js:478 (v2: 1.9)
  GRADE: [0.84, 1.03, 1.1], // dark-side grade, mixed to 1 by ss(0, .5, luma): shaders.js:479 (v2: .88, 1.02, 1.07 mixed to 1.04, 1, .94)
  CONTRAST: 0.3, // shaders.js:482 (v2: .4)
  BLOOM: 0.05, // shaders.js:476 (v2: .06)
  SPEC: [0.05, 0.14], // specular scale dry / wet: shaders.js:338 (v2: .022, .12); v1 also has no desaturation of key + bounce (shaders.js:340, v2: mix(kb, luma, .55))
  SKY_BAND: [0.35, 0.8, 0.5], // sky milky-band axis (not normalised): shaders.js:418 (v2: the moon-relative vector (-moon.z * .7, .75, moon.x * .7), normalised)
  OCC: 0.85, // contact occlusion 1 - OCC * a: shaders.js:217 (v2 rooms: max(1 - 1.2 a, .06)); the hall's occ() takes it by its flag
  GLOWK: 3.3, // fungi light on stone, gc = glc(GL) * GLOWK * oc.x: shaders.js:176, 339 (v2 rooms: 1.6); the hall's shade takes it by its flag
  GLOW_R: 5, // the fungi light's splat radius, light.js:55 (v2 rooms: 4); the hall bakes it
  SM_R: 0.0013, // moon-shadow PCF kernel radius in uv of the 4096^2 map: shaders.js:205 (v2: .0052 uv of Q.sm^2)
  SM_BOX: [[-63.4, -2.2, -40.2], [156.9, 22.2, 40.9]], // the v1 map's box = BOUNDS, light.js:10 (union of the sector boxes rounded outward to .1 m); render.js:54's first maze window is the same box
};
// The hall map's PCF kernel in metres, along the two map axes (x: the horizontal axis a, y: c = L x a): v1's uv radius times v1's world span along each axis (a map spans 2 / |row| m). The hall's own map takes this radius whatever its texel count, so its penumbra is v1's width in metres.
export const HALL_PEN = (() => { const m = lightMatrix(MOON, V1.SM_BOX), p = (a, b, c) => mround(1000 * V1.SM_R * 2 / mhypot(m[a], m[b], m[c])) / 1000; return [p(0, 4, 8), p(1, 5, 9)]; })();
export const HALL_BLEND = 1.5; // m: the camera-in-hall factor hk = 1 - ss(0, HALL_BLEND, distance outside the hall footprint); exactly 0 beyond it
// Room-params block of the hall, i = rooms.js hallInfo (cell, fy) + hash (the END's: the hall continues the court's palette across the seam). Flags 1 live + 16 hall (the shader fades the END's stone tint into the entrance passage); no sigil (a far one: the glyph test never reaches it), flies or guide.
export const hallBlock = (i, nff = 0) => { // nff: the hall's firefly count (RP[B+5].w, the field a room's firefly spread uses: the sprite shader reads it for both)
  const D = [i.cell[0] - HALL.x0, i.fy, (i.cell[1] + i.cell[3]) / 2], b = new Array(36).fill(0);
  b.splice(0, 8, D[0] + POOL[0], D[1] + POOL[1], D[2] + POOL[2], HALL_HALF[0], D[0] + BREACH[0], D[1] + OPEN_Y, D[2] + BREACH[1], HALL_HALF[1]);
  b.splice(8, 4, i.fy, D[1] + NAVE_H, ((i.hash || 0) >>> 0) % 65521, 17);
  b.splice(12, 8, 0, -1e3, 0, 0, 0, 1, 0, 0.5);
  b.splice(20, 4, 0, 0, 0, nff);
  b.splice(24, 4, ...i.cell);
  return b;
};
// CPU twin of the shader's occ() (tests and tools only; tree-shaken from the page): [contact occlusion factor, sky openness], from a density sampler dens(x,y,z) (negative = air).
export function occ(dens, p, n) {
  const at = (v, t) => -dens(p[0] + v[0] * t, p[1] + v[1] * t, p[2] + v[2] * t), cl = (x) => mmin(1, mmax(0, x));
  let a = 0, h = 0.18;
  for (let i = 0; i < 4; i++, h *= 2.2) a += (1 - cl(at(n, h) / h)) * (0.4 - 0.1 * i);
  const z = norm([n[0] * 0.4, n[1] * 0.4 + 1, n[2] * 0.4]), q = [p[0] + n[0] * 0.15, p[1] + n[1] * 0.15, p[2] + n[2] * 0.15];
  let v = 1, w = 1, t = 0.6;
  for (let i = 0; i < 5; i++, t *= 2.1) {
    const f = (d) => -dens(q[0] + d[0] * t, q[1] + d[1] * t, q[2] + d[2] * t) / (t * 0.5);
    w = mmin(w, f(z)); v = mmin(v, f(MOON));
  }
  return [1 - 0.85 * a, cl(mmax(v, w))];
}
// Sky / moon openness baked once at load (replaces 10 per-pixel field taps): for each cell centre of a step-metre grid over `size`, x = soft cone toward the zenith, y = soft cone toward the moon
// (the same 5-tap cone march occ() used to do per pixel). dens(x,y,z) < 0 is air. Returns Uint8Array rgba8 (0..255), x fastest: r, g as above, b / a = fungi glow (bakeGlow); rock cells are 0. The renderer samples it one trilinear tap at p + n * .6.
export function bakeOpen(dens, origin, size, step, top = 1e9) { // top: the rock top plane; above it the world is air (the sector grid ends at its box and reads rock beyond it, which blocked every cone)
  const dn = (x, y, z) => y > top ? top - y : dens(x, y, z), n = size.map((s) => mround(s / step)), o = new Uint8Array(n[0] * n[1] * n[2] * 4), cl = (x) => mround(255 * mmin(1, mmax(0, x)));
  for (let k = 0, i = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let h = 0; h < n[0]; h++, i += 4) {
    const x = origin[0] + (h + 0.5) * step, y = origin[1] + (j + 0.5) * step, z = origin[2] + (k + 0.5) * step;
    if (dens(x, y, z) > 0) continue;
    let w = 1, v = 1, t = 0.6;
    for (let m = 0; m < 5; m++, t *= 2.1) {
      w = mmin(w, -dn(x, y + t, z) / (t * 0.5));
      v = mmin(v, -dn(x + MOON[0] * t, y + MOON[1] * t, z + MOON[2] * t) / (t * 0.5));
    }
    o[i] = cl(w); o[i + 1] = cl(v);
  }
  return o;
}
// Splat fungi light into channels b (teal) / a (violet) of the bakeOpen data: rows [x, y, z, nx, ny, nz, species 0|1, amount]; a cell within 5 m of a cluster
// gains amount / (1 + (d / .9)^2) * (1 - d / 5)^2 when the 6-tap segment to the source (just above the surface) is clear of rock.
export const GLOW_R = 4;
export function bakeGlow(O, dens, origin, size, step, cl, GR = GLOW_R, K = 1) { // GR: the splat radius (the hall bakes v1's 5 m, V1.GLOW_R; every room keeps GLOW_R); K: the amount factor (lowK of the cluster)
  const n = size.map((s) => mround(s / step)), R = mceil(GR / step);
  for (const [x, y, z, nx, ny, nz, sp, am] of cl) {
    const s = [x + nx * 0.2, y + ny * 0.2, z + nz * 0.2], c = [s[0], s[1], s[2]].map((v, i) => mfloor((v - origin[i]) / step));
    for (let k = mmax(0, c[2] - R); k <= mmin(n[2] - 1, c[2] + R); k++) for (let j = mmax(0, c[1] - R); j <= mmin(n[1] - 1, c[1] + R); j++) for (let h = mmax(0, c[0] - R); h <= mmin(n[0] - 1, c[0] + R); h++) {
      const q = [origin[0] + (h + 0.5) * step, origin[1] + (j + 0.5) * step, origin[2] + (k + 0.5) * step], d = mhypot(q[0] - s[0], q[1] - s[1], q[2] - s[2]);
      if (d >= GR || dens(q[0], q[1], q[2]) > 0) continue;
      let ok = 1;
      for (let m = 1; m < 6 && ok; m++) ok = dens(s[0] + (q[0] - s[0]) * m / 6, s[1] + (q[1] - s[1]) * m / 6, s[2] + (q[2] - s[2]) * m / 6) <= 0;
      if (!ok) continue;
      const i = 4 * (h + n[0] * (j + n[1] * k)) + 2 + sp;
      O[i] = mmin(255, O[i] + 255 * am * K * (1 - d / GR) ** 2 / (1 + (d / 0.9) ** 2));
    }
  }
  return O;
}
