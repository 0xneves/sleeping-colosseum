// Primitive records: STRIDE (12) f32 each. World is rock; records carve air or add rock.
//  0 type  1 op (0 add rock, 1 carve air)  2 smooth-blend k (m)  3 axis (0 x,1 y,2 z)
//  4..6 centre  7 aux  8..10 size  11 aux2
// BOX   size=half extents, aux=corner round.
// CYL   size=(radius,-,half length) along axis, aux>0.5 keeps only y>=centre.y.
// ARCH  size=(outer R,inner r,half length): annular slab extruded along axis; aux as CYL.
// ELL   size=radii.
// STAIR centre.y=base, centre.x/z=middle of run (rises toward +x), size.x=half run, size.z=half width,
//       aux=rise, aux2=step count (tread = 2*size.x/count).
import { rng } from './util.js';
export const STRIDE = 12;
export const BOX = 0, CYL = 1, ARCH = 2, ELL = 3, STAIR = 4, ADD = 0, CARVE = 1;
const R = (type, op, k, axis, c, aux, s, aux2 = 0) => [type, op, k, axis, ...c, aux, ...s, aux2];
// ~30 x 5..12 x 14 m vaulted hall at the origin, fits S1 grid (origin -24,-4,-16).
export function testHall(seed = 1) {
  const r = rng(seed), j = (a) => (r() - 0.5) * 2 * a;
  const L = [
    R(BOX, CARVE, 0.4, 0, [0, 2.5, 0], 0.3, [15, 2.5, 7]),
    R(CYL, CARVE, 0.5, 0, [0, 5, 0], 1, [7, 0, 15]), // barrel vault
    R(BOX, CARVE, 0.3, 0, [-18, 1.5, 0], 0.3, [3.8, 1.5, 1.2]), // doorway corridor
  ];
  for (const x of [-9, -1, 7]) L.push(R(ARCH, ADD, 0.15, 0, [x + j(0.3), 5, 0], 1, [7.05, 6.0, 0.5]));
  for (const x of [-4, 5]) for (const z of [-3.5, 3.5])
    L.push(R(CYL, ADD, 0.35, 1, [x + j(0.3), 5.55, z + j(0.3)], 0, [0.9, 0, 6.05]));
  L.push(R(STAIR, ADD, 0.1, 0, [11.85, -0.45, -3], 0.45, [3.15, 3, 2], 7));
  L.push(R(ELL, CARVE, 0.8, 0, [3.2 + j(0.3), 13.1, 1.3 + j(0.3)], 0, [2.2, 5.4, 2.2])); // ceiling breach
  return { prims: new Float32Array(L.flat()), count: L.length };
}
