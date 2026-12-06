import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { growG, growKinds, plantGeo, GCAP, roomCap } from '../src/flora.js';
import { inDoor } from '../src/decor.js';
import { gen } from '../src/gen.js';
import { roomsOf, roomSector } from '../src/rooms.js';
import { evalDensityCPU } from '../src/field.js';
import { rng } from '../src/util.js';

export default async (t) => {
  await t('flora: meshes finite, bounded, the vine points down, every kind has triangles', () => {
    const F = { geo: plantGeo().geo, draws: plantGeo().v };
    assert.ok(F.geo.every(Number.isFinite));
    const lim = [[0.7, 0, 0.7], [1.1, 1.1, 1.1], [0.5, 0.75, 0.5], [0.5, 1.05, 0.5], [0.1, 0.15, 0.1]];
    F.draws.forEach(([c, f], k) => {
      assert.ok(c >= 30 && c % 3 == 0, 'tris kind ' + k);
      for (let i = f * 8; i < (f + c) * 8; i += 8) {
        assert.ok(Math.hypot(F.geo[i], F.geo[i + 2]) <= lim[k][0] + 0.3 && F.geo[i + 1] <= lim[k][1] || (k < 3 && F.geo[i + 1] < 1.1 && F.geo[i + 1] > -0.1), `bounds kind ${k}: ${F.geo.subarray(i, i + 3)}`);
        assert.ok(F.geo[i + 3] >= 0 && F.geo[i + 3] <= 1 && F.geo[i + 4 + 3] >= 0 && F.geo[i + 4 + 3] <= 3, 'u / material');
        if (k == 3) assert.ok(F.geo[i + 1] <= 0.001 && F.geo[i + 1] >= -1.001, 'hangs down');
        if (k != 3) assert.ok(F.geo[i + 1] >= -0.001, 'ground plant above its base');
      }
    });
  });

  // ---- per-room growth (streamed rooms), through the CPU twin of the room's own density
  const PGV = plantGeo().v, drain = (g) => { let x; while (!(x = g.next()).done); return x.value; }, sha = (a) => createHash('sha1').update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).digest('hex');
  const room = (m, id, qf = 1) => { const c = roomsOf(m), sec = roomSector(m, id), dn = (x, y, z) => evalDensityCPU(sec.prims, sec.n, x, y, z), o = c.info[id]; return { o, dn, g: drain(growG(o, growKinds(c.info)[id], dn, qf, PGV)) }; };
  const set12 = (m) => { const I = roomsOf(m).info, e = I.findIndex((o) => o.sigil.ring); return [...I.keys()].filter((i) => i != e).slice(0, 11).concat(e); }; // 11 rooms + the END court = the worst live set of 12
  await t('flora.rooms: per-room growth is deterministic per (seed, room); an eviction + rebuild gives the identical instance buffer; rooms differ', () => {
    const m = gen(42), a = room(m, 0), b = room(m, 0), c = room(m, 1);
    assert.equal(sha(a.g.inst), sha(b.g.inst)); assert.deepEqual(a.g.draws, b.g.draws); assert.notEqual(sha(a.g.inst), sha(c.g.inst));
    assert.notEqual(sha(room(gen(7), 0).g.inst), sha(a.g.inst));
    assert.ok(a.g.inst.length / 12 > 100, 'a lit chamber is planted: ' + a.g.inst.length / 12);
  });
  await t('flora.rooms: instance caps hold over a 12-room live set (11 rooms + END) at every quality tier, and the live total stays under the global caps', () => {
    for (const seed of [1, 42]) for (const qf of [1, 0.7, 0.4]) {
      const m = gen(seed), tot = [0, 0, 0, 0, 0];
      for (const id of set12(m)) { const { o, g } = room(m, id, qf), cap = roomCap(qf, !!o.sigil.ring); g.draws.forEach((d, k) => { assert.ok(d[2] <= cap[k], `room ${id} kind ${k}: ${d[2]} > ${cap[k]}`); tot[k] += d[2]; }); }
      tot.forEach((v, k) => assert.ok(v <= Math.floor(GCAP[k] * qf) , `global cap kind ${k}: ${v}`));
    }
  });
  await t('flora.rooms: the nave (2-cell hall) grows lush: its own 1.5 share of the caps (END 2 + two naves 3 + nine rooms still <= the global caps), caps hold, >= 1.5x the plants of an ordinary room, its dominant kind differs from its door neighbours', () => {
    for (let k = 0; k < 5; k++) assert.ok(roomCap(1, true)[k] + 2 * roomCap(1, false, true)[k] + 9 * roomCap(1)[k] <= GCAP[k], 'share budget kind ' + k);
    for (const seed of [1, 42, 7]) for (const qf of [1, 0.4]) {
      const m = gen(seed), nv = m.rooms.find((o) => o.arch == 'nave'), { o, dn, g } = room(m, nv.id, qf), cap = roomCap(qf, false, true), kinds = growKinds(roomsOf(m).info), [X0, Z0, X1, Z1] = o.cell;
      g.draws.forEach((d, k) => assert.ok(d[2] <= cap[k], `seed ${seed} nave kind ${k}: ${d[2]} > ${cap[k]}`));
      for (let i = 0; i < g.inst.length / 12; i++) { const [x, , z] = g.inst.subarray(i * 12, i * 12 + 3); assert.ok(x >= X0 && x <= X1 && z >= Z0 && z <= Z1, `seed ${seed}: plant outside the hall`); }
      for (const d of nv.doors) assert.notEqual(kinds[nv.id], kinds[d.to], `seed ${seed}: nave and neighbour ${d.to} share a dominant kind`);
      if (qf == 1) { const mean = [0, 1, 2, 3, 4, 5].map((id) => room(m, id).g.inst.length / 12).reduce((a, b) => a + b) / 6; assert.ok(g.inst.length / 12 >= 1.5 * mean, `seed ${seed} nave ${g.inst.length / 12} vs ordinary ${mean}`); }
    }
  });
  await t('flora.rooms: every instance sits inside its room cell box on a real surface (<= 0.1 m, air above; vines hang from a ceiling with air below), none inside a door corridor, fungi only in dead ends', () => {
    let n = 0;
    for (const seed of [1, 42]) { const m = gen(seed); for (const id of set12(m)) {
      const { o, dn, g } = room(m, id), [X0, Z0, X1, Z1] = o.cell;
      g.draws.forEach(([, , c, f], k) => { for (let i = f; i < f + c; i++, n++) {
        const [x, y, z] = g.inst.subarray(i * 12, i * 12 + 3);
        assert.ok(x >= X0 && x <= X1 && z >= Z0 && z <= Z1, `box room ${id}`); assert.ok(!inDoor(o, x, z), `door corridor room ${id} kind ${k} at ${x},${z}`);
        assert.ok(Math.abs(dn(x, y, z)) <= 0.12, `surface room ${id} kind ${k}: dens ${dn(x, y, z)}`);
        if (k == 3) assert.ok(dn(x, y - 0.35, z) <= 0 && dn(x, y + 0.2, z) > -0.12, 'vine under a ceiling'); else if (k < 3) assert.ok(dn(x, y + 0.1, z) < 0, 'air above');
        if (k == 4) assert.ok(o.doors.length == 1 || o.sigil.ring, 'fungi in a dead end only');
      } });
    } }
    assert.ok(n > 2000, 'enough instances were checked: ' + n);
  });
  await t('flora.rooms: no two adjacent rooms share the dominant growth kind (30 seeds), and all five kinds occur', () => {
    const seen = new Set();
    for (let seed = 1; seed <= 30; seed++) { const I = roomsOf(gen(seed)).info, K = growKinds(I); for (const o of I) { seen.add(K[o.id]); for (const d of o.doors) assert.notEqual(K[o.id], K[d.to], `seed ${seed} rooms ${o.id}/${d.to}`); } }
    assert.equal(seen.size, 5);
  });
  await t('flora.rooms: moonlit chambers are thicker than dark dry rooms (growth follows the patch and the descriptor density)', () => {
    const m = gen(1), I = roomsOf(m).info, cnt = I.slice(0, 24).map((o, i) => [o.growth.density, room(m, i).g.inst.length / 12]), hi = cnt.filter((c) => c[0] >= 0.75), lo = cnt.filter((c) => c[0] <= 0.25), av = (a) => a.reduce((s, c) => s + c[1], 0) / a.length;
    assert.ok(hi.length && lo.length && av(hi) > 1.5 * av(lo), `dense ${av(hi)} vs sparse ${av(lo)}`);
  });
};
