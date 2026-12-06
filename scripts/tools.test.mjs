import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { pngStats, isBlank } from '../tools/pngstats.mjs';
import { parseViewports, viewportArg, sizeSuffix, menuArg, camsArg, shotPlan, probeOpts, optArg, dsfArg, tierArg, govArg } from '../tools/viewport.mjs';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { buildPlan, filterPlan, CFG, resolveCam, figure, framing } from './giantset.mjs';
import { parsePs, chromeTree, parseFrontPid } from '../tools/procs.mjs';

const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length, 0); b.copy(o, 4); o.writeUInt32BE(crc(b), 8 + d.length); return o; };
function png(w, h, px, filter = 0) { // px(x,y) -> [r,g,b]; filter 0 or 1 (sub)
  const rows = []; for (let y = 0; y < h; y++) { const r = Buffer.alloc(1 + w * 3); r[0] = filter; for (let x = 0; x < w; x++) { const c = px(x, y); for (let k = 0; k < 3; k++) r[1 + x * 3 + k] = filter ? (c[k] - (x ? px(x - 1, y)[k] : 0)) & 255 : c[k]; } rows.push(r); }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

export default async (t) => {
  await t('tools.pngStats: uniform image is blank, varied image is not', () => {
    const u = pngStats(png(32, 24, () => [90, 90, 90]));
    assert.equal(u.width, 32); assert.ok(Math.abs(u.mean - 90) < 0.01); assert.ok(u.std < 0.01); assert.ok(isBlank(u));
    const v = pngStats(png(32, 24, (x, y) => [(x * 8) & 255, (y * 10) & 255, 128], 1));
    assert.ok(v.std > 30 && v.mean > 50 && !isBlank(v));
    assert.ok(isBlank(pngStats(png(8, 8, () => [0, 0, 0]))));
  });
  await t('tools.procs: marker tree includes helpers and descendants, ignores other chromes', () => {
    const rows = parsePs([' 10 1 /Chrome --user-data-dir=/tmp/h-1 --x', ' 11 10 /Helper --type=gpu-process --user-data-dir=/tmp/h-1', ' 12 11 /Helper --type=renderer',
      ' 20 1 /Chrome --user-data-dir=/Users/op/profile', ' 21 20 /Helper --type=gpu-process'].join('\n'));
    const r = chromeTree(rows, '--user-data-dir=/tmp/h-1');
    assert.deepEqual(r.main, [10]); assert.deepEqual(r.tree.sort((a, b) => a - b), [10, 11, 12]);
    assert.equal(parseFrontPid('"pid"=4242 \n'), 4242); assert.equal(parseFrontPid('garbage'), 0);
  });
  await t('tools.procs: the short-lived `open` launcher is not a Chrome main process', () => {
    const rows = parsePs([' 30 1 open -g -j -n -a Google Chrome --args --remote-debugging-port=0 --user-data-dir=/tmp/h-2 --no-startup-window',
      ' 31 1 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome --user-data-dir=/tmp/h-2 --no-startup-window',
      ' 32 31 /Helper --type=renderer --user-data-dir=/tmp/h-2', ' 33 1 /usr/bin/open -g -n -a Google Chrome --args --user-data-dir=/tmp/h-2'].join('\n'));
    const r = chromeTree(rows, '--user-data-dir=/tmp/h-2');
    assert.deepEqual(r.main, [31]); assert.deepEqual(r.tree.sort((a, b) => a - b), [30, 31, 32, 33]);
  });
  await t('tools.viewport: parses WxH lists, rejects junk, suffixes names so sizes never collide', () => {
    assert.deepEqual(parseViewports('1600x900,390X844,1600x900'), [[1600, 900], [390, 844]]);
    for (const bad of ['', '390', '0x10', '390x', 'axb', '1600x900;5x5', '99999x10']) assert.throws(() => parseViewports(bad), /bad --viewport/);
    assert.equal(viewportArg(['--menu', '--viewport=1x2,3x4']), '1x2,3x4');
    assert.equal(viewportArg(['--viewport', '390x844']), '390x844');
    assert.equal(viewportArg(['--menu']), undefined);
    assert.equal(sizeSuffix([[1600, 900]], [1600, 900]), '');
    assert.equal(sizeSuffix([[390, 844]], [390, 844]), '-390x844');
    assert.equal(sizeSuffix([[1600, 900], [390, 844]], [1600, 900]), '-1600x900');
  });
  await t('tools.shots args: --menu name list, repeatable ;-separated --cam, shot plan names, bounded probe options', () => {
    assert.equal(menuArg(['--label', 'x']), undefined);
    assert.deepEqual(menuArg(['--menu', '--probe']), ['start', 'pause', 'nave']);
    assert.deepEqual(menuArg(['--menu=pause,start,pause']), ['pause', 'start']);
    assert.throws(() => menuArg(['--menu=start,play']), /bad --menu state "play"/);
    assert.deepEqual(camsArg(['--menu']), []);
    assert.deepEqual(camsArg(['--cam', '1,2,3,0,0;4,5,6,1,-0.5,0.7', '--cam=7,8,9,2,0']), ['1,2,3,0,0', '4,5,6,1,-0.5,0.7', '7,8,9,2,0']);
    for (const bad of ['1,2,3', '1,2,3,a,0', '1,2,3,0,0,1,1']) assert.throws(() => camsArg(['--cam=' + bad]), /bad --cam/);
    assert.deepEqual(shotPlan({ menu: ['start', 'pause'], cams: ['1,2,3,0,0', '4,5,6,0,0'] }).map((p) => p.name + ':' + p.kind), ['start:start', 'pause:pause', 'cam-1:cam', 'cam-2:cam']);
    assert.deepEqual(shotPlan({ cams: ['1,2,3,0,0'], out: 'close' }), [{ name: 'close', kind: 'cam', cam: '1,2,3,0,0' }]);
    assert.deepEqual(shotPlan({ cams: ['a', 'b'], out: 'v' }).map((p) => p.name), ['v-1', 'v-2']);
    assert.deepEqual(shotPlan({ poses: ['nave', 'stairs'] }).map((p) => p.name + ':' + p.kind), ['nave:pose', 'stairs:pose']);
    assert.equal(optArg(['--a=1'], '--a'), '1'); assert.equal(optArg(['--a', '2'], '--a'), '2'); assert.equal(optArg(['--a', '--b'], '--a'), undefined);
    assert.deepEqual(probeOpts([]), { states: ['start'], frames: 8, capMs: 60000, dsf: [1] });
    assert.deepEqual(probeOpts(['--probe-states=play,start', '--probe-frames', '3', '--probe-cap=20']), { states: ['start', 'play'], frames: 3, capMs: 20000, dsf: [1] }); assert.deepEqual(probeOpts(['--probe-dsf=2']).dsf, [1, 2]);
    for (const bad of ['--probe-frames=9', '--probe-frames=0', '--probe-cap=0', '--probe-cap=999', '--probe-states=stop', '--probe-frames=x', '--probe-dsf=3', '--probe-dsf=0']) assert.throws(() => probeOpts([bad]), /bad --probe/);
  });
  await t('tools.shots bench args: --dsf 1..3, --tier name, --gov off,on list', () => {
    assert.equal(dsfArg([]), 1); assert.equal(dsfArg(['--dsf=2']), 2); assert.equal(dsfArg(['--dsf', '3']), 3);
    for (const bad of ['--dsf=0', '--dsf=4', '--dsf=x', '--dsf=22']) assert.throws(() => dsfArg([bad]), /bad --dsf/);
    assert.equal(tierArg([]), undefined); assert.equal(tierArg(['--tier=High']), 'High'); assert.throws(() => tierArg(['--tier=high']), /bad --tier/);
    assert.deepEqual(govArg([]), ['off', 'on']); assert.deepEqual(govArg(['--gov=on']), ['on']); assert.deepEqual(govArg(['--gov', 'on,off,on']), ['on', 'off']); assert.throws(() => govArg(['--gov=auto']), /bad --gov/);
  });
  await t('tools.giant plan: 37 PNGs with unique names, release / dev builds, 8-frame strips and sheets, evenly spaced times, all from scripts/ (not tools/)', () => {
    const p = buildPlan(), by = (b) => p.shots.filter((s) => s.build == b), names = p.shots.map((s) => s.name);
    assert.equal(p.shots.length, 37); assert.equal(new Set(names).size, 37, 'names unique');
    assert.equal(by('release').length, 14); assert.equal(by('dev').length, 23); assert.deepEqual(p.viewport, [1600, 900]);
    assert.deepEqual(names.slice(0, 2), ['title', 'dormant-mouth']);
    for (const n of ['title', 'dormant-mouth', 'rel-rise-sheet', 'rel-hold-up', 'rel-pause-a', 'rel-pause-b', 'mid-rise', 'standing', 'stride-60', 'stride-25', 'lookup-10', 'rise-sheet', 'stride-sheet']) assert.ok(names.includes(n), n);
    assert.ok(by('release').every((s) => !s.t && s.kind != 'still'), 'release shots carry no seek time / free camera'); assert.ok(by('dev').filter((s) => s.kind != 'sheet').every((s) => s.cam.length == 6 && Number.isFinite(s.t)), 'dev shots: ?t= + free camera');
    for (const [sheet, pre, n] of [['rel-rise-sheet', 'rel-rise-', 8], ['rise-sheet', 'rise-', 8], ['stride-sheet', 'stride-', 8]]) {
      const sh = p.shots.find((s) => s.name == sheet), fr = sh.of.map((x) => p.shots.find((s) => s.name == x));
      assert.equal(sh.kind, 'sheet'); assert.equal(sh.of.length, n); assert.deepEqual(sh.of, [...Array(n)].map((_, k) => pre + k)); assert.equal(p.sheet.cols * 2, n, '2 rows of 4');
      const ts = fr.map((s) => s.t ?? s.at), d = ts.slice(1).map((x, k) => x - ts[k]); assert.ok(d.every((x) => Math.abs(x - d[0]) < 0.01), sheet + ' evenly spaced');
      if (fr[0].cam) assert.ok(fr.every((s) => s.cam.join() == fr[0].cam.join()), sheet + ': one fixed camera');
    }
    const rs = p.shots.filter((s) => /^rise-\d$/.test(s.name)), ss = p.shots.filter((s) => /^stride-\d$/.test(s.name));
    assert.equal(rs[0].t, 0); assert.equal(rs[7].t, CFG.tl.rise); assert.equal(+(ss[7].t - ss[0].t + (ss[1].t - ss[0].t)).toFixed(2), CFG.tl.gaitLen, 'stride strip = exactly one gait cycle (the closing frame is not repeated)');
    const pa = p.shots.find((s) => s.name == 'rel-pause-a'), hu = p.shots.find((s) => s.name == 'rel-hold-up'), last = p.shots.find((s) => s.name == 'rel-rise-7'); assert.ok(pa.at > last.at && hu.at > pa.at, 'rise strip, then the pause, then the hold');
    assert.equal(p.shots.find((s) => s.name == 'rel-pause-b').tol, 0);
    assert.ok(import.meta.url.includes('/scripts/') && !import.meta.url.includes('/tools/')); // the plan module sits outside tools/
    const sh = readFileSync(new URL('../tools/shots.mjs', import.meta.url), 'utf8'), ex = readFileSync(new URL('../tools/giantset.mjs', import.meta.url), 'utf8');
    assert.match(sh, /import\('\.\.\/scripts\/giantset\.mjs'\)/, 'shots.mjs takes the plan from scripts/');
    for (const bad of ['stride-60', 'mid-rise', 'lookup-10', '86.5', 'toptier']) assert.ok(!ex.includes(bad) && !sh.includes(bad), `no shot data (${bad}) inside tools/`);
  });
  await t('tools.giant plan: dev cameras frame the whole figure (every mass corner) with a clear line of sight; the walker-eye shots look at it', () => {
    const p = buildPlan(), dev = p.shots.filter((s) => s.build == 'dev' && s.kind != 'sheet');
    for (const s of dev) { assert.ok(s.los, s.name + ' line of sight'); if (!['lookup-10'].includes(s.name)) assert.ok(s.framing.inside == 1, `${s.name}: all corners in frame (${s.framing.inside})`); else assert.ok(s.framing.inside > 0.7, 'head and shoulders in frame'); assert.ok(s.cam[5] > 0.25 && s.cam[5] < 1.0, s.name + ' fov'); }
    const d = (n) => p.shots.find((s) => s.name == n).dist; assert.ok(d('stride-60') > 40 && d('stride-25') > 20 && d('stride-25') < 35, 'distances: ' + d('stride-60') + ' / ' + d('stride-25'));
    const lk = p.shots.find((s) => s.name == 'lookup-10'); assert.ok(lk.cam[4] > 0.5, 'looks up'); assert.deepEqual(lk.cam.slice(0, 3), [CFG.walker[0], CFG.walker[1] + CFG.eyeH, CFG.walker[2]], 'at the walker eye');
    const f = figure(8.7), c = resolveCam({ eye: [82, -26, 2.5], target: 'figure', fov: 0.05 }, [8.7]); assert.ok(f.pts.length == 17 * 8 && framing(c.cam, f.pts).inside < 0.5, 'framing() sees a too-narrow fov');
  });
  await t('tools.giant plan: --only filters by name / id / build; a sheet needs all of its frames', () => {
    const p = buildPlan(), n = (o) => filterPlan(p, o).shots.map((s) => s.name);
    assert.equal(filterPlan(p, '').shots.length, 37); assert.deepEqual(n('title'), ['title']); assert.equal(n('dev').length, 23); assert.equal(n('release').length, 14);
    assert.ok(n('rise-').includes('rise-sheet') && n('rise-').includes('rel-rise-sheet')); assert.ok(!n('rise-0').includes('rise-sheet'), 'one frame does not make a sheet'); assert.ok(n('D1').length == 1);
  });
  await t('tools.giant dry run: prints the plan without a stamp, a build or a browser', () => {
    const r = spawnSync(process.execPath, ['tools/shots.mjs', '--giant', '--dry-run', '--label', 'dryrun-test'], { encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /giant capture plan: 37 PNGs, viewport 1600x900/); assert.match(r.stdout, /rel-rise-sheet\.png/); assert.match(r.stdout, /stride-sheet\.png/); assert.match(r.stdout, /bench: v1 table/);
    const o = spawnSync(process.execPath, ['tools/shots.mjs', '--giant', '--dry-run', '--only', 'D4'], { encoding: 'utf8', timeout: 60000 }); assert.match(o.stdout, /1 PNGs/); assert.equal(spawnSync(process.execPath, ['scripts/giantset.mjs', '--json'], { encoding: 'utf8' }).status, 0);
  });
};
