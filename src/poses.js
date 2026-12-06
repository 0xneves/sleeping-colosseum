// Named room views of a generated maze (pure; used by main.js for the start screen and by tools/ for captures): spawn (the spawn pose), lit (in a room, eye 1.6 m, looking at its moonlit patch),
// door (in the first path room looking through its doorway toward the next room), end (in the END court looking at the sigil ring). dens(x, y, z) < 0 = air (tools pass the CPU density twin so a view never stands in rock
// or looks through it); without it the first candidate is taken. Each view: {name, room, position, yaw, pitch, fov}; yaw 0 looks +x, +yaw toward +z.
import { roomInfo } from './rooms.js';
export const VIEWS = ['spawn', 'lit', 'door', 'end'];
const OUT = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // outward direction of door side s (x, z)
export const views = (m, dens) => {
  const air = (x, y, z) => !dens || dens(x, y, z) < -0.3, E = 1.6;
  const look = (name, room, p, t, fov) => { const d = Math.hypot(t[0] - p[0], t[2] - p[2]); return { name, room, position: p, yaw: Math.atan2(t[2] - p[2], t[0] - p[0]), pitch: Math.atan2(t[1] - p[1], d), fov, target: t }; };
  const clear = (p, t) => [0, 0.2, 0.4, 0.6, 0.8].every((k) => air(p[0] + (t[0] - p[0]) * k, p[1] + (t[1] - p[1]) * k, p[2] + (t[2] - p[2]) * k)) && air(p[0], p[1] - E + 0.4, p[2]);
  const [a, b, c] = m.path, I = (id) => roomInfo(m, id), sp = I(m.spawn).spawn, V = { spawn: { name: 'spawn', room: m.spawn, position: [sp.pos[0], sp.pos[1] + E, sp.pos[2]], yaw: sp.yaw, pitch: -0.1, fov: 0.95 } }; // the walker stands 1.1 m from the back wall: the moon pool 2-4 m ahead fills the lower frame, the door and the next room's pool lie beyond
  const behind = (id, d, from, ht, nm = 'door') => { // stand d metres inside room id's door (from = index of the door), look out through it
    const D = I(id).doors[from], [ox, oz] = OUT[D.side];
    for (const k of [3.5, 3, 2.5, 2]) { const p = [D.p[0] - ox * k, D.p[1] + E, D.p[2] - oz * k], t = [D.p[0] + ox * d, D.p[1] + D.h * ht, D.p[2] + oz * d]; if (clear(p, t)) return look(nm, id, p, t, 0.8); }
    return look(nm, id, [D.p[0] - ox * 3, D.p[1] + E, D.p[2] - oz * 3], [D.p[0] + ox * d, D.p[1] + D.h * ht, D.p[2] + oz * d], 0.8);
  };
  const r1 = m.path.length > 1 ? b : a, nx = m.path.length > 2 ? c : b;
  V.door = behind(r1, 6, Math.max(0, I(r1).doors.findIndex((d) => d.to == nx)), 0.45);
  const seeLit = (id) => I(id).doors.findIndex((D) => { const [ox, oz] = OUT[D.side], L = I(D.to).lit, ax = (L[0] - D.p[0]) * ox + (L[2] - D.p[2]) * oz; return D.to != m.end && ax > 2.5 && ax < 12 && Math.abs((L[2] - D.p[2]) * ox - (L[0] - D.p[0]) * oz) < 1.8; }), // a doorway whose far room has its lit patch in the sightline
    sl = [...m.path, ...m.rooms.map((r) => r.id)].filter((id, i, l) => id != null && id != m.end && l.indexOf(id) == i && seeLit(id) >= 0);
  V.door1 = sl[0] != null ? behind(sl[0], 6, seeLit(sl[0]), 0.45, 'door1') : { ...V.door, name: 'door1' };
  const r2 = [nx, ...m.path.slice(3), ...m.rooms.map((r) => r.id)].find((id) => id != null && id != r1 && id != m.end && I(id).doors.length > 1) ?? r1, n2 = m.path[m.path.indexOf(r2) + 1]; // door2: a second room, another doorway
  V.door2 = sl[1] != null ? behind(sl[1], 6, seeLit(sl[1]), 0.45, 'door2') : behind(r2, 6, Math.max(0, I(r2).doors.findIndex((d) => d.to == n2)), 0.45, 'door2');
  let lr, L, tg, best;
  for (const id of [b, c, ...m.path.slice(3), ...m.rooms.map((r) => r.id)]) { // first room (path order, then any) with a standing spot that sees its patch
    if (id == null || id == m.end || !I(id).lit) continue;
    const [x0, z0, x1, z1] = I(id).cell, [lx, ly, lz] = I(id).lit;
    for (const r of [3.5, 3, 2.5, 4, 2, 1.6]) for (let i = 0; i < 24 && !best; i++) {
      const p = [lx + r * Math.cos(i * Math.PI / 12), I(id).fy + E, lz + r * Math.sin(i * Math.PI / 12)];
      if (p[0] > x0 + 0.5 && p[0] < x1 - 0.5 && p[2] > z0 + 0.5 && p[2] < z1 - 0.5 && clear(p, [lx, ly, lz])) best = p;
    }
    if (best || !lr) (lr = id, L = I(id), tg = [lx, ly, lz]);
    if (best) break;
  }
  V.lit = look('lit', lr, best || [tg[0] - 2.5, L.fy + E, tg[2]], [tg[0], tg[1] + 0.6, tg[2]], 0.85); // aims 0.6 m above the patch: the floor patch and the first of the shaft share the frame
  const EN = I(m.end), ring = EN.sigil.ring, rc = [0, 1, 2].map((q) => ring.reduce((s, r) => s + r[q], 0) / ring.length);
  let ep;
  for (const k of [3, 4, 5, 2]) { const D = EN.doors[0], [ox, oz] = OUT[D.side], p = [D.p[0] - ox * k, D.p[1] + E, D.p[2] - oz * k]; if (!ep && clear(p, rc)) ep = p; }
  const D0 = EN.doors[0], [qx, qz] = OUT[D0.side];
  V.end = look('end', m.end, ep || [D0.p[0] - qx * 3, D0.p[1] + E, D0.p[2] - qz * 3], [rc[0], rc[1] - 0.4, rc[2]], 0.9); // aims at the stones' mid height: ring, raking light and floor fill the frame, little sky
  const cs = m.rooms.find((o) => o.arch == 'cistern'); // rew: from outside the cistern's door looking in at its moon patch; rew1: from inside, across the water, 2.8-3.8 m from the patch
  if (cs) {
    const f = I(cs.id), D = f.doors[0], [ox, oz] = OUT[D.side], [lx, , lz] = f.lit, [x0, z0, x1, z1] = f.cell, T = [lx, f.fy + 0.3, lz], q = [];
    for (const r of [3.4, 2.8, 3.8]) for (let i = 0; i < 24; i++) q.push([lx + r * Math.cos(i * Math.PI / 12), f.fy + E, lz + r * Math.sin(i * Math.PI / 12)]);
    V.rew = look('rew', cs.id, [2.2, 1.6, 3].map((k) => [D.p[0] + ox * k, I(D.to).fy + E, D.p[2] + oz * k]).find((p) => clear(p, T)) || [D.p[0] + ox * 2.2, I(D.to).fy + E, D.p[2] + oz * 2.2], T, 0.8); // eye 1.6 m above the neighbour's floor
    V.rew1 = look('rew1', cs.id, q.find((p) => p[0] > x0 + 0.6 && p[0] < x1 - 0.6 && p[2] > z0 + 0.6 && p[2] < z1 - 0.6 && clear(p, T)) || q[0], T, 0.85);
  }
  return V;
};
