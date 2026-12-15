// The undercroft U and the arena A (pure: no DOM/GPU, imports only util.js and layout.js, Node-importable). A port of the v1 builder `area` (97kb-giant/src/layout.js), of its two sector descriptors (quality.js SECTORS: arena A, undercroft U) and of its sectorPrims rule, in the great hall's LOCAL frame (v1's own: no world offset; the world position of a local point q is q + rooms.js hallD(maze)).
// U (x 28.9 .. 63) sits behind the open apse (x 28.9 is the apse's back wall, outside the hall grid), A (x 63 .. 153) is the bowl east of it, joined by the ramp. rooms.js imports it (the parts' sectors, records and floor levels).
// Exports: area(seed) -> { L, Z } (records as arrays; L = carves and rock, Z = ZONEs), FU / FA (undercroft / arena floor levels), SECTOR = { U, A } (k = whole .25 cells from the hall grid origin, dims, vox, os, lift, origin, box; A.rs = respawn pose), arenaLists(hallList, seed) -> { U, A } = { prims: Float32Array (12 f32 each), count } (<= 255).
import { rng } from './util.js';
import { BOX, CYL, ARCH, ELL, ZONE, RING, ADD, CARVE, STRIDE } from './layout.js';
const RND = 0.4, FIL = 0.05;
const R = (type, op, k, axis, c, aux, s, aux2 = 0) => [type, op, k === 0.14 ? FIL : k, axis, ...c, type === BOX ? aux * RND : aux, ...s, type === CYL || type === ARCH ? aux2 * RND : aux2]; // as the hall's, v1's

// the two sectors: the hall grid's lattice (origin [-30.13, -2.13, -14.13], .25 m cells) plus whole cells k; box = origin .. origin + dims * vox. U: .25 m voxels, light bake .5 m, ambient floor `lift` .45. A: .5 m voxels, bake 1 m, rs = respawn at the vomitorium mouth
const LAT = [-30.13, -2.13, -14.13], CELLV = 0.25;
export const FU = 1.5, FA = 5.8;
const sec = (k, dims, vox, os, p) => { const origin = LAT.map((v, a) => v + k[a] * CELLV); return { k, dims, vox, os, origin, box: [origin, origin.map((o, a) => o + dims[a] * vox)], ...p }; };
export const SECTOR = { U: sec([229, 10, 8], [146, 34, 96], CELLV, 0.5, { lift: 0.45 }), A: sec([368, 17, -104], [190, 40, 162], 0.5, 1, { rs: [84.4, 5.8, -6.3] }) };

