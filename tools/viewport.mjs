// Pure helpers for the shots harness options: viewport, menu state list, camera list, shot plan, probe limits (no browser, no fs).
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
export const MENU_STATES = ['start', 'pause', 'nave'];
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
// Every --cam occurrence (--cam=... or --cam ...), each may hold several cameras separated by ';' -> ['x,y,z,yaw,pitch[,fov]', ...]; throws on a malformed camera.
export function camsArg(A) {
  const out = [];
  A.forEach((a, i) => {
    const v = a.startsWith('--cam=') ? a.slice(6) : a == '--cam' ? A[i + 1] : undefined;
    if (v === undefined) return;
    for (const c of String(v).split(';').map((x) => x.trim()).filter(Boolean)) {
      if (!/^-?\d*\.?\d+(,-?\d*\.?\d+){4,5}$/.test(c)) throw new Error(`bad --cam "${c}" (want x,y,z,yaw,pitch[,fov])`);
      out.push(c);
    }
  });
  return out;
}
// What to capture, in order. menu: list from menuArg or undefined; cams: list from camsArg; out: --out name; poses: pose names to use when neither menu nor cams are given.
// -> [{ name, kind: 'start'|'pause'|'nave'|'cam'|'pose', cam? }]; cameras are written cam-1, cam-2, ... (or <out>-1, ...), a single camera keeps <out> (default 'cam').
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
export function dsfArg(A) { const v = optArg(A, '--dsf'); if (v === undefined) return 1; if (!/^[123]$/.test(v)) throw new Error(`bad --dsf "${v}" (want 1..3)`); return +v; }
export function tierArg(A) { const v = optArg(A, '--tier'); if (v !== undefined && !['Low', 'Medium', 'High'].includes(v)) throw new Error(`bad --tier "${v}" (want Low,Medium,High)`); return v; }
export function govArg(A) {
  const out = [];
  for (const n of (optArg(A, '--gov') ?? 'off,on').split(',').map((x) => x.trim())) { if (!['off', 'on'].includes(n)) throw new Error(`bad --gov mode "${n}" (want off,on)`); if (!out.includes(n)) out.push(n); }
  return out;
}
// --seed=N[,M...] (unsigned integers, several mazes in one launch; undefined when absent) and --views=spawn,lit,door,end (undefined when absent).
export const VIEW_NAMES = ['spawn', 'lit', 'door', 'end'];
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
