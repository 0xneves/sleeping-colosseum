// The stone giant in the real route, as far as Node can show it (port of 97kb-giant/scripts/giantflow.test.mjs, 4 tests). v1's flow test spawns a release build and reads main.js text; what is meaningful in Node now is the WAKE flow:
//   ported: giantflow wake (the real walker walks the ramp into the arena through the wrapper; dormant until the step that takes its feet to ring r < 24; the arena respawn point is dormant) and the ?giant=1 spawn geometry (the respawn point rs).
//   ported in giantpage.test.mjs (G4): giantflow release (the build ships the giant and no dev entry), giantflow pause (the giant block only inside if (!paused), tremor / clock wiring in main.js). NOT ported: the ?giant=1 main.js hook text (v2's harness hook is --giant / window.__gs).
import assert from 'node:assert/strict';
import { gate } from '../src/stream.js';
import { sdfLid, sdfCap, sdfPlugs } from '../src/sdf.js';
import { SECTOR, FU, FA } from '../src/arena.js';
import { respawnA, worldBox } from '../src/rooms.js';
import * as g from '../src/giant.js';
import * as gw from '../src/giantw.js';
import * as pl from '../src/player.js';
import { world, picks, walk } from './undercroft.test.mjs';

const { ST, I } = g, DT = 1 / 60, E = 45 / 35;
const place = (D, x, y, z) => { pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [D[0] + x, D[1] + y, D[2] + z]; pl.P[11] = pl.P[1] + pl.EYE; for (let i = 0; i < 40; i++) pl.step(0, 0, 0, 0, 0, DT); };

export default async (t) => {
  const PK = picks(), A = PK[0], B = PK.find((p) => p.fy != A.fy) || PK[1];
  await t('giantflow wake: the real walker from the undercroft up the ramp and out of the mouth keeps the giant dormant and wakes it on the very step that takes the feet to ring r < 24 (arena respawn, ramp, the walk to the mouth stay dormant); D.y 0 and .25', () => {
    for (const { m } of [A, B]) {
      const w = world(m, 2), D = w.D; gw.setD(D); gw.setGround(null); gw.reset();
      // the respawn point of the arena (world pose SECTOR.A.rs + D) is dormant and the nearest mass is 15..30 m away (v1's ?giant=1 spawn)
      const rs = SECTOR.A.rs, rr = Math.hypot(rs[0] - 108, rs[2] * E); assert.ok(rr >= 24 && rr < 25, 'the respawn point is on the floor, outside the wake zone: r ' + rr);
      for (let k = 0; k < 120; k++) gw.step(DT, D[0] + rs[0], D[1] + rs[1], D[2] + rs[2]); assert.equal(ST[I.MODE], 0, 'standing at the arena respawn does not wake it');
      const near = gw.near(D[0] + rs[0], D[2] + rs[2]); assert.ok(near > 15 && near < 30, 'the nearest mass is ' + near + ' m away'); assert.ok(Math.abs(gw.groundAt(rs[0] + D[0], rs[2] + D[2]) - (D[1] + FA)) < 1e-12, 'giant floor = the arena floor at rs');
      gw.reset();
      // the real route: undercroft (50, FU, -6) -> (60, 3.1, -6) -> (66, 5.3, -6) (the ramp), then east along the ramp centre line with the real player, the giant stepped every frame like the page loop will
      place(D, 50, FU + 0.02, -6); const r = walk(w, [[52, FU, -6], [60, 3.1, -6], [66, 5.3, -6]], 40); assert.ok(r.ok, r.at);
      let woke = -1, last = 0, k = 0;
      for (; k < 60 * 60; k++) {
        pl.step(1, 0, 0, 0, 0, DT);
        gw.step(DT, pl.P[0], pl.P[1], pl.P[2]);
        const ring = Math.hypot(pl.P[0] - D[0] - 108, (pl.P[2] - D[2]) * E);
        if (ST[I.MODE] > 0) { woke = k; last = ring; break; }
        assert.ok(ring >= 24 - 1e-9, 'dormant while off the floor: ring ' + ring);
      }
      assert.ok(woke > 0, 'it woke'); assert.ok(last < 24 && last > 23.6, 'woke at ring ' + last.toFixed(2));
      const lx = pl.P[0] - D[0]; assert.ok(lx > 84.5 && lx < 87.5, 'in the open arena mouth, local x ' + lx.toFixed(2)); assert.ok(Math.abs(pl.P[1] - D[1] - FA) < 0.1, 'on the arena floor');
      console.log(`     giantflow wake D.y ${D[1]}: woke ${(woke / 60).toFixed(1)} s after the ramp waypoint, at ring ${last.toFixed(2)}, local x ${lx.toFixed(2)}, feet y ${(pl.P[1] - D[1]).toFixed(3)}`);
      // the rise needs the wrapper's world masses, drawn from the same state
      for (let j = 0; j < 60; j++) gw.step(DT, pl.P[0], pl.P[1], pl.P[2]); const X = gw.masses(); assert.ok(Math.abs(X[1] - (g.X[1] + D[1])) < 1e-3, 'masses() in world');
    }
  });
  await t('giantflow respawn: v2 sends a walker who leaves the world box beyond hall-local x 60 to the arena pose; the giant\'s reset() is the hook for it (the walker standing there does not wake it, reset() returns the dormant ruin)', () => {
    const { m } = A, w = world(m, 2), D = w.D, rs = respawnA(m); gw.setD(D); pl.setWorld(worldBox(m), [3, 1, 4], rs.p, rs.x);
    for (let k = 0; k < 60 * 20; k++) gw.step(DT, D[0] + 88, D[1] + FA, D[2] - 6.3); assert.ok(ST[I.MODE] >= 1, 'woken');
    pl.P.fill(0); [pl.P[0], pl.P[1], pl.P[2]] = [D[0] + 100, 99, D[2]]; pl.step(0, 0, 0, 0, 0, DT); gw.reset();
    assert.deepEqual([pl.P[0], pl.P[1], pl.P[2]].map((v, i) => +(v - D[i]).toFixed(3)), SECTOR.A.rs, 'respawned on the arena pose');
    for (let k = 0; k < 120; k++) gw.step(DT, pl.P[0], pl.P[1], pl.P[2]); assert.equal(ST[I.MODE], 0, 'dormant again after reset + respawn'); assert.equal(ST[I.P], 0);
  });
  await t('giantflow: the switches and the walker\'s world are put back for the suites that follow', () => { gate.a = 0; gate.u = 0; gate.hall = 0; sdfLid(0, 0); sdfCap(0); sdfPlugs([]); pl.setWorld([[-1e9, -1e9, -1e9], [1e9, 1e9, 1e9]], [0, 0, 0]); gw.setD([0, 0, 0]); gw.reset(); assert.equal(gate.a, 0); });
};
