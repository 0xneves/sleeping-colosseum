import assert from 'node:assert/strict';
import { parseArgs, seedLabel, genText, rcLine, READY_MS, DEFAULT_SEED } from '../tools/args.mjs';

const run = async (t) => {
  await t('args: --poses without --seed uses the fixed default seed 1 (the measure walk\'s maze), not a random one', () => {
    const a = parseArgs(['--poses', 'lit,door']);
    assert.equal(DEFAULT_SEED, 1); assert.deepEqual(a.seedList, [1]); assert.deepEqual(a.poses, ['lit', 'door']); assert.equal(a.wantViews, false);
    assert.equal(seedLabel(a.seedList), '1');
  });
  await t('args: --poses with an explicit --seed=N keeps N (also the several-seed form: the first loads the pose pages)', () => {
    assert.deepEqual(parseArgs(['--poses', 'lit', '--seed=7']).seedList, [7]);
    assert.deepEqual(parseArgs(['--poses', 'lit', '--seed', '9']).seedList, [9]);
    assert.deepEqual(parseArgs(['--poses', 'lit', '--seed=4,5']).seedList, [4, 5]);
  });
  await t('args: no --poses keeps today\'s behaviour: default run = room views of seed 1; --menu / --cam alone give no seed (random maze, reported as "random")', () => {
    assert.deepEqual(parseArgs([]).seedList, [1]); assert.equal(parseArgs([]).wantViews, true);
    assert.deepEqual(parseArgs(['--seed=3']).seedList, [3]);
    const m = parseArgs(['--menu']); assert.deepEqual(m.seedList, []); assert.equal(m.wantViews, false); assert.equal(seedLabel(m.seedList), 'random');
    assert.deepEqual(parseArgs(['--cam', '0,1,2,0,0']).seedList, []);
    assert.deepEqual(parseArgs(['--views=spawn']).seedList, [1]);
  });
  await t('args: --bench, --tier=, --label, --viewport, --dsf, --gov parse as today', () => {
    const d = parseArgs([]); assert.equal(d.bench, false); assert.equal(d.tier, undefined); assert.equal(d.label, 'latest'); assert.deepEqual(d.vps, [[1600, 900]]); assert.deepEqual(d.govs, []); assert.equal(d.dsf0, 1);
    const b = parseArgs(['--bench', '--poses', 'lit']); assert.equal(b.bench, true); assert.equal(b.tier, 'High'); assert.deepEqual(b.vps, [[2560, 1440]]); assert.deepEqual(b.govs, ['off', 'on']);
    assert.equal(parseArgs(['--bench', '--tier=Low']).tier, 'Low'); assert.equal(parseArgs(['--tier', 'Medium']).tier, 'Medium');
    assert.equal(parseArgs(['--label', 'foo']).label, 'foo'); assert.equal(parseArgs(['--label=foo']).label, 'latest'); // today: only the "--label X" form is read
    assert.deepEqual(parseArgs(['--viewport=390x844,800x600', '--dsf=2']).vps, [[390, 844], [800, 600]]); assert.equal(parseArgs(['--dsf=2']).dsf0, 2);
  });
  await t('args: --measure=WxH[@dsf] parses as today (implies the dev page) and keeps the walk seed 1', () => {
    const a = parseArgs(['--measure=1600x900,800x600@2']);
    assert.deepEqual(a.measure, [{ w: 1600, h: 900, dsf: 1 }, { w: 800, h: 600, dsf: 2 }]); assert.equal(a.devPage, true); assert.deepEqual(a.seedList, [1]);
    assert.deepEqual(parseArgs([]).measure, []); assert.equal(parseArgs([]).devPage, false); assert.equal(parseArgs(['--dev']).devPage, true);
  });
  await t('args: a malformed --measure is rejected with a throw (as today)', () => {
    assert.throws(() => parseArgs(['--measure=abc']), /bad --measure entry/);
    assert.throws(() => parseArgs(['--measure=1600x900@5']), /bad --measure entry/);
    assert.throws(() => parseArgs(['--measure=0x900']), /bad --measure entry/);
    assert.throws(() => parseArgs(['--measure']), /--measure needs a list/);
  });
  await t('args: a malformed --seed is rejected with a throw (as today), also next to --poses; bad --tier / --dsf too', () => {
    assert.throws(() => parseArgs(['--seed=abc']), /bad --seed/);
    assert.throws(() => parseArgs(['--poses', 'lit', '--seed=-1']), /bad --seed/);
    assert.throws(() => parseArgs(['--seed=99999999999']), /bad --seed/);
    assert.throws(() => parseArgs(['--tier=Ultra']), /bad --tier/);
    assert.throws(() => parseArgs(['--dsf=4']), /bad --dsf/);
  });
  await t('args: the ready limit is one shared 120 s constant', () => { assert.equal(READY_MS, 120000); });
  await t('args: genText prints only the fields the page reports and never "undefined"', () => {
    assert.equal(genText(undefined), ''); assert.equal(genText(null), ''); assert.equal(genText({}), '');
    assert.equal(genText({ ms: 12, v: 300, tris: 100, cc: 8 }), 'gen 12 ms, 300 v, 100 t, 8 cull cells');
    assert.equal(genText({ v: 5 }), 'gen 5 v'); assert.ok(!/undefined|NaN/.test(genText({ ms: undefined, v: NaN, tris: 3 })));
  });
  await t('args: rcLine names the false ready condition from __rc, or says the release page exposes none', () => {
    assert.match(rcLine(null), /none exposed/); assert.match(rcLine(undefined), /release page/);
    const l = rcLine({ ready: 3, sr: false, ok: true, cur: 5, nb: [4, 6], built: [5, 4], live: [5, 4, 9], jb: 6, sb: -1, fade: [[4, 0.5]] });
    assert.ok(l.includes('frame 3 (need >= 4)') && l.includes('sr false') && l.includes('missing [6]') && l.includes('build job 6') && l.includes('shell build -1') && l.includes('live-but-unbuilt [9]') && l.includes('fades pending 4:0.5'), l);
    const ok = rcLine({ ready: 9, sr: true, ok: true, cur: 1, nb: [], built: [1], live: [1], jb: -1, sb: -1, fade: [] });
    assert.ok(ok.includes('sr true') && ok.includes('missing []') && ok.includes('fades pending none') && !/undefined/.test(ok), ok);
  });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('args.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 90)); } catch (x) { f++; console.log('FAIL', n.slice(0, 90), x.message.slice(0, 400)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
