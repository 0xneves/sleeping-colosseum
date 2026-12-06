// THE GIANT CAPTURE PLAN (data + pure plan builder; no browser). `npm run shots:giant -- --label L [--bench]` (tools/shots.mjs --giant) executes it; edit THIS file to re-frame, re-time or rename shots:
// tools/ never needs to change for that (the quiet-test stamp hashes tools/ only). Print the plan without launching anything: `npm run giant:plan` (= node scripts/giantset.mjs [--json]).
// R = RELEASE build, real input only (click, W key, mouse look, the page's own __go for the pause menu). D = DEV build (?t= seek + free camera through window.__shot), debug overlay hidden, governor off (native size x tier scale).
// Cameras: eye = [x, z, h above arenaGround] (or 'cx' for x = centre of the figure over the strip), target = 'figure' (bounding-box centre of every mass corner over the strip times) | 'head' | [x, y, z];
// fov 'fit' = the smallest half-vertical angle that keeps every mass corner of every strip time inside the frame with CFG.margin; yaw 0 looks +x, +yaw turns toward +z, pitch + looks up (src/render.js).
import * as G from '../src/giant.js';
import { POSES } from '../src/poses.js';
import { pathToFileURL } from 'node:url';

export const CFG = {
  viewport: [1600, 900], tier: 'High', margin: 0.1,
  walker: [86.5, 5.8, -6.3], // feet of the walker in every D shot (what window.__shot seeks with); the arena mouth / respawn is (84.4, -6.3)
  eyeH: 1.7,
  tl: { rise: 15.8, gait0: 19.6, gaitLen: 8.5, mid: 8.7, stand: 17.4, stride: 22.9, hold: 46 }, // game seconds after the wake: rise length, one full gait cycle, example mid-states (src/giant.js TRISE; footfalls 2.12 s apart, 4 limbs)
  sheet: { frames: 8, cols: 4, cw: 640, ch: 360, bar: 30 }, // contact sheet: 2 rows of 4, cw x ch per cell + a label bar above each cell, labels burned in by the harness
  // RELEASE flow (seconds are the harness's own game clock: sum of min(frame dt, 0.05) while unpaused, counted from the W key going down; walkS = how long W stays down; wakeLag = time until the feet are inside r < 24; pauseDelta = a pixel counts as changed above this max channel delta)
  rel: { enterWaitMs: 1200, walkS: 2.8, wakeLag: 1.8, pauseAt: 24, pauseGapMs: 1200, pauseDelta: 8, pauseTol: 0, holdAt: 46, lookUpPx: 280, lookStepPx: 20, lookSettleMs: 700 },
  // DEV stills and strips. t = seconds after the wake (the dev seek). Poses by name come from src/poses.js.
  dev: {
    stills: [
      { id: 'D1', name: 'mid-rise', t: 8.7, eye: [82, -26, 2.5], target: 'figure', fov: 'fit', margin: 0.3, note: 'three-quarter from the north-west tier, whole figure' },
      { id: 'D2', name: 'standing', t: 17.4, eye: [80, 22, 2.5], target: 'figure', fov: 'fit', margin: 0.5, note: 'three-quarter from the south-west tier, tiers around it for scale' },
      { id: 'D3', name: 'stride-60', t: 22.9, eyePose: 'toptier', eyeUp: 1.2, target: 'figure', fov: 'fit', margin: 0.7, note: 'mid-stride from the west top tier (the farthest playable tier, ~50 m; the arena is only ~66 m across)' },
      { id: 'D4', name: 'stride-25', t: 22.9, eye: 'walker', target: 'figure', fov: 'fit', margin: 0.05, note: 'mid-stride from the walker eye on the floor, ~27 m to the body centre' },
      { id: 'D5', name: 'lookup-10', t: 46, eye: 'walker', target: 'head', targetDy: -5, fov: 0.8, note: 'holding giant (nearest mass ~9.4 m), walker eye looking up at head and shoulders' },
    ],
    strips: [
      { id: 'D6', name: 'rise', t0: 0, t1: 15.8, eye: ['cx', 31, 2], target: 'figure', fov: 'fit', margin: 0.22, note: 'fixed side-on camera from the north tier, dormant to standing' },
      { id: 'D7', name: 'stride', t0: 19.6, len: 8.5, eye: ['cx', 31, 2], target: 'figure', fov: 'fit', margin: 0.22, note: 'fixed side-on camera, exactly one gait cycle (the closing frame would equal the first)' },
    ],
  },
  bench: { viewport: [2560, 1440], dsf: 2, gov: 'on', still: 'standing', frames: 200, warm: 20, rounds: 3 }, // v1 table: all POSES at the dsf, governor on; giant cost: the named D still's camera + time, giant on / off / walking, governor off, native size
};

