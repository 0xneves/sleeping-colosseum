// The stone giant's frame wrapper (pure, Node-importable). giant.js lives in v1's world = the hall's own frame (CX 108, the floor ellipse, rs 84.4 / -6.3, floor y 5.8) and is not edited; the page's world is that frame + D, D = hallD(maze) (x, y, z; D.y varies per maze).
// IN (walker, camera, ground model): world -> local = minus D. OUT (masses, footfalls for the renderer): local -> world = plus D. Rotations (RM, the quaternions in X) and the shape table SH are frame independent and are NOT copied: read them from giant.js.
// Nothing here allocates per call. The page runs frame() every walking frame (G4) and the renderer uploads masses() / events(). Named imports only: the release bundle keeps just what the page uses of giant.js (the DEV-only exports fall away).
import { ST, LIMB, I, SH, RM, X, EV, step as gStep, seek as gSeek, near as gNear, collide as gCollide, reset as gReset, setGround as gSetGround, arenaGround } from './giant.js';
export { ST, LIMB, I, SH, RM }; // the very same arrays and slot names. ST / LIMB slots that hold positions are in the LOCAL (hall) frame, y included (add D, D.y varies per maze): ST[4] OX, ST[5] OZ, ST[9] GA (ground y), ST[24] WX, ST[25] WZ, ST[43] WY (walker echo), ST[37] HX, ST[38] HZ, ST[39] HDY (head); LIMB per limb (12 floats): x, z at +0..1, swing start +2..3, target +4..5, ground y at +11. ST[35] (pelvis y) and ST[36] (head top) are written only in DEV builds: never read them in shipped code. The ring slots of events() never filled read as position D with strength 0.
export const NM = 17, NE = 8, E = 45 / 35;
export const D = new Float64Array(3); // live offset; setD() writes it
export const XW = new Float32Array(NM * 7), EW = new Float32Array(NE * 5); // world copies for the GPU (positions + D, quaternions / time / strength untouched)
export const REG = new Float64Array([108, 0, 25, 25 / E]); // the walker's floor region in the LOCAL frame (collide's reg argument, v1 main.js GR)
const L = new Float64Array(3), L0 = new Float64Array(3);
export const setD = (d) => { D[0] = d[0]; D[1] = d[1]; D[2] = d[2]; };
// frame helpers, in place into o (default: a fresh array), 3 numbers
export const toLocal = (p, o = new Float64Array(3)) => { o[0] = p[0] - D[0]; o[1] = p[1] - D[1]; o[2] = p[2] - D[2]; return o; };
export const toWorld = (p, o = new Float64Array(3)) => { o[0] = p[0] + D[0]; o[1] = p[1] + D[1]; o[2] = p[2] + D[2]; return o; };
export const reset = () => (gReset(), gok = 1); // (gok: frame()'s freeze flag, below)
// advance by dt s with the walker FEET at world (x, y, z)
export const step = (dt, x, y, z) => gStep(dt, x - D[0], y - D[1], z - D[2]);
export const seek = (t, x, y, z) => gSeek(t, x - D[0], y - D[1], z - D[2]);
// horizontal distance from a world ground point to the nearest mass
export const near = (x, z) => gNear(x - D[0], z - D[2]);
// push the walker capsule (world feet p[0..2], mutated in place) out of every mass; 0 resolved / 1 unresolved. reg = the local floor region (default REG). Only components the collider moved are written back, so an untouched walker is bit-identical (no round-trip rounding).
export const collide = (p, reg = REG) => {
  L[0] = L0[0] = p[0] - D[0]; L[1] = L0[1] = p[1] - D[1]; L[2] = L0[2] = p[2] - D[2];
  const r = gCollide(L, reg);
  if (L[0] !== L0[0]) p[0] = L[0] + D[0]; if (L[1] !== L0[1]) p[1] = L[1] + D[1]; if (L[2] !== L0[2]) p[2] = L[2] + D[2];
  return r;
};
// the giant's ground model: f(x, z) -> WORLD y at a WORLD point (null = giant.js' analytic arena floor, which is v2's arena floor, see giantwalk.test.mjs)
export const setGround = (f) => gSetGround(f ? (x, z) => f(x + D[0], z + D[2]) - D[1] : arenaGround);
export const groundAt = (x, z) => arenaGround(x - D[0], z - D[2]) + D[1];
// the page's per-frame giant block (v1 main.js 154-161), shared with the tests: rc = the walker's respawn count (a change resets the giant to dormant), run = the giant is live this frame (arena drawn, walker past hall-local x 60), settle = player.settle. Order as v1: step the giant with the walker's feet, push the walker out of it (collide), re-resolve against the world (settle); unresolved = the walker goes back to its last valid spot (GP) with no speed and the giant stays frozen (gok = 0) until a frame resolves. Returns 1 while the giant is live and not frozen (its clock runs: the camera tremor may read it).
export const GP = new Float64Array(3), GW = new Float64Array(3); let gok = 1, rn = 0;
export const frame = (dt, P, settle, run, rc) => {
  if (rc != rn) rn = rc, reset();
  if (!run) return gok = 1, GP[0] = P[0], GP[1] = P[1], GP[2] = P[2], 0;
  if (gok || ST[1] > 4) step(dt, P[0], P[1], P[2]); // the ending (mode 5) never waits for a resolved frame: its clock S[56] must run
  GW[0] = P[0]; GW[1] = P[1]; GW[2] = P[2];
  let bad = collide(GW);
  if (!bad && (GW[0] != P[0] || GW[1] != P[1] || GW[2] != P[2])) { P[0] = GW[0]; P[1] = GW[1]; P[2] = GW[2]; bad = settle(); }
  if (bad) { P[0] = GP[0]; P[1] = GP[1]; P[2] = GP[2]; P[3] = P[4] = P[5] = 0; } else { GP[0] = P[0]; GP[1] = P[1]; GP[2] = P[2]; }
  return gok = 1 - bad;
};
// world transforms of the 17 masses (x y z qx qy qz qw each) and the footfall ring (x y z time strength each); call once per frame after step()
export const masses = () => { for (let i = 0; i < NM; i++) { const k = i * 7; XW[k] = X[k] + D[0]; XW[k + 1] = X[k + 1] + D[1]; XW[k + 2] = X[k + 2] + D[2]; XW[k + 3] = X[k + 3]; XW[k + 4] = X[k + 4]; XW[k + 5] = X[k + 5]; XW[k + 6] = X[k + 6]; } return XW; };
export const events = () => { for (let i = 0; i < NE; i++) { const k = i * 5; EW[k] = EV[k] + D[0]; EW[k + 1] = EV[k + 1] + D[1]; EW[k + 2] = EV[k + 2] + D[2]; EW[k + 3] = EV[k + 3]; EW[k + 4] = EV[k + 4]; } return EW; };
