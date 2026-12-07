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
// One compact line for a ready timeout from window.__rc() (DEV page); rc null/undefined = the page exposes none (release page).
export function rcLine(rc) {
  if (!rc || typeof rc != 'object') return 'ready conditions: none exposed (release page has no window.__rc)';
  const built = new Set(rc.built || []), nb = Array.isArray(rc.nb) ? rc.nb : [], live = rc.live || [];
  const need = [rc.cur, ...nb], missing = need.filter((r) => !built.has(r)), unbuilt = live.filter((r) => !built.has(r)), fades = (rc.fade || []).map(([id, v]) => `${id}:${v}`);
  return `ready conditions: frame ${rc.ready} (need >= 4), sr ${rc.sr ? 'true' : 'false'} (room ${rc.cur}, door neighbours [${nb.join(',')}], missing [${missing.join(',')}]), ok ${rc.ok}, build job ${rc.jb}, shell build ${rc.sb}, live-but-unbuilt [${unbuilt.join(',')}], fades pending ${fades.length ? fades.join(' ') : 'none'}`;
}
