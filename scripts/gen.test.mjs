// Labyrinth generator (src/gen.js): a seed sweep asserts every invariant on every seed, plus golden hashes and negative controls.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gen, hash, ARCHS, MASK, rotMask, CELL, DX, DZ, LH, STAIRS, MOON_OFF } from '../src/gen.js';

const SEEDS = 1000, seedOf = (i) => (Math.imul(i + 1, 2654435761) ^ (i * 40503)) >>> 0;
const GOLD = [[1, 1344503925], [12345, 2551500689], [0xdeadbeef, 34894577]]; // the cistern assignment is part of the hash; re-pinned (B2: the nave enters the layout and ARCHS, east-west only, doors on its short sides only)

const GOLD2 = [[1, 579030648], [12345, 1063328027], [0xdeadbeef, 2143327250]], OFFPIN = 3535876150; // level option ON goldens; OFF 200-seed combined hash (= bdb429c output)

// every invariant; returns a list of failure strings (empty = valid)
export const check = (m) => {
  const e = [], R = m.rooms, W = m.W, H = m.H, sk = (a, b) => (a < b ? a + ',' + b : b + ',' + a), edges = new Set();
  const door = (o, d) => {
    const a = d.cx + DX[d.side], b = d.cz + DZ[d.side], t = R[d.to];
    if (a < 0 || b < 0 || a >= W || b >= H) return e.push(`off-grid door ${o.id}`);
    const cl = (x, z, l) => (l ? m.cell1 : m.cell)[z * W + x];
    if (cl(a, b, d.lv) != d.to || !t) return e.push(`door ${o.id} leads into wrong/empty cell`);
    if (cl(d.cx, d.cz, d.lv) != o.id) return e.push(`door ${o.id} cell not in room`);
    const back = t.doors.find((q) => q.side == (d.side ^ 2) && q.cx == a && q.cz == b && q.to == o.id && q.lv == d.lv);
    if (!back || back.type != d.type) e.push(`door ${o.id}->${d.to} unmatched`);
    edges.add(sk(o.id, d.to));
  };
  const own = [0, 1].map(() => new Int16Array(W * H).fill(-1));
  R.forEach((o, i) => {
    if (o.id != i) e.push('id order');
    if (o.x < 0 || o.z < 0 || o.x + o.w > W || o.z + o.d > H) e.push(`room ${i} outside grid`);
    for (let z = o.z; z < o.z + o.d; z++) for (let x = o.x; x < o.x + o.w; x++) for (const l of o.arch == 'stair' ? [0, 1] : [o.lv | 0]) { if (own[l][z * W + x] >= 0) e.push(`overlap at ${x},${z},${l}`); own[l][z * W + x] = i; }
    o.doors.forEach((d) => door(o, d));
    const ms = o.doors.reduce((a, d) => a | 1 << d.side, 0);
    if (!ARCHS.includes(o.arch) || (o.arch != 'nave' && rotMask(MASK[o.arch], o.rot) != ms) || o.rot < 0 || o.rot > 3) e.push(`room ${i} arch/rot ${o.arch} ${o.rot} vs mask ${ms}`);
    if ((o.arch == 'nave') != (!o.end && o.w * o.d == 2 && o.arch != 'stair') || (o.arch == 'nave' && (o.rot != 0 || o.w != 2 || o.d != 1 || o.dead || o.main || o.doors.length < 1 || o.doors.some((d) => !(d.side & 1)) || !o.doors.some((d) => R[d.to].main && d.to != m.spawn && d.to != m.end)))) e.push(`room ${i} nave shape (2 cells, rot = long axis, not dead, hung on a main-path room)`);
    if (o.arch == 'chamber' && o.doors.length != 1 && !(o.spawn)) e.push(`room ${i} chamber door count`);
    if (o.arch == 'cistern' && !(o.dead && o.doors.length == 1 && R[o.doors[0].to].arch != 'cistern')) e.push(`room ${i} cistern must be a dead end`);
    if (o.end && (o.arch != 'end' || o.doors.length != 1 || o.w != 2 || o.d != 2)) e.push('end shape');
    if (o.spawn && o.doors.length != 1) e.push('spawn doors');
    if (o.spawn && o.doors[0].side == 1) e.push('spawn door east');
    if (o.dead != (o.doors.length == 1 && !o.spawn && !o.end && o.w * o.d < 2)) e.push(`room ${i} dead flag`);
    if (o.end && o.doors.length == 1 && (R[o.doors[0].to].mi != m.path.length - 2 || o.doors[0].type != 2)) e.push('END socket: its one door must join the last main-path room and be the wide type (2)');
    if (o.doors.some((d) => d.type != (o.main && R[d.to].main && Math.abs(o.mi - R[d.to].mi) == 1 ? 2 : 1))) e.push(`room ${i} socket type`);
  });
  if (own[0].some((v, i) => v != m.cell[i]) || (m.lv > 1 ? own[1].some((v, i) => v != m.cell1[i]) : own[1].some((v) => v >= 0))) e.push('cell map inconsistent');
  // connectivity + spawn reaches end
  const seen = new Set([m.spawn]), q = [m.spawn];
  while (q.length) for (const d of R[q.pop()].doors) if (!seen.has(d.to)) { seen.add(d.to); q.push(d.to); }
  if (seen.size != R.length) e.push(`not connected: reaches ${seen.size}/${R.length}`);
  if (!seen.has(m.end)) e.push('spawn cannot reach end');
  // main path
  const p = m.path;
  if (p.length < 12) e.push('path < 12 rooms');
  if (new Set(p).size != p.length) e.push('path repeats a room');
  if (p[0] != m.spawn || p[p.length - 1] != m.end) e.push('path ends');
  let metres = 0;
  p.forEach((id, i) => {
    if (R[id].mi != i || !R[id].main) e.push('main flags');
    if (i) { if (!R[p[i - 1]].doors.some((d) => d.to == id)) e.push('path not door-connected'); const a = R[p[i - 1]], b = R[id]; metres += (Math.abs(2 * a.x + a.w - 2 * b.x - b.w) + Math.abs(2 * a.z + a.d - 2 * b.z - b.d)) * (CELL / 2); }
  });
  if (R.filter((o) => o.main).length != p.length) e.push('main count');
  if (metres < 90) e.push(`path ${metres} m < 90`);
  const s = R[m.spawn], n = R[m.end], dist = Math.abs(2 * s.x + 1 - 2 * n.x - 2) + Math.abs(2 * s.z + 1 - 2 * n.z - 2);
  if (10 * dist < 7 * 2 * (W + H - 2)) e.push('end too near spawn');
  if (R.length < 20 || R.length > 47) e.push(`rooms ${R.length}`);
  if (edges.size <= R.length - 1) e.push('no loop');
  if (R.filter((o) => o.dead).length < 2) e.push('dead ends < 2');
  if (!R.some((o) => o.arch == 'nave') || R.filter((o) => o.arch == 'nave').length > 2) e.push('1..2 naves per maze');
  // no identical adjacent rooms; unique seeds
  for (const o of R) for (const d of o.doors) { const t = R[d.to]; if (o.arch == t.arch && o.rot == t.rot && o.variant == t.variant) e.push(`identical neighbours ${o.id},${t.id}`); }
  if (new Set(R.map((o) => o.seed)).size != R.length) e.push('room seeds not unique');
  return { e, metres, edges: edges.size };
};

