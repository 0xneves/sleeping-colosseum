// Capsule walker (3 spheres) on the sdf collision field. Fixed 120 Hz sub-steps, deterministic, no DOM.
import { sdf, grad } from './sdf.js';
import { mabs, mceil, mhypot, mmax, mmin, mcos, msin } from './quality.js';
const R = 0.3, H = [0.3, 0.9, 1.5], G = 18, JV = 6, VT = 28, DT = 1 / 120, ST = 0.4, WK = 0.64;
export const EYE = 1.7;
// State: 0-2 feet, 3-5 velocity, 6 grounded, 7 stride distance m, 8 landing impact m/s (this step), 9 time accumulator, 10 horizontal speed, 11 smoothed eye y, 12 steps walked (bob phase), 13-24 scratch.
export const P = new Array(25); // 13 state slots + 12 scratch
let BD = [[-1e9, -1e9, -1e9], [1e9, 1e9, 1e9]], SP = [0, 0, 0]; // BD = world box (leaving it respawns), SP = respawn point [x, y, z]: unbounded at the origin until setWorld (the streamed maze) replaces them
let S2 = 0, X2 = 0; // v1's rule (97kb-giant player.js:10): a walker who leaves the world box beyond world x X2 respawns at S2 (the arena's pose, rooms.js respawnA), else at SP; S2 = 0: one respawn point
export const setWorld = (b, s, s2 = 0, x2 = 0) => { BD = b; SP = s; S2 = s2; X2 = x2; P[0] = 0; respawn(); };
export const respawn = () => { const s = S2 && P[0] > X2 ? S2 : SP; P.fill(0); [P[0], P[1], P[2]] = s; P[11] = P[1] + EYE; };
respawn();
const cp = (a, b) => P.copyWithin(a, b, b + 6); // copy position+velocity between P slots (13.. and 19.. are scratch for save/restore)
let gc, lw = WK; // gc: touched walkable ground this move; lw: walkable normal.y (looser while probing for ground under the feet)
// push the capsule out of rock and slide the velocity along what it touched; walkable normals set gc
const res = () => {
  for (let t = 0, n = 1; t < 3 && n; t++) {
    n = 0;
    for (let m = 0; m < 3; m++) {
      const h = H[m], c = sdf(P[0], P[1] + h, P[2]) - R;
      if (c > -1e-3) continue;
      const g = grad(P[0], P[1] + h, P[2]), d = 1e-3 - c, e = P[3] * g[0] + P[4] * g[1] + P[5] * g[2];
      n = 1;
      if (g[1] > lw) { P[1] += d / g[1]; gc = 1; } // walkable: lift straight up, no sideways creep
      else for (let a = 0; a < 3; a++) P[a] += g[a] * d;
      if (e < 0) {
        for (let a = 0; a < 3; a++) P[3 + a] -= e * g[a];
        if (g[1] <= lw && g[1] > 0.1 && P[4] > 0) { // too steep to walk: no climbing
          const m = mhypot(g[0], g[2]), f = (P[3] * g[0] + P[5] * g[2]) / m;
          P[4] = 0;
          if (f < 0) { P[3] -= f * g[0] / m; P[5] -= f * g[2] / m; }
        }
      }
    }
  }
};
// move by (x,y,z) in <= 0.1 m pieces so nothing tunnels; stops at the first walkable contact if s
const mv = (x, y, z, s) => {
  const n = mceil(mhypot(x, y, z) / 0.1);
  for (let i = 0; i < n && !(s && gc); i++) { P[0] += x / n; P[1] += y / n; P[2] += z / n; res(); }
};
// the stone giant pushed the walker (giantw.js): resolve against the world again; 1 = a sphere is still inside rock (the caller restores the last valid spot and freezes the giant). v1 player.js:41-43; no caller yet.
// the stone giant pushed the walker (giantw.js): resolve against the world again; 1 = a sphere is still inside rock (the caller restores the last valid spot and freezes the giant). v1 player.js:41-43; no caller yet.
export const settle = () => { gc = 0; res(); for (let m = 0; m < 3; m++) if (sdf(P[0], P[1] + H[m], P[2]) - R < -2e-3) return 1; return 0; };
// ground probe / snap: move down up to d; keep it only if it ends on walkable ground
const drop = (d, l = 0.4) => {
  cp(19, 0);
  gc = 0; lw = l; mv(0, -d, 0, 1); lw = WK;
  if (!gc) cp(0, 19);
  return gc;
};
const sub = (ix, iz, up, sprint) => {
  const gr = P[6], jump = gr && up, sp = sprint ? 4.5 : 1.6, k = mmin(1, (gr ? 14 : 1.5) * DT);
  P[3] += (ix * sp - P[3]) * k; P[5] += (iz * sp - P[5]) * k;
  const x = P[0], y = P[1], z = P[2], ux = ix * sp, uz = iz * sp;
  if (gr) P[4] = jump ? JV : 0;
  const v = P[4];
  if (!gr || jump) P[4] = mmax(v - G * DT, -VT);
  const vy = P[4];
  gc = 0; mv(P[3] * DT, (v + P[4]) / 2 * DT, P[5] * DT);
  let r = gc, f = mhypot(P[0] - x, P[2] - z);
  cp(13, 0); const want = mhypot(ux, uz) * DT;
  if (gr && !jump && f < want * 0.7) { // blocked: if walkable ground 0.4 m ahead is a low ledge up (<= ST), lift onto it
    const l = want / DT;
    P[0] = x + ux / l * 0.4; P[1] = y + ST; P[2] = z + uz / l * 0.4;
    const e = drop(ST + 0.1, WK), u = P[1] - y;
    cp(0, 13);
    if (e && u > 0.01 && u < ST + 0.02) {
      P[0] = x; P[1] = y + mmin(u, 0.08); P[2] = z; P[3] = ux; P[4] = 0; P[5] = uz; gc = 0;
      mv(ux * DT, 0, uz * DT);
      const g = mhypot(P[0] - x, P[2] - z);
      if (drop(ST) && g > f + 2e-3) r = 1, f = g;
      else cp(0, 13);
    }
  }
  if (gr && !jump && !r) r = drop(ST);
  if (!gr && r) P[8] = mmax(P[8], -vy);
  P[6] = r && !jump ? 1 : 0;
  if (P[6]) P[7] += f, P[12] += f / stride(P[10]);
};
// fw,rt in [-1,1] relative to yaw; dt: frame seconds, capped at 0.05 (at most 6 sub-steps, so a slow frame cannot snowball).
export const step = (fw, rt, yaw, jump, sprint, dt) => {
  const c = mcos(yaw), s = msin(yaw), m = mmax(1, mhypot(fw, rt));
  P[8] = 0; P[9] += mmin(dt, 0.05);
  for (; P[9] >= DT; P[9] -= DT) sub((c * fw - s * rt) / m, (s * fw + c * rt) / m, jump, sprint);
  for (let i = 0; i < 3; i++) if (P[i] < BD[0][i] || P[i] > BD[1][i]) { respawn(); break; }
  P[10] = mhypot(P[3], P[5]);
  const d = P[1] + EYE - P[11];
  P[11] += mabs(d) > 1 ? d : d * mmin(1, dt * 14);
};
// Camera helpers: exponential low-pass step (frame-rate independent); head bob.
export const lp = (s, t, dt, tau) => s + (t - s) * (1 - Math.exp(-dt / tau));
export const bobT = () => P[6] * mmin(1, P[10]); // fade target: 0 airborne, full from 1 m/s
export const stride = (v) => 0.525 + 0.2276 * v; // metres per step: 0.89 at walk (1.8 steps/s), 1.55 at sprint (2.9 steps/s)
// Pure bob offset [vertical, lateral] m. ph = steps walked (distance / stride), v speed m/s, a fade 0..1, g grounded, on = setting. Vertical peak 2 cm walk -> 3.5 cm sprint, one cycle per step; lateral 0.8 cm, one cycle per two steps; zero in the air or when off.
export const bob = (ph, v, a, g, on) => { const m = g && on ? a : 0; return [m * (0.02 + (v - 1.6) * 0.0052) * msin(ph * 6.283), m * 0.008 * msin(ph * 3.14)]; };
