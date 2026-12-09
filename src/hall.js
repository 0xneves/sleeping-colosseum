// The great hall (pure: no DOM/GPU, imports only util.js and layout.js, Node-importable). A port of the v1 hall's primitive list (97kb-giant/src/layout.js testHall) into the labyrinth tree, in the hall's LOCAL frame:
// x along the nave, y up from the nave floor (0), z across, the nave centre line at z 0. The world position of a local point q is q + D, D = rooms.js hallD(maze) = [Dx, END floor y, Dz]; the field of the hall at world p is evaluated at p - D.
// HALL.x0 = -27 (gen.js) is the seam plane in this frame: the END's east door is an ordinary socket there (END tunnel box to local -26.5), the hall owns everything east of it.
// Differences from v1: no entry corridor and no area lists; the two v1 vestibule prims are replaced by ONE entrance prim (`entrance`, below), whose section follows the END's socket; the apse depth is a parameter (APSE 0.9 = the finale's deepened apse, 0 = the closed v1 apse).
// Exports: hallPrims({ top, apse, seed }) -> { prims: Float32Array (12 f32 each), count } (255 = the cap: 254 + the outer skin, the last record), entrance(top, w), sectorPrims, hallSector(list), hallHash(list), HALL_SECTOR constants.
import { rng } from './util.js';
import { BOX, CYL, ARCH, ELL, STAIR, ZONE, ADD, CARVE, STRIDE } from './layout.js';
const RND = 0.4, FIL = 0.05, BREACH = [16, 0.5], RUBBLE = [-6, -1]; // edge rounds scaled to RND, the 0.14 joint fillet to FIL (as v1); the roof breach centre (x, z) and where the collapse landed (v1 light.js)
const R = (type, op, k, axis, c, aux, s, aux2 = 0) => [type, op, k === 0.14 ? FIL : k, axis, ...c, type === BOX ? aux * RND : aux, ...s, type === CYL || type === ARCH ? aux2 * RND : aux2];

// the sector of the hall grid: v1's S1 grid (232 x 96 x 112 samples of .25 m, origin off the .25 lattice by the maze's own offset ORG), meshed from sample column 13 on: x = -30.13 + 13 * .25 = -26.88 is the first sample plane at or past the seam (-27), the END's core ends on the same plane
export const VOX = 0.25, S1_DIMS = [232, 96, 112], S1_ORIGIN = [-30.13, -2.13, -14.13], CORE_X0 = 13;
// the west skin plane (hall-local x): strictly between sample columns 13 (-26.88) and 14 (-26.63); everything west of it is air above the skin base (top + SKIN_UP; below it the maze rock stays), so the first meshed cells see a rock/air step = a west-facing face
export const SKIN_X = -26.75, SKIN_Z = 13.5, SKIN_H = 64, SKIN_UP = 0.5; // the north / south skin planes z = -+SKIN_Z: between sample rows 2 / 3 (-13.63 / -13.38) and 110 / 111 (13.37 / 13.62) (both meshed pairs; the south one is the last); SKIN_H: half length of the kept box in x (its east end is 73 m past the grid's); SKIN_UP: the base of the skin above the door top (hall-local base = top + SKIN_UP = 3.75 above the maze floor level, 1 m under the rock top 4.75 that hides everything lower)

// ENTRANCE (the one block to change when the entrance changes): a carve box through the doorway wall from local x -28 (inside the END socket, which ends at -26.5) to the nave face -23.3. Same record kind and parameters as the END's tunnel record
// (rooms.js: BOX carve, blend 0.1, corner round 0.05), so both fields agree at the seam: width w (= fin.w, 4 m), floor at local 0 (= the END court floor), top = fin.h - Dy (3.25 or 3.0 at the END floor .25).
export const ENTRANCE_X = [-28, -23.3];
export const entrance = (top, w = 4) => [BOX, CARVE, 0.1, 0, (ENTRANCE_X[0] + ENTRANCE_X[1]) / 2, top / 2, 0, 0.05, (ENTRANCE_X[1] - ENTRANCE_X[0]) / 2, top / 2, w / 2, 0];

