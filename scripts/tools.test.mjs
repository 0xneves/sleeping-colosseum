import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { pngStats, isBlank } from '../tools/pngstats.mjs';
import { parseViewports, viewportArg, sizeSuffix, menuArg, camsArg, tpArg, shotPlan, probeOpts, optArg, dsfArg, budgetArg, tierArg, govArg, expectedViewShots } from '../tools/viewport.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { harnessHash, harnessFiles, makeStamp, checkStamp, gate, REMEDY, MAX_AGE_MS } from '../tools/stamp.mjs';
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
  await t('tools.quiet-test: expected PNG names follow --seed/--views and skip absent views', () => {
    const D = ['spawn', 'lit', 'door', 'end'];
    assert.deepEqual(expectedViewShots([], '', D), ['seed1-spawn', 'seed1-lit', 'seed1-door', 'seed1-end']);
    assert.deepEqual(expectedViewShots(['--dev', '--seed=1,42', '--views=bend,tee'], 'seed 42: no tee view (archetype absent)\n', D), ['seed1-bend', 'seed1-tee', 'seed42-bend']);
    assert.deepEqual(expectedViewShots(['--seed', '7'], '', D), ['seed7-spawn', 'seed7-lit', 'seed7-door', 'seed7-end']);
  });
  await t('tools.shots args: --menu name list, repeatable ;-separated --cam, shot plan names, bounded probe options', () => {
    assert.equal(menuArg(['--label', 'x']), undefined);
    assert.deepEqual(menuArg(['--menu', '--probe']), ['start', 'pause']);
    assert.deepEqual(menuArg(['--menu=pause,start,pause']), ['pause', 'start']);
    assert.throws(() => menuArg(['--menu=start,play']), /bad --menu state "play"/);
    assert.deepEqual(camsArg(['--menu']), []);
    assert.deepEqual(camsArg(['--cam', '1,2,3,0,0;4,5,6,1,-0.5,0.7', '--cam=7,8,9,2,0']), ['1,2,3,0,0', '4,5,6,1,-0.5,0.7', '7,8,9,2,0']);
    for (const bad of ['1,2,3', '1,2,3,a,0', '1,2,3,0,0,1,1']) assert.throws(() => camsArg(['--cam=' + bad]), /bad --cam/);
    assert.deepEqual(tpArg(['--cam=1,2,3,0,0', '--tp', '83,1.85,20,3.1416,0;81,1.85,20,0,0,0.9']), ['83,1.85,20,3.1416,0', '81,1.85,20,0,0,0.9']); assert.deepEqual(tpArg(['--cam=1,2,3,0,0']), []);
    assert.throws(() => tpArg(['--tp=1,2,3']), /bad --tp/);
    assert.deepEqual(shotPlan({ menu: ['start', 'pause'], cams: ['1,2,3,0,0', '4,5,6,0,0'] }).map((p) => p.name + ':' + p.kind), ['start:start', 'pause:pause', 'cam-1:cam', 'cam-2:cam']);
    assert.deepEqual(shotPlan({ cams: ['1,2,3,0,0'], out: 'close' }), [{ name: 'close', kind: 'cam', cam: '1,2,3,0,0' }]);
    assert.deepEqual(shotPlan({ cams: ['a', 'b'], out: 'v' }).map((p) => p.name), ['v-1', 'v-2']);
    assert.deepEqual(shotPlan({ poses: ['spawn', 'door'] }).map((p) => p.name + ':' + p.kind), ['spawn:pose', 'door:pose']);
    assert.equal(optArg(['--a=1'], '--a'), '1'); assert.equal(optArg(['--a', '2'], '--a'), '2'); assert.equal(optArg(['--a', '--b'], '--a'), undefined);
    assert.deepEqual(probeOpts([]), { states: ['start'], frames: 8, capMs: 60000, dsf: [1] });
    assert.deepEqual(probeOpts(['--probe-states=play,start', '--probe-frames', '3', '--probe-cap=20']), { states: ['start', 'play'], frames: 3, capMs: 20000, dsf: [1] }); assert.deepEqual(probeOpts(['--probe-dsf=2']).dsf, [1, 2]);
    for (const bad of ['--probe-frames=9', '--probe-frames=0', '--probe-cap=0', '--probe-cap=999', '--probe-states=stop', '--probe-frames=x', '--probe-dsf=3', '--probe-dsf=0']) assert.throws(() => probeOpts([bad]), /bad --probe/);
  });
  await t('tools.shots --budget=<ms>: default 200, 0 off, junk throws; the page\'s pump budget is 14 / 3.5 without ?b= and ?b= replaces both (main.js cannot run in Node: the pump expression is cut from the source and evaluated)', () => {
    assert.equal(budgetArg([]), 200); assert.equal(budgetArg(['--budget=0']), 0); assert.equal(budgetArg(['--budget', '50']), 50);
    for (const bad of ['--budget=-1', '--budget=x', '--budget=9999', '--budget=1.5']) assert.throws(() => budgetArg([bad]), /bad --budget/);
    const m = /if \(jb\) pump\(jb\.j, ([^;]*)\); \/\//.exec(readFileSync(new URL('../src/main.js', import.meta.url), 'utf8')); assert.ok(m, 'pump call found');
    const bud = (search, sr0) => new Function('DEV', 'window', 'qs', 'sr0', 'return ' + m[1])(false, {}, new URLSearchParams(search), sr0);
    assert.equal(bud('', 0), 14); assert.equal(bud('?seed=1', 1), 3.5);
    assert.equal(bud('?b=200', 0), 200); assert.equal(bud('?b=200', 1), 200); assert.equal(bud('?b=0', 0), 14); assert.equal(bud('?b=-5', 1), 3.5); assert.equal(bud('?b=x', 0), 14);
  });
  await t('tools.shots bench args: --dsf 1..3, --tier name, --gov off,on list', () => {
    assert.equal(dsfArg([]), 1); assert.equal(dsfArg(['--dsf=2']), 2); assert.equal(dsfArg(['--dsf', '3']), 3);
    for (const bad of ['--dsf=0', '--dsf=4', '--dsf=x', '--dsf=22']) assert.throws(() => dsfArg([bad]), /bad --dsf/);
    assert.equal(tierArg([]), undefined); assert.equal(tierArg(['--tier=High']), 'High'); assert.throws(() => tierArg(['--tier=high']), /bad --tier/);
    assert.deepEqual(govArg([]), ['off', 'on']); assert.deepEqual(govArg(['--gov=on']), ['on']); assert.deepEqual(govArg(['--gov', 'on,off,on']), ['on', 'off']); assert.throws(() => govArg(['--gov=auto']), /bad --gov/);
  });
  await t('tools.stamp: accept fresh match; refuse missing/old/changed/malformed/future; hash stable; remedy named', () => {
    mkdirSync('dist', { recursive: true });
    const root = mkdtempSync(join('dist', 'stamptest-')), dir = join(root, 'tools'); mkdirSync(dir);
    writeFileSync(join(dir, 'a.mjs'), 'one'); writeFileSync(join(dir, 'b.mjs'), 'two');
    const now = 1e12, h = harnessHash(dir);
    assert.equal(harnessHash(dir), h); assert.deepEqual(harnessFiles(dir), ['a.mjs', 'b.mjs']);
    const st = (o = {}) => JSON.stringify({ ...makeStamp(dir, now), ...o });
    assert.ok(checkStamp(st(), dir, now + 1000).ok);
    assert.ok(checkStamp(st(), dir, now + MAX_AGE_MS).ok);
    const bad = (txt, why, n = now + 1000) => { const r = checkStamp(txt, dir, n); assert.ok(!r.ok); assert.equal(r.reason, why); assert.ok(r.message.includes(REMEDY)); };
    bad(null, 'missing'); bad('{not json', 'malformed'); bad('{}', 'malformed'); bad('null', 'malformed');
    bad(st(), 'expired', now + MAX_AGE_MS + 1); bad(st({ epochMs: now + 3600e3 }), 'future');
    writeFileSync(join(dir, 'b.mjs'), 'two!'); assert.notEqual(harnessHash(dir), h); bad(st({ hash: h }), 'changed');
    writeFileSync(join(dir, 'b.mjs'), 'two'); writeFileSync(join(dir, 'c.mjs'), 'x'); assert.notEqual(harnessHash(dir), h);
    // gate: no stamp file -> refused; internal child token only with matching quiet SHOTS_MARK
    assert.equal(gate(root, {}, now).reason, 'missing'); assert.equal(gate(root, { SHOTS_QUIET_CHILD: 'quietx' }, now).reason, 'missing');
    assert.equal(gate(root, { SHOTS_MARK: 'zz', SHOTS_QUIET_CHILD: 'zz' }, now).reason, 'missing');
    assert.ok(gate(root, { SHOTS_MARK: 'quietx', SHOTS_QUIET_CHILD: 'quietx' }, now).ok);
    assert.ok(!readFileSync('.gitignore', 'utf8').includes('stamptest')); // scratch lives in ignored dist/
  });
};
