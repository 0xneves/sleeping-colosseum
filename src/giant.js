// THE STONE GIANT, pure animation core (no DOM, no GPU; Node-importable). All state lives in typed arrays, the per-frame functions allocate nothing.
// A ruined PORTICO that stands up and walks on its own columns, ~25 m to the top: a broad stele (two megalithic masses) leaning ~60 deg forward, two lintel slabs capping it, a head lump hanging in front
// of the lintels, two stacked-drum COLUMNS (arms) and two thick piers (legs) ending in big plinth blocks. On four points (hands + feet). DORMANT = a collapsed ruin ridge at the east end of the floor.
// API: reset(); step(dt, wx, wy, wz) (walker FEET position, advances state and rewrites X); seek(T, wx, wy, wz) (reset + fixed 1/60 s steps to absolute time T, bit-reproducible);
//   collide(p, reg) pushes the walker capsule (feet p[0..2], 3 spheres R .3 at +.3/.9/1.5) out of every mass, returns 0 resolved / 1 unresolved (caller freezes the giant);
//   near(x, z) horizontal distance from a ground point to the nearest mass (also left in ST[I.NEAR]); setGround(f) swaps the (x,z)->y ground; arenaGround is the analytic default.
// FLOOR: layout.js tiers are a RING in r = hypot(x - 108, z * 45/35), run 34.1 +- 9.1 => the FLAT floor is r < 25 (semi-axes x 25, z 19.44), y 5.8.
//   WAKE when the walker is at r < 24 (1 m inside the floor edge). The arena respawn rs = (84.4, -6.3) has r = 24.94, so it is JUST BEFORE the wake zone.
// X  Float32Array(17 * 7): per mass world px, py, pz, qx, qy, qz, qw (box local axes = columns of the rotation; local y runs along bones / the stele axis; stele local +z = its FRONT, facing the walker).
// SH Float32Array(17 * 8): per mass hx, hy, hz (box half extents, m), taper (>0; <1: far end narrower, >1: near end narrower, the wide end is the box), kind (0 slab, 1 drum, 2 stele, 3 hood), seed (int),
//   broken (bit b = corner (b&1 ? +x : -x, b&2 ? +y : -y, b&4 ? +z : -z) bitten off by the mesh), parent mass index (-1 root).
// EV Float32Array(8 * 5): ring of footfalls x, y, z, time, strength (0..1); ST[29] counts all of them (slot = count % 8).
// ST Float64Array: state (slot names in the exported I; modes MODE_* 0 dormant 1 rise 2 aware 3 walk 4 hold). LIMB Float64Array(4 * 12): per limb (0 handL, 1 handR, 2 footL, 3 footR)
//   x, z, swing start x, z, target x, z, swing progress s, swinging, yaw, yaw0, yaw1, ground y under it. Footfall = EV entry when a swing lands.
// IKA Float32Array(12): per limb raw (unclamped) joint-to-target distance, interior elbow/knee angle, clamped flag.
// Masses: 0 stele lower 1 stele upper 2 lintelL 3 lintelR 4 head; limb i: upper 5+3i, lower 6+3i, hand/foot plinth 7+3i (L arm 5-7, R arm 8-10, L leg 11-13, R leg 14-16).
// RISE (P = 0..1 over TRISE s, driven through the KF knot tables): shudder, the columns draw in and plant one by one, the stele presses up, a catch and slight sink halfway, the feet draw in, the final lift, the lintels settle, the head lifts last.
/* global DEV */
const DV = typeof DEV > 'u' || DEV; // test-only exports (IKA, JLIM, the full I) exist in Node and dev builds, never in the release bundle
const NM = 17, NE = 8, DT = 1 / 60, PI = Math.PI, E = 45 / 35, CX = 108, RC = 22, WR = 24, TRISE = 15, SAFE = 1.5, TAU = 2 * PI, mn = Math.min, mx = Math.max, { sqrt: sq, sin, cos, atan2: at2, abs, round: rnd, exp: ex, asin, pow: pw, ceil: cei } = Math;
const LL = 7.2, LH = 7.1, LA = 10.5, LG = 3.85, DMF = 0.985, AMIN = 0.5236, ORD = [2, 0, 3, 1], TS = 1.5, LIFT = [1.2, 1.2, 1, 1], SPH = [0.3, 0.9, 1.5], WY = 1.8, PY0 = 2.3, PY1 = 8.8;
const HN = [5.2, 5.2, 0.2, 0.2], HM = [8.4, 8.4, 2.9, 2.9], SLOT = 1.9, RATE = 6 * PI / 180, DN = [-7, -7, -8, -8]; // HN/HM standing homes (forward, left) per limb, DN dormant forward offset from the body origin
// rise knots (P, value) per channel: 0 torso pitch, 1 pelvis height, 2 pelvis forward, 3 lintel settle, 4 head, 5 shudder; flattened into KT at load. RS: limb, P window start, end
const KF = [[0, 0, .2, 0, .5, .5, .58, .46, .74, .8, .92, 1], [0, 0, .25, 0, .5, .62, .57, .57, .72, .64, .96, 1], [0, 0, .7, 0, .92, 1], [0, 0, .86, 0, .98, 1], [0, 0, .02, 1, .1, .2, .15, 0]];
const RS = [[1, .05, .27], [0, .27, .49], [3, .5, .62], [2, .63, .75]];
const KT = new Float64Array(64), KO = new Int32Array(8);
{ let o = 0; KF.forEach((k, c) => { KO[c] = o; KT[o++] = k.length / 2; KT.set(k, o); o += k.length; }); }
// ST slot numbers (byte squeeze: literals, not named constants): 0 T, 1 M, 2 TR, 3 P, 4 OX, 5 OZ, 6 H, 7 VX, 8 VZ, 9 GA, 10 SGY, 11 SGV, 12 HY, 13 HP, 14 HYV, 15 HPV, 16 SHM, 17 SHN, 18 SMV, 19 SNV, 20 LX, 21 LZ, 22 HLX, 23 HLZ, 24 WX, 25 WZ, 26 SWL, 27 AW, 28 FRZ, 29 EVN, 30 NEAR, 31 ORD, 32 SLOT, 34 NEED, 35 PY, 36 HT, 37 HX, 38 HZ, 39 HDY, 40 CX, 41 CY, 42 CZ, 43 WY, 44 ERR, 45 PD, 52 53 lean velocities, 54 time the walk has been wanted. S = ST, CT = LIMB.
export const JLIM = DV && [AMIN, 2 * asin(DMF)]; // elbow/knee interior angle limits (rad)
// state slots for the page and the tests (tree-shaken when unused): time, mode, rise progress 0..1, body origin x z, heading, head yaw / pitch relative to the body, swinging limb (-1 none), freeze flag, footfall count, nearest-mass distance, pelvis y, head top y
export const I = { T: 0, ...DV && { MODE: 1, TR: 2, P: 3, OX: 4, OZ: 5, H: 6, VX: 7, VZ: 8, GA: 9, SGY: 10, HY: 12, HP: 13, WX: 24, WZ: 25, SWL: 26, AW: 27, FRZ: 28, EVN: 29, NEAR: 30, NEED: 34, PY: 35, HTOP: 36, HX: 37, HZ: 38, HDY: 39, WY: 43 } };
export const ST = new Float64Array(64), LIMB = new Float64Array(48), X = new Float32Array(NM * 7), EV = new Float32Array(NE * 5), IKA = DV && new Float32Array(12), SH = new Float32Array(NM * 8);
export const RM = new Float64Array(NM * 9); // world frames of the masses (columns x y z), for the mesh generator (up vectors)
const S = ST, CT = LIMB, W = new Float64Array(16), Q = new Float64Array(NM * 9);
// static shapes: [hx, hy, hz, taper, kind, broken corners, parent]. Asymmetric: the R column heavier, R lintel lower and cracked, chunks gone from stele, lintels, head, L forearm, L plinth
const SD = [[5, 3.6, 2.5, 0.94, 2, 0, -1], [5.1, 3.55, 2.6, 0.94, 2, 0x20, 0], [4.6, 1.4, 3.1, 1, 0, 0x82, 1], [4.6, 1.45, 3.1, 1, 0, 0x11, 1], [2.1, 1.9, 2.2, 0.8, 3, 0x42, 1]];
for (let i = 0; i < 4; i++) { // limbs: upper, lower, plinth
  const a = i < 2, r = a ? (i ? 2.4 : 2) : 1.8, l = a ? LA : LG, hy = l / 2 + 0.05, p = i < 2 ? 2 + i : 0;
  SD.push([r, hy, r * (a ? 1 : 1.05), a ? 1.1 : 0.95, a ? 1 : 0, 0, p], [r * (a ? 1.15 : 1.1), hy, r * (a ? 1.15 : 1.2), 1.3, a ? 1 : 0, i == 0 ? 0x40 : 0, 5 + 3 * i], [a ? 2.3 : 1.8, 1, a ? 3.1 : 3.2, 1, 0, i == 0 ? 1 : 0, 6 + 3 * i]);
}
SD.forEach((d, i) => SH.set([...d.slice(0, 5), i * 7919 + 13, d[5], d[6]], i * 8));
let G = arenaGround;
const er = (x, z) => sq((x - CX) * (x - CX) + z * E * z * E); // the floor ring radius r (layout.js)
export function arenaGround(x, z) { const r = er(x, z); return r <= 25 ? 5.8 : 5.8 + 0.33 * mn(18, cei((r - 25) / 1.01)); }
export const setGround = (f) => { G = f; };
// HOT: everything below until the matching END marker must not allocate and takes no double arguments (V8 boxes those at calls it does not inline): inputs and results travel in S, CT, W.
// knot channel c at P = S[3] -> W[10 + c] (smootherstep between knots)
function kf(c) {
  const o = KO[c], n = KT[o]; let k = 1; const x = S[3];
  while (k < n - 1 && KT[o + 2 * k + 1] < x) k++;
  const t0 = KT[o + 2 * k - 1], v0 = KT[o + 2 * k], t1 = KT[o + 2 * k + 1], v1 = KT[o + 2 * k + 2]; let u = (x - t0) / (t1 - t0); u = u < 0 ? 0 : u > 1 ? 1 : u;
  W[10 + c] = v0 + (v1 - v0) * u * u * u * (u * (6 * u - 15) + 10);
}
// masses: Q rows (centre, x hint, y axis) -> orthonormal frame RM (columns x, y, z = x cross y), and the exported transform X (position + quaternion)
function build() {
  for (let i = 0; i < NM; i++) {
    const o = i * 9;
    let bx = Q[o + 6], by = Q[o + 7], bz = Q[o + 8], n = sq(bx * bx + by * by + bz * bz); bx /= n; by /= n; bz /= n;
    let ax = Q[o + 3], ay = Q[o + 4], az = Q[o + 5]; const d = ax * bx + ay * by + az * bz; ax -= d * bx; ay -= d * by; az -= d * bz; n = sq(ax * ax + ay * ay + az * az);
    if (n < 1e-6) { ax = by; ay = -bx; az = 0; n = sq(ax * ax + ay * ay); if (n < 1e-6) { ax = 1; ay = 0; n = 1; } }
    ax /= n; ay /= n; az /= n;
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx, tr = ax + by + cz;
    RM[o] = ax; RM[o + 1] = ay; RM[o + 2] = az; RM[o + 3] = bx; RM[o + 4] = by; RM[o + 5] = bz; RM[o + 6] = cx; RM[o + 7] = cy; RM[o + 8] = cz;
    let qx, qy, qz, qw;
    if (tr > 0) { const s = 2 * sq(1 + tr); qw = s / 4; qx = (bz - cy) / s; qy = (cx - az) / s; qz = (ay - bx) / s; }
    else if (ax > by && ax > cz) { const s = 2 * sq(1 + ax - by - cz); qw = (bz - cy) / s; qx = s / 4; qy = (ay + bx) / s; qz = (az + cx) / s; }
    else if (by > cz) { const s = 2 * sq(1 + by - ax - cz); qw = (cx - az) / s; qx = (ay + bx) / s; qy = s / 4; qz = (bz + cy) / s; }
    else { const s = 2 * sq(1 + cz - ax - by); qw = (ay - bx) / s; qx = (az + cx) / s; qy = (bz + cy) / s; qz = s / 4; }
    const k = i * 7; for (let j = 0; j < 3; j++) X[k + j] = Q[o + j]; X[k + 3] = qx; X[k + 4] = qy; X[k + 5] = qz; X[k + 6] = qw;
  }
}
// all masses from state. Returns 1 when a limb was over/under-extended (the body is nudged by S[40..] and the pass repeats)
function layout() {
  const h = S[6], fx = cos(h), fz = sin(h), lx = fz, lz = -fx;
  for (let c = 0; c < 5; c++) kf(c);
  const qT = W[10], qP = W[11], qF = W[12], qS = W[13], sh = W[14] * sin(S[3] * 420), qA = 1 - qS;
  // the torso set (stele halves, lintels, head) is laid out in BODY coordinates (forward, left, up) and turned into world rows by the loop below
  const pf = -3.3 * (1 - qF) + S[17], pm = S[16], py = S[9] + PY0 + (PY1 - PY0) * qP + S[10] + 0.15 * sh;
  const th = (4 + 58 * qT) * PI / 180 + S[10] * 0.01, c = cos(th), ay = sin(th), ro = pm * 0.03 + sh * 0.01, sp = 0.6 * (1 - qT), tf = pf + c * (LL + LH), tl = pm + sp, tu = py + ay * (LL + LH);
  Q[0] = pf + c * LL / 2; Q[1] = pm; Q[2] = py + ay * LL / 2; Q[9] = pf + c * (LL + LH / 2); Q[10] = tl; Q[11] = py + ay * (LL + LH / 2); // stele lower, upper (it slides sideways while it lies broken)
  Q[3] = Q[12] = 0; Q[4] = Q[13] = 1; Q[5] = Q[14] = ro; Q[6] = Q[15] = c; Q[7] = Q[16] = 0; Q[8] = Q[17] = ay;
  for (let k = 0; k < 2; k++) { // lintels: askew plates while lying (yawed and leaning), capping the stele when standing; the R one stays slipped lower and tilted
    const sd = k ? -1 : 1, q = 18 + 9 * k, dw = 1.2 + S[10] * 0.3 + 0.35 * (k ? qA : 0.5 * qA), dr = (k ? 0 : 0.7) * qA + (k ? 0.5 : 0), yw = (k ? -0.55 : 0.5) * qA + sh * 0.01, lq = (k ? 0.1 : 0.04) * qA + (k ? 0.04 : 0);
    Q[q] = tf + c * dw; Q[q + 1] = tl + 4.6 * sd; Q[q + 2] = tu + ay * dw - dr * c; Q[q + 3] = 0; Q[q + 4] = 1; Q[q + 5] = sd * lq; Q[q + 6] = c; Q[q + 7] = yw; Q[q + 8] = ay - lq * 0.5;
  }
  const yh = S[12], cy = cos(yh), cp = cos(S[13]), spp = sin(S[13]), ha = -2.3 + 0.9 * qS + S[10] * 0.3, hz = 0.2 + 2.7 * qS; // head: hangs in front of the lintels, turns and nods
  Q[36] = tf + c * ha + ay * hz; Q[37] = tl; Q[38] = tu + ay * ha - c * hz; Q[39] = sin(yh); Q[40] = cy; Q[41] = 0; Q[42] = -spp * cy; Q[43] = spp * sin(yh); Q[44] = cp;
  for (let i = 0; i < 15; i++) { const o = i * 3, a = Q[o], b = Q[o + 1], d = Q[o + 2], e = i % 3 ? 0 : 1; Q[o] = a * fx + b * lx + e * S[4]; Q[o + 1] = d; Q[o + 2] = a * fz + b * lz + e * S[5]; }
  S[39] = Q[37]; S[37] = Q[36]; S[38] = Q[38];
  const px = S[4] + fx * pf + lx * pm, pz = S[5] + fz * pf + lz * pm; // the pelvis (hips)
  for (let i = 0; i < 4; i++) {
    const sd = i & 1 ? -1 : 1, o = i * 12, arm = i < 2, l = arm ? LA : LG, yaw = CT[o + 8], gx = CT[o], gz = CT[o + 1], x = CT[o + 6];
    const gy = CT[o + 11] + (CT[o + 7] ? LIFT[i] * pw(sin(PI * x), 1.5) : 0), wy = gy + WY;
    let jx, jy, jz, pxx, pyy, pzz;
    if (arm) { // shoulder joint = under the outer end of its lintel; the elbow bends out (toppled column) when lying, back along the flank while rising, out a little when standing
      const k = 18 + 9 * (i & 1);
      jx = Q[k] - Q[k + 6] * 1.5 + lx * 3.8 * sd; jy = Q[k + 1] - Q[k + 7] * 1.5; jz = Q[k + 2] - Q[k + 8] * 1.5 + lz * 3.8 * sd;
      const bk = sin(PI * qT) * 0.9 + 0.3 * qT; pxx = lx * sd * (0.9 - 0.9 * bk + 0.3 * qT) - fx * (bk + 0.6 * qT); pyy = 0.2 * (1 - qT); pzz = lz * sd * (0.9 - 0.9 * bk + 0.3 * qT) - fz * (bk + 0.6 * qT);
    } else { // knees tuck up when lying, point forward when standing
      jx = px + lx * 2.9 * sd; jy = py - 0.9; jz = pz + lz * 2.9 * sd;
      pxx = fx * qP; pyy = 0.9 * (1 - qP); pzz = fz * qP;
    }
    // two equal bones joint -> elbow -> wrist, elbow toward the pole; raw distance and angle are logged for the tests
    const dx = gx - jx, dy = wy - jy, dz = gz - jz, d0 = sq(dx * dx + dy * dy + dz * dz) || 1e-9, dmx = 2 * l * DMF, dmn = 2 * l * sin(AMIN / 2), d = mn(dmx, mx(dmn, d0)), ux = dx / d0, uy = dy / d0, uz = dz / d0;
    if (DV) { IKA[3 * i] = d0; IKA[3 * i + 1] = 2 * asin(mn(1, d0 / (2 * l))); IKA[3 * i + 2] = d != d0 ? 1 : 0; }
    const e = pxx * ux + pyy * uy + pzz * uz; let nx = pxx - e * ux, ny = pyy - e * uy, nz = pzz - e * uz, nn = sq(nx * nx + ny * ny + nz * nz);
    if (nn < 1e-6) { nx = 0; ny = 1; nz = 0; nn = 1; }
    const a = d / 2, hk = sq(mx(0, l * l - a * a)) / nn;
    W[0] = jx; W[1] = jy; W[2] = jz; W[3] = jx + ux * a + nx * hk; W[4] = jy + uy * a + ny * hk; W[5] = jz + uz * a + nz * hk; W[6] = gx; W[7] = wy; W[8] = gz;
    for (let b = 0; b < 2; b++) { // upper and lower bone boxes: y from joint to joint, x horizontal across the bone (so local z stays near the vertical)
      const q = (5 + 3 * i + b) * 9, kx = W[3 * b], ky = W[3 * b + 1], kz = W[3 * b + 2], lx2 = W[3 * b + 3] - kx, ly2 = W[3 * b + 4] - ky, lz2 = W[3 * b + 5] - kz, ln = sq(lx2 * lx2 + ly2 * ly2 + lz2 * lz2);
      Q[q] = kx + lx2 / 2; Q[q + 1] = ky + ly2 / 2; Q[q + 2] = kz + lz2 / 2; Q[q + 3] = -lz2 + lx * 0.02 * ln; Q[q + 4] = 0; Q[q + 5] = lx2 + lz * 0.02 * ln; Q[q + 6] = lx2; Q[q + 7] = ly2; Q[q + 8] = lz2;
    }
    const q = (7 + 3 * i) * 9; // plinth flat on the ground, yawed as planted
    Q[q] = gx; Q[q + 1] = gy + 1; Q[q + 2] = gz; Q[q + 3] = sin(yaw); Q[q + 4] = 0; Q[q + 5] = -cos(yaw); Q[q + 6] = 0; Q[q + 7] = 1; Q[q + 8] = 0;
  }
  build();
  if (DV) { S[35] = py; let tp = 0; for (let i = 2; i < 5; i++) { const o = i * 9, h8 = i * 8; tp = mx(tp, Q[o + 1] + abs(RM[o + 1]) * SH[h8] + abs(RM[o + 4]) * SH[h8 + 1] + abs(RM[o + 7]) * SH[h8 + 2]); } S[36] = tp; }
}
// signed distance from the point W[0..2] to box i: W[9] = distance (negative inside), W[3..5] = closest / exit point, W[6..8] = outward normal
function bd(i) {
  const o = i * 9, h = i * 8, d0 = W[0] - Q[o], d1 = W[1] - Q[o + 1], d2 = W[2] - Q[o + 2];
  const a = RM[o] * d0 + RM[o + 1] * d1 + RM[o + 2] * d2, b = RM[o + 3] * d0 + RM[o + 4] * d1 + RM[o + 5] * d2, c = RM[o + 6] * d0 + RM[o + 7] * d1 + RM[o + 8] * d2;
  const hx = SH[h], hy = SH[h + 1], hz = SH[h + 2];
  let qa = mn(hx, mx(-hx, a)), qb = mn(hy, mx(-hy, b)), qc = mn(hz, mx(-hz, c)), ra = a - qa, rb = b - qb, rc = c - qc, d = sq(ra * ra + rb * rb + rc * rc);
  if (d == 0) { // inside: leave through the nearest face
    const ea = hx - abs(a), eb = hy - abs(b), ec = hz - abs(c);
    if (ea <= eb && ea <= ec) { ra = a < 0 ? -1 : 1; qa = hx * ra; rb = rc = 0; d = -ea; }
    else if (eb <= ec) { rb = b < 0 ? -1 : 1; qb = hy * rb; ra = rc = 0; d = -eb; }
    else { rc = c < 0 ? -1 : 1; qc = hz * rc; ra = rb = 0; d = -ec; }
  } else { ra /= d; rb /= d; rc /= d; }
  W[3] = Q[o] + RM[o] * qa + RM[o + 3] * qb + RM[o + 6] * qc; W[4] = Q[o + 1] + RM[o + 1] * qa + RM[o + 4] * qb + RM[o + 7] * qc; W[5] = Q[o + 2] + RM[o + 2] * qa + RM[o + 5] * qb + RM[o + 8] * qc;
  W[6] = RM[o] * ra + RM[o + 3] * rb + RM[o + 6] * rc; W[7] = RM[o + 1] * ra + RM[o + 4] * rb + RM[o + 7] * rc; W[8] = RM[o + 2] * ra + RM[o + 5] * rb + RM[o + 8] * rc; W[9] = d;
}
// horizontal distance from the ground point (S[24], S[25]) to the nearest mass (45 sample points per box: the 3 x 5 x 3 lattice of its extents) -> S[30]
function nr() {
  let m = 1e9;
  for (let i = 0; i < NM; i++) {
    const o = i * 9, h = i * 8;
    for (let a = -1; a <= 1; a++) for (let b = -2; b <= 2; b++) for (let c = -1; c <= 1; c++) {
      const u = a * SH[h], v = b * SH[h + 1] / 2, w = c * SH[h + 2], dx = Q[o] + RM[o] * u + RM[o + 3] * v + RM[o + 6] * w - S[24], dz = Q[o + 2] + RM[o + 2] * u + RM[o + 5] * v + RM[o + 8] * w - S[25];
      m = mn(m, dx * dx + dz * dz);
    }
  }
  S[30] = sq(m);
}
function cl() { // any mass closer than SAFE to a walker capsule sphere?
  for (let k = 0; k < 3; k++) for (let i = 0; i < NM; i++) { W[0] = S[24]; W[1] = S[43] + SPH[k]; W[2] = S[25]; bd(i); if (W[9] < SAFE + 0.3) return 1; }
  return 0;
}
function plan(i, walk) { // landing spot of limb i: home at the predicted pose (+ stride when walking), kept off the walker and inside the floor; S[45] = step length
  const hp = S[6], fx = cos(hp), fz = sin(hp), lx = fz, lz = -fx, sd = i & 1 ? -1 : 1, hn = HN[i] + (walk ? 1.9 : 0), hm = sd * HM[i], o = i * 12;
  let tx = S[4] + S[7] * 0.7 + fx * hn + lx * hm, tz = S[5] + S[8] * 0.7 + fz * hn + lz * hm;
  const rw = S[30] > 9.3 ? 12 : 3.6, dx = tx - S[24], dz = tz - S[25], dd = sq(dx * dx + dz * dz);
  if (dd < rw) { tx = S[24] + (dd ? dx / dd : 1) * rw; tz = S[25] + (dd ? dz / dd : 0) * rw; }
  const rr = er(tx, tz); if (rr > RC) { tx = CX + (tx - CX) * RC / rr; tz = tz * RC / rr; }
  CT[o + 4] = tx; CT[o + 5] = tz; CT[o + 10] = hp;
  S[45] = sq((tx - CT[o]) * (tx - CT[o]) + (tz - CT[o + 1]) * (tz - CT[o + 1]));
}
function plant(i) {
  const o = i * 12, n = S[29]++ % NE * 5, d = sq((CT[o + 4] - CT[o + 2]) * (CT[o + 4] - CT[o + 2]) + (CT[o + 5] - CT[o + 3]) * (CT[o + 5] - CT[o + 3])), st = 0.7 + 0.3 * mn(1, d / 4);
  CT[o] = CT[o + 4]; CT[o + 1] = CT[o + 5]; CT[o + 8] = CT[o + 10]; CT[o + 7] = 0; CT[o + 6] = 0; CT[o + 11] = G(CT[o], CT[o + 1]); S[26] = -1;
  EV[n] = CT[o]; EV[n + 1] = CT[o + 11]; EV[n + 2] = CT[o + 1]; EV[n + 3] = S[0]; EV[n + 4] = st; S[11] -= st * 2;
}
// begin a swing of limb i (from where it stands to the spot plan() chose)
function lift(i) { const o = i * 12; CT[o + 2] = CT[o]; CT[o + 3] = CT[o + 1]; CT[o + 9] = CT[o + 8]; CT[o + 6] = 0; CT[o + 7] = 1; S[26] = i; }
// place limb i's contact on its swing curve at progress CT[o + 6] (a half-cosine: the lifted column swings slowly and sets down gently)
function swing(i) {
  const o = i * 12, x = CT[o + 6], f = (1 - cos(PI * x)) / 2, yd = CT[o + 10] - CT[o + 9];
  CT[o] = CT[o + 2] + (CT[o + 4] - CT[o + 2]) * f; CT[o + 1] = CT[o + 3] + (CT[o + 5] - CT[o + 3]) * f; CT[o + 8] = CT[o + 9] + (yd - TAU * rnd(yd / TAU)) * f; CT[o + 11] = G(CT[o], CT[o + 1]);
}
// advance the giant by dt seconds with the walker's FEET at (wx, wy, wz); rewrites X. A walker within 1.5 m of any mass freezes the rise, swings, turning and body travel.
export function step(dt, wx, wy, wz) {
  S[0] += dt; S[24] = wx; S[43] = wy; S[25] = wz;
  const mode = S[1];
  let dm = dt;
  if (mode > 0 && cl()) dm = 0;
  if (mode == 1) for (let k = 0; k < 4; k++) { const i = RS[k][0], o = i * 12; if (CT[o + 7] && CT[o + 6] >= 0.8 && (CT[o + 4] - wx) * (CT[o + 4] - wx) + (CT[o + 5] - wz) * (CT[o + 5] - wz) < 13.7) dm = 0; } // hover above a landing spot near the walker
  S[28] = dm ? 0 : 1;
  if (!dm) S[7] = S[8] = S[18] = S[19] = 0;
  if (mode == 0) { if (er(wx, wz) < WR) { S[1] = 1; DV && (S[2] = S[0]); } }
  else if (mode == 1) {
    S[3] = mn(1, S[3] + dm / TRISE);
    for (let k = 0; k < 4; k++) { // the columns and feet draw in one at a time, each over its own window of the rise
      const i = RS[k][0], o = i * 12, x = (S[3] - RS[k][1]) / (RS[k][2] - RS[k][1]);
      if (x < 0 || x >= 1 && !CT[o + 7]) continue;
      if (!CT[o + 7]) { nr(); plan(i, 0); lift(i); }
      CT[o + 6] = mn(1, x); swing(i);
      if (x >= 1) plant(i);
    }
    if (S[3] >= 1) { S[1] = 2; S[27] = 0; S[11] -= 2.5; } // the final lift ends with a sag: the whole body (lintels, head) settles
  } else {
    S[27] += dm;
    const bx = at2(wz - S[5], wx - S[4]), err = bx - S[6] - TAU * rnd((bx - S[6]) / TAU), hb = at2(wz - S[38], wx - S[37]), dist = sq((wx - S[37]) * (wx - S[37]) + (wz - S[38]) * (wz - S[38]));
    nr();
    // head: eased angular speed (yaw <= 22 deg/s, accel <= 30 deg/s^2; pitch slower), limits yaw +-75, pitch -35..+15 deg relative to the body
    const hr = hb - S[6];
    for (let k = 0; k < 2; k++) { const lo = k ? -0.61 : -1.309, hi = k ? 0.26 : 1.309, v = k ? 0.2 : 0.384, ac = k ? 0.3 : 0.52, ta = mn(hi, mx(lo, k ? at2(wy + 1.5 - S[39], dist) : hr - TAU * rnd(hr / TAU))); S[14 + k] += mn(ac * dm, mx(-ac * dm, mn(v, mx(-v, 1.2 * (ta - S[12 + k]))) - S[14 + k])); S[12 + k] = mn(hi, mx(lo, S[12 + k] + S[14 + k] * dm)); }
    const turn = abs(err) > 0.05, fwd = S[30] > 10.7 && abs(err) < 0.45, aw = S[27] > 2.5, a = S[26];
    S[34] = aw && (turn || fwd) ? 1 : 0;
    if (a >= 0) {
      const o = a * 12;
      if (!(CT[o + 6] >= 0.8 && sq((CT[o + 4] - wx) * (CT[o + 4] - wx) + (CT[o + 5] - wz) * (CT[o + 5] - wz)) < 3.7)) CT[o + 6] = mn(1, CT[o + 6] + dm / TS); // hover above a landing spot within 3.7 m of the walker (never plants < 3 m)
      swing(a);
      if (CT[o + 6] >= 1) plant(a);
    } else if (S[34] && dm && S[32] >= SLOT && S[54] > 1.3) {
      const i = ORD[S[31]++ & 3]; // one limb per slot; a limb with nothing to do passes its slot (keeps the 4-slot cycle)
      S[32] = 0; plan(i, fwd);
      if (S[45] > 0.35) lift(i);
    }
    S[32] += dm; S[54] = S[34] ? S[54] + dm : 0; // a lift needs the lean to have been on for 1.3 s
    S[1] = !aw ? 2 : S[26] >= 0 || S[34] ? 3 : 4;
    if (turn && aw) { const r = RATE * dm * (0.25 + 0.75 * (S[26] >= 0 ? sin(PI * CT[S[26] * 12 + 6]) : 0)); S[6] += mn(r, mx(-r, err)); }
    // body origin: critically damped (w 1.1) toward the mean of what the planted limbs imply: it surges after each plant
    const fx = cos(S[6]), fz = sin(S[6]), lx = fz, lz = -fx;
    let tx = 0, tz = 0, np = 0, gy = 0;
    for (let i = 0; i < 4; i++) {
      const o = i * 12, hm = (i & 1 ? -1 : 1) * HM[i];
      if (!CT[o + 7]) { tx += CT[o] - fx * HN[i] - lx * hm; tz += CT[o + 1] - fz * HN[i] - lz * hm; gy += CT[o + 11]; np++; }
    }
    S[9] += (gy / np - S[9]) * (1 - ex(-3 * dt));
    S[18] += (1.21 * (tx / np - S[4]) - 2.2 * S[18]) * dm; S[4] += S[18] * dm; S[19] += (1.21 * (tz / np - S[5]) - 2.2 * S[19]) * dm; S[5] += S[19] * dm;
    S[7] = S[18]; S[8] = S[19];
    // the whole body leans onto the other three before a limb lifts (and while it swings; from mid-swing on, toward the next limb's support): critically damped (w 3.5), idle = a slow sway; 
    const sw = S[26], nx = sw >= 0 && CT[sw * 12 + 6] < 0.55 ? sw : ORD[S[31] & 3], on = S[34] || sw >= 0, sd = nx & 1 ? -1 : 1;
    S[52] += (12.25 * ((on ? -1.4 * sd : 0.7 * sin(S[0] * 0.45)) - S[16]) - 7 * S[52]) * dt; S[16] += S[52] * dt; S[53] += (12.25 * ((on ? (nx < 2 ? -1.3 : 1.2) : 0) - S[17]) - 7 * S[53]) * dt; S[17] += S[53] * dt;
  }
  // vertical sag spring: ~0.5 m dip on each footfall, damped (w 3, zeta .3)
  S[11] += (-9 * S[10] - 1.8 * S[11]) * dt; S[10] += S[11] * dt;
  layout();
}
// collide: reg = Float64Array [cx, cz, semi x, semi z], the ground region the walker may be in. p = feet [x, y, z]. Returns 0 resolved / 1 unresolved.
function ee(p, reg) { return ((p[0] - reg[0]) / reg[2]) * ((p[0] - reg[0]) / reg[2]) + ((p[2] - reg[1]) / reg[3]) * ((p[2] - reg[1]) / reg[3]); }
export function collide(p, reg) {
  const in0 = ee(p, reg) <= 1;
  for (let it = 0; it < 40; it++) {
    let mv = 0;
    for (let k = 0; k < 3; k++) for (let i = 0; i < NM; i++) {
      W[0] = p[0]; W[1] = p[1] + SPH[k]; W[2] = p[2]; bd(i);
      const pen = 0.3 - W[9];
      if (pen <= 1e-4) continue;
      const hl = sq(W[6] * W[6] + W[8] * W[8]); mv = 1;
      if (hl > 0.3) { const s = (pen + 1e-3) / hl; p[0] += W[6] / hl * s; p[2] += W[8] / hl * s; } // prefer a horizontal push
      else if (W[7] > 0) p[1] += pen + 1e-3; // on top of a mass: lift
      else { const dx = p[0] - Q[i * 9], dz = p[2] - Q[i * 9 + 2], l = sq(dx * dx + dz * dz) || 1, m = mx(pen, 0.5); p[0] += dx / l * m; p[2] += dz / l * m; } // underneath: walk out sideways
      const g = G(p[0], p[2]); if (p[1] < g) p[1] = g;
      const r = sq(ee(p, reg));
      if (in0 && r > 1) { p[0] = reg[0] + (p[0] - reg[0]) / r; p[2] = reg[1] + (p[2] - reg[1]) / r; }
    }
    if (!mv) return 0;
  }
  return 1; // 40 passes and still pushing: unresolved
}
// END HOT
export function near(x, z) { S[24] = x; S[25] = z; nr(); return S[30]; }
export function reset() {
  S.fill(0); CT.fill(0); EV.fill(0); DV && IKA.fill(0);
  S[4] = 119.8; S[6] = PI; S[9] = G(119.8, 0); S[26] = -1;
  for (let i = 0; i < 4; i++) { // dormant contacts: the columns lie back along the flanks, the feet behind the pelvis
    const o = i * 12, hm = (i & 1 ? -1 : 1) * HM[i];
    CT[o] = S[4] - DN[i]; CT[o + 1] = hm; CT[o + 8] = PI; CT[o + 9] = PI; CT[o + 10] = PI; CT[o + 11] = G(CT[o], CT[o + 1]);
  }
  layout();
}
export function seek(t, wx, wy, wz) {
  reset();
  const n = Math.floor(t / DT + 1e-9);
  for (let i = 0; i < n; i++) step(DT, wx, wy, wz);
  const r = t - n * DT; if (r > 1e-9) step(r, wx, wy, wz);
}
reset();
