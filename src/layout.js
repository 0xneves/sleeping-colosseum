// Primitive records: STRIDE (12) f32 each. World is rock; records carve air or add rock, in order.
//  0 type  1 op (0 add rock, 1 carve air)  2 smooth-blend k (m)  3 axis (0 x,1 y,2 z)
//  4..6 centre  7 aux  8..10 size  11 aux2
// BOX   size=half extents, aux=corner round.
// CYL   size=(radius,-,half length) along axis, aux>0.5 keeps only y>=centre.y, aux2=edge round.
// ARCH  size=(outer R,inner r,half length): annular slab extruded along axis; aux/aux2 as CYL.
// ELL   size=radii.
// STAIR centre.y=base, centre.x/z=middle of run (rises toward +x), size.x=half run, size.z=half width,
//       aux=rise, aux2=step count (tread = 2*size.x/count).
// ZONE  no geometry: ellipsoid (size=radii) where weathering is strongest (broken edges), 1 at centre -> 0 at rim.
import { rng } from './util.js';
import { BREACH, RUBBLE } from './light.js';
export const STRIDE = 12;
export const BOX = 0, CYL = 1, ARCH = 2, ELL = 3, STAIR = 4, ZONE = 5, ADD = 0, CARVE = 1;
// Megalithic wear, not pillows: edge rounds are scaled to RND and the 0.14 joint fillet to FIL (the feature-point projection keeps such tight arrises clean on the 0.25 m mesh).
const RND = 0.4, FIL = 0.05;
const R = (type, op, k, axis, c, aux, s, aux2 = 0) => [type, op, k === 0.14 ? FIL : k, axis, ...c, type === BOX ? aux * RND : aux, ...s, type === CYL || type === ARCH ? aux2 * RND : aux2];
// Basilica ~47 x 23 x 17 m: nave (x along), two arcades of fat columns + round arches, aisles, apse arch + dais at +x,
// doorway at -x, a roof slab open to the sky with two collapsed breaches. Fits the S1 grid.
export function testHall(seed = 1) {
  const r = rng(seed), j = (a) => (r() - 0.5) * 2 * a, L = [], P = (...a) => L.push(R(...a));
  const XS = [-21, -14, -7, 0, 7, 14, 21], BAY = [-17.5, -10.5, -3.5, 3.5, 10.5, 17.5], CZ = 6, SP = 7.5, NW = 5.35, AW = 11.6, X0 = 23.5, YN = 11.5, TOP = 19.5, AZ = 9.125;
  const S = [-1, 1];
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
  P(BOX, CARVE, 0.05, 0, [-25.8, 2.1, 0], 0, [2.5, 2.1, 2.1]); // doorway corridor (-x)
  P(CYL, CARVE, 0.05, 0, [-25.8, 4.2, 0], 1, [2.1, 0, 2.5]);
  P(BOX, CARVE, 0.05, 0, [25.2, 4.25, 0], 0, [1.9, 4.25, 4.6]); // apse recess (+x)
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
  P(BOX, ADD, 0.14, 0, [23.55, 1.05, 0], 0, [3.55, 1.05, 5.35]);
  // ceiling breaches: irregular unions of vertical ellipsoids (weathering is boosted there by ZONEs)
  const bx = BREACH[0] + j(0.4), bz = BREACH[1] + j(0.4), rx = RUBBLE[0], rz = RUBBLE[1], B = (dx, y, dz, a, b, c) => P(ELL, CARVE, 1.2, 0, [bx + dx, y, bz + dz], 0, [a, b, c]);
  B(0, 17, 0, 7.4, 6, 5.2); // the large breach: a long gash through the roof slab (the moon beam enters here; the lobes reach west so the pool is long)
  B(-6.5, 16.5, 1.2, 4.8, 5.5, 5);
  B(4.5, 17.5, 1.2, 3.6, 5, 3.6);
  B(1, 18, -4.5, 3, 5, 2.6);
  B(-2, 16, 5, 2.6, 4, 2.4);
  P(ELL, CARVE, 0.1, 0, [16 + j(0.05), 11.5, 0.1], 0, [4.2, 2.1, 4.2]); // an air blob at the vault springing: it only removes the crumbs of rock the breach carve leaves floating there (one hung against the sky in the dais view)
  // collapse cracks cut along the moon ray (light travels toward -x,-z, 1.25 m west and .27 m north per metre of fall): a ragged chain over the +z aisle lands a silver patch at (-17.3, 7.2), low in the left of the arcade view, as a silver strip along the aisle (light only reaches z < 7.8 here: the roof grid ends at z 13.9); a short one over the nave lands on the doorway wall
  for (const [x, y, z, a, b, c] of [[-4.3, 10.4, 10, 3.8, 2.9, 1.9], [-2, 12.2, 10.5, 3.6, 2.8, 1.9], [0.2, 14, 10.9, 3.4, 2.6, 1.8], [2.5, 15.8, 11.2, 3.4, 2.6, 1.8], [4.7, 17.6, 11.2, 3.4, 2.5, 1.8], [6.7, 19.2, 11.2, 3.4, 2.4, 1.8]]) P(ELL, CARVE, 1.2, 0, [x + j(0.3), y, z + j(0.3)], 0, [a, b, c]);
  r(), r(), r(), r(); // keeps the seeded stream of everything after identical to the old two-sphere crack
  // the nave crack: four unequal, offset ellipsoids along the same ray with a tight blend, so the opening reads as a ragged collapse rather than a round oculus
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
  return { prims: new Float32Array(L.flat()), count: L.length };
}
// The one global primitive list (all sectors' records, in carve order). A sector's own list is sectorPrims(world(), sector).
export const world = testHall;
export const MAXP = 255; // the u8 prim id of the baked vertices
// The records of G = {prims, count} whose box (ZONE: its ellipsoid's), grown by 1 m, meets sector s's box: ORDER KEPT (carves keep working), 12 f32 each, at most MAXP. 1 m covers the smooth-blend radius (k <= 0.1 m) and the field's surface-projection reach; a record that misses the box by more cannot change any sample of it. CYL / ARCH extrude along their axis; a STAIR is boxed conservatively (base - rise .. base + rise).
export const sectorPrims = (G, { box: [l, u] }) => {
  const L = [];
  for (let i = 0; i < G.count; i++) {
    const r = G.prims.subarray(i * STRIDE, i * STRIDE + STRIDE), [t, , , a, , , , e, sx, sy, sz, f] = r, h = t == 1 || t == 2 ? [0, 1, 2].map((q) => q == a ? sz : sx) : [sx, t == 4 ? e * f : sy, sz];
    if (h.every((v, q) => r[4 + q] - v - 1 <= u[q] && r[4 + q] + v + 1 >= l[q])) L.push(...r);
  }
  return { prims: new Float32Array(L), count: L.length / STRIDE };
};