// ---- pure geometry (Node: seek the real giant, project every mass box corner)
const q = (v, [x, y, z, w]) => { const a = 2 * (y * v[2] - z * v[1]), b = 2 * (z * v[0] - x * v[2]), c = 2 * (x * v[1] - y * v[0]); return [v[0] + w * a + y * c - z * b, v[1] + w * b + z * a - x * c, v[2] + w * c + x * b - y * a]; };
export function figure(t, w = CFG.walker) { // every mass box corner (taper ignored: conservative) + head top and head centre at game time t
  G.seek(t, ...w); const pts = [];
  for (let i = 0; i < G.X.length / 7; i++) {
    const p = Array.from(G.X.subarray(i * 7, i * 7 + 3)), r = Array.from(G.X.subarray(i * 7 + 3, i * 7 + 7)), h = Array.from(G.SH.subarray(i * 8, i * 8 + 3));
    for (let k = 0; k < 8; k++) { const o = q([(k & 1 ? 1 : -1) * h[0], (k & 2 ? 1 : -1) * h[1], (k & 4 ? 1 : -1) * h[2]], r); pts.push([p[0] + o[0], p[1] + o[1], p[2] + o[2]]); }
  }
  return { pts, head: Array.from(G.X.subarray(4 * 7, 4 * 7 + 3)), top: G.ST[G.I.HTOP] };
}
const bbox = (pts) => { const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const p of pts) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); } return { lo, hi, c: lo.map((v, k) => (v + hi[k]) / 2) }; };
export const aim = (eye, tgt) => { const d = tgt.map((v, k) => v - eye[k]); return [Math.atan2(d[2], d[0]), Math.atan2(d[1], Math.hypot(d[0], d[2]))]; }; // [yaw, pitch]
export function project(cam, p) { // cam [x,y,z,yaw,pitch,fov] -> { ndcX, ndcY (tan units at the image plane / tan fov: |v| <= 1 inside), depth }
  const [yaw, pitch] = [cam[3], cam[4]], cp = Math.cos(pitch), f = [cp * Math.cos(yaw), Math.sin(pitch), cp * Math.sin(yaw)], r = [-f[2], 0, f[0]], rl = Math.hypot(r[0], r[2]) || 1, rr = [r[0] / rl, 0, r[2] / rl];
  const up = [rr[1] * f[2] - rr[2] * f[1], rr[2] * f[0] - rr[0] * f[2], rr[0] * f[1] - rr[1] * f[0]], d = p.map((v, k) => v - cam[k]), z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
  return { x: (d[0] * rr[0] + d[1] * rr[1] + d[2] * rr[2]) / z, y: (d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / z, z };
}
// fraction of the points inside the frame (|x| <= tan fov * aspect, |y| <= tan fov, in front) and the largest overshoot
export function framing(cam, pts, aspect = 16 / 9) { const T = Math.tan(cam[5]); let inside = 0, worst = 0; for (const p of pts) { const s = project(cam, p); const o = Math.max(Math.abs(s.x) / (T * aspect), Math.abs(s.y) / T); if (s.z > 0.1 && o <= 1) inside++; worst = Math.max(worst, s.z > 0.1 ? o : 9); } return { inside: inside / pts.length, worst }; }
export function losClear(eye, tgt, step = 0.5) { const d = tgt.map((v, k) => v - eye[k]), n = Math.ceil(Math.hypot(...d) / step); for (let i = 1; i < n; i++) { const x = eye[0] + d[0] * i / n, y = eye[1] + d[1] * i / n, z = eye[2] + d[2] * i / n; if (y < G.arenaGround(x, z) + 0.2) return false; } return true; }
const fit = (eye, tgt, pts, margin, aspect) => { const [yaw, pitch] = aim(eye, tgt); let m = 0; for (const p of pts) { const s = project([...eye, yaw, pitch, 0.5], p); m = Math.max(m, Math.abs(s.y), Math.abs(s.x) / aspect); } return +Math.atan(m * (1 + margin)).toFixed(3); };
const r4 = (v) => +v.toFixed(4);
// Resolve one camera spec for the given times -> { cam: [x,y,z,yaw,pitch,fov], dist (eye to figure centre), los, figure: framing }
export function resolveCam(s, times, cfg = CFG) {
  const fig = times.map((t) => figure(t, cfg.walker)), pts = fig.flatMap((f) => f.pts), bb = bbox(pts), asp = cfg.viewport[0] / cfg.viewport[1];
  const ex = s.eye && s.eye[0] === 'cx' ? bb.c[0] : s.eye?.[0];
  const eye = s.eye === 'walker' ? [cfg.walker[0], cfg.walker[1] + cfg.eyeH, cfg.walker[2]]
    : s.eyePose ? (([x, y, z]) => [x, y + (s.eyeUp || 0), z])(POSES.find((o) => o.name === s.eyePose).position)
      : [ex, G.arenaGround(ex, s.eye[1]) + s.eye[2], s.eye[1]];
  const tgt = s.target === 'figure' ? bb.c : s.target === 'head' ? fig[0].head.map((v, k) => v + (k == 1 ? s.targetDy || 0 : 0)) : s.target, [yaw, pitch] = aim(eye, tgt);
  const fov = s.fov === 'fit' ? fit(eye, tgt, pts, s.margin ?? cfg.margin, asp) : s.fov, cam = [...eye.map(r4), r4(yaw), r4(pitch), fov];
  return { cam, dist: +Math.hypot(...bb.c.map((v, k) => v - eye[k])).toFixed(1), los: losClear(eye, bb.c), framing: framing(cam, pts, asp), top: Math.max(...fig.map((f) => f.top)) };
}

// ---- the plan: every PNG, in execution order. build: 'release' | 'dev'. kind drives the executor (tools/giantset.mjs).
export function buildPlan(cfg = CFG) {
  const S = [], n = cfg.sheet.frames, R = cfg.rel, T = cfg.tl, ev = (a, b, k, m = n) => a + (b - a) * k / (m - 1);
  const rel = (id, name, kind, recipe, extra = {}) => S.push({ id, name, build: 'release', kind, recipe, ...extra });
  rel('R1', 'title', 'title', 'no URL param: v1 start screen, nothing pressed');
  rel('R2', 'dormant-mouth', 'dormant', '?giant=1, click on the start screen (click-to-enter), nothing else: walker at the arena mouth, eye height, facing the sleeper');
  const rf = [...Array(n)].map((_, k) => `rel-rise-${k}`);
  rf.forEach((name, k) => rel('R3', name, 'frame', `W held ${R.walkS} s onto the floor; frame ${k + 1}/${n}, evenly over the ${T.rise} s rise (wake + ${ev(0, T.rise, k).toFixed(2)} s)`, { at: +(R.wakeLag + ev(0, T.rise, k)).toFixed(3), label: `${k + 1}/${n}  wake+${ev(0, T.rise, k).toFixed(1)}s` }));
  rel('R3', 'rel-rise-sheet', 'sheet', `contact sheet of ${rf.join(', ')}`, { of: rf });
  rel('R5', 'rel-pause-a', 'pause', `giant mid-walk (wake + ${R.pauseAt} s): __go('unlock') opens the pause menu, capture A`, { at: +(R.wakeLag + R.pauseAt).toFixed(3), pair: 'a' });
  rel('R5', 'rel-pause-b', 'pause', `same pause menu ${R.pauseGapMs} ms later, capture B; pixels differing by more than ${R.pauseDelta}/255 between A and B must be <= ${R.pauseTol}`, { pair: 'b', tol: R.pauseTol });
  rel('R4', 'rel-hold-up', 'holdup', `resumed (__go lock); standing still until wake + ${R.holdAt} s (giant holds); mouse look up ${R.lookUpPx} px (real mouse moves, ${R.lookStepPx} px steps)`, { at: +(R.wakeLag + R.holdAt).toFixed(3) });
  const dev = (id, name, kind, recipe, extra) => S.push({ id, name, build: 'dev', kind, recipe, ...extra });
  const stillCam = {};
  for (const s of cfg.dev.stills) { const r = resolveCam(s, [s.t], cfg); stillCam[s.name] = r; dev(s.id, s.name, 'still', `?t= seek, free camera: ${s.note}`, { t: s.t, cam: r.cam, dist: r.dist, los: r.los, framing: r.framing }); }
  for (const s of cfg.dev.strips) {
    const ts = [...Array(n)].map((_, k) => +(s.len ? s.t0 + s.len * k / n : ev(s.t0, s.t1, k)).toFixed(3)), r = resolveCam(s, ts, cfg), names = ts.map((_, k) => `${s.name}-${k}`);
    ts.forEach((t, k) => dev(s.id, names[k], 'sframe', `?t= seek, fixed camera: ${s.note}; frame ${k + 1}/${n}`, { t, cam: r.cam, dist: r.dist, los: r.los, framing: r.framing, label: `${k + 1}/${n}  t=${t.toFixed(2)}s` }));
    dev(s.id, `${s.name}-sheet`, 'sheet', `contact sheet of ${names.join(', ')}`, { of: names, cam: r.cam });
  }
  const bs = cfg.dev.stills.find((s) => s.name === cfg.bench.still);
  return { viewport: cfg.viewport, tier: cfg.tier, sheet: cfg.sheet, rel: R, bench: { ...cfg.bench, t: bs.t, cam: stillCam[bs.name].cam }, shots: S };
}
export const BUILDS = ['release', 'dev'];
// --only a,b: keep the shots whose name contains a term or whose id / build equals it; a sheet survives only when all its frames do
export function filterPlan(plan, only) {
  if (!only) return plan;
  const t = only.split(',').map((x) => x.trim()).filter(Boolean), hit = (s) => t.some((k) => s.name.includes(k) || s.id === k || s.build === k), keep = plan.shots.filter((s) => (s.kind == 'sheet' ? false : hit(s)));
  const names = new Set(keep.map((s) => s.name)), out = [...keep];
  for (const s of plan.shots) if (s.kind == 'sheet' && (hit(s) || s.of.some((x) => names.has(x))) && s.of.every((x) => names.has(x))) out.push(s);
  return { ...plan, shots: plan.shots.filter((s) => out.includes(s)) };
}
// Optional alternative plan: --plan file.mjs whose default export is a CFG-shaped object (merged over CFG, shallow per top-level key)
export async function loadCfg(file) { if (!file) return CFG; const o = (await import(pathToFileURL(file).href)).default; return { ...CFG, ...o }; }
export const planLines = (plan) => [`giant capture plan: ${plan.shots.length} PNGs, viewport ${plan.viewport.join('x')}, tier ${plan.tier}`,
  ...plan.shots.map((s) => `${s.id.padEnd(3)} ${s.build.padEnd(7)} ${s.kind.padEnd(8)} ${(s.name + '.png').padEnd(22)} ${s.t != null ? 't ' + s.t.toFixed(2).padStart(6) : s.at != null ? 'at ' + s.at.toFixed(2).padStart(6) : '         '} ${s.cam ? 'cam ' + s.cam.join(',') + (s.dist ? ` (${s.dist} m, los ${s.los ? 'clear' : 'BLOCKED'}, ${(s.framing.inside * 100).toFixed(0)}% corners in frame)` : '') : ''}`.trimEnd() + '\n      ' + s.recipe),
  `bench: v1 table = every pose at ${plan.bench.viewport.join('x')} css px, dsf ${plan.bench.dsf}, ${plan.tier}, governor ${plan.bench.gov}; giant cost = '${plan.bench.still}' (t ${plan.bench.t}) cam ${plan.bench.cam.join(',')}, giant on / off / walking, ${plan.bench.rounds} x ${plan.bench.frames} frames`];
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const A = process.argv.slice(2), i = A.indexOf('--only'), p = filterPlan(buildPlan(await loadCfg(A.includes('--plan') ? A[A.indexOf('--plan') + 1] : '')), i >= 0 ? A[i + 1] : '');
  console.log(A.includes('--json') ? JSON.stringify(p, null, 1) : planLines(p).join('\n'));
}
