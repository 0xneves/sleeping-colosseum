// The hall's WEST SKIN (src/hall.js SKIN_X, the last record): the hall is a cavity in infinite rock and the mesher never closes a grid boundary, so seen from outside (over the END court's east wall) the west plane of the meshed core would be cut open: rays cross it inside rock, where there is no face,
// and see the carved nave from behind. The skin is one carve box of air west of SKIN_X, so the first meshed cells hold a rock/air step = a west-facing face. Node only, point evaluations only (no density grid).
// (i) rays from a 3 x 3 eye grid in the END court (yaw -80..80 by 10, pitch 5..85 by 5) march through the END field up to the seam, then through the hall list at p - D; the entry sample = the first one with hall-local x >= the first core plane (CORE_X0) that is inside the grid's y / z box
// (a ray that crosses that plane outside the box does not enter through the west face and is not counted); the ray FAILS if the density there is rock (it entered through an uncapped cut). (ii) control: the same rays against the list minus its last record fail in large number.
// (iii) the skin changes nothing at x >= SKIN_X + 0.15 (the blend radius is 0.05) and the field is air west of SKIN_X.
import assert from 'node:assert/strict';
import { gen as gen0, CELL } from '../src/gen.js';
import { roomsOf, roomSector, hallD } from '../src/rooms.js';
import { evalDensityCPU } from '../src/field.js';
import { hallPrims, hallSector, SKIN_X, S1_ORIGIN, S1_DIMS, VOX, CORE_X0 } from '../src/hall.js';

const gen = (s, W, H, lv = 1) => gen0(s, W, H, lv); // the shipped configuration, as hall.test.mjs
const seedOf = (i) => (Math.imul(i + 1, 2654435761) ^ (i * 40503)) >>> 0;
// seeds with different door rows / END floor heights: the first four distinct (row, fy) pairs, until both END floor heights occur
const pick = () => {
  const out = [], seen = new Set(), fys = new Set();
  for (let i = 0; i < 4000 && (out.length < 4 || fys.size < 2); i++) {
    const m = gen(seedOf(i)), fy = roomsOf(m).info[m.end].fy, key = `${m.fin.row}/${fy}`;
    if (seen.has(key) || (out.length >= 4 && fys.has(fy))) continue;
    seen.add(key); fys.add(fy); out.push({ i, m, fy });
  }
  return out;
};

