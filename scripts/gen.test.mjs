// Labyrinth generator (src/gen.js): a seed sweep asserts every invariant on every seed, plus golden hashes and negative controls.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gen, hash, ARCHS, MASK, rotMask, CELL, DX, DZ } from '../src/gen.js';

const SEEDS = 1000, seedOf = (i) => (Math.imul(i + 1, 2654435761) ^ (i * 40503)) >>> 0;
const GOLD = [[1, 3892256831], [12345, 4172996234], [0xdeadbeef, 850770085]]; // the cistern assignment is part of the hash

// every invariant; returns a list of failure strings (empty = valid)
export const check = (m) => {
  const e = [], R = m.rooms, W = m.W, H = m.H, sk = (a, b) => (a < b ? a + ',' + b : b + ',' + a), edges = new Set();
  const door = (o, d) => {
    const a = d.cx + DX[d.side], b = d.cz + DZ[d.side], t = R[d.to];
    if (a < 0 || b < 0 || a >= W || b >= H) return e.push(`off-grid door ${o.id}`);
    if (m.cell[b * W + a] != d.to || !t) return e.push(`door ${o.id} leads into wrong/empty cell`);
    if (m.cell[d.cz * W + d.cx] != o.id) return e.push(`door ${o.id} cell not in room`);
    const back = t.doors.find((q) => q.side == (d.side ^ 2) && q.cx == a && q.cz == b && q.to == o.id);
    if (!back || back.type != d.type) e.push(`door ${o.id}->${d.to} unmatched`);
    edges.add(sk(o.id, d.to));
  };
  const own = new Int16Array(W * H).fill(-1);
  R.forEach((o, i) => {
    if (o.id != i) e.push('id order');
    if (o.x < 0 || o.z < 0 || o.x + o.w > W || o.z + o.d > H) e.push(`room ${i} outside grid`);
    for (let z = o.z; z < o.z + o.d; z++) for (let x = o.x; x < o.x + o.w; x++) { if (own[z * W + x] >= 0) e.push(`overlap at ${x},${z}`); own[z * W + x] = i; }
    o.doors.forEach((d) => door(o, d));
    const ms = o.doors.reduce((a, d) => a | 1 << d.side, 0);
    if (!ARCHS.includes(o.arch) || rotMask(MASK[o.arch], o.rot) != ms || o.rot < 0 || o.rot > 3) e.push(`room ${i} arch/rot ${o.arch} ${o.rot} vs mask ${ms}`);
    if (o.arch == 'chamber' && o.doors.length != 1 && !(o.spawn)) e.push(`room ${i} chamber door count`);
    if (o.arch == 'cistern' && !(o.dead && o.doors.length == 1 && R[o.doors[0].to].arch != 'cistern')) e.push(`room ${i} cistern must be a dead end`);
    if (o.end && (o.arch != 'end' || o.doors.length != 1 || o.w != 2 || o.d != 2)) e.push('end shape');
    if (o.spawn && o.doors.length != 1) e.push('spawn doors');
    if (o.spawn && o.doors[0].side == 1) e.push('spawn door east');
    if (o.dead != (o.doors.length == 1 && !o.spawn && !o.end)) e.push(`room ${i} dead flag`);
    if (o.doors.some((d) => d.type != (o.main && R[d.to].main && Math.abs(o.mi - R[d.to].mi) == 1 ? 2 : 1))) e.push(`room ${i} socket type`);
  });
  if (own.some((v, i) => v != m.cell[i])) e.push('cell map inconsistent');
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
  if (R.length < 20 || R.length > 40) e.push(`rooms ${R.length}`);
  if (edges.size <= R.length - 1) e.push('no loop');
  if (R.filter((o) => o.dead).length < 2) e.push('dead ends < 2');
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
  await t('gen: mazes differ between seeds (>= 99% distinct) and every archetype appears', () => {
    assert.ok(hs.size >= SEEDS * 0.99, `${hs.size} distinct`);
    for (const a of ARCHS) assert.ok(st.arch[a] > 0, a);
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