export function area(seed = 1) {
  const r = rng(seed * 17 + 3), U = (a, b) => a + (b - a) * r(), J = (n) => U(-n, n), L = [], Z = [], P = (...a) => L.push(R(...a));
  const B = (c, s, k = 0.05, o = CARVE) => P(BOX, o, k, 0, c, 0, s), O = (c, s, k = 0.3, o = CARVE) => P(ELL, o, k, 0, c, 0, s);
  const CX = 108, E = 45 / 35, ZS = -6.3, XS = 41;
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
  B([62.75, 11.75, 27], [2.75, 11.25, 14]); B([62.75, 11.75, -27], [2.75, 11.25, 14]); // the two wings: the rock west of x 65 and outside the ellipse goes too, for |z| >= 13 (U's grid ends at |z| 12.13: 0.87 m of rock between, so the U / A seam is untouched); what stays is the block around the tunnel
  B([111.25, 3.5, 0], [46.25, 3, 41]); // nothing outside the wall: the rock under the open air goes, to the sector's bottom and edge ...
  P(RING, ADD, 0.1, 22.5, [CX, 1, 0], 20, [22.5, E, 9], 1); // ... and the rock under the arena comes back, the ellipse er <= 45 (a ring wall from r 0, its face the wall's outer face carried down; the box below cuts its jagged top flat at the floor)
  B([111.25, 14.4, 0], [46.25, 8.6, 41]); // open air over the arena floor and, outside the wall, down to the two records above (nothing there), out to the sector's edge; the west wall is built into the rock (x < 65)
  P(RING, ADD, 0.1, 34.1, [CX, FA, 0], 0.33, [9.1, E, 9], 18); // the tiers: r 25 .. 43.2; rise 0.33 x swell 1.14 + jitter 0.033 = 0.41 m at most (the walker climbs 0.42 reliably)
  P(RING, ADD, 0.1, 44.1, [CX, FA, 0], 12, [0.9, E, 9], 1); // the outer wall: r 43.2 .. 45
  for (let i = 0; i < 24; i++) B([55.75 + i * 0.5, FU + 1.35 + 0.1792 * (i + 1), ZS], [0.3, 1.35, 1.3]); // the ramp, x 55.5 .. 67.5
  B([76.4, FA + 1.35, ZS], [8.9, 1.35, 1.3]); // the vomitorium passage under the bank, open to the sky once the bank is lower than its roof
  B([78.9, 11, ZS], [8.1, 2.6, 1.3]); // the roof ends square at x 70.8
  for (const [x, y, o, i, t] of [[70.5, 7.2, 2, 0.95, 0.32], [68.5, 7.15, 1.9, 1, 0.25], [66.5, 7.05, 1.9, 1.02, 0.22]]) P(ARCH, ADD, 0.1, 0, [x, y, ZS], 1, [o, i, t], 0.12); // three voussoir rings: the mouth and two ribs inside
  for (let i = 0; i < 36; i++) {
    const t = 0.1745 * (i + 0.5) + J(0.04), y = FA + 7.9 + J(0.3), q = U(1.2, 1.5), X = CX + 44.1 * Math.cos(t), Y = 44.1 * Math.sin(t) / E;
    if (r() > 0.15) { P(CYL, CARVE, 0.1, 1, [X, y, Y], 1, [q, 0, 1.6]); O([X, y + 1.6, Y], [q, U(1.1, 1.5), q]); } // arcade: a tall round-headed opening (shaft + dome), some bays missing
  }
  for (const [x, y, z, a, b, c] of [[152.6, 14.3, 4, 4.2, 5.5, 4.6], [150.3, 11.8, 2.2, 3.4, 4, 3.4], [153.6, 16.8, 6.8, 3, 4, 3.2], [149.5, 15.3, 6, 2.6, 3.2, 2.6]]) O([x + J(0.2), y, z + J(0.2)], [a, b, c], 1); // the great collapse
  O([147, 11.2, 3], [2.2, 1.2, 2], 0.8, ADD);
  Z.push(R(ZONE, 0, 0, 0, [151, 14, 4.5], 0, [9, 8, 8]));
  return { L, Z };
}

// The records of G = {prims, count} whose box (ZONE: its ellipsoid's), grown by 1 m, meets the box [l, u], order kept (the hall module's sectorPrims, itself the giant tree's, verbatim: this module must not import it, a hall test lists the hall module's importers)
const reach = (G, [l, u]) => {
  const L = [];
  for (let i = 0; i < G.count; i++) {
    const r = G.prims.subarray(i * STRIDE, i * STRIDE + STRIDE), [t, , , a, , , , e, sx, sy, sz, f] = r, h = t == 1 || t == 2 ? [0, 1, 2].map((q) => q == a ? sz : sx) : t == 6 ? [a + sx, e * f * 1.3, (a + sx) / sy] : [sx, t == 4 ? e * f : sy, sz];
    if (h.every((v, q) => r[4 + q] - v - 1 <= u[q] && r[4 + q] + v + 1 >= l[q])) L.push(...r);
  }
  return { prims: new Float32Array(L), count: L.length / STRIDE };
};

// The U and A lists as v1 forms them: the hall's records (minus the outer skin, a BOX carve with field 11 < 0: it would carve air out of A, whose box is wider than the skin's) and area's, in v1's order (rock and carves, area's, the hall's ZONEs, area's ZONE), each cut by `reach`. H = the hall's list in the hall frame (hallPrims with apse 0.9, the open apse)
export const arenaLists = (H, seed = 1) => {
  const a = area(seed), h = [], hz = [], pack = (rs) => ({ prims: new Float32Array(rs.flat()), count: rs.length });
  for (let i = 0; i < H.count; i++) { const r = [...H.prims.subarray(i * STRIDE, i * STRIDE + STRIDE)]; r[0] == ZONE ? hz.push(r) : r[0] == BOX && r[11] < 0 || h.push(r); }
  const all = [...h, ...a.L, ...hz, ...a.Z], own = (r) => r[0] == RING && r[3] == 22.5 || r[0] == BOX && r[10] == 14; // own: the arena's rock disc and its two wings stay out of U's list (U's box is within their 1 m reach; U's field is the same without them)
  return { U: reach(pack(all.filter((r) => !own(r))), SECTOR.U.box), A: reach(pack(all), SECTOR.A.box) };
};
