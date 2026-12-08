// Pure argument handling and report formatting for tools/shots.mjs (no browser, no fs, nothing launched): importable by a test.
import { viewportArg, parseViewports, menuArg, camsArg, shotPlan, probeOpts, dsfArg, tierArg, govArg, seedArg, viewsArg, measureArg } from './viewport.mjs';
export const READY_MS = 120000; // every wait for window.__ready (pose, view, walk, measure) uses this one limit
export const DEFAULT_SEED = 1; // the maze of the measure walk and of the default room views; pose pages use it too unless --seed=N says otherwise
// The options shots.mjs reads from argv (A = process.argv.slice(2)). Moved as-is from shots.mjs; the one change: --poses without --seed loads seed DEFAULT_SEED instead of a random maze per page.
export function parseArgs(A) {
  const flag = (k) => A.includes(k), arg = (k, d) => (A.includes(k) ? A[A.indexOf(k) + 1] : d);
  const label = arg('--label', 'latest'), bench = flag('--bench');
  const probe = flag('--probe'), pr = probe ? probeOpts(A) : null;
  const dsf0 = dsfArg(A), tier = tierArg(A) ?? (bench ? 'High' : undefined), govs = bench ? govArg(A) : [];
  const vps = parseViewports(viewportArg(A) ?? (bench ? '2560x1440' : '1600x900'));
  const seeds = seedArg(A), menu = menuArg(A), cams = camsArg(A), vn = viewsArg(A), measure = measureArg(A) || [], devPage = flag('--dev') || measure.length > 0;
  const poses = arg('--poses', '') ? arg('--poses').split(',') : [];
  const plan = shotPlan({ menu, cams, out: arg('--out', 'cam'), poses });
  const wantViews = vn !== undefined || (!menu && !cams.length && !poses.length);
  const seedList = seeds || (wantViews || poses.length ? [DEFAULT_SEED] : []); // no --seed: the room views (and now the poses) use the one fixed maze
  return { label, bench, probe, pr, dsf0, tier, govs, vps, seeds, menu, cams, vn, measure, devPage, poses, plan, wantViews, seedList };
}
// The seed a pose / cam / menu page is loaded with, as printed on every row; 'random' when the page gets a random maze (no seed in its URL).
export const seedLabel = (seedList) => (seedList.length ? String(seedList[0]) : 'random');
// Bench stats line: only the fields the page really reports (finite numbers); '' when there are none. Never prints undefined.
export function genText(d) {
  if (!d) return '';
  const f = [['ms', 'ms'], ['v', 'v'], ['tris', 't'], ['cc', 'cull cells']].filter(([k]) => Number.isFinite(d[k])).map(([k, u]) => `${d[k]} ${u}`);
  return f.length ? 'gen ' + f.join(', ') : '';
}
// Walk report (DEV page: window.__walk(...).diag, src/main.js `__dg`) -> the WALKDIAG lines. Pure: a hand-made object in, lines out; never throws; a missing field prints "n/a". One JSON document per line, never truncated (page-side diag is bounded, see src/main.js).
const nv = (v) => (typeof v == 'number' ? (Number.isFinite(v) ? String(v) : 'n/a') : typeof v == 'string' && v ? v : 'n/a');
const med = (a) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null; };
const CAUSE = { cpu: 'CPU-path job', 'gpu-readback': 'GPU wait (density readback)', 'gpu-fence': 'GPU wait (fence)', other: 'other', none: 'none (ran to its commit)' };
export const STAND_DEF = 'stand = frames in which the walker has reached the door waypoint of the room he is in (his next waypoint is the middle of the room behind it) and that room is not built (he pushes against its plug); counted per room over the walk, as scripts/stream.test.mjs does; ms = sum of the rAF intervals of those frames';
export const LEGEND = [
  'WALKDIAG.legend cpuPath entry = [room, frameSwitched (page frame number when the CPU grid began), framesCpuGridTook (frames), wallMs (ms)]',
  'WALKDIAG.legend cancelled entry = [room, frame (page frame number), framesHeld (frames the job held the slot), tag (preempt = dropped for a more urgent room | evicted = left the live set while building), cause (cpu | gpu-readback | gpu-fence | other | none), stage (build stage running), heldMs (ms the job held the slot), waitMs (ms inside the GPU wait, 0 if none), yieldedToRoom (room that took over, -1 none)]; the old shape [room, frame, framesHeld(, "preempt")] has only the first 3-4 fields',
  'WALKDIAG.legend built = room commits (draw.add) since the walk began (counts.roomBuilds / MEASURE walk.built): rooms committed before __walk started and far-room shells are NOT counted, a room evicted and rebuilt counts twice',
];
export function diagLines(d) {
  try {
    if (d == null) return ['WALKDIAG missing'];
    if (typeof d != 'object') return ['WALKDIAG malformed ' + JSON.stringify(String(d).slice(0, 300))];
    const { tail, samples, ...dg0 } = d, L = ['WALKDIAG ' + JSON.stringify(dg0), 'WALKDIAG.tail ' + JSON.stringify(tail ?? null), 'WALKDIAG.samples ' + JSON.stringify(samples ?? null)];
    const sec = (name, f) => { try { L.push(...f()); } catch (e) { L.push(`WALKDIAG.${name} print failed: ${String(e && e.message).slice(0, 200)}`); } };
    sec('stand', () => {
      const s = Array.isArray(d.stands) ? d.stands : null;
      if (!s) return [`WALKDIAG.stand LONGEST STAND AT A PLUG: n/a frames, n/a ms, room n/a | stands n/a, median n/a frames / n/a ms | ${STAND_DEF}`];
      const b = s.reduce((a, x) => (!a || x.frames > a.frames ? x : a), null);
      return [`WALKDIAG.stand LONGEST STAND AT A PLUG: ${b ? nv(b.frames) : 0} frames, ${b ? nv(b.ms) : 0} ms, room ${b ? nv(b.room) : 'n/a'} (path index ${b ? nv(b.pathIdx) : 'n/a'}) | stands ${s.length}, median ${nv(med(s.map((x) => x.frames)))} frames / ${nv(med(s.map((x) => x.ms)))} ms | ${STAND_DEF}`,
        `WALKDIAG.stands room:frames:ms ${s.length ? s.map((x) => `${nv(x.room)}:${nv(x.frames)}:${nv(x.ms)}`).join(' ') : 'none'}`];
    });
    sec('cancels', () => {
      const c = d.counts && Array.isArray(d.counts.cancelled) ? d.counts.cancelled : null;
      if (!c) return ['WALKDIAG.cancels n/a'];
      const tally = {}, out = c.map((e) => { const [room, frame, held, tag, cause, stage, ms, wait, to] = Array.isArray(e) ? e : [], k = (tag === 'preempt' || tag === 'evicted') && CAUSE[cause] ? CAUSE[cause] : 'n/a'; tally[k] = (tally[k] || 0) + 1; return `WALKDIAG.cancel room ${nv(room)} frame ${nv(frame)}: ${nv(tag)}, cause ${k}, stage ${nv(stage)}, held the slot ${nv(ms)} ms / ${nv(held)} frames, waited ${nv(wait)} ms, yielded to room ${nv(to)}`; });
      return [`WALKDIAG.cancels ${c.length} total: ${Object.entries(tally).map(([k, v]) => `${k} x${v}`).join(', ') || 'none'}`, ...out];
    });
    sec('cpuFrame', () => {
      const c = d.cpuBuild || {}, f = (o) => `n ${nv(o?.n)} p50 ${nv(o?.p50)} p95 ${nv(o?.p95)} max ${nv(o?.max)}`;
      return [`WALKDIAG.cpuFrame ms: all frames ${f(c.cpuFrameAll)} | frames while a CPU-path job holds the slot ${f(c.cpuFrameCpuBuild)}`, `WALKDIAG.pump ms: all frames ${f(c.pumpAll)} | frames while a CPU-path job holds the slot ${f(c.pumpCpuBuild)}`];
    });
    sec('walked', () => {
      const w = Array.isArray(d.walked) ? d.walked : null, b = d.builtNote || {};
      if (!w) return ['WALKDIAG.walked n/a'];
      return [`WALKDIAG.walked ${w.length} rooms on the walked path; built = ${nv(b.commitsSinceWalkStart)} commits since the walk began (${nv(b.commitsBeforeWalk)} commits happened before it, ${nv(b.shellBuilds)} shell builds not counted)`,
        ...w.map((r) => `WALKDIAG.room path ${nv(r?.k)} room ${nv(r?.id)}: ${r?.how == 'unbuilt' ? 'never built' : `built by the ${r?.how == 'cpu' ? 'CPU' : r?.how == 'gpu' ? 'GPU' : 'n/a'} path in ${nv(r?.ms)} ms (${nv(r?.frames)} frames, ${nv(r?.builds)} build(s)${r?.preWalk ? ', before the walk began' : ''})`}; at its door: ${r?.atDoor == null ? 'n/a (door not reached)' : r.atDoor ? 'already built' : 'NOT built, walker waited'}`)];
    });
    L.push(...LEGEND);
    return L;
  } catch (e) { return ['WALKDIAG print failed: ' + String(e && e.message).slice(0, 200)]; }
}
// Page errors for the whole run (harness-side listeners): { rejections: {count, first: [text]}, errors: {count, first} } -> two lines, an explicit 0 when none.
export const errLines = (e) => ['UNHANDLED REJECTIONS', 'PAGE ERRORS'].map((n, i) => { const o = (i ? e?.errors : e?.rejections) || {}, c = Number.isFinite(o.count) ? o.count : null; return c == null ? `${n} n/a` : `${n} ${c}${c ? ': ' + (o.first || []).slice(0, 3).map((t) => JSON.stringify(String(t).slice(0, 300))).join(' | ') : ''}`; });
// One compact line for a ready timeout from window.__rc() (DEV page); rc null/undefined = the page exposes none (release page).
export function rcLine(rc) {
  if (!rc || typeof rc != 'object') return 'ready conditions: none exposed (release page has no window.__rc)';
  const built = new Set(rc.built || []), nb = Array.isArray(rc.nb) ? rc.nb : [], live = rc.live || [];
  const need = [rc.cur, ...nb], missing = need.filter((r) => !built.has(r)), unbuilt = live.filter((r) => !built.has(r)), fades = (rc.fade || []).map(([id, v]) => `${id}:${v}`);
  return `ready conditions: frame ${rc.ready} (need >= 4), sr ${rc.sr ? 'true' : 'false'} (room ${rc.cur}, door neighbours [${nb.join(',')}], missing [${missing.join(',')}]), ok ${rc.ok}, build job ${rc.jb}, shell build ${rc.sb}, live-but-unbuilt [${unbuilt.join(',')}], fades pending ${fades.length ? fades.join(' ') : 'none'}`;
}