// top: the entrance's local top; apse: the apse recess depth (0.9 | 0); seed: the breach / crack jitter stream (v1 default 1)
export function hallPrims({ top, apse = 0, seed = 1, w = 4 }) {
  const r = rng(seed), j = (a) => (r() - 0.5) * 2 * a, L = [], P = (...a) => L.push(R(...a));
  const XS = [-21, -14, -7, 0, 7, 14, 21], BAY = [-17.5, -10.5, -3.5, 3.5, 10.5, 17.5], CZ = 6, SP = 7.5, NW = 5.35, AW = 11.6, X0 = 23.5, YN = 11.5, TOP = 19.5, AZ = 9.125;
  const S = [-1, 1], d = apse;
  P(BOX, CARVE, 0.1, 0, [0, YN / 2, 0], 0, [X0, YN / 2, NW]); // nave
  P(CYL, CARVE, 0.1, 0, [0, YN, 0], 1, [NW, 0, X0]); // nave barrel vault
  for (const s of S) {
    P(BOX, CARVE, 0.1, 0, [0, 3.75, s * AZ], 0, [X0, 3.75, 2.475]); // aisle
    P(CYL, CARVE, 0.1, 0, [0, SP, s * AZ], 1, [2.475, 0, X0]);
    P(BOX, CARVE, 0.05, 0, [0, SP / 2, s * CZ], 0, [21, SP / 2, 0.65]); // arcade opening through the wall strip
    for (const x of BAY) P(CYL, CARVE, 0.05, 2, [x, SP, s * CZ], 1, [2.15, 0, 0.65]); // arch tympana
    for (const x of BAY) {
      P(BOX, CARVE, 0.05, 0, [x, 2.4, s * 12.1], 0, [1, 1.8, 0.6]); // wall niches
      P(CYL, CARVE, 0.05, 2, [x, 4.2, s * 12.1], 1, [1, 0, 0.6]);
    }
  }
  L.push(entrance(top, w)); // ENTRANCE (replaces the two v1 vestibule prims; raw record, no R scaling: it must equal the END's tunnel record)
  P(BOX, CARVE, 0.05, 0, [25.2 + d, 4.25, 0], 0, [1.9 + d, 4.25, 4.6]); // apse recess (+x); apse = 0.9: 1.8 m deeper under a flat ceiling (y 8.5; the vault stays), its back wall x 28.9 is where the undercroft's first vault opens
  P(CYL, CARVE, 0.05, 0, [25.2, 8.5, 0], 1, [4.6, 0, 1.9]);
  P(BOX, CARVE, 0.05, 0, [-1, TOP + 6, 0], 0, [28, 6, 13.5]); // open sky above the roof slab
  // additions: columns (plinth, step, torus, 4 drums, echinus, abacus), arches, frames, pilasters
  for (const s of S) for (const x of XS) {
    const z = s * CZ;
    P(BOX, ADD, 0.14, 0, [x, 0.35, z], 0.22, [1.4, 0.35, 1.4]);
    P(BOX, ADD, 0.14, 0, [x, 0.85, z], 0.15, [1.2, 0.15, 1.2]);
    P(CYL, ADD, 0.14, 1, [x, 1.2, z], 0, [1.1, 0, 0.2], 0.2);
    for (let i = 0; i < 4; i++) P(CYL, ADD, 0.14, 1, [x, 1.4 + 1.275 * (i + 0.5), z], 0, [0.96 - 0.03 * i + 0.04 * (i & 1), 0, 0.6375], 0.15);
    P(CYL, ADD, 0.14, 1, [x, 6.75, z], 0, [1.25, 0, 0.25], 0.24);
    P(BOX, ADD, 0.14, 0, [x, 7.25, z], 0.2, [1.4, 0.25, 1.4]);
    P(BOX, ADD, 0.14, 0, [x, 3, s * 11.25], 0, [0.55, 3, 0.4]); // wall pilaster + cap
    P(BOX, ADD, 0.14, 0, [x, 6.2, s * 11.2], 0.16, [0.7, 0.2, 0.5]);
  }
  for (const s of S) {
    for (const x of BAY) P(ARCH, ADD, 0.14, 2, [x, SP, s * CZ], 1, [3.05, 2.15, 0.85], 0.25);
    P(BOX, ADD, 0.14, 0, [0, YN, s * (NW - 0.15)], 0.17, [X0 - 0.5, 0.18, 0.25]); // cornice
    P(BOX, ADD, 0.14, 0, [-23, 2.1, s * 2.6], 0, [0.5, 2.1, 0.5]); // doorway jambs
    P(BOX, ADD, 0.14, 0, [22.7, 4.25, s * 5.15], 0.2, [0.8, 4.25, 0.55]); // apse arch jambs
  }
  P(ARCH, ADD, 0.14, 0, [-23, 4.2, 0], 1, [3.1, 2.1, 0.5], 0.25); // doorway arch
  P(ARCH, ADD, 0.14, 0, [22.7, 8.5, 0], 1, [5.7, 4.6, 0.8], 0.3); // monumental apse arch
  P(STAIR, ADD, 0.14, 0, [17.6, 0, 0], 0.35, [2.4, 0, 5.35], 6); // dais steps + platform
  P(BOX, ADD, 0.14, 0, [23.55 + d, 1.05, 0], 0, [3.55 + d, 1.05, 5.35]);
  // ceiling breaches: irregular unions of vertical ellipsoids (weathering is boosted there by ZONEs)
  const bx = BREACH[0] + j(0.4), bz = BREACH[1] + j(0.4), rx = RUBBLE[0], rz = RUBBLE[1], B = (dx, y, dz, a, b, c) => P(ELL, CARVE, 1.2, 0, [bx + dx, y, bz + dz], 0, [a, b, c]);
  B(0, 17, 0, 7.4, 6, 5.2); // the large breach: a long gash through the roof slab (the moon beam enters here)
  B(-6.5, 16.5, 1.2, 4.8, 5.5, 5);
  B(4.5, 17.5, 1.2, 3.6, 5, 3.6);
  B(1, 18, -4.5, 3, 5, 2.6);
  B(-2, 16, 5, 2.6, 4, 2.4);
  P(ELL, CARVE, 0.1, 0, [16 + j(0.05), 11.5, 0.1], 0, [4.2, 2.1, 4.2]); // an air blob at the vault springing: it only removes the crumbs of rock the breach carve leaves floating there
  // collapse cracks cut along the moon ray (light travels toward -x,-z, 1.25 m west and .27 m north per metre of fall)
  for (const [x, y, z, a, b, c] of [[-4.3, 10.4, 10, 3.8, 2.9, 1.9], [-2, 12.2, 10.5, 3.6, 2.8, 1.9], [0.2, 14, 10.9, 3.4, 2.6, 1.8], [2.5, 15.8, 11.2, 3.4, 2.6, 1.8], [4.7, 17.6, 11.2, 3.4, 2.5, 1.8], [6.7, 19.2, 11.2, 3.4, 2.4, 1.8]]) P(ELL, CARVE, 1.2, 0, [x + j(0.3), y, z + j(0.3)], 0, [a, b, c]);
  r(), r(), r(), r(); // keeps the seeded stream of everything after identical to the old two-sphere crack
  // the nave crack: four unequal, offset ellipsoids along the same ray with a tight blend
  for (const q of [[-4.6, 18.8, -0.2, 1.8, 2, 1.5], [-5.5, 18.1, 0.2, 1.2, 1.2, 1.7], [-6.35, 17.4, -0.55, 2.1, 2.3, 1.4], [-7.4, 16.6, -1.5, 1.1, 1.2, 1.2]]) P(ELL, CARVE, 0.45, 0, q.slice(0, 3), 0, q.slice(3));
  // rubble where the roof landed (inside the moon pool) + a toppled column
  P(ELL, ADD, 0.8, 0, [rx, 0.2, rz], 0, [3.2, 1.7, 2.8]);
  P(ELL, ADD, 0.8, 0, [rx + 2.4, 0, rz - 1.4], 0, [2, 1.1, 1.7]);
  P(ELL, ADD, 0.8, 0, [rx - 2, 0, rz + 1.5], 0, [1.8, 1, 1.6]);
  P(ELL, ADD, 0.8, 0, [rx - 0.8, 1.5, rz - 1.1], 0, [1.2, 0.9, 1.1]);
  P(BOX, ADD, 0.1, 0, [rx + 1.1, 0.9, rz + 1.2], 0.2, [0.9, 0.6, 0.7]);
  P(BOX, ADD, 0.1, 0, [rx - 1.4, 1.3, rz + 0.4], 0.15, [0.7, 0.5, 0.8]);
  for (let i = 0; i < 3; i++) P(CYL, ADD, 0.14, 0, [10 + i * 1.5, 0.88, -3.2 + i * 0.25], 0, [0.95 - 0.02 * i, 0, 0.64], 0.1);
  P(ZONE, 0, 0, 0, [bx, 16.5, bz], 0, [13, 8.5, 9.5]);
  P(ZONE, 0, 0, 0, [-1, 12.5, 10.2], 0, [3.5, 5, 3]);
  P(ZONE, 0, 0, 0, [-5.5, 18, -0.4], 0, [4, 3, 4]); // ragged rims on the two cracks
  P(ZONE, 0, 0, 0, [3, 15, 11.3], 0, [6, 5, 3.5]);
  P(ZONE, 0, 0, 0, [rx, 0.8, rz], 0, [5.5, 2.5, 4.5]);
  P(BOX, CARVE, 0.05, 0, [SKIN_X + SKIN_H, top + SKIN_UP, 0], 0, [SKIN_H, 64, SKIN_Z], -1); // OUTER SKIN (the LAST record, index 254): a BOX carve with aux2 < 0 = air OUTSIDE the box, from its centre height (the door top + SKIN_UP, hall-local: 3.75 / 3.5 = 3.75 m above the maze floor level in both cases, 1 m below the rock top 4.75 that hides everything lower: rooms.js TOP) up. Below it the surface is exactly the one without the skin (the passage and its walls meet the END mesh as before). The box is x SKIN_X .. SKIN_X + 2 SKIN_H (far past the grid's east end, which stays as it is) x |z| <= SKIN_Z, so the west, north and south boundaries of the grid are real stone faces (seen from outside, the hall reads solid, not cut open from behind). Below the floor the rock stays (no trench under the doorway floor)
  return { prims: new Float32Array(L.flat()), count: L.length };
}

