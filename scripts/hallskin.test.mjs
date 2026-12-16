// The hall's WEST SKIN (src/hall.js SKIN_X, the last record): the hall is a cavity in infinite rock and the mesher never closes a grid boundary, so seen from outside (over the END court's east wall) the west plane of the meshed core would be cut open: rays cross it inside rock, where there is no face,
// and see the carved nave from behind. The skin is one carve box of air west of SKIN_X, so the first meshed cells hold a rock/air step = a west-facing face. Node only, point evaluations only (no density grid).
// (i) rays from a 3 x 3 eye grid in the END court (yaw -80..80 by 10, pitch 5..85 by 5) march through the END field up to the seam, then through the hall list at p - D; the entry sample = the first one with hall-local x >= the first core plane (CORE_X0) that is inside the grid's y / z box
// (a ray that crosses that plane outside the box does not enter through the west face and is not counted); the ray FAILS if the density there is rock (it entered through an uncapped cut). (ii) control: the same rays against the list minus its last record fail in large number.
// (iii) the skin changes nothing at x >= SKIN_X + 0.15 (the blend radius is 0.05) and the field is air west of SKIN_X.
// SLICE 2: the skin is ONE record that is air OUTSIDE the box x >= SKIN_X, |z| <= SKIN_Z (above the floor), so the north and south cuts of the grid are faced too: a boundary lattice on the three planes (air with the skin, mostly rock without), eyes NW / SW of the hall above the maze roofs
// with rays into the north / south faces, the identity of the interior (now three planes), no v1 air beyond |z| = SKIN_Z below the roof, and the twin pins (the CPU and WGSL sources hold the new branch; no other record carries it).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gen as gen0, CELL } from '../src/gen.js';
import { roomsOf, roomSector, hallD } from '../src/rooms.js';
import { evalDensityCPU } from '../src/field.js';
import { hallPrims, hallSector, SKIN_X, SKIN_Z, SKIN_UP, S1_ORIGIN, S1_DIMS, VOX, CORE_X0 } from '../src/hall.js';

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
      let nU = 0, nW = 0, nC = 0, nBlock = 0, nOut = 0, nEyeRock = 0;
      for (const ex of xs) for (const ez of zs) {
        const ey = fy + 1.7;
        if (dE(ex, ey, ez) >= 0) { nEyeRock++; continue; } // the END ring's inner block: no eye inside rock
        for (const [dx, dy, dz, yaw, pitch] of rays) {
          let entry = null, blocked = false; // every ray heads east (dx > 0: yaw <= 80, pitch <= 85), so the march always reaches the plane or is blocked: no "never reaching it" case
          for (let u = STEP; u * dx + ex < X1 + D[0]; u += u * dx + ex > X1 + D[0] - 0.15 ? 0.002 : u * dx + ex > X1 + D[0] - 0.5 ? 0.01 : STEP) if (dE(ex + dx * u, ey + dy * u, ez + dz * u) > 0) { blocked = true; break; } // the END field up to the first core plane (hall.test.mjs: END core hi = hall core lo, 0.12 m past the seam): the END's own mesh owns it, the tunnel ceiling there is the END's
          if (!blocked) {
            // the entry sample = the exact crossing of the first core plane (a marched sample could land past the new face and read its rock side): through the west face only if it is inside the grid box in y and z
            const u = (X1 + D[0] - ex) / dx, y = ey + dy * u, z = ez + dz * u;
            if (y - D[1] >= BOX[0][1] && y - D[1] <= BOX[1][1] && z - D[2] >= BOX[0][2] && z - D[2] <= BOX[1][2]) entry = [X1 + D[0], y, z];
          }
          if (blocked) { nBlock++; continue; }
          if (!entry) { nOut++; continue; }
          nU++;
          const dw = dH(L, ...entry), dc = dH(Lc, ...entry);
          if (dw > 0) { nW++; fails.push(`${at}: eye ${[ex, ey, ez].map((v) => v.toFixed(2))} yaw ${yaw} pitch ${pitch} entry ${entry.map((v) => v.toFixed(2))} d ${dw}`); }
          if (dc > 0) nC++;
        }
      }
      totU += nU; totW += nW; totC += nC;
      lines.push(`${at}: ${9 - nEyeRock} eyes in air of 9, ${nU} unblocked entries through the west face (blocked by END rock ${nBlock}, crossing the plane outside the grid's y/z ${nOut}), failing with the skin ${nW}, without ${nC} (${(100 * nC / nU).toFixed(1)}%)`);
    }
    console.log('     ' + lines.join('\n     '));
    assert.equal(totW, 0, `rays entering rock with the skin: ${totW} of ${totU}\n` + fails.slice(0, 5).join('\n'));
    assert.ok(totU >= 300, `unblocked rays ${totU} (the test must not pass vacuously)`);
    assert.ok(totC > 0 && totC / totU > 0.5, `control: without the skin ${totC} of ${totU} rays enter rock`);
    stats.rays = `${SEL.length} seeds, ${totU} unblocked rays, failing with the skin ${totW}, without ${totC} (${(100 * totC / totU).toFixed(1)}%)`;
  });

  await t('hallskin: the skin changes nothing at hall-local x >= SKIN_X + 0.15 (2000 points, exactly equal) and the field is air west of SKIN_X', () => {
    const sec = hallSector(hallPrims({ top: 3.25, apse: 0.9 })), L0 = { prims: sec.prims, count: sec.n }; // the sector list the game uploads
    const noZone = (G) => { const o = []; for (let i = 0; i < G.count; i++) if (G.prims[i * 12] !== 5) o.push(...G.prims.subarray(i * 12, i * 12 + 12)); return { prims: new Float32Array(o), count: o.length / 12 }; }; // weathering ZONEs add up to +-0.8 m of noise (not the faint +-0.012 the bounds below are derived from): the identity is a statement about the geometry, so it is read without them
    const L = noZone(L0), Lc = { prims: L.prims.subarray(0, (L.count - 1) * 12), count: L.count - 1 };
    assert.equal(L0.count, 255, 'the skin survives sectorPrims');
    const sk = L0.prims.subarray(254 * 12, 255 * 12); // the skin is record 254: a BOX carve whose east face is SKIN_X, and the last record of the sector list too (hall.test.mjs drops it by position)
    assert.ok(sk[0] == 0 && sk[1] == 1 && sk[11] < 0 && Math.abs(sk[4] - sk[8] - SKIN_X) < 1e-4 && Math.abs(sk[5] - (3.25 + SKIN_UP)) < 1e-6 && sk[6] == 0 && sk[10] == SKIN_Z, `record 254 (BOX carve, aux2 < 0 = outside; west face SKIN_X, east end far past the grid, base = top + SKIN_UP, |z| <= SKIN_Z): ${[...sk]}`);
    const Y0 = sk[5]; // the base of the skin (hall-local) for this list (top 3.25)
    assert.ok(sk[4] + sk[8] > BOX[1][0] + 50, 'the east end of the kept box is far past the grid');
    for (const zc of [-SKIN_Z, SKIN_Z]) { const k = (zc - S1_ORIGIN[2]) / VOX, i = Math.floor(k); assert.ok(i >= 1 && i + 1 <= S1_DIMS[2] - 1 && k - i > 0.05 && k - i < 0.95, `z plane ${zc} sits strictly between sample rows ${i} / ${i + 1}, both of them meshed (mesh.js: a z edge p[2] is emitted for 1 <= p[2] < N - 1, the cells of layer p[2] exist up to N - 2)`); } // the south plane is in the LAST meshed cell pair (rows 110 / 111 of 112), the north one in rows 2 / 3
    assert.deepEqual([...sec.prims.subarray((sec.n - 1) * 12)], [...sk]);
    let s = 4242; const rnd = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296;
    const pt = (x0, x1, zl = BOX[0][2], zh = BOX[1][2]) => [x0 + (x1 - x0) * rnd(), BOX[0][1] + (BOX[1][1] - BOX[0][1]) * rnd(), zl + (zh - zl) * rnd()];
    // the field is a signed distance: the carve box is a distance b = x - SKIN_X to the west plane (the other faces are > 50 m away), and a carve is a smooth min of the old density d0 and b (blend 0.05 = K). So the density changes only where d0 > b - K (rock nearer the new face than the old surface);
    // wherever d0 <= b - K (air, and rock nearer to its own surface) it is EXACTLY equal; everywhere the carve never raises the density.
    const K = 0.05, NOISE = 0.012; /* the weathering noise, <= 2 x 0.006 m (hall.test.mjs) */ let nEq = 0, nIn = 0, nAir = 0, nCh = 0, worst = -1e9;
    for (let i = 0; i < 2000; i++) {
      const [x, y, z] = pt(-26.6, BOX[1][0], -SKIN_Z + 0.15, SKIN_Z - 0.15), a = evalDensityCPU(L.prims, L.count, x, y, z), b = evalDensityCPU(Lc.prims, Lc.count, x, y, z), dist = Math.max(Math.min(x - SKIN_X, SKIN_Z - Math.abs(z)), Y0 - y); // the skin's own value inside the kept box: the nearest of the three planes, and the base Y0 (max = the intersection); the east end is far
      assert.ok(a <= b, `the skin raised the density at ${[x, y, z]}: ${a} vs ${b}`);
      if (b <= dist - K) { assert.ok(a === b, `density differs at ${[x, y, z]}: ${a} vs ${b} (dist to the skin plane ${dist})`); nEq++; if (b > 0) nIn++; else nAir++; } else { nCh++; assert.ok(a <= dist + NOISE && a >= Math.min(b, dist) - K - NOISE, `changed density ${a} (was ${b}) is not within K + noise of min(d0, ${dist})`); }
    }
    for (let i = 0; i < 2000; i++) {
      const [x, y0, z] = pt(BOX[0][0], SKIN_X - NOISE), y = Y0 + NOISE + (BOX[1][1] - Y0 - NOISE) * (y0 - BOX[0][1]) / (BOX[1][1] - BOX[0][1]), a = evalDensityCPU(L.prims, L.count, x, y, z); worst = Math.max(worst, a);
      assert.ok(a <= 0, `rock west of the skin plane at ${[x, y, z]}: ${a}`);
    }
    for (let i = 0; i < 2000; i++) { // north / south of the kept box: air for every x of the grid core past the west plane
      const [x, y0, z0] = pt(X1, BOX[1][0], SKIN_Z + NOISE, BOX[1][2]), y = Y0 + NOISE + (BOX[1][1] - Y0 - NOISE) * (y0 - BOX[0][1]) / (BOX[1][1] - BOX[0][1]), z = i & 1 ? z0 : -z0, a = evalDensityCPU(L.prims, L.count, x, y, z);
      assert.ok(a <= 0, `rock beyond the north / south skin plane at ${[x, y, z]}: ${a}`);
    }
    assert.ok(nIn > 20 && nAir > 20 && nCh > 0, `identical points: ${nIn} in rock, ${nAir} in air; changed ${nCh}`);
    stats.id = `${nEq} points identical (${nIn} in rock, ${nAir} in air; ${nCh} within reach of the new face changed), 2000 points west of the plane (by more than the noise), max density ${worst.toExponential(2)}`;
    console.log('     hallskin: ' + stats.id);
  });

  const sectorOf = (top, apse) => { const S = hallSector(hallPrims({ top, apse, w: 4 })), L = { prims: S.prims, count: S.n }; return [L, { prims: S.prims.subarray(0, (S.n - 1) * 12), count: S.n - 1 }]; }; // [the list the game uploads, the control without its last record]

  await t('hallskin: below the skin\'s base the hall is as before the skin: 4000 points anywhere in the grid (west of the core plane and |z| > 13.5 included) with y < base - 0.1: the SIGN is identical; the density is EXACTLY equal wherever |d0| <= skin value - K; and for every point with |d0| < 0.5 and y < base - 0.6', () => {
    // the skin's value at a point below its base Y0 (the field's own: max(inside distance to the planes, Y0 - y); outside the kept box the plane term is negative, so Y0 - y): a carve is a smooth min of d0 and that value (blend K), so d0 is untouched where d0 <= value - K. Deep rock reads the (smaller) value instead: a truthful distance to the new air above the base, same sign.
    const K = 0.05, out = [];
    for (const top of [3.25, 3]) {
      const [L, Lc] = sectorOf(top, 0), Y0 = top + SKIN_UP; let s = 777 + top; const rnd = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296;
      let n = 0, signBad = 0, eq = 0, capped = 0, band = 0, bandBad = 0, nA = 0, aBad = 0, west = 0, ns = 0;
      for (let i = 0; i < 16000; i++) {
        const x = BOX[0][0] + (BOX[1][0] - BOX[0][0]) * rnd(), z = BOX[0][2] + (BOX[1][2] - BOX[0][2]) * rnd(), y = BOX[0][1] + (Y0 - 0.1 - BOX[0][1]) * rnd();
        const a = evalDensityCPU(L.prims, L.count, x, y, z), b = evalDensityCPU(Lc.prims, Lc.count, x, y, z), h = Math.abs(x) < 1e9 && x >= SKIN_X && Math.abs(z) <= SKIN_Z ? Math.min(x - SKIN_X, SKIN_Z - Math.abs(z)) : -1, v = Math.max(h, Y0 - y);
        if (i < 4000) { n++; if ((a < 0) !== (b < 0)) signBad++; if (x < X1) west++; if (Math.abs(z) > SKIN_Z) ns++; if (Math.abs(b) <= v - K) { nA++; if (a !== b) aBad++; } if (a === b) eq++; else capped++; }
        if (Math.abs(b) < 0.5 && y < Y0 - 0.6) { band++; if (a !== b) bandBad++; }
      }
      assert.equal(signBad, 0, `${top}: ${signBad} of ${n} points below the base change sign with the skin`);
      assert.equal(aBad, 0, `${top}: ${aBad} of ${nA} points with |d0| <= skin value - K differ`);
      assert.equal(bandBad, 0, `${top}: ${bandBad} of ${band} points with |d0| < 0.5, y < base - 0.6 differ`);
      assert.ok(nA > 1000 && band > 200 && west > 100 && ns > 100, `${top}: classes ${nA} / ${band} / west ${west} / z ${ns}`);
      out.push(`top ${top} (base ${Y0}): ${n} pts, sign changes 0, exact ${eq} (of which ${nA} by the |d0| <= value - K rule), capped deep rock ${capped}, band |d0| < 0.5: ${band} pts all exact; ${west} west of the core plane, ${ns} beyond |z| 13.5`);
    }
    console.log('     hallskin: below the base ' + out.join('; '));
  });

  await t('hallskin: boundary lattice (every 0.5 m, from 0.3 m above the base of the skin to the grid top) on the grid\'s WEST (first core plane), NORTH and SOUTH cut: air with the skin, mostly rock without it', () => {
    const planes = { west: (u, y) => [X1, y, u], north: (u, y) => [u, y, BOX[0][2]], south: (u, y) => [u, y, BOX[1][2]] }, us = { west: [BOX[0][2], BOX[1][2]], north: [X1, BOX[1][0]], south: [X1, BOX[1][0]] }, out = [];
    for (const [top, apse] of [[3.25, 0], [3, 0.9]]) {
      const [L, Lc] = sectorOf(top, apse);
      for (const nm of Object.keys(planes)) {
        let n = 0, rock = 0, ctl = 0;
        for (let u = us[nm][0]; u <= us[nm][1] + 1e-9; u += 0.5) for (let y = top + SKIN_UP + 0.3; y <= BOX[1][1] + 1e-9; y += 0.5) {
          const p = planes[nm](u, y), a = evalDensityCPU(L.prims, L.count, ...p), c = evalDensityCPU(Lc.prims, Lc.count, ...p);
          n++; if (a > 0) rock++; if (c > 0) ctl++;
        }
        assert.equal(rock, 0, `${top}/${apse} ${nm}: ${rock} of ${n} lattice points are rock with the skin`);
        assert.ok(ctl / n > 0.5, `${top}/${apse} ${nm}: control (no skin) only ${ctl} of ${n} rock`);
        out.push(`${top}/${apse} ${nm} ${n} pts, rock with skin 0, without ${ctl} (${(100 * ctl / n).toFixed(1)}%)`);
      }
    }
    console.log('     hallskin: lattice ' + out.join('; '));
  });

  await t('hallskin: eyes NW / SW of the hall above the maze roofs (5.5 m, 16..40 m off the door row), rays at elevation 0..60 into the grid: none enters its north / south / west face in rock with the skin, many without', () => {
    let tot = 0, bad = 0, ctl = 0; const side = [0, 0, 0], sideC = [0, 0, 0], fails = [], lines = [];
    const lo = [X1, BOX[0][1], BOX[0][2]], hi = [BOX[1][0], BOX[1][1], BOX[1][2]];
    for (const { m } of SEL) {
      const D = hallD(m), F = m.fin, [L, Lc] = sectorOf(F.h - D[1], 0); let n = 0, w = 0, c = 0;
      for (const ex of [F.x - 15, F.x - 30]) for (const ez of [F.z - 35, F.z - 18, F.z + 18, F.z + 35]) for (const eh of [5.5, 4.75 + 0.2 - D[1]]) { // eye heights above the hall floor: 5.5, and the LOWEST a maze ray can have (the rock top rooms.js TOP = 4.75, absolute) + 0.2
        const e = [ex - D[0], eh, ez - D[2]];
        for (let xt = -26; xt <= 24; xt += 4) for (let el = 0; el <= 60; el += 10) {
          const hx = xt - e[0], hz = -e[2], hl = Math.hypot(hx, hz), ce = Math.cos(el * Math.PI / 180), dr = [ce * hx / hl, Math.sin(el * Math.PI / 180), ce * hz / hl];
          let t0 = 0, t1 = 1e9, ax = -1;
          for (let a = 0; a < 3; a++) { const ta = (lo[a] - e[a]) / dr[a], tb = (hi[a] - e[a]) / dr[a], tn = Math.min(ta, tb), tf = Math.max(ta, tb); if (tn > t0) { t0 = tn; ax = a; } t1 = Math.min(t1, tf); }
          if (ax < 0 || t0 > t1) continue; // never enters the core box
          const p = e.map((v, a) => v + dr[a] * t0), dw = evalDensityCPU(L.prims, L.count, ...p), dc = evalDensityCPU(Lc.prims, Lc.count, ...p);
          n++; side[ax]++; if (dw > 0) { w++; fails.push(`seed ${m.seed}: eye ${[ex, ez]} target x ${xt} elevation ${el}: entry ${p.map((v) => v.toFixed(2))} (axis ${ax}) d ${dw}`); } if (dc > 0) { c++; sideC[ax]++; }
        }
      }
      tot += n; bad += w; ctl += c; lines.push(`seed ${m.seed}: ${n} entering rays, rock with the skin ${w}, without ${c}`);
    }
    console.log('     hallskin: eyes outside ' + lines.join('; ') + `; entries by face (west, top, north/south by axis x,y,z: ${side}), rock without the skin by face ${sideC}`);
    assert.equal(bad, 0, `${bad} of ${tot} rays enter rock with the skin\n` + fails.slice(0, 5).join('\n'));
    assert.ok(tot >= 300 && side[2] >= 100, `entering rays ${tot}, through a z face ${side[2]} (the test must not pass vacuously)`);
    assert.ok(sideC[2] > 0 && ctl / tot > 0.5, `control: ${ctl} of ${tot} enter rock without the skin (z faces ${sideC[2]})`);
  });

  await t('hallskin: no v1 record carves air at or beyond |z| = SKIN_Z below the roof (the new north / south faces open no hole in the aisle walls): the list without the skin is rock on z in [SKIN_Z, grid cut], y in [0, 19.4], x over the core', () => {
    const [, Lc] = sectorOf(3.25, 0.9); let n = 0;
    for (const zs of [1, -1]) for (let z = SKIN_Z; z <= 13.87; z += 0.125) for (let y = 0; y <= 19.4; y += 0.5) for (let x = X1; x <= BOX[1][0]; x += 0.5) { n++; const d = evalDensityCPU(Lc.prims, Lc.count, x, y, zs * z); assert.ok(d > 0, `air at ${[x, y, zs * z]}: ${d}`); }
    assert.ok(n > 10000);
  });

  await t('hallskin: twins: the CPU density and the WGSL hold the "BOX with aux2 < 0 = outside, from the centre height up" branch, and only the hall skin carries it', () => {
    const cpu = readFileSync(new URL('../src/field.js', import.meta.url), 'utf8'), gpu = readFileSync(new URL('../src/shaders.js', import.meta.url), 'utf8');
    assert.ok(cpu.includes('if (t === 0) { const r = bx(x, y, z, sx, sy, sz, g); return P[o + 11] < 0 ? Math.max(-r, -y) : r; }'), 'field.js sd');
    assert.ok(cpu.includes('t === 5 || (t === 0 && P[o + 11] < 0) ? null :'), 'field.js bounds: no AABB skip for an outside-box');
    assert.ok(gpu.includes('if t==0u{d=bx(q,s,x);if P[b+11u]<0.{d=max(-d,-q.y);}}'), 'shaders.js sd');
    let boxes = 0, flagged = 0;
    for (let i = 0; i < 24; i++) { const m = gen(seedOf(i)); for (const o of m.rooms) { const s = roomSector(m, o.id); for (let r = 0; r < s.n; r++) if (s.prims[r * 12] === 0) { boxes++; if (s.prims[r * 12 + 11] < 0) flagged++; } } const h = roomSector(m, m.rooms.length); for (let r = 0; r < h.n; r++) if (h.prims[r * 12] === 0 && h.prims[r * 12 + 11] < 0) { flagged++; assert.equal(r, h.n - 1, 'the flagged record is the hall\'s last'); } }
    assert.equal(flagged, 24, `flagged BOX records: one per hall (24), none in a maze room (${boxes} boxes scanned)`);
  });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('hallskin.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 90)); } catch (x) { f++; console.log('FAIL', n.slice(0, 90), x.message.slice(0, 900)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
