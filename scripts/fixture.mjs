// Shared test fixture (not a test): one room of a generated maze as a mini-sector, with its CPU density grid. Replaces the v1 hall as the
// "real geometry" the generic engine tests (CPU twin, surface nets, collision, bakes) run on. Cached per (seed, pick).
import { gen } from '../src/gen.js';
import { roomSector, roomInfo, VOX } from '../src/rooms.js';
import { evalGridCPU } from '../src/field.js';
import { gridDens } from '../src/decor.js';

const C = new Map();
// pick(maze) -> room id (default: the second room of the main path). Returns { m, id, s (roomSector), info, D (f32 grid), dens (sampler) } and
// prims / count / dims / origin / vox of the sector at the top level.
export const fix = (seed = 1, pick = (m) => m.path[1]) => {
  const m = gen(seed), id = pick(m), k = seed + ':' + id + ':' + pick;
  if (!C.has(k)) {
    const s = roomSector(m, id), D = evalGridCPU(s.prims, s.n, s.dims, s.origin, s.vox);
    C.set(k, { m, id, s, info: roomInfo(m, id), D, dens: gridDens(D, s.dims, s.origin, s.vox), prims: s.prims, count: s.n, dims: s.dims, origin: s.origin, vox: VOX });
  }
  return C.get(k);
};