// The records of G = {prims, count} whose box (ZONE: its ellipsoid's), grown by 1 m, meets the box [l, u]: ORDER KEPT (carves keep working), 12 f32 each. 1 m covers the smooth-blend radius (k <= 0.1 m) and the surface-projection reach; a record that misses the box by more cannot change
// any sample of it. CYL / ARCH extrude along their axis; a STAIR is boxed conservatively. (the giant tree's layout.sectorPrims, verbatim)
export const sectorPrims = (G, { box: [l, u] }) => {
  const L = [];
  for (let i = 0; i < G.count; i++) {
    const r = G.prims.subarray(i * STRIDE, i * STRIDE + STRIDE), [t, , , a, , , , e, sx, sy, sz, f] = r, h = t == 1 || t == 2 ? [0, 1, 2].map((q) => q == a ? sz : sx) : t == 6 ? [a + sx, e * f * 1.3, (a + sx) / sy] : [sx, t == 4 ? e * f : sy, sz];
    if (h.every((v, q) => r[4 + q] - v - 1 <= u[q] && r[4 + q] + v + 1 >= l[q])) L.push(...r);
  }
  return { prims: new Float32Array(L), count: L.length / STRIDE };
};

// The hall as a sector (local frame): origin / dims / vox, box = origin .. origin + dims * vox, core = [[i0, j0, k0], [i1, j1, k1]] half-open sample edges it meshes (from CORE_X0, the seam plane), prims / n = the records of `list` that reach the box (n <= 255).
export const hallSector = (list) => {
  const box = [S1_ORIGIN, S1_ORIGIN.map((o, a) => o + S1_DIMS[a] * VOX)], { prims, count } = sectorPrims(list, { box });
  return { origin: S1_ORIGIN, dims: S1_DIMS, vox: VOX, box, core: [[CORE_X0, 0, 0], S1_DIMS], prims, n: count };
};

// FNV-1a over the record bits (the same hash as rooms.js `fin`)
export const hallHash = ({ prims }) => { let h = 2166136261; for (const v of new Uint32Array(prims.buffer, prims.byteOffset, prims.length)) h = Math.imul(h ^ v, 16777619); return h >>> 0; };
