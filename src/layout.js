// Primitive records: STRIDE (12) f32 each. World is rock; records carve air or add rock, in order.
//  0 type  1 op (0 add rock, 1 carve air)  2 smooth-blend k (m)  3 axis (0 x,1 y,2 z)
//  4..6 centre  7 aux  8..10 size  11 aux2
// BOX   size=half extents, aux=corner round.
// CYL   size=(radius,-,half length) along axis, aux>0.5 keeps only y>=centre.y, aux2=edge round.
// ARCH  size=(outer R,inner r,half length): annular slab extruded along axis; aux/aux2 as CYL.
// ELL   size=radii.
// STAIR centre.y=base, centre.x/z=middle of run (rises toward +x), size.x=half run, size.z=half width,
//       aux=rise, aux2=step count (tread = 2*size.x/count).
// RING  a STAIR bent into an ellipse: steps counted along r = hypot(x, z*size.y) from the centre (centre.y = base); axis = radius of the run's middle, size.x = half run, size.z = half width (>= 9, wider than a wedge); 36 angular wedges, each (step, wedge) with its own height jitter, ~6% sunk; rise swells and shrinks slowly around the ring. One step (aux2 = 1) is a tall ring wall.
// ZONE  no geometry: ellipsoid (size=radii) where weathering is strongest (broken edges), 1 at centre -> 0 at rim.
import { rng } from './util.js';
import { BREACH, RUBBLE } from './light.js';
import { mmin, mmax, mcos, msin, F32 } from './quality.js';
export const STRIDE = 12;
export const BOX = 0, CYL = 1, ARCH = 2, ELL = 3, STAIR = 4, ZONE = 5, RING = 6, ADD = 0, CARVE = 1;
// Megalithic wear, not pillows: edge rounds are scaled to RND and the 0.14 joint fillet to FIL (the feature-point projection keeps such tight arrises clean on the 0.25 m mesh).
const RND = 0.4, FIL = 0.05;
const R = (type, op, k, axis, c, aux, s, aux2 = 0) => [type, op, k === 0.14 ? FIL : k, axis, ...c, type === BOX ? aux * RND : aux, ...s, type === CYL || type === ARCH ? aux2 * RND : aux2];
// Basilica ~47 x 23 x 17 m: nave (x along), two arcades of fat columns + round arches, aisles, apse arch + dais at +x,
// doorway at -x, a roof slab open to the sky with two collapsed breaches. Fits the S1 grid.
export function testHall(seed = 1, e) { // e: also the entry corridor's records (world())
  const r = rng(seed), j = (a) => (r() - 0.5) * 2 * a, L = [], P = (...a) => L.push(R(...a));
  const XS = [-21, -14, -7, 0, 7, 14, 21], BAY = [-17.5, -10.5, -3.5, 3.5, 10.5, 17.5], CZ = 6, SP = 7.5, NW = 5.35, AW = 11.6, X0 = 23.5, YN = 11.5, TOP = 19.5, AZ = 9.125;
  const S = [-1, 1], d = e ? 0.9 : 0;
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
  P(BOX, CARVE, 0.05, 0, [-27.8, 2.1, 0], 0, [4.5, 2.1, 2.1]); // doorway vestibule (-x): the old 5 m stub (east face -23.3, centre -25.8, half 2.5) opened 4 m west into the entry corridor; same east face to the bit
  P(CYL, CARVE, 0.05, 0, [-27.8, 4.2, 0], 1, [2.1, 0, 4.5]);
  P(BOX, CARVE, 0.05, 0, [25.2 + d, 4.25, 0], 0, [1.9 + d, 4.25, 4.6]); // apse recess (+x); in the world (e) 1.8 m deeper under a flat ceiling (y 8.5; the vault stays): its back wall x 28.9 is where the undercroft's first vault opens (that sector's records start there, outside the hall list; its box reaches y 8.87 so it closes the doorway)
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
  const E = e && entry(seed);
  E && L.push(...E.L);
  const A = e && area(seed);
  A && L.push(...A.L);
  P(ZONE, 0, 0, 0, [bx, 16.5, bz], 0, [13, 8.5, 9.5]);
  P(ZONE, 0, 0, 0, [-1, 12.5, 10.2], 0, [3.5, 5, 3]);
  P(ZONE, 0, 0, 0, [-5.5, 18, -0.4], 0, [4, 3, 4]); // ragged rims on the two cracks
  P(ZONE, 0, 0, 0, [3, 15, 11.3], 0, [6, 5, 3.5]);
  P(ZONE, 0, 0, 0, [rx, 0.8, rz], 0, [5.5, 2.5, 4.5]);
  E && L.push(...E.Z, ...A.Z);
  return { prims: new F32(L.flat()), count: L.length };
}
// Entry corridor E, sector 1 (west of the hall's vestibule, x -56.3 .. -32.4): one long barrel-vaulted passage (carved wall box + half-cylinder vault, an ARCH ring of voussoirs added over each segment), its centre line wandering, every segment its own width, height, floor step and slabs (broken paving), one side niche, a rubble mound. A sky box above the thin roof lets the moon in through two authored breaches: a wide collapse over x -45 (its light lands on the floor x -52.5 .. -49.5) and a slot over x -52.9 whose blade falls on the west end wall (the sigil). Records west of x -32 only (the hall list stays at 255).
export function entry(seed) {
  const X = -62.3, r = rng(seed * 31 + 7), U = (a, b) => a + (b - a) * r(), J = (n) => U(-n, n), L = [], A = [], Z = [], Q = [], P = (...a) => (a[1] ? L : A).push(R(...a)); // carves go first, rock additions after them, the breaches after those
  let i = 0, q = 0;
  for (let p = -32.5; p - X > 1e-6; i++) {
    let l = U(1.3, 1.9); if (p - l - X < 0.5) l = p - X; // the last segment ends exactly on the end wall
    const c = p - l / 2, f = -0.2 * mmin(4, i / 3 | 0), wl = U(1.25, 1.4), wr = U(1.25, 1.4), ys = f + U(1.85, 2.0), h = l / 2 + (p - l > X ? 0.3 : 0), rv = (wl + wr) / 2, s = r() < 0.5 ? -1 : 1;
    q = mmax(-0.4, mmin(0.4, q + J(0.12)));
    const m = q + (wr - wl) / 2, u = (n) => c + J(n);
    P(BOX, CARVE, 0.05, 0, [c, (f + ys) / 2, m], 0, [h, (ys - f) / 2, rv]); // walls up to the springline
    P(CYL, CARVE, 0.05, 0, [c, ys, m], 0, [rv + 0.02, 0, h]); // the vault (a full cylinder, so the wall box and the vault overlap: no zero-thickness skin at the springline)
    i == 8 && P(BOX, CARVE, 0.05, 0, [c, f + 0.85, m + s * (rv + 0.35)], 0, [U(0.5, 0.8), 0.85, 0.6]); // a side niche
    r() < 0.92 && P(ARCH, ADD, 0.05, 0, [c, ys, m], 1, [rv + U(0.45, 0.55), rv, l / 2], 0.25); // voussoir ring
    for (let n = 0; n < 2; n++) p - X > 2 && r() < 0.75 && P(BOX, ADD, 0.05, 0, [u(0.4), f + U(-0.16, 0.16) - 0.1, m + J(0.7)], 0, [U(0.3, 0.55), 0.1, U(0.35, 0.6)]); // floor slabs: sunk, raised or missing
    p -= l;
  }
  P(BOX, CARVE, 0.05, 0, [-47.55, 6.55, 0], 0, [14.25, 3.35, 3.4]); // sky above the thin roof (y > 3.2)
  L.push(...A);
  for (const [x, y, z, a, b, c, k] of [[-55.8, 2.7, 0.5, 2.3, 1.3, 1.5, 0.6], [-53.8, 3.1, 0.3, 1.3, 1.1, 1.1, 0.5], [-60.9, 2.8, -0.2, 2, 1.3, 1.2, 0.5]]) P(ELL, CARVE, k, 0, [x + J(0.15), y + J(0.1), z + J(0.15)], 0, [a * U(0.9, 1.1), b * U(0.9, 1.1), c * U(0.9, 1.1)]); // the collapse (three overlapping ellipsoids)
  Q.push(R(ELL, ADD, 0.3, 0, [-55.9, -0.55, -0.95], 0, [1.1, 0.4, 0.55], 0), R(ELL, ADD, 0.3, 0, [-60.6, -0.55, -0.6], 0, [1, 0.35, 0.6], 0)); // fallen roof under the collapse
  L.push(...Q);
  for (const c of [[-55.8, 2.7, 0.5, 3.2, 1.6, 2], [-59, -0.4, 0.3, 1.6, 0.6, 1.2], [-55.9, -0.4, -0.6, 1.4, 0.55, 1.1]]) Z.push(R(ZONE, 0, 0, 0, c.slice(0, 3), 0, c.slice(3))); // weathering under both breaches; the third is the decor cone centre
  return { L, Z };
}
// Undercroft U + arena A (sectors 2 and 3, east of the hall's apse; records start at x 28.9 so the hall list stays at 255). Levels: undercroft floor FU 1.5, arena floor FA 5.8 (4.3 m above it).
// U (x 28.9 .. 63): squat groin vaults = seven crossing barrels (box up to the springing + half cylinder), each its own width, springing and length, piers the leftovers between them: unequal, one missing, one split, one bay fallen in, one arm walled up. A slotted grate in the slab lets the moon in, puddles under its blade. A 20-degree ramp (24 low carve boxes) rises east under the bank to the vomitorium at z -6.3.
// A (x 63 .. 153): open air above FA, an elliptical bowl 90 x 70 m centred (108, 0): 18 tiers of RING steps, one tall RING wall (windows = oval carves, unequal), a great collapse in the east wall at z +4 where the moon pours through.
export function area(seed) {
  const r = rng(seed * 17 + 3), U = (a, b) => a + (b - a) * r(), J = (n) => U(-n, n), L = [], Z = [], P = (...a) => L.push(R(...a));
  const B = (c, s, k = 0.05, o = CARVE) => P(BOX, o, k, 0, c, 0, s), O = (c, s, k = 0.3, o = CARVE) => P(ELL, o, k, 0, c, 0, s);
  const FU = 1.5, FA = 5.8, CX = 108, E = 45 / 35, ZS = -6.3, XS = 41;
  const BV = [[], , []]; // the barrels' own [c, w, sp, l0, l1] by axis (0: x-running, 2: z-running)
  const bar = (a, c, l0, l1) => {
    const w = U(1.8, 2.05), sp = U(1.05, 1.3), m = (l0 + l1) / 2, h = (l1 - l0) / 2, at = (y) => a ? [c, y, m] : [m, y, c];
    BV[a].push([c, w, sp, l0, l1]);
    B(at(FU + sp / 2), a ? [w, sp / 2, h] : [h, sp / 2, w]);
    P(CYL, CARVE, 0.05, a, at(FU + sp), 1, [w, 0, h]);
  };
  for (const [a, c, l0, l1] of [[0, ZS, 38.2, 55.6], [0, 0, 28.9, 49.5], [0, 6.1, 33.4, 52.4], [2, 34.2, -2.3, 8.5], [2, 40.3, -8.7, 8.5], [2, 46.8, -8.7, 2.4], [2, 53, -8.8, -3.4]]) bar(a, c + J(0.2), l0 + (l0 > 29) * J(0.3), l1 + (c != ZS) * J(0.4));
  // transverse voussoir ribs on the pier lines (unequal, some missing, one broken)
  let nb = 0;
  for (const a of [0, 2]) for (const [c, w, sp, l0, l1] of BV[a]) for (let i = 0, T = BV[2 - a]; i < T.length - 1; i++) {
    const m = (T[i][0] + T[i + 1][0]) / 2 + J(0.12), y = FU + sp;
    if (m > l0 + 0.9 && m < l1 - 0.9 && r() > 0.3) P(ARCH, ADD, 0.1, a, a ? [c, y, m] : [m, y, c], 1, [w + 0.45, w - 0.25, U(0.22, 0.34)], 0.12), ++nb == 5 && O(a ? [c, y + w - 0.2, m] : [m, y + w - 0.2, c], [0.5, 0.55, 0.5]);
  }
  for (const [i, j] of [[0, 1], [1, 0], [2, 0]]) { // squat piers: a plinth and an impost band round the pier cells between the barrels
    const [Z0, Z1, X0, X1] = [BV[2][i], BV[2][i + 1], BV[0][j], BV[0][j + 1]], gx = Z1[0] - Z1[1] - Z0[0] - Z0[1], gz = X1[0] - X1[1] - X0[0] - X0[1], c = [(Z0[0] + Z1[0]) / 2, (X0[0] + X1[0]) / 2];
    B([c[0], FU + 0.25, c[1]], [gx / 2 + 0.18, 0.25, gz / 2 + 0.18], 0.05, ADD); B([c[0], FU + 1.1, c[1]], [gx / 2 + 0.14, 0.1, gz / 2 + 0.14], 0.05, ADD);
  }
  O([43.5, FU + 1.55, 3], [1.8, 1.55, 1.5]); // the missing pier
  O([40.4, FU + 2.9, 6.1], [2.4, 1, 2.4]); // a bay fallen in (its rubble below)
  for (let i = 0; i < 3; i++) B([XS - 1.6, 4.4, i * 0.9 - 0.4], [2.5, 0.8, 0.5]), B([XS, 5.75, i * 0.9 - 0.3], [2.5, 0.65, 0.28]); // the grate: three slanted slots (0.56 m wide: too narrow to fall through)
  for (const [x, z, a, c] of [[35.2, -0.5, 1.7, 1], [34.6, 0.6, 1.1, 0.7]]) O([x + J(0.2), FU, z], [a, 0.33, c]); // puddle hollows under the blades
  B([37.2, FU + 1.5, -3.15], [0.14, 1.5, 1.2]); // a split pier
  B([29.5, 0.9, 0], [0.6, 0.9, 2.3], 0.05, ADD); // a 0.3 m step down from the apse (floor 2.1) at the threshold, another 0.3 at x 30.1
  B([53, FU + 1.8, -3.8], [2.3, 1.8, 0.45], 0.05, ADD); // a side arm walled up
  O([40.4, FU + 0.05, 6.1], [1.8, 0.8, 1.6], 0.5, ADD);
  O([41.7, FU, 5.2], [1, 0.6, 1], 0.5, ADD);
  B([45.25, 7.5, 0], [11.75, 1.7, 9.5]); // the light court: open air over the slab, x 33.5 .. 57 (the ramp's roof reaches the slab at x 60)
  B([111.25, 14.4, 0], [46.25, 8.6, 41]); // open air over the arena floor and the plain around the wall, out to the sector's edge (no rim to shade it); the west wall is built into the rock (x < 65)
  P(RING, ADD, 0.1, 34.1, [CX, FA, 0], 0.33, [9.1, E, 9], 18); // the tiers: r 25 .. 43.2; rise 0.33 x swell 1.14 + jitter 0.033 = 0.41 m at most (the walker climbs 0.42 reliably, spike: 0.40)
  P(RING, ADD, 0.1, 44.1, [CX, FA, 0], 12, [0.9, E, 9], 1); // the outer wall: r 43.2 .. 45
  for (let i = 0; i < 24; i++) B([55.75 + i * 0.5, FU + 1.35 + 0.1792 * (i + 1), ZS], [0.3, 1.35, 1.3]); // the ramp, x 55.5 .. 67.5
  B([76.4, FA + 1.35, ZS], [8.9, 1.35, 1.3]); // the vomitorium passage under the bank, open to the sky once the bank is lower than its roof
  B([78.9, 11, ZS], [8.1, 2.6, 1.3]); // the roof ends square at x 70.8 (it thinned to a 0.5 m sliver at x 74: ragged moss, a floating triangle)
  for (const [x, y, o, i, t] of [[70.5, 7.2, 2, 0.95, 0.32], [68.5, 7.15, 1.9, 1, 0.25], [66.5, 7.05, 1.9, 1.02, 0.22]]) P(ARCH, ADD, 0.1, 0, [x, y, ZS], 1, [o, i, t], 0.12); // three voussoir rings: the mouth and two ribs inside, unequal, each narrowing the 2.6 m passage to a round-headed opening
  for (let i = 0; i < 36; i++) {
    const t = 0.1745 * (i + 0.5) + J(0.04), y = FA + 7.9 + J(0.3), q = U(1.2, 1.5), X = CX + 44.1 * mcos(t), Z = 44.1 * msin(t) / E;
    if (r() > 0.15) { P(CYL, CARVE, 0.1, 1, [X, y, Z], 1, [q, 0, 1.6]); O([X, y + 1.6, Z], [q, U(1.1, 1.5), q]); } // arcade: a tall round-headed opening (shaft + dome), some bays missing
  }
  for (const [x, y, z, a, b, c] of [[152.6, 14.3, 4, 4.2, 5.5, 4.6], [150.3, 11.8, 2.2, 3.4, 4, 3.4], [153.6, 16.8, 6.8, 3, 4, 3.2], [149.5, 15.3, 6, 2.6, 3.2, 2.6]]) O([x + J(0.2), y, z + J(0.2)], [a, b, c], 1); // the great collapse
  O([147, 11.2, 3], [2.2, 1.2, 2], 0.8, ADD);
  Z.push(R(ZONE, 0, 0, 0, [151, 14, 4.5], 0, [9, 8, 8]));
  return { L, Z };
}
// The one global primitive list (all sectors' records in carve order: hall, entry corridor; every sector's ZONE records trail, the shader loops z0..count). A sector's own list is sectorPrims(world(), sector).
export const world = (seed = 1) => testHall(seed, 1);
export const MAXP = 255; // the u8 prim id of the baked vertices
// The records of G = {prims, count} whose box (ZONE: its ellipsoid's), grown by 1 m, meets sector s's box: ORDER KEPT (carves keep working), 12 f32 each, at most MAXP. 1 m covers the smooth-blend radius (k <= 0.1 m) and the field's surface-projection reach; a record that misses the box by more cannot change any sample of it. CYL / ARCH extrude along their axis; a STAIR is boxed conservatively (base - rise .. base + rise).
export const sectorPrims = (G, { box: [l, u] }) => {
  const L = [];
  for (let i = 0; i < G.count; i++) {
    const r = G.prims.subarray(i * STRIDE, i * STRIDE + STRIDE), [t, , , a, , , , e, sx, sy, sz, f] = r, h = t == 1 || t == 2 ? [0, 1, 2].map((q) => q == a ? sz : sx) : t == 6 ? [a + sx, e * f * 1.3, (a + sx) / sy] : [sx, t == 4 ? e * f : sy, sz];
    if (h.every((v, q) => r[4 + q] - v - 1 <= u[q] && r[4 + q] + v + 1 >= l[q])) L.push(...r);
  }
  return { prims: new F32(L), count: L.length / STRIDE };
};
