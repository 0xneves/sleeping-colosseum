import assert from 'node:assert/strict';
import { fix } from './fixture.mjs';
import { evalDensityCPU } from '../src/field.js';
import { shapeGeo, gridDens, rubbleG, decorGeo, RCAP, inDoor } from '../src/decor.js';
import { gen } from '../src/gen.js';
import { roomsOf, roomSector } from '../src/rooms.js';
import { createHash } from 'node:crypto';
import { rng } from '../src/util.js';
import { SOLID_WGSL } from '../src/shaders.js';
import { floorY } from '../src/decor.js';

export default async (t) => {
  await t('decor.shapeGeo: faceted chunk, outward winding, finite, 72 vertices', () => {
    const g = shapeGeo(rng(3), [0.5, 0.4, 0.5]);
    assert.equal(g.length, 72 * 4);
    for (let i = 0; i < g.length; i += 12) {
      const a = [0, 1, 2].map((c) => g[i + c]), b = [0, 1, 2].map((c) => g[i + 4 + c]), w = [0, 1, 2].map((c) => g[i + 8 + c]);
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [w[0] - a[0], w[1] - a[1], w[2] - a[2]];
      const nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0];
      assert.ok(nx * a[0] + ny * a[1] + nz * a[2] >= 0, 'outward');
    }
  });
  await t('decor.gridDens: matches the field on a coarse grid; outside = rock', () => {
    const { info, prims, count } = fix(), dens = (x, y, z) => evalDensityCPU(prims, count, x, y, z), [cx, cz] = [(info.cell[0] + info.cell[2]) / 2, (info.cell[1] + info.cell[3]) / 2];
    const dims = [20, 20, 20], org = [cx - 1, info.fy - 0.38, cz - 1], v = 0.25, G = new Float32Array(8000);
    for (let k = 0; k < 20; k++) for (let j = 0; j < 20; j++) for (let i = 0; i < 20; i++) G[i + 20 * (j + 20 * k)] = dens(org[0] + i * v, org[1] + j * v, org[2] + k * v);
    const f = gridDens(G, dims, org, v);
    for (const [x, y, z] of [[0, 0.5, 0], [1, 1.1, -0.5], [-0.5, 0.3, 0.5]].map(([a, b, c]) => [cx + a, info.fy + b, cz + c])) assert.ok(Math.abs(f(x, y, z) - dens(x, y, z)) < 0.2, `${x},${y},${z}`);
    assert.equal(f(50, 0, 0), 1);
  });

  // ---- per-room rubble
  const G = decorGeo(), drain = (g) => { let x; while (!(x = g.next()).done); return x.value; }, sha = (a) => createHash('sha1').update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).digest('hex');
  const room = (m, id, qf = 1) => { const c = roomsOf(m), sec = roomSector(m, id), dn = (x, y, z) => evalDensityCPU(sec.prims, sec.n, x, y, z), o = c.info[id]; return { o, dn, g: drain(rubbleG(o, dn, G, qf)) }; };
  await t('decor.rooms: per-room rubble is deterministic, rebuilds identically, differs between rooms, stays under its cap, uses all shapes over a maze', () => {
    const m = gen(42), a = room(m, 0), b = room(m, 0), c = room(m, 1);
    assert.equal(sha(a.g.inst), sha(b.g.inst)); assert.notEqual(sha(a.g.inst), sha(c.g.inst));
    const used = new Set();
    for (let id = 0; id < 12; id++) { const { o, g } = room(m, id); assert.ok(g.inst.length / 12 <= RCAP * (o.sigil.ring ? 2 : 1)); g.draws.forEach((d, k) => d[2] && used.add(k)); assert.ok(g.inst.length / 12 >= (m.rooms[id].doors.length > 3 ? 1 : 8), `room ${id} has furniture: ${g.inst.length / 12}`); } // a 4-door cross: its 6 door lanes cover the floor, so it keeps a corner piece (seed 42 room 9 had none before)
    assert.equal(used.size, 6);
  });
  await t('decor.rooms: every piece is finite, in its room box, resting on the floor (floorY slot = the surface), low, outside the door corridors', () => {
    let n = 0;
    for (const seed of [1, 42]) { const m = gen(seed); for (let id = 0; id < 14; id++) {
      const { o, dn, g } = room(m, id), [X0, Z0, X1, Z1] = o.cell;
      g.draws.forEach(([, , c, f], k) => { for (let i = f; i < f + c; i++, n++) {
        const q = Array.from(g.inst.subarray(i * 12, i * 12 + 12)); q.forEach((v) => assert.ok(Number.isFinite(v)));
        assert.ok(q[0] > X0 && q[0] < X1 && q[2] > Z0 && q[2] < Z1 && !inDoor(o, q[0], q[2], 0.5), `room ${id} piece at ${q[0]},${q[2]}`);
        assert.ok(Math.abs(dn(q[0], q[7], q[2])) < 0.08, 'floorY slot is the surface'); assert.ok(q[4] <= 1.6 && q[5] <= 0.6 && q[6] <= 0.6 || k == 5 || q[4] < 0.6, 'low pieces');
      } });
    } }
    assert.ok(n > 300, 'checked ' + n);
  });
  await t('decor.lower: in a lower room (floor y -8) every rubble piece\'s floor slot and floorY (the plants\' ground too) lie on the room\'s own floor (within one voxel of fy), not 1.7 m up', () => {
    let n = 0, nf = 0;
    for (const seed of [1, 3, 7, 22]) { const m = gen(seed, 10, 10, 1); for (const r of m.rooms.filter((q) => q.lv)) {
      const { o, dn, g } = room(m, r.id);
      for (const [, , c, f] of g.draws) for (let i = f; i < f + c; i++, n++) assert.ok(g.inst[i * 12 + 7] > o.fy - 0.5 && g.inst[i * 12 + 7] < o.fy + 0.75, `seed ${seed} room ${r.id}: piece floor ${g.inst[i * 12 + 7]} vs fy ${o.fy}`);
      for (const [x, z] of [[0.5, 0.5], [0.5, 0], [0, 0.5], [-0.5, 0]].map(([a, b]) => [o.lit[0] + a, o.lit[2] + b])) { const y = floorY(dn, x, z, o.fy + 1.7); if (y === y) { nf++; assert.ok(Math.abs(y - o.fy) < 0.25, `seed ${seed} room ${r.id}: floorY ${y} vs fy ${o.fy}`); } }
    } }
    assert.ok(n > 100 && nf > 20, `pieces ${n}, ground samples ${nf}`);
  });
  await t('decor.stair: in a stair hall (info fy 0, the real floors at the tread, the landing and y -8) every rubble piece\'s floor slot is within 0.5 m above solid ground directly under it, and no piece centre hangs more than 0.5 m above the walking surface under it', () => {
    let n = 0, ns = 0;
    const below = (dn, x, y, z) => { let d = 0; while (d < 9 && dn(x, y - d, z) <= 0) d += 0.02; return d; }; // metres from y down to the first solid
    for (let seed = 1; seed <= 30; seed++) { const m = gen(seed, 10, 10, 1); for (const r of m.rooms.filter((q) => q.arch == 'stair')) {
      ns++; const { dn, g } = room(m, r.id);
      for (const [, , c, f] of g.draws) for (let i = f; i < f + c; i++, n++) {
        const [x, y, z] = [0, 1, 2].map((a) => g.inst[i * 12 + a]), slot = g.inst[i * 12 + 7];
        assert.ok(below(dn, x, slot + 0.02, z) < 0.5, `seed ${seed} stair ${r.id}: floor slot ${slot} is ${below(dn, x, slot + 0.02, z)} m over the ground`);
        const hs = Math.max(g.inst[i * 12 + 4], g.inst[i * 12 + 5], g.inst[i * 12 + 6]); // a piece resting on the ground has its centre no higher than its largest half extent (corners reach 1.15 x the SPEC half sizes) over it
        const hang = Math.min(...[[0, 0], ...[0, 1, 2, 3, 4, 5, 6, 7].map((j) => [Math.cos(j * 0.7854) * hs, Math.sin(j * 0.7854) * hs])].map(([a, b]) => below(dn, x + a, y, z + b))); // over the nearest ground within its footprint (on a heap's slope the ground under the centre alone is lower than the corners it is seated on)
        assert.ok(hang < 0.2 + 1.2 * hs, `seed ${seed} stair ${r.id}: piece centre ${y} hangs ${hang} m over the ground (size ${hs})`);
      }
    } }
    assert.ok(ns >= 5 && n > 40, `stairs ${ns}, pieces ${n}`);
  });
  await t('decor.seat: with the renderer\'s coarse grid sampler, every piece\'s lowest corner is within 2 cm above / a third of its height below the TRUE floor under that corner (CPU twin)', () => {
    let n = 0, worst = [0, 0];
    for (const seed of [1, 42]) for (const id of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]) {
      const f = fix(seed, (m) => id < m.rooms.length ? m.rooms[id].id : m.path[1]), tr = (x, y, z) => evalDensityCPU(f.prims, f.count, x, y, z), g = drain(rubbleG(f.info, f.dens, G, 1, tr));
      g.draws.forEach(([, , c, i0], k) => { for (let i = i0; i < i0 + c; i++, n++) {
        const q = Array.from(g.inst.subarray(i * 12, i * 12 + 12)), [x, y, z, , sx, sy, sz, , qx, qy, qz, qw] = q, S = [sx, sy, sz], sh = G.sh[k];
        let lo = [0, 9, 0], hi = -9;
        for (let v = 0; v < sh.length; v += 4) {
          const a = [0, 1, 2].map((c) => sh[v + c] * S[c]), t = [qy * a[2] - qz * a[1], qz * a[0] - qx * a[2], qx * a[1] - qy * a[0]].map((e) => 2 * e), w = [a[0] + qw * t[0] + qy * t[2] - qz * t[1], a[1] + qw * t[1] + qz * t[0] - qx * t[2], a[2] + qw * t[2] + qx * t[1] - qy * t[0]];
          if (y + w[1] < lo[1]) lo = [x + w[0], y + w[1], z + w[2]]; hi = Math.max(hi, y + w[1]);
        }
        if (tr(lo[0], lo[1] + 0.5, lo[2]) > 0) continue; // the corner is inside a wall (a piece leaning on it): no floor under it
        let fl = lo[1] + 0.5; while (fl > -1 && tr(lo[0], fl, lo[2]) < 0) fl -= 0.01; // true floor: first rock below the corner's own (x, z), from half a metre above it
        if (fl > -1) { let up = fl + 0.01; for (let b = 0; b < 4; b++) { const mid = (fl + up) / 2; if (tr(lo[0], mid, lo[2]) < 0) up = mid; else fl = mid; } } // refine inside the last 1 cm step to about 0.6 mm (rock side), so 0.011 and 0.020 are told apart
        const h = hi - lo[1];
        assert.ok(lo[1] <= fl + 0.02, `seed ${seed} room ${id} kind ${k} piece ${i}: lowest corner ${(lo[1] - fl).toFixed(3)} m above the floor (hovers)`);
        assert.ok(lo[1] >= fl - Math.max(h / 3, 0.07), `seed ${seed} room ${id} kind ${k} piece ${i}: buried ${(fl - lo[1]).toFixed(3)} m of ${h.toFixed(2)}`);
        worst = [Math.max(worst[0], lo[1] - fl), Math.max(worst[1], fl - lo[1])];
      } });
    }
    console.log(`     decor.seat: ${n} pieces, worst hover ${worst[0].toFixed(3)} m, worst burial ${worst[1].toFixed(3)} m`);
    assert.ok(n > 300);
  });
  await t('decor.logs: a fallen drum (a "log", shape 5) rests on its whole bottom edge: no sample of the edge hovers > 6 cm or sinks > 12 cm, 6 mazes', () => {
    let n = 0, hv = -9, sk = 9;
    for (const sd of [1, 2, 3, 4, 7, 22]) {
      const m = gen(sd), c = roomsOf(m);
      for (const r of m.rooms.slice(0, 10)) {
        const sec = roomSector(m, r.id), ex = (x, y, z) => evalDensityCPU(sec.prims, sec.n, x, y, z), { inst, draws } = drain(rubbleG(c.info[r.id], ex, G, 1)), [, , cnt, fi] = draws[5];
        for (let j = 0; j < cnt; j++) {
          const b = (fi + j) * 12, [px, py, pz] = [inst[b], inst[b + 1], inst[b + 2]], L = inst[b + 4], [qx, qy, qz, qw] = [inst[b + 8], inst[b + 9], inst[b + 10], inst[b + 11]];
          for (let u = -1; u <= 1; u += 0.25) { // the bottom edge, local (u L, -radius, 0), rotated by the instance quaternion
            const v = [u * L, -inst[b + 5], 0], t = [2 * (qy * v[2] - qz * v[1]), 2 * (qz * v[0] - qx * v[2]), 2 * (qx * v[1] - qy * v[0])], w = [v[0] + qw * t[0] + qy * t[2] - qz * t[1], v[1] + qw * t[1] + qz * t[0] - qx * t[2], v[2] + qw * t[2] + qx * t[1] - qy * t[0]];
            const f = floorY(ex, px + w[0], pz + w[2], py + w[1] + 0.6), gap = py + w[1] - f; if (gap === gap) { hv = Math.max(hv, gap); sk = Math.min(sk, gap); }
          }
          n++;
        }
      }
    }
    console.log(`     decor.logs: ${n} drums, worst hover ${hv.toFixed(3)} m, deepest burial ${(-sk).toFixed(3)} m`);
    assert.ok(n >= 20, 'drums ' + n); assert.ok(hv <= 0.06, 'a log hovers ' + hv); assert.ok(sk >= -0.12, 'a log sinks ' + -sk);
  });
  await t('decor.light: the instanced block shader probes the room field from 0.2 m above the piece (a 5-30 cm piece sits inside the floor contact shadow otherwise: near-black side faces)', () => {
    assert.match(SOLID_WGSL, /fn fi\([^]*?return shade\(p\+vec3\(0\.,select\(\.2,0\.,hl\),0\.\)/); // the great hall's rubble is v1's call (no lift, F2b): the maze keeps the 0.2 m
  });
};
