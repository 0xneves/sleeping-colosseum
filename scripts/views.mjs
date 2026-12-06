// Critic view set (Node only, not in the release): prints the exact `npm run shots` command that captures the fixed critic views, and for each seed its main-path archetype coverage.
//   node scripts/views.mjs [--label r1a] [seed ...]          (default seeds 7,1,22: together all seven archetypes on their main paths)
// ONE run: --seed=7,1,22 --views=spawn,lit,door,door1,door2,end,straight,bend,tee,chamber,pass,cross,seam1,seam2,seam3 -> seed<N>-<view>.png per seed. tools/shots.mjs imports extras() below for pass / cross (main-path rooms, eye height 1.65 m)
// and the three grazing seam views (seam1 = low along the floor through a doorway across the cell edge, seam2 = along a doorway plane where a fog plug sits, seam3 = standing under the light well looking up the moon ray);
// the other views come from tools/viewport.mjs (eye height 1.6 m). Absent archetypes are skipped with a log line. `--seam-only` is obsolete (kept parsed, unused by the command).
import { gen } from '../src/gen.js';
import { roomsOf, roomInfo } from '../src/rooms.js';
import { evalDensityCPU } from '../src/field.js';
import { views as poses } from '../src/poses.js';

const OUT = [[0, -1], [1, 0], [0, 1], [-1, 0]], E = 1.65, r4 = (v) => +v.toFixed(3);
const args = process.argv.slice(2), label = args.includes('--label') ? args[args.indexOf('--label') + 1] : 'r1a', seamOnly = args.includes('--seam-only');
const seeds = args.filter((a, i) => /^\d+$/.test(a) && args[i - 1] !== '--label').map(Number), S = seeds.length ? seeds : [7, 1, 22];
const cam = (p, t) => [...p, Math.atan2(t[2] - p[2], t[0] - p[0]), Math.atan2(t[1] - p[1], Math.hypot(t[0] - p[0], t[2] - p[2])), 0.8].map(r4).join(',');

export const extras = (seed) => {
  const m = gen(seed), c = roomsOf(m), dn = (x, y, z) => evalDensityCPU(c.recs, c.n, x, y, z), air = (x, y, z) => dn(x, y, z) < -0.3, I = (id) => roomInfo(m, id), out = {};
  const clear = (p, t, mg = -0.3) => { const n = Math.ceil(Math.hypot(t[0] - p[0], t[1] - p[1], t[2] - p[2]) / 0.3); for (let k = 0; k <= n; k++) if (dn(...[0, 1, 2].map((a) => p[a] + (t[a] - p[a]) * 0.8 * k / n)) > mg) return false; return true; };
  const eye = (name, arch) => { // a room of that archetype (main path first), standing spot 3..6.5 m from the lit patch with a clear line to it
    for (const id of m.path.filter((id) => I(id).arch == arch && id != m.spawn && id != m.end)) { // main path only
      const f = I(id), [x0, z0, x1, z1] = f.cell, T = [f.lit[0], f.fy + 0.9, f.lit[2]];
      for (let x = x0 + 0.8; x <= x1 - 0.8; x += 0.5) for (let z = z0 + 0.8; z <= z1 - 0.8; z += 0.5) {
        const p = [x, f.fy + E, z], d = Math.hypot(T[0] - x, T[2] - z);
        if (d >= 3 && d <= 6.5 && air(x, p[1], z) && air(x, f.fy + 0.4, z) && clear(p, T)) return void (out[name] = { room: id, cam: cam(p, T) });
      }
    }
  };
  if (!seamOnly) { eye('pass', 'pass'); eye('cross', 'cross'); }
  const R = m.path.map(I), w = R.find((f, i) => i > 0 && f.id != m.end && f.lit && f.doors.some((d) => d.to == m.path[i + 1])) || R[1], i1 = m.path.indexOf(w.id), D = w.doors.find((d) => d.to == m.path[i1 + 1]) || w.doors[0], [ox, oz] = OUT[D.side];
  const seam = (k, q) => { for (const [a, b] of q) { const p = [D.p[0] - ox * a - oz * b, w.fy + 0.3, D.p[2] - oz * a + ox * b], t = [D.p[0] + ox * 8 - oz * b * 0.3, w.fy + 0.12, D.p[2] + oz * 8 + ox * b * 0.3]; if (dn(...p) < -0.1 && clear(p, t, -0.04)) return cam(p, t); } };
  out.seam1 = { room: w.id, cam: seam(1, [[2.5, 0], [2, 0.4], [3, -0.4], [1.5, 0]]) };
  for (const [a, b] of [[1.0, 1.5], [1.0, -1.5], [1.5, 1.2], [0.7, 1.2]]) { // inside the room beside the door wall, looking across the opening plane (edge-on to the plug quad 0.2 m past the cell edge)
    const p = [D.p[0] - ox * a - oz * b, w.fy + E, D.p[2] - oz * a + ox * b], tg = [D.p[0] + ox * 4 + oz * b * 0.2, w.fy + 1.2, D.p[2] + oz * 4 - ox * b * 0.2];
    if (air(...p) && air(p[0], w.fy + 0.4, p[2]) && clear(p, tg)) { out.seam2 = { room: w.id, cam: cam(p, tg) }; break; }
  }
  const lw = R.find((f, i) => i > 0 && f.id != m.end && f.lit) || R[1], lp = [lw.lit[0], lw.fy + E, lw.lit[2]];
  out.seam3 = { room: lw.id, cam: cam(lp, [lw.open[0], lw.open[1] + 1, lw.open[2]]) }; // under the patch, looking up the moon ray through the roof opening
  return { m, out };
};

const rewPoses = (seed, n) => { const m = gen(seed), c = roomsOf(m), v = poses(m, (x, y, z) => evalDensityCPU(c.recs, c.n, x, y, z))[n]; return [...v.position, v.yaw, v.pitch, v.fov].map(r4).join(','); };
const arch = (m) => { const c = {}; for (const id of m.path) { const a = roomInfo(m, id).arch; c[a] = (c[a] || 0) + 1; } return c; };
if (import.meta.url === 'file://' + process.argv[1]) {
  const V = 'spawn,lit,door,door1,door2,end,straight,bend,tee,chamber,pass,cross,seam1,seam2,seam3';
  for (const s of S) { const e = extras(s); console.log(`# seed ${s}: main path ${JSON.stringify(arch(e.m))}; pass/cross/seam views: ${Object.keys(e.out).join(',')}`); }
  console.log(`# ONE run: every view of every seed -> shots/${label}/seed<N>-<view>.png (a view whose archetype is absent on the main path is skipped with a log line)`);
  console.log(`npm run shots -- --label ${label} --tier=High --seed=${S.join(',')} --views=${V}`);
  const rw = [rewPoses(S[0], 'rew'), rewPoses(S[0], 'rew1')]; // the cistern views (src/poses.js rew, rew1): tools/viewport.mjs VIEW_NAMES does not list them yet, so they go through --cam (taken on the FIRST seed)
  console.log(`# cistern views on seed ${S[0]}: add to the same run: --cam "${rw.join(';')}" -> cam-1.png (rew: from the door, looking in), cam-2.png (rew1: from inside, across the water)`);
}
