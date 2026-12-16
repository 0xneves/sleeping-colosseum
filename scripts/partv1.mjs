// Manual comparison (NOT part of check.mjs): v2's undercroft (part 1) and arena (part 2) growth against v1's own, per kind. Run: V1_SRC=/path/to/97kb-giant/src node scripts/partv1.mjs [seed]
// v1 side: world(1) -> sectorPrims(G, SECTORS[i]) -> evalGridCPU -> gridDens -> bakeOpen(sec.os) -> makeDecor(seed 7 + i) -> makeFlora(seed 11 + i), i = 3 (undercroft) / 2 (arena). v2 side: the real part sectors of maze seed `seed`, growHall (PK rows of decor.js); positions taken back into the hall-local frame (minus D), which is v1's world frame. Plants sink 1 cm into the floor in v2 (flora.js put): their y is compared after adding it back.
// Per kind: v1 count, v2 count, share of v1 instances with a v2 instance of the same kind within 1 cm (3-D), the worst nearest-neighbour distance v1 -> v2. Without the v1 checkout it prints one "skipped" line.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SRC = process.env.V1_SRC || fileURLToPath(new URL('../../97kb-giant/src', import.meta.url));
if (!existsSync(join(SRC, 'flora.js')) || !existsSync(join(SRC, 'decor.js')) || !existsSync(join(SRC, 'layout.js'))) { console.log(`partv1: skipped (no v1 checkout at ${SRC}; set V1_SRC)`); process.exit(0); }
const im = (f) => import(pathToFileURL(join(SRC, f)).href);
const [L1, F1, D1, FL1, LI1, Q1] = await Promise.all(['layout.js', 'field.js', 'decor.js', 'flora.js', 'light.js', 'quality.js'].map(im));
const { gen, GRID } = await import('../src/gen.js');
const { roomSector, hallD, uId, aId } = await import('../src/rooms.js');
const { gate, bakeOpenG } = await import('../src/stream.js');
const { evalGridCPU } = await import('../src/field.js');
const { gridDensN, decorGeo } = await import('../src/decor.js');
const { growHall, plantGeo } = await import('../src/flora.js');
const { OPEN_STEP } = await import('../src/quality.js');

const drain = (g) => { let x; while (!(x = g.next()).done); return x.value; };
const rows = (inst, draws, sub, dy = [0, 0, 0, 0, 0]) => draws.map(([, , c, f], k) => { const o = []; for (let i = f; i < f + c; i++) o.push([inst[i * 12] - sub[0], inst[i * 12 + 1] - sub[1] + (dy[k] || 0), inst[i * 12 + 2] - sub[2]]); return o; });
const near = (p, B) => { let d = Infinity; for (const q of B) { const e = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); if (e < d) d = e; } return d; };

export const sideV1 = (i, G) => {
  const sec = Q1.SECTORS[i], h = L1.sectorPrims(G, sec), { dims, origin, vox } = sec, dn = D1.gridDens(F1.evalGridCPU(h.prims, h.count, dims, origin, vox), dims, origin, vox);
  const op = LI1.bakeOpen(dn, origin, dims.map((d) => d * vox), sec.os), dec = D1.makeDecor(h.prims, h.count, dn, 7 + i, sec), fl = FL1.makeFlora(dn, op, dec.inst, 11 + i, 1, sec);
  const an = []; for (let k = 0; k < 64; k++) an.push([fl.anch[k * 4], fl.anch[k * 4 + 1], fl.anch[k * 4 + 2]]);
  return { rub: rows(dec.inst, dec.draws, [0, 0, 0]).flat(), fl: rows(fl.inst, fl.draws, [0, 0, 0]), fg: fl.fg.map((q) => q.slice(0, 3)), an };
};
export const sideV2 = (m, id) => {
  const sc = roomSector(m, id), D = hallD(m), { prims, n, dims, origin, vox } = sc, os = sc.os ?? OPEN_STEP, dens = gridDensN(evalGridCPU(prims, n, dims, origin, vox, D), dims, origin, vox);
  const op = drain(bakeOpenG(dens, origin, dims.map((d) => d * vox), os, origin[1] + dims[1] * vox, 1)), g = drain(growHall(D, dens, op, { ...sc, os }, decorGeo(), plantGeo().v, 1));
  const an = []; for (let k = 0; k < 64; k++) an.push([g.fl.an[k * 4] - D[0], g.fl.an[k * 4 + 1] - D[1], g.fl.an[k * 4 + 2] - D[2]]);
  return { g, rub: rows(g.dec.inst, g.dec.draws, D).flat(), fl: rows(g.fl.inst, g.fl.draws, D, [0.01, 0.01, 0.01]), fg: g.fl.fg.map((q) => [q[0] - D[0], q[1] - D[1], q[2] - D[2]]), an };
};
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const G = L1.world(1), m = gen(+process.argv[2] || 1, GRID, GRID, 1);
  gate.hall = 1; gate.u = 1; gate.a = 1;
  for (const [name, i, id] of [['undercroft', 3, uId(m)], ['arena', 2, aId(m)]]) {
    const a = sideV1(i, G), b = sideV2(m, id);
    console.log(`\n${name}\n` + 'kind'.padEnd(18) + 'v1'.padStart(6) + 'v2'.padStart(6) + 'within 1 cm'.padStart(14) + 'worst (m)'.padStart(11));
    for (const [k, A, B] of [['rubble xz', a.rub.map((p) => [p[0], 0, p[2]]), b.rub.map((p) => [p[0], 0, p[2]])], ['rubble 3-D (*)', a.rub, b.rub],['grass', a.fl[0], b.fl[0]], ['ferns', a.fl[1], b.fl[1]], ['flowers', a.fl[2], b.fl[2]], ['vines', a.fl[3], b.fl[3]], ['fungi', a.fl[4], b.fl[4]], ['fungi clusters', a.fg, b.fg], ['anchors (64)', a.an, b.an]]) {
      let w = 0, worst = 0; for (const p of A) { const d = near(p, B); if (d <= 0.0101) w++; if (d > worst) worst = d; }
      console.log(k.padEnd(18) + String(A.length).padStart(6) + String(B.length).padStart(6) + `${w}/${A.length}`.padStart(14) + (A.length && B.length ? worst.toFixed(4) : 'n/a').padStart(11));
    }
  }
  console.log('\n(*) rubble y: v1 seats each piece on its own sector-seeded chunk shapes (stream seed 7 + i), v2 draws every part with the one shared shape set (seed 7, exact for the hall only): same place, scale and yaw, the seating height follows the shape (< 0.21 m).');
}
