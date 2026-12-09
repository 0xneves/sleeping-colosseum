// Pure helpers for the shots harness options: viewport, menu state list, camera list, shot plan, probe limits (no browser, no fs).
import { roomInfo } from '../src/rooms.js';
import { MOON } from '../src/light.js';
export const DEFAULT_VIEWPORT = [1600, 900];
// "1600x900,390x844" -> [[1600,900],[390,844]]; throws on anything else (sizes 1..8192, duplicates dropped).
export function parseViewports(s) {
  const out = [];
  for (const p of String(s).split(',')) {
    const m = /^(\d{1,4})x(\d{1,4})$/i.exec(p.trim());
    if (!m || +m[1] < 1 || +m[2] < 1 || +m[1] > 8192 || +m[2] > 8192) throw new Error(`bad --viewport entry "${p}" (want WxH[,WxH...])`);
    if (!out.some((v) => v[0] == +m[1] && v[1] == +m[2])) out.push([+m[1], +m[2]]);
  }
  return out;
}
// --viewport=WxH,... or --viewport WxH,... from argv; undefined when absent.
export const viewportArg = (A) => { const e = A.find((a) => a.startsWith('--viewport=')); if (e) return e.slice(11); const i = A.indexOf('--viewport'); return i >= 0 ? A[i + 1] : undefined; };
// File-name suffix: '' only for the exact default single size (old names unchanged), else '-WxH' so sizes never overwrite each other.
export const sizeSuffix = (list, [w, h]) => (list.length == 1 && w == DEFAULT_VIEWPORT[0] && h == DEFAULT_VIEWPORT[1] ? '' : `-${w}x${h}`);