const run = async (t) => {
  const st = { rooms: [], pm: [], pr: [], loops: [], dead: [], arch: {}, tries: 0 }, hs = new Set(), t0 = performance.now(), bad = [];
  for (let i = 0; i < SEEDS; i++) {
    const sd = seedOf(i), m = gen(sd), c = check(m), m2 = gen(sd);
    if (c.e.length) bad.push(`seed ${sd}: ${c.e[0]}`);
    if (hash(m) != hash(m2)) bad.push(`seed ${sd}: hash differs`);
    try { assert.deepEqual(m, m2); } catch { bad.push(`seed ${sd}: not deep-equal`); }
    hs.add(hash(m));
    st.rooms.push(m.rooms.length); st.pm.push(c.metres); st.pr.push(m.path.length); st.loops.push(c.edges - m.rooms.length + 1);
    st.dead.push(m.rooms.filter((o) => o.dead).length); st.tries = Math.max(st.tries, m.tries);
    m.rooms.forEach((o) => { st.arch[o.arch] = (st.arch[o.arch] || 0) + 1; });
  }
  const dt = performance.now() - t0, mm = (a) => `${Math.min(...a)}/${(a.reduce((x, y) => x + y) / a.length).toFixed(1)}/${Math.max(...a)}`;
  await t(`gen: ${SEEDS} seeds satisfy every invariant (connected, door-matched, no overlap, arch/rot, path, loops, dead ends, no identical neighbours, unique seeds, deterministic)`, () => {
    assert.deepEqual(bad.slice(0, 5), []);
  });
  await t('gen: a few loops per maze (min >= 2, average >= 2.5 over the sweep)', () => {
    assert.ok(Math.min(...st.loops) >= 2 && st.loops.reduce((a, b) => a + b) / SEEDS >= 2.5, st.loops.slice(0, 9).join());
  });
  await t('gen: golden hashes for fixed seeds (cross-machine drift guard)', () => {
    for (const [s, h] of GOLD) assert.equal(hash(gen(s)), h, `seed ${s}`);
  });
  await t('gen: every maze has a cistern (a dead end reward; every maze has >= 2 dead ends so none cannot fit it)', () => {
    let none = 0;
    for (let i = 0; i < SEEDS; i++) none += gen(seedOf(i)).rooms.some((o) => o.arch == 'cistern') ? 0 : 1;
    assert.equal(none, 0);
    console.log(`     gen cistern: ${SEEDS - none}/${SEEDS} mazes contain one, ${none} cannot fit it`);
  });
  await t('gen: colonnade hall (nave, 2x1 cells, east-west): every maze has exactly one (a layout with no free spot for it is retried, so none cannot fit one), hung on the main path by a short end, doors matched on its footprint and only on the short sides', () => {
    const cnt = [0, 0, 0], ori = {}, sides = [0, 0, 0, 0], ends = new Set();
    for (let i = 0; i < SEEDS; i++) {
      const m = gen(seedOf(i)), n = m.rooms.filter((o) => o.arch == 'nave');
      cnt[n.length]++;
      for (const o of n) { ori[o.w + 'x' + o.d] = (ori[o.w + 'x' + o.d] || 0) + 1; for (const d of o.doors) sides[d.side]++; }
      const E = m.rooms[m.end]; ends.add(`${E.doors.length}/${E.doors[0].type}/${m.rooms[E.doors[0].to].main}`); // END socket
    }
    assert.equal(cnt[0], 0); assert.equal(cnt[1], SEEDS); assert.equal(cnt[2], 0);
    assert.deepEqual(Object.keys(ori), ['2x1'], 'always east-west: the moon ray runs along the hall'); assert.ok(sides[1] > 0 && sides[3] > 0 && !sides[0] && !sides[2], 'doors only on the two short (east / west) sides: ' + sides);
    assert.deepEqual([...ends], ['1/2/true'], 'the END room has exactly one door: the wide socket (type 2) onto the main path');
    console.log(`     gen nave: ${SEEDS - cnt[0]}/${SEEDS} mazes contain one (${cnt[1]} one, ${cnt[2]} two, ${cnt[0]} cannot fit), orientations ${JSON.stringify(ori)}, door sides ${sides}; END door: 1 door, type 2 (wide)`);
  });
  await t('gen: mazes differ between seeds (>= 99% distinct) and every archetype appears', () => {
    assert.ok(hs.size >= SEEDS * 0.99, `${hs.size} distinct`);
    for (const a of ARCHS) assert.ok(st.arch[a] > 0 || a == 'stair', a); // stair only exists with the level option
  });
  await t('gen: level option OFF is bit-identical to the pre-level generator (200-seed combined hash pinned from bdb429c) and has one level', () => {
    let h = 0;
    for (let i = 0; i < 200; i++) { const m = gen(seedOf(i)); assert.ok(!m.lv && !m.cell1 && m.rooms.every((o) => !o.lv && o.arch != 'stair')); h = Math.imul(h ^ hash(m), 16777619) >>> 0; }
    assert.equal(h, OFFPIN);
  });
  const ON = [...Array(SEEDS).keys()].map((i) => gen(seedOf(i), 10, 10, 1)), fits = ON.filter((m) => m.lv > 1);
  await t(`gen level 1: ${SEEDS} seeds with the option ON (3D occupancy, same-level matching, stair 2 doors at opposite short ends, 2-6 upper rooms, moon rule, one nave / cistern, END untouched, connected only through the stair, deterministic)`, () => {
    const bad = [], ups = [], ids = new Set(), pushBad = (s, x) => bad.push(`seed ${s}: ${x}`);
    ON.forEach((m, i) => {
      const sd = m.seed, R = m.rooms, c = check(m), E = R[m.end];
      c.e.forEach((x) => pushBad(sd, x));
      if (R.filter((o) => o.arch == 'nave').length != 1 || R.filter((o) => o.arch == 'cistern').length != 1) pushBad(sd, 'nave/cistern count');
      if (E.lv || E.doors.length != 1 || E.doors[0].type != 2 || E.doors[0].lv) pushBad(sd, 'END');
      if (R.some((o) => (o.spawn || o.main || o.end) && o.lv)) pushBad(sd, 'main path / spawn / END must stay on level 0');
      const m2 = gen(sd, 10, 10, 1); try { assert.deepEqual(m, m2); } catch { pushBad(sd, 'not deterministic'); }
      if (hash(m) != hash(m2)) pushBad(sd, 'hash differs');
      if (!m.lv) { if (R.some((o) => o.lv || o.arch == 'stair') || m.cell1) pushBad(sd, 'no-fit maze must have no level 1'); return; }
      const S = R.filter((o) => o.arch == 'stair'), U = R.filter((o) => o.lv == 1 && o.arch != 'stair'), [s] = S;
      if (S.length != 1 || s.w * s.d != 2 || s.lv || s.doors.length != 2 || !STAIRS.includes(s.rot)) return pushBad(sd, 'stair shape');
      ups.push(U.length); if (U.length < 2 || U.length > 6) pushBad(sd, `upper rooms ${U.length}`);
      const lo = s.doors.find((d) => !d.lv), hi = s.doors.find((d) => d.lv == 1), [lx, lz] = s.rot == 1 ? [s.x, s.z] : s.rot == 3 ? [s.x + 1, s.z] : s.rot == 2 ? [s.x, s.z] : [s.x, s.z + 1], [ux, uz] = s.rot == 1 ? [s.x + 1, s.z] : s.rot == 3 ? [s.x, s.z] : s.rot == 2 ? [s.x, s.z + 1] : [s.x, s.z];
      if (!lo || !hi || lo.side != (s.rot ^ 2) || hi.side != s.rot || lo.cx != lx || lo.cz != lz || hi.cx != ux || hi.cz != uz || (s.rot & 1 ? s.w != 2 : s.d != 2)) pushBad(sd, 'stair doors not at opposite short ends / levels');
      const h = R[lo.to], u = R[hi.to];
      if (h.lv || h.spawn || h.end || ['cistern', 'nave', 'end', 'stair'].includes(h.arch) || u.lv != 1) pushBad(sd, 'stair endpoints');
      for (const o of R) for (const d of o.doors) if (o.arch != 'stair' && ((d.lv | 0) != o.lv || R[d.to].lv != o.lv && R[d.to] != s)) pushBad(sd, `cross-level door ${o.id}`);
      for (const o of U) if (o.w != 1 || o.d != 1 || o.main || !['chamber', 'pass', 'straight', 'bend', 'tee', 'cross'].includes(o.arch)) pushBad(sd, `upper room ${o.id}`);
      // moon rule: no level-1 cell (rooms or the stair's upper half) at a forbidden offset of any level-0 non-stair cell
      for (const o of R) if (o.arch != 'stair' && !o.lv) for (let k = 0; k < o.w * o.d; k++) for (const [a, b] of MOON_OFF) { const x = o.x + k % o.w + a, z = o.z + ((k / o.w) | 0) + b; if (x < m.W && z < m.H && m.cell1[z * m.W + x] >= 0) pushBad(sd, `moon rule room ${o.id}`); }
      // negative control: without the stair exactly the upper rooms are cut off
      const seen = new Set([m.spawn]), q = [m.spawn];
      while (q.length) for (const d of R[q.pop()].doors) if (R[d.to] != s && !seen.has(d.to)) { seen.add(d.to); q.push(d.to); }
      if (R.filter((o) => !seen.has(o.id) && o != s).map((o) => o.id).join() != U.map((o) => o.id).join() || U.some((o) => seen.has(o.id))) pushBad(sd, 'removing the stair must cut off exactly the upper rooms');
      ids.add(s.rot);
      const off = gen(sd), diff = R.filter((o, j) => j < off.rooms.length && JSON.stringify(o) != JSON.stringify(off.rooms[j]));
      if (diff.length != 1 || diff[0].id != h.id) pushBad(sd, 'level 0 changed beyond the host');
    });
    assert.deepEqual(bad.slice(0, 5), []);
    const srt = ups.sort((a, b) => a - b), nf = SEEDS - fits.length;
    assert.ok(nf <= SEEDS * 0.045, `cannot fit ${nf}`); // B3b1: MOON_OFF gained [1,1],[2,1] (the real moon-ray test needed them): 3.8% cannot fit
    console.log(`     gen level 1: ${fits.length}/${SEEDS} mazes with a stair, ${nf} cannot fit; upper rooms min/median/max ${srt[0]}/${srt[srt.length >> 1]}/${srt[srt.length - 1]}; stairs per maze 1; climb sides used ${[...ids].sort()}; level 0 unchanged except the host room`);
  });
  await t('gen level 1: golden hashes with the option ON (cross-machine drift guard)', () => {
    for (const [s, h] of GOLD2) assert.equal(hash(gen(s, 10, 10, 1)), h, `seed ${s}`);
  });
  await t('gen: negative controls (blocked END door breaks reachability; one-sided door breaks matching)', () => {
    const m = gen(7), cut = structuredClone(m), E = cut.rooms[cut.end], nb = cut.rooms[E.doors[0].to];
    assert.deepEqual(check(m).e, []);
    nb.doors = nb.doors.filter((d) => d.to != cut.end); E.doors = [];
    const es = check(cut).e;
    assert.ok(es.some((x) => x.startsWith('not connected')) && es.includes('spawn cannot reach end'), es.join('|'));
    const half = structuredClone(m); half.rooms[1].doors.pop();
    assert.ok(check(half).e.some((x) => x.includes('unmatched')));
  });
  await t('gen: source is integer-only (no Math.random / sqrt / sin / cos)', () => {
    const src = readFileSync(new URL('../src/gen.js', import.meta.url), 'utf8');
    for (const f of ['Math.random', 'Math.sqrt', 'Math.sin', 'Math.cos', 'Math.hypot', 'Math.pow', '**']) assert.ok(!src.includes(f), f);
  });
  console.log(`     gen sweep: ${SEEDS} seeds in ${dt.toFixed(0)} ms; min/avg/max rooms ${mm(st.rooms)}, path rooms ${mm(st.pr)}, path m ${mm(st.pm)}, loops ${mm(st.loops)}, dead ends ${mm(st.dead)}, max retries ${st.tries}`);
  console.log(`     gen archetypes: ${JSON.stringify(st.arch)}`);
};

export default run;
if (process.argv[1] && process.argv[1].endsWith("gen.test.mjs")) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log("ok", n.slice(0, 70)); } catch (x) { f++; console.log("FAIL", n.slice(0, 70), x.message.slice(0, 400)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
