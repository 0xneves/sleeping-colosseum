// Manual comparison (NOT part of check.mjs): v2's great-hall growth against v1's own, per kind. Run: node scripts/hallv1.mjs
// v1's modules are imported read-only from the v1 checkout's src/ (default: the sibling checkout ../../97kb/src, resolved from this script's location; override with V1_SRC=/path/to/97kb/src); nothing is written there and none of v1's tests run. Without the checkout it prints one "skipped" line and exits 0.
// v1 side (its flora.test.mjs recipe): testHall(1) -> evalGridCPU -> gridDens -> bakeOpen -> makeDecor -> makeFlora. v2 side (scripts/hallgrow.test.mjs recipe): the real hall sector of maze seed 1, growHall; positions taken back into the hall-local frame (minus D), which is v1's world frame.
// Per kind: v1 instance count, v2 count, how many v1 instances have a v2 instance of the same kind within 5 cm, the largest nearest-neighbour distance (v1 -> v2, 3-D).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SRC = process.env.V1_SRC || fileURLToPath(new URL('../../97kb/src', import.meta.url));
if (!existsSync(join(SRC, 'flora.js')) || !existsSync(join(SRC, 'decor.js')) || !existsSync(join(SRC, 'layout.js'))) { console.log(`hallv1: skipped (no v1 checkout at ${SRC}; set V1_SRC)`); process.exit(0); }
const im = (f) => import(pathToFileURL(join(SRC, f)).href);
const [L1, F1, D1, FL1, LI1, Q1] = await Promise.all(['layout.js', 'field.js', 'decor.js', 'flora.js', 'light.js', 'quality.js'].map(im));

const { gen: gen0, GRID } = await import('../src/gen.js');
const { roomSector, hallD, hallId } = await import('../src/rooms.js');
const { evalGridCPU } = await import('../src/field.js');
const { gridDensN, decorGeo } = await import('../src/decor.js');
const { growHall, plantGeo } = await import('../src/flora.js');
const { bakeOpenG } = await import('../src/stream.js');
const { OPEN_STEP } = await import('../src/quality.js');

const drain = (g) => { let x; while (!(x = g.next()).done); return x.value; };
const rows = (inst, draws, sub) => draws.map(([, , c, f]) => { const o = []; for (let i = f; i < f + c; i++) o.push([inst[i * 12] - sub[0], inst[i * 12 + 1] - sub[1], inst[i * 12 + 2] - sub[2]]); return o; });

// ---- v1
const hall = L1.testHall(1), G1 = F1.evalGridCPU(hall.prims, hall.count, Q1.S1_DIMS, Q1.S1_ORIGIN, Q1.VOX), dens1 = D1.gridDens(G1, Q1.S1_DIMS, Q1.S1_ORIGIN, Q1.VOX);
const O1 = LI1.bakeOpen(dens1, Q1.S1_ORIGIN, Q1.S1_DIMS.map((d) => d * Q1.VOX), Q1.OPEN_STEP), dec1 = D1.makeDecor(hall.prims, hall.count, dens1), fl1 = FL1.makeFlora(dens1, O1, dec1.inst);
const zero = [0, 0, 0];
const v1 = { rub: rows(dec1.inst, dec1.draws, zero), fl: rows(fl1.inst, fl1.draws, zero), fg: fl1.fg.map((q) => [q[0], q[1], q[2]]), an: [] };
for (let i = 0; i < 64; i++) v1.an.push([fl1.anch[i * 4], fl1.anch[i * 4 + 1], fl1.anch[i * 4 + 2]]);

// ---- v2
const m = gen0(1, GRID, GRID, 1), id = hallId(m), sc = { ...roomSector(m, id), os: OPEN_STEP }, D = hallD(m), { prims, n, dims, origin, vox } = sc;
const G2 = evalGridCPU(prims, n, dims, origin, vox, D), dens2 = gridDensN(G2, dims, origin, vox);
const op = drain(bakeOpenG(dens2, origin, dims.map((d) => d * vox), OPEN_STEP, origin[1] + dims[1] * vox, 1));
const g2 = drain(growHall(D, dens2, op, sc, decorGeo(), plantGeo().v, 1));
const v2 = { rub: rows(g2.dec.inst, g2.dec.draws, D), fl: rows(g2.fl.inst, g2.fl.draws, D), fg: g2.fl.fg.map((q) => [q[0] - D[0], q[1] - D[1], q[2] - D[2]]), an: [] };
for (let i = 0; i < 64; i++) v2.an.push([g2.fl.an[i * 4] - D[0], g2.fl.an[i * 4 + 1] - D[1], g2.fl.an[i * 4 + 2] - D[2]]);

// ---- table
const cat = (a) => a.flat(), KINDS = [
  ['rubble pieces (megaliths incl.)', cat(v1.rub), cat(v2.rub)], // the megaliths are ordinary pieces of the five shapes from a later loop of the same stream (no kind of their own), so they sit inside this row
  ['grass', v1.fl[0], v2.fl[0]], ['ferns', v1.fl[1], v2.fl[1]], ['flowers', v1.fl[2], v2.fl[2]], ['vines', v1.fl[3], v2.fl[3]], ['fungi', v1.fl[4], v2.fl[4]],
  ['fungi clusters', v1.fg, v2.fg], ['firefly anchors', v1.an, v2.an],
];
const near = (p, B) => { let d = Infinity; for (const q of B) { const e = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); if (e < d) d = e; } return d; };
console.log('kind'.padEnd(28) + 'v1'.padStart(6) + 'v2'.padStart(6) + 'within 5 cm'.padStart(13) + 'max NN (m)'.padStart(13));
for (const [name, A, B] of KINDS) {
  let within = 0, worst = 0;
  for (const p of A) { const d = near(p, B); if (d <= 0.05) within++; if (d > worst) worst = d; }
  console.log(name.padEnd(28) + String(A.length).padStart(6) + String(B.length).padStart(6) + `${within}/${A.length}`.padStart(13) + (A.length && B.length ? worst.toFixed(4) : 'n/a').padStart(13));
}