// Option value of --k=v or --k v; undefined when absent. A bare flag (no value) is only meaningful for flags read with flagArg below.
export const optArg = (A, k) => { const e = A.find((a) => a.startsWith(k + '=')); if (e) return e.slice(k.length + 1); const i = A.indexOf(k); return i >= 0 && A[i + 1] !== undefined && !A[i + 1].startsWith('--') ? A[i + 1] : undefined; };
export const MENU_STATES = ['start', 'pause'];
// --menu (bare: every state) or --menu=start,pause (only the named ones, in the given order, duplicates dropped); undefined when --menu is absent.
export function menuArg(A) {
  const e = A.find((a) => a.startsWith('--menu='));
  if (e === undefined) return A.includes('--menu') ? [...MENU_STATES] : undefined;
  const out = [];
  for (const n of e.slice(7).split(',').map((x) => x.trim())) {
    if (!MENU_STATES.includes(n)) throw new Error(`bad --menu state "${n}" (want ${MENU_STATES.join(',')})`);
    if (!out.includes(n)) out.push(n);
  }
  return out;
}
// Every --cam occurrence (--cam=... or --cam ...), each may hold several cameras separated by ';' -> ['x,y,z,yaw,pitch[,fov]', ...]; throws on a malformed camera. --tp: the same syntax (same-page teleport poses, see shootViews).
const camList = (A, f) => {
  const out = [];
  A.forEach((a, i) => {
    const v = a.startsWith(f + '=') ? a.slice(f.length + 1) : a == f ? A[i + 1] : undefined;
    if (v === undefined) return;
    for (const c of String(v).split(';').map((x) => x.trim()).filter(Boolean)) {
      if (!/^-?\d*\.?\d+(,-?\d*\.?\d+){4,5}$/.test(c)) throw new Error(`bad ${f} "${c}" (want x,y,z,yaw,pitch[,fov])`);
      out.push(c);
    }
  });
  return out;
};
export const camsArg = (A) => camList(A, '--cam');
export const tpArg = (A) => camList(A, '--tp');
// What to capture, in order. menu: list from menuArg or undefined; cams: list from camsArg; out: --out name; poses: pose names to use when neither menu nor cams are given.
// -> [{ name, kind: 'start'|'pause'|'cam'|'pose', cam? }]; cameras are written cam-1, cam-2, ... (or <out>-1, ...), a single camera keeps <out> (default 'cam').
export function shotPlan({ menu, cams = [], out = 'cam', poses = [] }) {
  const p = (menu || []).map((name) => ({ name, kind: name }));
  cams.forEach((cam, i) => p.push({ name: cams.length == 1 ? out : `${out}-${i + 1}`, kind: 'cam', cam }));
  return menu || cams.length ? p : poses.map((name) => ({ name, kind: 'pose' }));
}
// Bounded probe: --probe-states (default start; subset of start,pause,play, always run in that order), --probe-frames (1..8, default 8), --probe-cap seconds (1..240, default 60) -> { states, frames, capMs }.
export function probeOpts(A) {
  const ALL = ['start', 'pause', 'play'], st = optArg(A, '--probe-states') ?? 'start', names = st.split(',').map((x) => x.trim());
  for (const n of names) if (!ALL.includes(n)) throw new Error(`bad --probe-states entry "${n}" (want ${ALL.join(',')})`);
  const num = (k, d, lo, hi) => { const v = optArg(A, k); if (v === undefined) return d; if (!/^\d+$/.test(v) || +v < lo || +v > hi) throw new Error(`bad ${k} "${v}" (want ${lo}..${hi})`); return +v; };
  return { states: ALL.filter((n) => names.includes(n)), frames: num('--probe-frames', 8, 1, 8), capMs: num('--probe-cap', 60, 1, 240) * 1000, dsf: num('--probe-dsf', 1, 1, 2) > 1 ? [1, 2] : [1] } // --probe-dsf=2: a second pass with a 2x backing store;
}
// --dsf=N (device scale factor of the shots / bench, 1..3, default 1); --tier=Low|Medium|High (forced through localStorage '97.q'; undefined = the page's own choice);
// --gov=off,on (bench only: which governor modes to measure, in this order; default both). All throw on junk.
// --budget=<ms>: the page's per-frame build budget, sent as ?b=ms on every capture URL (default 200: a hidden window's frames come ~1 Hz; 0 = off, the page keeps its own 14 / 3.5 ms). Throws on junk.
export function budgetArg(A) { const v = optArg(A, '--budget'); if (v === undefined) return 200; if (!/^\d+$/.test(v) || +v > 5000) throw new Error(`bad --budget "${v}" (want 0..5000 ms)`); return +v; }
export function dsfArg(A) { const v = optArg(A, '--dsf'); if (v === undefined) return 1; if (!/^[123]$/.test(v)) throw new Error(`bad --dsf "${v}" (want 1..3)`); return +v; }
export function tierArg(A) { const v = optArg(A, '--tier'); if (v !== undefined && !['Low', 'Medium', 'High'].includes(v)) throw new Error(`bad --tier "${v}" (want Low,Medium,High)`); return v; }
export function govArg(A) {
  const out = [];
  for (const n of (optArg(A, '--gov') ?? 'off,on').split(',').map((x) => x.trim())) { if (!['off', 'on'].includes(n)) throw new Error(`bad --gov mode "${n}" (want off,on)`); if (!out.includes(n)) out.push(n); }
  return out;
}
// --seed=N[,M...] (unsigned integers, several mazes in one launch; undefined when absent) and --views=spawn,lit,door,end (undefined when absent).
export const ARCH_VIEWS = ['straight', 'bend', 'tee', 'chamber'];
export const EXTRA_VIEWS = ['pass', 'cross', 'seam1', 'seam2', 'seam3', 'rew', 'rew1', 'hall', 'hall1', 'stair', 'stair1']; // computed per seed by scripts/views.mjs extras() (Node only, zero release bytes)
export const VIEW_NAMES = ['spawn', 'lit', 'door', 'door1', 'door2', 'door-l0', 'door-l1', 'end', ...ARCH_VIEWS, ...EXTRA_VIEWS];
// END view: outside the ring on the moon side (east, 4-5 m from the court centre: the far stones' inner faces face the moon), eye 1.6 m, half-angle .55, aimed across the ring centre at 1.1 m; the lateral offset (>= 0, the +z side shows the +z faces of the north stones) with the most unoccluded stones (CPU twin).
const look = (name, room, p, t, fov) => ({ name, room, position: p, yaw: Math.atan2(t[2] - p[2], t[0] - p[0]), pitch: Math.atan2(t[1] - p[1], Math.hypot(t[0] - p[0], t[2] - p[2])), fov, target: t });
const rayAir = (dens, p, q, stop) => { const L = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]); for (let t = 0.08; t < L - stop; t += 0.08) if (dens(p[0] + (q[0] - p[0]) * t / L, p[1] + (q[1] - p[1]) * t / L, p[2] + (q[2] - p[2]) * t / L) > 0) return 0; return 1; };
function endView(m, dens, V, air, E) {
  const F = roomInfo(m, m.end), ring = F.sigil.ring, rc = F.lit, ec = [(F.cell[0] + F.cell[2]) / 2, (F.cell[1] + F.cell[3]) / 2];
  let ep, bs = -1;
  for (const dx of [4.4, 4, 4.8]) for (const dz of [0, 0.8, 1.6, 2.4, 3.2]) {
    const p = [ec[0] + dx, F.fy + E, ec[1] + dz], n = ring.filter((q) => rayAir(dens, p, [q[0], F.fy + 0.9, q[2]], 0.8)).length;
    if (air(p[0], p[1], p[2]) && air(p[0], F.fy + 0.4, p[2]) && n > bs) { bs = n; ep = p; }
  }
  const D = F.doors[0], [ox, oz] = [[0, -1], [1, 0], [0, 1], [-1, 0]][D.side];
  V.end = look('end', m.end, ep || [D.p[0] - ox * 3, D.p[1] + E, D.p[2] - oz * 3], [rc[0], F.fy + 1.1, rc[2]], 0.55);
}
// door1 / door2: a doorway of a room (not the END) stood 2-4 m inside, looking 6 m through it, where the near room's own lit patch (1.8-6 m away) AND the far room's patch (3-14 m) are inside the frame (|u|,|w| < .9 at 16:9, half-angle .8) with a clear ray; two different rooms, the best by far distance ~7 m, near ~3.5 m, small lateral offset.
function doorViews(m, dens, V, air, E) {
  const I = (id) => roomInfo(m, id), O = [[0, -1], [1, 0], [0, 1], [-1, 0]], tf = Math.tan(0.8);
  const ok = (p, t, q) => { const yw = Math.atan2(t[2] - p[2], t[0] - p[0]), pt = Math.atan2(t[1] - p[1], Math.hypot(t[0] - p[0], t[2] - p[2])), e = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], c = Math.cos(pt), z = (e[0] * Math.cos(yw) + e[2] * Math.sin(yw)) * c + e[1] * Math.sin(pt); return z > 1 && Math.abs((e[2] * Math.cos(yw) - e[0] * Math.sin(yw)) / z / (tf * 16 / 9)) < 0.9 && Math.abs((e[1] * c - Math.sin(pt) * (e[0] * Math.cos(yw) + e[2] * Math.sin(yw))) / z / tf) < 0.9; };
  const cs = [];
  for (const R of m.rooms) {
    const F = I(R.id); if (R.id == m.end || !F.lit) continue;
    F.doors.forEach((D) => {
      if (D.to == m.end || !I(D.to).lit) return;
      const [ox, oz] = O[D.side], Ln = [F.lit[0], F.lit[1] + 0.1, F.lit[2]], G = I(D.to).lit, Lf = [G[0], G[1] + 0.1, G[2]], t = [D.p[0] + ox * 6, D.p[1] + D.h * 0.45, D.p[2] + oz * 6];
      for (const k of [2, 2.5, 3, 3.5, 4]) for (const s of [0, 1, -1]) {
        const p = [D.p[0] - ox * k - oz * s, D.p[1] + E, D.p[2] - oz * k + ox * s], dn = Math.hypot(Ln[0] - p[0], Ln[2] - p[2]), df = Math.hypot(Lf[0] - p[0], Lf[2] - p[2]);
        if (dn > 1.8 && dn < 6 && df > 3 && df < 14 && ok(p, t, Ln) && ok(p, t, Lf)) cs.push({ id: R.id, p, t, Ln, Lf, sc: Math.abs(df - 7) + 0.5 * Math.abs(dn - 3.5) + 0.3 * Math.abs(s) });
      }
    });
  }
  cs.sort((a, b) => a.sc - b.sc);
  const pk = [];
  for (const c of cs) {
    if (pk.length > 1) break;
    if (pk.some((q) => q.id == c.id) || !air(c.p[0], c.p[1], c.p[2]) || !air(c.p[0], I(c.id).fy + 0.4, c.p[2]) || !rayAir(dens, c.p, c.t, 0) || !rayAir(dens, c.p, c.Ln, 0.3) || !rayAir(dens, c.p, c.Lf, 0.3)) continue;
    pk.push(c);
  }
  pk.forEach((c, i) => { V['door' + (i + 1)] = look('door' + (i + 1), c.id, c.p, c.t, 0.8); });
}
// Archetype views (Node only, for the capture harness): per archetype present in the maze, one composed view from eye height 1.6 m inside a room (spawn / END excluded, a room used once), looking at the middle of the moon beam (patch up to 2.4 m on the moon ray, the points that lie in air)
// so the light well, the beam and the patch share the frame; the standing spot is picked from a 0.5 m grid with the CPU density twin dens (air at the eye, knees and along the lines to the beam points; 2.6..7.5 m from the target; prefers a spot
// not in line with the moon azimuth and near a doorway). tee falls back to a cross room. -> { name: { name, room, position, yaw, pitch, fov, target } }, absent archetypes have no entry.
export function archViews(m, dens) {
  const air = (x, y, z) => !dens || dens(x, y, z) < -0.3, E = 1.6, I = (id) => roomInfo(m, id), V = {}, skip = new Set([m.spawn, m.end]), my = MOON[1];
  const clear = (p, t) => { const n = Math.ceil(Math.hypot(t[0] - p[0], t[1] - p[1], t[2] - p[2]) / 0.3); for (let k = 0; k <= n; k++) if (!air(...[0, 1, 2].map((a) => p[a] + (t[a] - p[a]) * 0.75 * k / n))) return false; return true; }; // the first 75% of the line (the patch itself lies on the floor)
  const pick = (name, arch) => {
    let best = null;
    for (const id of m.rooms.map((r) => r.id).filter((id) => I(id).arch == arch && !skip.has(id)).slice(0, 4)) {
      const f = I(id), [x0, z0, x1, z1] = f.cell, K = [0.05, 0.8, 1.6, 2.4].map((h) => [f.lit[0] + MOON[0] * h / my, f.fy + h, f.lit[2] + MOON[2] * h / my]).filter((k, i) => !i || air(...k)), T = [0, 1, 2].map((a) => K.reduce((t, k) => t + k[a], 0) / K.length); // the patch and the beam points that lie in air
      for (let x = x0 + 0.8; x <= x1 - 0.8; x += 0.5) for (let z = z0 + 0.8; z <= z1 - 0.8; z += 0.5) {
        const p = [x, f.fy + E, z], dT = Math.hypot(T[0] - x, T[2] - z);
        if (dT < 2.6 || dT > 7.5 || !air(x, p[1], z) || !air(x, f.fy + 0.4, z) || !K.every((k) => clear(p, k))) continue;
        const c = ((T[0] - x) * MOON[0] + (T[2] - z) * MOON[2]) / dT / Math.hypot(MOON[0], MOON[2]), dd = Math.min(...f.doors.map((d) => Math.hypot(d.p[0] - x, d.p[2] - z))), sc = (1 - Math.abs(c)) + (dd < 3.2 ? 0.7 : 0) + dT / 10;
        if (!best || sc > best.sc) best = { sc, id, p, T };
      }
    }
    if (best) V[name] = { name, room: best.id, position: best.p, yaw: Math.atan2(best.T[2] - best.p[2], best.T[0] - best.p[0]), pitch: Math.atan2(best.T[1] - best.p[1], Math.hypot(best.T[0] - best.p[0], best.T[2] - best.p[2])), fov: 0.8, target: best.T };
    if (best) skip.add(best.id);
  };
  for (const a of ARCH_VIEWS) pick(a, a);
  if (!V.tee) pick('tee', 'cross');
  if (dens) { endView(m, dens, V, air, E); doorViews(m, dens, V, air, E); }
  return V;
}
export function seedArg(A) {
  const v = optArg(A, '--seed');
  if (v === undefined) return undefined;
  const l = String(v).split(',').map((x) => x.trim());
  if (!l.length || l.some((x) => !/^\d{1,10}$/.test(x) || +x > 4294967295)) throw new Error(`bad --seed "${v}" (want unsigned integers N[,M...])`);
  return l.map(Number);
}
export function viewsArg(A) {
  const v = optArg(A, '--views');
  if (v === undefined) return undefined;
  const l = String(v).split(',').map((x) => x.trim());
  if (l.some((x) => !VIEW_NAMES.includes(x))) throw new Error(`bad --views "${v}" (want ${VIEW_NAMES.join(',')})`);
  return [...new Set(l)];
}
// Room-view PNG names a shots run must have written for these forwarded flags: seeds x views (default: the four default views of seed 1), minus views the harness reported absent ("seed N: no V view (archetype absent)").
export function expectedViewShots(A, harnessOut, defaults) {
  const seeds = seedArg(A) || [1], views = viewsArg(A) || defaults, absent = new Set([...String(harnessOut).matchAll(/seed (\d+): no ([\w-]+) view \(archetype absent\)/g)].map((m) => `${m[1]}:${m[2]}`));
  return seeds.flatMap((z) => views.filter((v) => !absent.has(`${z}:${v}`)).map((v) => `seed${z}-${v}`));
}
// --measure=WxH[@dsf][,WxH[@dsf]...] (needs the DEV page, implied): one measurement configuration each = viewport in CSS px + device scale factor 1..3 (default 1); undefined when absent, throws on junk or a bare flag.
export function measureArg(A) {
  const e = optArg(A, '--measure');
  if (e === undefined) { if (A.includes('--measure')) throw new Error('--measure needs a list (want WxH[@dsf][,WxH[@dsf]...])'); return undefined; }
  const out = [];
  for (const p of String(e).split(',')) {
    const m = /^(\d{1,4})x(\d{1,4})(?:@([123]))?$/i.exec(p.trim());
    if (!m || +m[1] < 1 || +m[2] < 1 || +m[1] > 8192 || +m[2] > 8192) throw new Error(`bad --measure entry "${p}" (want WxH[@dsf], dsf 1..3)`);
    const c = { w: +m[1], h: +m[2], dsf: +(m[3] || 1) };
    if (!out.some((o) => o.w == c.w && o.h == c.h && o.dsf == c.dsf)) out.push(c);
  }
  return out;
}
// --walk (bare: 10 rooms) or --walk=N (2..60 rooms of the main path); 0 when absent.
export function walkArg(A) {
  const e = A.find((a) => a.startsWith('--walk='));
  if (e === undefined) return A.includes('--walk') ? 10 : 0;
  const v = e.slice(7);
  if (!/^\d+$/.test(v) || +v < 2 || +v > 60) throw new Error(`bad --walk "${v}" (want 2..60 rooms)`);
  return +v;
}
// The governor in a --measure run: live (the shipped controller) with a bare --gov, --gov=on or a list holding on; off (native size x tier scale) when --gov is absent or --gov=off.
export const govLive = (A) => (optArg(A, '--gov') === undefined ? A.includes('--gov') : govArg(A).includes('on'));
// One JSON-able measurement block from the page's answers. cfg {w,h,dsf}; first = window.__dbg slice {ttfw:[ms after navigation, ms after the renderer was ready], preN, preMax}; walk = window.__walk result; env = {adapter, visibility}.
export const THROTTLE_GAP_MS = 250; // a hidden, unobserved page's rAF runs at ~1 Hz (1000 ms gaps); any gap above this before the first walkable room flags the number as possibly inflated
export function measureReport({ cfg, seed, tier, gov, walkN, first, walk, env }) {
  const { memory, ...w } = walk, r1 = (v) => (v == null ? v : Math.round(v * 10) / 10);
  return {
    config: { viewport: `${cfg.w}x${cfg.h}`, dsf: cfg.dsf, tier: tier ?? 'page default', governor: gov ? 'live' : 'off', seed, walkRooms: walkN },
    env,
    rendered: { canvas: env.canvas ?? null, css: env.css ?? null, dpr: env.devicePixelRatio, requestedDsf: cfg.dsf, dsfApplied: env.devicePixelRatio === cfg.dsf, deviceSize: env.css ? env.css.map((v) => Math.round(v * env.devicePixelRatio)) : null, note: 'read from the page after the walk; canvas below deviceSize = the tier pixel budget (3686400 px on High, so 1600x900@2 is capped to 2560x1440 with a live governor) or the governor scale; with the governor off the canvas is css x dpr x tier scale' },
    firstRoom: {
      fromNavigationMs: first.ttfw?.[0] ?? null, fromPipelineReadyMs: first.ttfw?.[1] ?? null, observedFromNavigation: true, framesBeforeWalkable: first.preN, longestRafGapBeforeWalkableMs: r1(first.preMax),
      mayBeInflatedByThrottling: !first.ttfw || first.preMax > THROTTLE_GAP_MS || first.preN < 3,
      note: 'start screen state (the shipped 14 ms/frame build budget); the hidden page was kept observed by a capture every 200 ms started BEFORE navigation; the flag is true when a rAF gap above 250 ms was seen before the first walkable room, so rAF may still have been throttled',
    },
    walk: { ...w, boundariesOk: w.boundaries >= 8 },
    memory,
  };
}
