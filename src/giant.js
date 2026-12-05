// THE STONE GIANT, pure animation core (no DOM, no GPU; Node-importable). All state lives in typed arrays, the per-frame functions allocate nothing.
// A ~26 m figure made of the arena's own masonry, on four points (hands + feet). DORMANT = a low ridge of blocks at the east end of the floor.
// API: reset(); step(dt, wx, wy, wz) (walker FEET position, advances state and rewrites X); seek(T, wx, wy, wz) (reset + fixed 1/60 s steps to absolute time T, bit-reproducible);
//   collide(p, reg) pushes the walker capsule (feet p[0..2], 3 spheres R .3 at +.3/.9/1.5) out of every mass, returns 0 resolved / 1 unresolved (caller freezes the giant);
//   near(x, z) horizontal distance from a ground point to the nearest mass (also left in ST[I.NEAR]); setGround(f) swaps the (x,z)->y ground; arenaGround is the analytic default.
// FLOOR: layout.js tiers are a RING in r = hypot(x - 108, z * 45/35), run 34.1 +- 9.1 => the FLAT floor is r < 25 (semi-axes x 25, z 19.44), y 5.8.
//   WAKE when the walker is at r < 24 (1 m inside the floor edge). The arena respawn rs = (84.4, -6.3) has r = 24.94, so it is JUST BEFORE the wake zone.
// X  Float32Array(17 * 7): per mass world px, py, pz, qx, qy, qz, qw (box local axes = columns of the rotation; local y runs along bones / the stele axis).
// SH Float32Array(17 * 8): per mass hx, hy, hz (box half extents, m), taper (0..1, far-end size ratio), kind (0 slab, 1 drum, 2 stele, 3 hood), seed (int), broken (bit b = corner
//   (b&1 ? +x : -x, b&2 ? +y : -y, b&4 ? +z : -z), the renderer bites a chunk ~0.4 of the half extents off it), parent mass index (-1 root).
// EV Float32Array(8 * 5): ring of footfalls x, y, z, time, strength (0..1); ST[iEVN] counts all of them (slot = count % 8).
// ST Float64Array: state (slot names in the exported I; modes MODE_* 0 dormant 1 rise 2 aware 3 walk 4 hold). LIMB Float64Array(4 * 12): per limb (0 handL, 1 handR, 2 footL, 3 footR)
//   x, z, swing start x, z, target x, z, swing progress s, swinging, yaw, yaw0, yaw1, ground y under it. Footfall = EV entry when a swing lands.
// IKA Float32Array(12): per limb raw (unclamped) joint-to-target distance, interior elbow/knee angle, clamped flag.
// Masses: 0 torsoLo 1 torsoHi 2 shoulderL 3 shoulderR 4 head; limb i: upper 5+3i, lower 6+3i, hand/foot slab 7+3i (L arm 5-7, R arm 8-10, L leg 11-13, R leg 14-16).
const NM = 17, NE = 8, DT = 1 / 60, PI = Math.PI, E = 45 / 35, CX = 108, RC = 22, WR = 24, TRISE = 12, SAFE = 1.5, TAU = 2 * PI, mn = Math.min, mx = Math.max, { sqrt: sq, sin, cos, atan2: at2, abs, round: rnd, exp: ex, asin, pow: pw, ceil: cei } = Math;
const LL = 7.5, LH = 7.5, LA = 12.5, LG = 5.5, DMF = 0.985, AMIN = 0.5236, ORD = [0, 3, 1, 2], TS = [1.45, 1.45, 1.35, 1.35], LIFT = [2.8, 2.8, 1.5, 1.5], SPH = [0.3, 0.9, 1.5];
const HN = [12.5, 12.5, 0, 0], HM = [10.5, 10.5, 3.5, 3.5], SLOT = 1 / 0.15 / 4, RATE = 6 * PI / 180, WN = new Float64Array([0, 0.45, 0.15, 0.6, 0.3, 0.85, 0.7, 1]);
export const [MODE_DORMANT, MODE_RISE, MODE_AWARE, MODE_WALK, MODE_HOLD] = [0, 1, 2, 3, 4];
export const JLIM = [AMIN, 2 * asin(DMF)]; // elbow/knee interior angle limits (rad)
const iT = 0, iM = 1, iTR = 2, iP = 3, iOX = 4, iOZ = 5, iH = 6, iVX = 7, iVZ = 8, iGA = 9, iSGY = 10, iSGV = 11, iHY = 12, iHP = 13, iHYV = 14, iHPV = 15, iSHM = 16, iSHN = 17, iSMV = 18, iSNV = 19, iLX = 20, iLZ = 21, iHLX = 22, iHLZ = 23;
const iWX = 24, iWZ = 25, iSWL = 26, iAW = 27, iFRZ = 28, iEVN = 29, iNEAR = 30, iORD = 31, iSLOT = 32, iNEED = 34, iPY = 35, iHT = 36, iHX = 37, iHZ = 38, iHDY = 39, iCX = 40, iCY = 41, iCZ = 42, iWY = 43, iERR = 44, iPD = 45;
// state slots for the page and the tests (tree-shaken when unused): time, mode, rise progress 0..1, body origin x z, heading, head yaw / pitch relative to the body, swinging limb (-1 none), freeze flag, footfall count, nearest-mass distance, pelvis y, head top y
export const I = { T: iT, MODE: iM, TR: iTR, P: iP, OX: iOX, OZ: iOZ, H: iH, VX: iVX, VZ: iVZ, GA: iGA, SGY: iSGY, HY: iHY, HP: iHP, WX: iWX, WZ: iWZ, SWL: iSWL, AW: iAW, FRZ: iFRZ, EVN: iEVN, NEAR: iNEAR, NEED: iNEED, PY: iPY, HTOP: iHT, HX: iHX, HZ: iHZ, HDY: iHDY, WY: iWY };
export const ST = new Float64Array(48), LIMB = new Float64Array(48), X = new Float32Array(NM * 7), EV = new Float32Array(NE * 5), IKA = new Float32Array(12), SH = new Float32Array(NM * 8);
const S = ST, CT = LIMB, RM = new Float64Array(NM * 9), CC = new Float64Array(NM * 3), Q = new Float64Array(NM * 9), W = new Float64Array(16), QW = new Float64Array(4);
// static shapes: [hx, hy, hz, taper, kind, broken corners, parent]; asymmetric: R arm and R shoulder heavier / lower, chunks gone from torso, head, L forearm, R shoulder, L hand
const SD = [[2.6, 3.9, 1.9, 0.9, 2, 0, -1], [2.3, 3.9, 1.7, 0.8, 2, 0x88, 0], [3.2, 1.1, 2.2, 0, 0, 0, 1], [3, 1.1, 2.1, 0, 0, 0x21, 1], [1.5, 2, 1.7, 0.7, 3, 0x42, 1]];
for (let i = 0; i < 4; i++) { // limbs: upper, lower, slab
  const a = i < 2, r = a ? (i ? 2 : 1.5) : 2, hy = (a ? LA : LG) / 2 + 0.05, p = i < 2 ? 2 + i : 0;
  SD.push([r, hy, a ? r : r * 0.8, 0.85, a ? 1 : 0, 0, p], [r * 0.75, hy, a ? r * 0.75 : r * 0.7, 0.85, a ? 1 : 0, i == 0 ? 0x40 : 0, 5 + 3 * i], [a ? (i ? 2 : 1.6) : 1.9, a ? 0.8 : 0.7, a ? (i ? 1.8 : 1.5) : 2.5, 0, 0, i == 0 ? 1 : 0, 6 + 3 * i]);
}
SD.forEach((d, i) => SH.set([d[0], d[1], d[2], d[3], d[4], i * 7919 + 13, d[5], d[6]], i * 8));
let G = arenaGround;
export function arenaGround(x, z) { const r = sq((x - CX) * (x - CX) + z * E * z * E); return r <= 25 ? 5.8 : 5.8 + 0.33 * mn(18, cei((r - 25) / 1.01)); }
export const setGround = (f) => { G = f; };
// HOT: everything below until the matching END marker must not allocate and takes no double arguments (V8 boxes those at calls it does not inline): inputs and results travel in S, CT, W.
// masses: Q rows (centre, x hint, y axis) -> orthonormal frame RM (columns x, y, z = x cross y), centre CC and the exported transform X (position + quaternion)
function build() {
  for (let i = 0; i < NM; i++) {
    const o = i * 9;
    let bx = Q[o + 6], by = Q[o + 7], bz = Q[o + 8], n = sq(bx * bx + by * by + bz * bz); bx /= n; by /= n; bz /= n;
    let ax = Q[o + 3], ay = Q[o + 4], az = Q[o + 5]; const d = ax * bx + ay * by + az * bz; ax -= d * bx; ay -= d * by; az -= d * bz; n = sq(ax * ax + ay * ay + az * az);
    if (n < 1e-6) { ax = by; ay = -bx; az = 0; n = sq(ax * ax + ay * ay); if (n < 1e-6) { ax = 1; ay = 0; n = 1; } }
    ax /= n; ay /= n; az /= n;
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx, tr = ax + by + cz;
    RM[o] = ax; RM[o + 1] = ay; RM[o + 2] = az; RM[o + 3] = bx; RM[o + 4] = by; RM[o + 5] = bz; RM[o + 6] = cx; RM[o + 7] = cy; RM[o + 8] = cz;
    CC[i * 3] = Q[o]; CC[i * 3 + 1] = Q[o + 1]; CC[i * 3 + 2] = Q[o + 2];
    let qx, qy, qz, qw;
    if (tr > 0) { const s = 2 * sq(1 + tr); qw = s / 4; qx = (bz - cy) / s; qy = (cx - az) / s; qz = (ay - bx) / s; }
    else if (ax > by && ax > cz) { const s = 2 * sq(1 + ax - by - cz); qw = (bz - cy) / s; qx = s / 4; qy = (ay + bx) / s; qz = (az + cx) / s; }
    else if (by > cz) { const s = 2 * sq(1 + by - ax - cz); qw = (cx - az) / s; qx = (ay + bx) / s; qy = s / 4; qz = (bz + cy) / s; }
    else { const s = 2 * sq(1 + cz - ax - by); qw = (ay - bx) / s; qx = (az + cx) / s; qy = (bz + cy) / s; qz = s / 4; }
    const k = i * 7; X[k] = Q[o]; X[k + 1] = Q[o + 1]; X[k + 2] = Q[o + 2]; X[k + 3] = qx; X[k + 4] = qy; X[k + 5] = qz; X[k + 6] = qw;
  }
}
// all masses from state. Returns 1 when a limb was over/under-extended (the body is nudged by S[iCX..] and the pass repeats)
function layout() {
  const p = S[iP], h = S[iH], fx = cos(h), fz = sin(h), lx = fz, lz = -fx;
  for (let k = 0; k < 4; k++) { let x = (p - WN[2 * k]) / (WN[2 * k + 1] - WN[2 * k]); x = x < 0 ? 0 : x > 1 ? 1 : x; QW[k] = x * x * x * (x * (6 * x - 15) + 10); } // smootherstep windows: shoulders, pelvis, torso, head
  const qS = QW[0], qP = QW[1], qT = QW[2], qH = QW[3];
  const br = sin(S[iT] * 0.8) * (0.03 + 0.1 * qP), pf = -10 * (1 - qP) + S[iSHN], pm = S[iSHM];
  const px = S[iOX] + fx * pf + lx * pm + S[iCX], pz = S[iOZ] + fz * pf + lz * pm + S[iCZ], py = S[iGA] + 1.95 + 6.05 * qP + S[iSGY] + br + S[iCY];
  const th = (6 + 61 * qT) * PI / 180 + S[iSGY] * 0.01, c = cos(th), s = sin(th), a1x = c * fx, a1z = c * fz;
  const p1x = px + a1x * LL, p1y = py + s * LL, p1z = pz + a1z * LL;
  let ax = a1x * LH + S[iLX], ay = s * LH, az = a1z * LH + S[iLZ]; const n = sq(ax * ax + ay * ay + az * az); ax /= n; ay /= n; az /= n;
  const tx = p1x + ax * LH, ty = p1y + ay * LH, tz = p1z + az * LH, dL = (1 - qS) * 0.5, dR = dL + 1.3 * qS;
  Q[0] = px + a1x * LL / 2; Q[1] = py + s * LL / 2; Q[2] = pz + a1z * LL / 2; Q[3] = lx; Q[4] = 0; Q[5] = lz; Q[6] = a1x; Q[7] = s; Q[8] = a1z; // torso lower
  Q[9] = p1x + ax * LH / 2; Q[10] = p1y + ay * LH / 2; Q[11] = p1z + az * LH / 2; Q[12] = lx; Q[13] = 0; Q[14] = lz; Q[15] = ax; Q[16] = ay; Q[17] = az; // torso upper
  Q[18] = tx + ax * 1.1 + lx * 4.7; Q[19] = ty + ay * 1.1 - dL; Q[20] = tz + az * 1.1 + lz * 4.7; Q[21] = lx; Q[22] = 0; Q[23] = lz; Q[24] = ax; Q[25] = ay; Q[26] = az; // shoulder slabs
  Q[27] = tx + ax * 1.1 - lx * 4.5; Q[28] = ty + ay * 1.1 - dR; Q[29] = tz + az * 1.1 - lz * 4.5; Q[30] = lx; Q[31] = 0; Q[32] = lz; Q[33] = ax; Q[34] = ay; Q[35] = az;
  const hh = h + S[iHY], hc = cos(hh), hs = sin(hh), cp = cos(S[iHP]), sp = sin(S[iHP]), hy = ty + 2 - (1 - qH) * 3.2;
  Q[36] = tx + S[iHLX]; Q[37] = hy; Q[38] = tz + S[iHLZ]; Q[39] = hs; Q[40] = 0; Q[41] = -hc; Q[42] = -hc * sp; Q[43] = cp; Q[44] = -hs * sp; // head
  S[iHT] = hy + 2; S[iHX] = tx + S[iHLX]; S[iHZ] = tz + S[iHLZ]; S[iHDY] = hy; S[iPY] = py;
  let vx = 0, vy = 0, vz = 0, nv = 0;
  for (let i = 0; i < 4; i++) {
    const sd = i & 1 ? -1 : 1, o = i * 12, arm = i < 2, l = arm ? LA : LG, yaw = CT[o + 8], gx = CT[o], gz = CT[o + 1];
    const gy = CT[o + 11] + (CT[o + 7] ? LIFT[i] * sin(PI * pw(CT[o + 6], 0.8)) : 0), wy = gy + (arm ? 1.6 : 1.4);
    let jx, jy, jz, pxx, pyy, pzz;
    if (arm) { // shoulder joint = the outer, lower end of its slab; elbows bend out/back when folded, out/up when standing
      const cx = tx + ax * 1.1 + (sd > 0 ? lx * 4.7 : -lx * 4.5), cy = ty + ay * 1.1 - (sd > 0 ? dL : dR), cz = tz + az * 1.1 + (sd > 0 ? lz * 4.7 : -lz * 4.5);
      jx = cx - ax * 1.1 + lx * 1.3 * sd; jy = cy - ay * 1.1; jz = cz - az * 1.1 + lz * 1.3 * sd;
      pxx = lx * sd * (0.55 + 0.45 * qT) - fx * (0.85 - 0.6 * qT); pyy = 0.26 + 0.34 * qT; pzz = lz * sd * (0.55 + 0.45 * qT) - fz * (0.85 - 0.6 * qT);
    } else { // knees splay when lying, point forward when standing
      jx = px + lx * 2.6 * sd; jy = py; jz = pz + lz * 2.6 * sd;
      pxx = lx * sd * (0.7 - 0.4 * qP) + fx * qP; pyy = 0.2; pzz = lz * sd * (0.7 - 0.4 * qP) + fz * qP;
    }
    // two equal bones joint -> elbow -> wrist, elbow toward the pole; raw distance and angle are logged for the tests
    const dx = gx - jx, dy = wy - jy, dz = gz - jz, d0 = sq(dx * dx + dy * dy + dz * dz) || 1e-9, dmx = 2 * l * DMF, dmn = 2 * l * sin(AMIN / 2), d = mn(dmx, mx(dmn, d0)), ux = dx / d0, uy = dy / d0, uz = dz / d0;
    IKA[3 * i] = d0; IKA[3 * i + 1] = 2 * asin(mn(1, d0 / (2 * l))); IKA[3 * i + 2] = d != d0 ? 1 : 0;
    const e = pxx * ux + pyy * uy + pzz * uz; let nx = pxx - e * ux, ny = pyy - e * uy, nz = pzz - e * uz, nn = sq(nx * nx + ny * ny + nz * nz);
    if (nn < 1e-6) { nx = 0; ny = 1; nz = 0; nn = 1; }
    const a = d / 2, hk = sq(mx(0, l * l - a * a)) / nn;
    W[0] = jx; W[1] = jy; W[2] = jz; W[3] = jx + ux * a + nx * hk; W[4] = jy + uy * a + ny * hk; W[5] = jz + uz * a + nz * hk; W[6] = gx; W[7] = wy; W[8] = gz;
    for (let b = 0; b < 2; b++) { // upper and lower bone boxes: y from joint to joint, x horizontal across the bone (so local z stays near the vertical)
      const q = (5 + 3 * i + b) * 9, kx = W[3 * b], ky = W[3 * b + 1], kz = W[3 * b + 2], lx2 = W[3 * b + 3] - kx, ly2 = W[3 * b + 4] - ky, lz2 = W[3 * b + 5] - kz, ln = sq(lx2 * lx2 + ly2 * ly2 + lz2 * lz2);
      Q[q] = kx + lx2 / 2; Q[q + 1] = ky + ly2 / 2; Q[q + 2] = kz + lz2 / 2; Q[q + 3] = -lz2 + lx * 0.02 * ln; Q[q + 4] = 0; Q[q + 5] = lx2 + lz * 0.02 * ln; Q[q + 6] = lx2; Q[q + 7] = ly2; Q[q + 8] = lz2;
    }
    const q = (7 + 3 * i) * 9; // hand / foot slab flat on the ground, yawed as planted
    Q[q] = gx; Q[q + 1] = gy + (arm ? 0.8 : 0.7); Q[q + 2] = gz; Q[q + 3] = sin(yaw); Q[q + 4] = 0; Q[q + 5] = -cos(yaw); Q[q + 6] = 0; Q[q + 7] = 1; Q[q + 8] = 0;
    const g = d0 > dmx ? (d0 - dmx) / d0 : d0 < dmn ? (d0 - dmn) / d0 : 0;
    if (g) { vx += dx * g; vy += dy * g; vz += dz * g; nv++; }
  }
  build();
  if (nv) { S[iCX] += vx / nv; S[iCY] += vy / nv; S[iCZ] += vz / nv; return 1; }
  return 0;
}
function pose() { S[iCX] = S[iCY] = S[iCZ] = 0; for (let k = 0; k < 4 && layout(); k++); }
// signed distance from the point W[0..2] to box i: W[9] = distance (negative inside), W[3..5] = closest / exit point, W[6..8] = outward normal
function bd(i) {
  const o = i * 9, q = i * 3, h = i * 8, d0 = W[0] - CC[q], d1 = W[1] - CC[q + 1], d2 = W[2] - CC[q + 2];
  const a = RM[o] * d0 + RM[o + 1] * d1 + RM[o + 2] * d2, b = RM[o + 3] * d0 + RM[o + 4] * d1 + RM[o + 5] * d2, c = RM[o + 6] * d0 + RM[o + 7] * d1 + RM[o + 8] * d2;
  const hx = SH[h], hy = SH[h + 1], hz = SH[h + 2];
  let qa = mn(hx, mx(-hx, a)), qb = mn(hy, mx(-hy, b)), qc = mn(hz, mx(-hz, c)), ra = a - qa, rb = b - qb, rc = c - qc, d = sq(ra * ra + rb * rb + rc * rc);
  if (d == 0) { // inside: leave through the nearest face
    const ea = hx - abs(a), eb = hy - abs(b), ec = hz - abs(c);
    if (ea <= eb && ea <= ec) { ra = a < 0 ? -1 : 1; qa = hx * ra; rb = rc = 0; d = -ea; }
    else if (eb <= ec) { rb = b < 0 ? -1 : 1; qb = hy * rb; ra = rc = 0; d = -eb; }
    else { rc = c < 0 ? -1 : 1; qc = hz * rc; ra = rb = 0; d = -ec; }
  } else { ra /= d; rb /= d; rc /= d; }
  W[3] = CC[q] + RM[o] * qa + RM[o + 3] * qb + RM[o + 6] * qc; W[4] = CC[q + 1] + RM[o + 1] * qa + RM[o + 4] * qb + RM[o + 7] * qc; W[5] = CC[q + 2] + RM[o + 2] * qa + RM[o + 5] * qb + RM[o + 8] * qc;
  W[6] = RM[o] * ra + RM[o + 3] * rb + RM[o + 6] * rc; W[7] = RM[o + 1] * ra + RM[o + 4] * rb + RM[o + 7] * rc; W[8] = RM[o + 2] * ra + RM[o + 5] * rb + RM[o + 8] * rc; W[9] = d;
}
// horizontal distance from the ground point (S[iWX], S[iWZ]) to the nearest mass (45 sample points per box: the 3 x 5 x 3 lattice of its extents) -> S[iNEAR]
function nr() {
  let m = 1e9;
  for (let i = 0; i < NM; i++) {
    const o = i * 9, q = i * 3, h = i * 8;
    for (let a = -1; a <= 1; a++) for (let b = -2; b <= 2; b++) for (let c = -1; c <= 1; c++) {
      const u = a * SH[h], v = b * SH[h + 1] / 2, w = c * SH[h + 2], dx = CC[q] + RM[o] * u + RM[o + 3] * v + RM[o + 6] * w - S[iWX], dz = CC[q + 2] + RM[o + 2] * u + RM[o + 5] * v + RM[o + 8] * w - S[iWZ];
      m = mn(m, dx * dx + dz * dz);
    }
  }
  S[iNEAR] = sq(m);
}
function cl() { // any mass closer than SAFE to a walker capsule sphere?
  for (let k = 0; k < 3; k++) for (let i = 0; i < NM; i++) { W[0] = S[iWX]; W[1] = S[iWY] + SPH[k]; W[2] = S[iWZ]; bd(i); if (W[9] < SAFE + 0.3) return 1; }
  return 0;
}
function plan(i, walk) { // landing spot of limb i: home at the predicted pose (+ stride when walking), kept off the walker and inside the floor; S[iPD] = step length
  const e = S[iERR], hp = S[iH] + mn(0.14, mx(-0.14, e)), fx = cos(hp), fz = sin(hp), lx = fz, lz = -fx, sd = i & 1 ? -1 : 1, hn = HN[i] + (walk ? 3 : 0), hm = sd * HM[i], o = i * 12;
  let tx = S[iOX] + S[iVX] * 0.7 + fx * hn + lx * hm, tz = S[iOZ] + S[iVZ] * 0.7 + fz * hn + lz * hm;
  const rw = S[iNEAR] > 9.3 ? 12 : 3.6, dx = tx - S[iWX], dz = tz - S[iWZ], dd = sq(dx * dx + dz * dz);
  if (dd < rw) { tx = S[iWX] + (dd ? dx / dd : 1) * rw; tz = S[iWZ] + (dd ? dz / dd : 0) * rw; }
  const rr = sq((tx - CX) * (tx - CX) + tz * E * tz * E); if (rr > RC) { tx = CX + (tx - CX) * RC / rr; tz = tz * RC / rr; }
  CT[o + 4] = tx; CT[o + 5] = tz; CT[o + 10] = hp;
  S[iPD] = sq((tx - CT[o]) * (tx - CT[o]) + (tz - CT[o + 1]) * (tz - CT[o + 1]));
}
function plant(i) {
  const o = i * 12, n = S[iEVN]++ % NE * 5, d = sq((CT[o + 4] - CT[o + 2]) * (CT[o + 4] - CT[o + 2]) + (CT[o + 5] - CT[o + 3]) * (CT[o + 5] - CT[o + 3])), st = (i > 1 ? 1 : 0.8) * (0.6 + 0.4 * mn(1, d / 4));
  CT[o] = CT[o + 4]; CT[o + 1] = CT[o + 5]; CT[o + 8] = CT[o + 10]; CT[o + 7] = 0; CT[o + 6] = 0; CT[o + 11] = G(CT[o], CT[o + 1]); S[iSWL] = -1;
  EV[n] = CT[o]; EV[n + 1] = CT[o + 11]; EV[n + 2] = CT[o + 1]; EV[n + 3] = S[iT]; EV[n + 4] = st; S[iSGV] -= st * 1.8;
}
// advance the giant by dt seconds with the walker's FEET at (wx, wy, wz); rewrites X. A walker within 1.5 m of any mass freezes the rise, swings, turning and body travel.
export function step(dt, wx, wy, wz) {
  S[iT] += dt; S[iWX] = wx; S[iWY] = wy; S[iWZ] = wz;
  const mode = S[iM];
  let dm = dt;
  if (mode > 0 && cl()) dm = 0;
  S[iFRZ] = dm ? 0 : 1;
  if (!dm) S[iVX] = S[iVZ] = S[iSMV] = S[iSNV] = 0;
  if (mode == 0) { if (sq((wx - CX) * (wx - CX) + wz * E * wz * E) < WR) { S[iM] = 1; S[iTR] = S[iT]; } }
  else if (mode == 1) { S[iP] = mn(1, S[iP] + dm / TRISE); if (S[iP] >= 1) { S[iM] = 2; S[iAW] = 0; } }
  else {
    S[iAW] += dm;
    const bx = at2(wz - S[iOZ], wx - S[iOX]), err = bx - S[iH] - TAU * rnd((bx - S[iH]) / TAU), hb = at2(wz - S[iHZ], wx - S[iHX]), dist = sq((wx - S[iHX]) * (wx - S[iHX]) + (wz - S[iHZ]) * (wz - S[iHZ]));
    nr(); S[iERR] = err;
    // head: eased angular speed (<= 22 deg/s, accel <= 30 deg/s^2), limits yaw +-75, pitch -35..+15 deg relative to the body
    const hr = hb - S[iH], ty = mn(1.309, mx(-1.309, hr - TAU * rnd(hr / TAU))), tp = mn(0.26, mx(-0.61, at2(wy + 1.5 - S[iHDY], dist)));
    S[iHYV] += mn(0.52 * dm, mx(-0.52 * dm, mn(0.384, mx(-0.384, 1.2 * (ty - S[iHY]))) - S[iHYV])); S[iHY] = mn(1.309, mx(-1.309, S[iHY] + S[iHYV] * dm));
    S[iHPV] += mn(0.3 * dm, mx(-0.3 * dm, mn(0.2, mx(-0.2, 1.2 * (tp - S[iHP]))) - S[iHPV])); S[iHP] = mn(0.26, mx(-0.61, S[iHP] + S[iHPV] * dm));
    const turn = abs(err) > 0.05, fwd = S[iNEAR] > 10.7 && abs(err) < 0.45, aw = S[iAW] > 2.5, a = S[iSWL];
    S[iNEED] = aw && (turn || fwd) ? 1 : 0;
    if (a >= 0) {
      const o = a * 12;
      if (!(CT[o + 6] >= 0.8 && sq((CT[o + 4] - wx) * (CT[o + 4] - wx) + (CT[o + 5] - wz) * (CT[o + 5] - wz)) < 3.7)) CT[o + 6] = mn(1, CT[o + 6] + dm / TS[a]); // hover above a landing spot within 3.7 m of the walker (never plants < 3 m)
      const x = CT[o + 6], f = x * x * x * (x * (6 * x - 15) + 10), yd = CT[o + 10] - CT[o + 9];
      CT[o] = CT[o + 2] + (CT[o + 4] - CT[o + 2]) * f; CT[o + 1] = CT[o + 3] + (CT[o + 5] - CT[o + 3]) * f; CT[o + 8] = CT[o + 9] + (yd - TAU * rnd(yd / TAU)) * f; CT[o + 11] = G(CT[o], CT[o + 1]);
      if (x >= 1) plant(a);
    } else if (S[iNEED] && dm && S[iSLOT] >= SLOT) {
      const i = ORD[S[iORD]++ & 3], o = i * 12; // one limb per slot; a limb with nothing to do passes its slot (keeps the 4-slot cycle)
      S[iSLOT] = 0; plan(i, fwd);
      if (S[iPD] > 0.35) { CT[o + 2] = CT[o]; CT[o + 3] = CT[o + 1]; CT[o + 9] = CT[o + 8]; CT[o + 6] = 0; CT[o + 7] = 1; S[iSWL] = i; }
    }
    S[iSLOT] += dm;
    S[iM] = !aw ? 2 : S[iSWL] >= 0 || S[iNEED] ? 3 : 4;
    if (turn && aw) { const r = RATE * dm * (0.25 + 0.75 * (S[iSWL] >= 0 ? sin(PI * CT[S[iSWL] * 12 + 6]) : 0)); S[iH] += mn(r, mx(-r, err)); }
    // body origin: critically damped (w 1.1) toward the mean of what the planted limbs imply: it surges after each plant
    const fx = cos(S[iH]), fz = sin(S[iH]), lx = fz, lz = -fx;
    let tx = 0, tz = 0, np = 0, gy = 0;
    for (let i = 0; i < 4; i++) {
      const o = i * 12, hm = (i & 1 ? -1 : 1) * HM[i];
      if (!CT[o + 7]) { tx += CT[o] - fx * HN[i] - lx * hm; tz += CT[o + 1] - fz * HN[i] - lz * hm; gy += CT[o + 11]; np++; }
    }
    S[iGA] += (gy / np - S[iGA]) * (1 - ex(-3 * dt));
    S[iSMV] += (1.21 * (tx / np - S[iOX]) - 2.2 * S[iSMV]) * dm; S[iOX] += S[iSMV] * dm; S[iSNV] += (1.21 * (tz / np - S[iOZ]) - 2.2 * S[iSNV]) * dm; S[iOZ] += S[iSNV] * dm;
    S[iVX] = S[iSMV]; S[iVZ] = S[iSNV];
    // the weight shifts away from the limb that is about to lift; shoulders and head trail the body's velocity
    const nx = ORD[S[iORD] & 3], on = S[iNEED] || S[iSWL] >= 0, sd = nx & 1 ? -1 : 1, k1 = 1 - ex(-1.5 * dt), k2 = 1 - ex(-dt), k3 = 1 - ex(-1.2 * dt);
    S[iLX] += (mn(1.2, mx(-1.2, -S[iVX] * 0.9)) - S[iLX]) * k1; S[iLZ] += (mn(1.2, mx(-1.2, -S[iVZ] * 0.9)) - S[iLZ]) * k1;
    S[iHLX] += (S[iLX] - S[iVX] * 0.5 - S[iHLX]) * k2; S[iHLZ] += (S[iLZ] - S[iVZ] * 0.5 - S[iHLZ]) * k2;
    S[iSHM] += ((on ? -0.9 * sd : 0) - S[iSHM]) * k3; S[iSHN] += ((on ? (nx < 2 ? -0.6 : 0.4) : 0) - S[iSHN]) * k3;
  }
  // vertical sag spring: ~0.3 m dip on each footfall, damped (w 3, zeta .3)
  S[iSGV] += (-9 * S[iSGY] - 1.8 * S[iSGV]) * dt; S[iSGY] += S[iSGV] * dt;
  pose();
}
// collide: reg = Float64Array [cx, cz, semi x, semi z], the ground region the walker may be in. p = feet [x, y, z]. Returns 0 resolved / 1 unresolved.
export function collide(p, reg) {
  const in0 = ((p[0] - reg[0]) / reg[2]) * ((p[0] - reg[0]) / reg[2]) + ((p[2] - reg[1]) / reg[3]) * ((p[2] - reg[1]) / reg[3]) <= 1;
  for (let it = 0; it < 40; it++) {
    let mv = 0;
    for (let k = 0; k < 3; k++) for (let i = 0; i < NM; i++) {
      W[0] = p[0]; W[1] = p[1] + SPH[k]; W[2] = p[2]; bd(i);
      const pen = 0.3 - W[9];
      if (pen <= 1e-4) continue;
      const hl = sq(W[6] * W[6] + W[8] * W[8]); mv = 1;
      if (hl > 0.3) { const s = (pen + 1e-3) / hl; p[0] += W[6] / hl * s; p[2] += W[8] / hl * s; } // prefer a horizontal push
      else if (W[7] > 0) p[1] += pen + 1e-3; // on top of a mass: lift
      else { const dx = p[0] - CC[i * 3], dz = p[2] - CC[i * 3 + 2], l = sq(dx * dx + dz * dz) || 1, m = mx(pen, 0.5); p[0] += dx / l * m; p[2] += dz / l * m; } // underneath: walk out sideways
      const g = G(p[0], p[2]); if (p[1] < g) p[1] = g;
      const r = sq(((p[0] - reg[0]) / reg[2]) * ((p[0] - reg[0]) / reg[2]) + ((p[2] - reg[1]) / reg[3]) * ((p[2] - reg[1]) / reg[3]));
      if (in0 && r > 1) { p[0] = reg[0] + (p[0] - reg[0]) / r; p[2] = reg[1] + (p[2] - reg[1]) / r; }
    }
    if (!mv) return 0;
  }
  for (let k = 0; k < 3; k++) for (let i = 0; i < NM; i++) { W[0] = p[0]; W[1] = p[1] + SPH[k]; W[2] = p[2]; bd(i); if (W[9] < 0.3 - 2e-3) return 1; }
  return 0;
}
// END HOT
export function near(x, z) { S[iWX] = x; S[iWZ] = z; nr(); return S[iNEAR]; }
export function reset() {
  S.fill(0); CT.fill(0); EV.fill(0); IKA.fill(0);
  S[iOX] = 119.5; S[iH] = PI; S[iGA] = G(119.5, 0); S[iSWL] = -1; S[iSLOT] = 99;
  for (let i = 0; i < 4; i++) {
    const o = i * 12, hm = (i & 1 ? -1 : 1) * HM[i];
    CT[o] = S[iOX] - HN[i]; CT[o + 1] = hm; CT[o + 8] = PI; CT[o + 9] = PI; CT[o + 10] = PI; CT[o + 11] = G(CT[o], CT[o + 1]);
  }
  pose();
}
export function seek(t, wx, wy, wz) {
  reset();
  const n = Math.floor(t / DT + 1e-9);
  for (let i = 0; i < n; i++) step(DT, wx, wy, wz);
  const r = t - n * DT; if (r > 1e-9) step(r, wx, wy, wz);
}
reset();