const run = async (t) => {
  let SEL; const stats = {};
  SEL = pick();
  const BOX = [S1_ORIGIN, S1_ORIGIN.map((o, a) => o + S1_DIMS[a] * VOX)], X1 = S1_ORIGIN[0] + CORE_X0 * VOX, STEP = 0.2, TMAX = 150;
  const rays = [];
  for (let yaw = -80; yaw <= 80; yaw += 10) for (let pitch = 5; pitch <= 85; pitch += 5) rays.push([Math.cos(pitch * Math.PI / 180) * Math.cos(yaw * Math.PI / 180), Math.sin(pitch * Math.PI / 180), Math.cos(pitch * Math.PI / 180) * Math.sin(yaw * Math.PI / 180), yaw, pitch]);

  await t(`hallskin: rays from the END court into the hall's west plane: 0 rock entries with the skin, a large share without it`, () => {
    assert.ok(SEL.length >= 4 && new Set(SEL.map((q) => q.fy)).size == 2, 'seeds differ in END floor height');
    assert.ok(SKIN_X > X1 - VOX && SKIN_X < X1 + VOX && SKIN_X > X1 && SKIN_X < X1 + VOX, `skin plane ${SKIN_X} strictly between sample columns ${X1} and ${X1 + VOX}`);
    let totU = 0, totW = 0, totC = 0; const lines = [], fails = [];
    for (const { m, fy } of SEL) {
      const D = hallD(m), F = m.fin, o = m.rooms[m.end], s = roomSector(m, o.id), at = `seed ${m.seed} (row ${F.row}, fy ${fy})`;
      const Sx = hallSector(hallPrims({ top: F.h - D[1], apse: 0, w: F.w })), L = { prims: Sx.prims, count: Sx.n }, Lc = { prims: L.prims.subarray(0, (L.count - 1) * 12), count: L.count - 1 }; // the list the game uploads (rooms.js: hallSector of hallPrims with the real top / apse / w); control: without its last record (the skin)
      assert.equal(L.count, 255);
      const dE = (x, y, z) => evalDensityCPU(s.prims, s.n, x, y, z), dH = (G, x, y, z) => evalDensityCPU(G.prims, G.count, x - D[0], y - D[1], z - D[2]);
      const xs = [o.x * CELL + 2, (o.x * CELL + 2 + F.x - 2) / 2, F.x - 2], zs = [F.z - 3, F.z, F.z + 3];
      let nU = 0, nW = 0, nC = 0, nBlock = 0, nOut = 0, nMiss = 0, nEyeRock = 0;
      for (const ex of xs) for (const ez of zs) {
        const ey = fy + 1.7;
        if (dE(ex, ey, ez) >= 0) { nEyeRock++; continue; } // the END ring's inner block: no eye inside rock
        for (const [dx, dy, dz, yaw, pitch] of rays) {
          let entry = null, blocked = false, missed = false;
          for (let u = STEP; u * dx + ex < F.x; u += STEP) if (dE(ex + dx * u, ey + dy * u, ez + dz * u) > 0) { blocked = true; break; } // the END field up to the seam
          if (!blocked) {
            // the entry sample = the exact crossing of the first core plane (a marched sample could land past the new face and read its rock side): through the west face only if it is inside the grid box in y and z
            const u = (X1 + D[0] - ex) / dx, y = ey + dy * u, z = ez + dz * u;
            if (y - D[1] >= BOX[0][1] && y - D[1] <= BOX[1][1] && z - D[2] >= BOX[0][2] && z - D[2] <= BOX[1][2]) entry = [X1 + D[0], y, z];
          }
          if (blocked) { nBlock++; continue; }
          if (!entry) { missed ? nMiss++ : nOut++; continue; }
          nU++;
          const dw = dH(L, ...entry), dc = dH(Lc, ...entry);
          if (dw > 0) { nW++; fails.push(`${at}: eye ${[ex, ey, ez].map((v) => v.toFixed(2))} yaw ${yaw} pitch ${pitch} entry ${entry.map((v) => v.toFixed(2))} d ${dw}`); }
          if (dc > 0) nC++;
        }
      }
      totU += nU; totW += nW; totC += nC;
      lines.push(`${at}: ${9 - nEyeRock} eyes in air of 9, ${nU} unblocked entries through the west face (blocked by END rock ${nBlock}, crossing the plane outside the grid's y/z ${nOut}, never reaching it ${nMiss}), failing with the skin ${nW}, without ${nC} (${(100 * nC / nU).toFixed(1)}%)`);
    }
    console.log('     ' + lines.join('\n     '));
    assert.equal(totW, 0, `rays entering rock with the skin: ${totW} of ${totU}\n` + fails.slice(0, 5).join('\n'));
    assert.ok(totU >= 300, `unblocked rays ${totU} (the test must not pass vacuously)`);
    assert.ok(totC > 0 && totC / totU > 0.5, `control: without the skin ${totC} of ${totU} rays enter rock`);
    stats.rays = `${SEL.length} seeds, ${totU} unblocked rays, failing with the skin ${totW}, without ${totC} (${(100 * totC / totU).toFixed(1)}%)`;
  });

  await t('hallskin: the skin changes nothing at hall-local x >= SKIN_X + 0.15 (2000 points, exactly equal) and the field is air west of SKIN_X', () => {
    const sec = hallSector(hallPrims({ top: 3.25, apse: 0.9 })), L = { prims: sec.prims, count: sec.n }, Lc = { prims: L.prims.subarray(0, (L.count - 1) * 12), count: L.count - 1 }; // the sector list the game uploads
    assert.equal(L.count, 255, 'the skin survives sectorPrims');
    const sk = L.prims.subarray(254 * 12, 255 * 12); // the skin is record 254: a BOX carve whose east face is SKIN_X, and the last record of the sector list too (hall.test.mjs drops it by position)
    assert.ok(sk[0] == 0 && sk[1] == 1 && Math.abs(sk[4] + sk[8] - SKIN_X) < 1e-4, `record 254: ${[...sk]}`);
    assert.deepEqual([...sec.prims.subarray((sec.n - 1) * 12)], [...sk]);
    let s = 4242; const rnd = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296;
    const pt = (x0, x1) => [x0 + (x1 - x0) * rnd(), BOX[0][1] + (BOX[1][1] - BOX[0][1]) * rnd(), BOX[0][2] + (BOX[1][2] - BOX[0][2]) * rnd()];
    // the field is a signed distance: the carve box is a distance b = x - SKIN_X to the west plane (the other faces are > 50 m away), and a carve is a smooth min of the old density d0 and b (blend 0.05 = K). So the density changes only where d0 > b - K (rock nearer the new face than the old surface);
    // wherever d0 <= b - K (air, and rock nearer to its own surface) it is EXACTLY equal; everywhere the carve never raises the density.
    const K = 0.05, NOISE = 0.012; /* the weathering noise, <= 2 x 0.006 m (hall.test.mjs) */ let nEq = 0, nIn = 0, nAir = 0, nCh = 0, worst = -1e9;
    for (let i = 0; i < 2000; i++) {
      const [x, y, z] = pt(-26.6, BOX[1][0]), a = evalDensityCPU(L.prims, L.count, x, y, z), b = evalDensityCPU(Lc.prims, Lc.count, x, y, z), dist = Math.hypot(x - SKIN_X, Math.max(0, -y)); // distance to the carve box (its floor is y 0, the other faces are far)
      assert.ok(a <= b, `the skin raised the density at ${[x, y, z]}: ${a} vs ${b}`);
      if (b <= dist - K) { assert.ok(a === b, `density differs at ${[x, y, z]}: ${a} vs ${b} (dist to the skin plane ${dist})`); nEq++; if (b > 0) nIn++; else nAir++; } else { nCh++; assert.ok(a <= dist + NOISE && a >= Math.min(b, dist) - K - NOISE, `changed density ${a} (was ${b}) is not within K + noise of min(d0, ${dist})`); }
    }
    for (let i = 0; i < 2000; i++) {
      const [x, y0, z] = pt(BOX[0][0], SKIN_X - NOISE), y = Math.abs(y0) + NOISE, a = evalDensityCPU(L.prims, L.count, x, y, z); worst = Math.max(worst, a);
      assert.ok(a <= 0, `rock west of the skin plane at ${[x, y, z]}: ${a}`);
    }
    assert.ok(nIn > 20 && nAir > 20 && nCh > 0, `identical points: ${nIn} in rock, ${nAir} in air; changed ${nCh}`);
    stats.id = `${nEq} points identical (${nIn} in rock, ${nAir} in air; ${nCh} within reach of the new face changed), 2000 points west of the plane (by more than the noise), max density ${worst.toExponential(2)}`;
    console.log('     hallskin: ' + stats.id);
  });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('hallskin.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 90)); } catch (x) { f++; console.log('FAIL', n.slice(0, 90), x.message.slice(0, 900)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
