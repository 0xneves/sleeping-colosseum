import assert from 'node:assert/strict';
import { parseArgs, giantCall, seedLabel, genText, rcLine, timeoutReport, READY_MS, DEFAULT_SEED, diagLines, errLines, benchMeasureGate, STARVED_BANNER, EXIT_REFUSED, runLimitMs, runLimitLine, readyText, readyLine, errTally, errKey, SETTLE_MS, RUN_FLOOR_MS, RUN_MARGIN_MS, canvasScale, canvasText, tierOf, expectedScale, expectedText, settleDecision, settleText, overloadTag, MS_SETTLE_MS, msDecision, msText } from '../tools/args.mjs';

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
  await t('args: no --poses: default run = room views of seed 1; --menu / --cam alone now also default to seed 1 (was: no seed, "random"), an explicit --seed still wins', () => {
    assert.deepEqual(parseArgs([]).seedList, [1]); assert.equal(parseArgs([]).wantViews, true);
    assert.deepEqual(parseArgs(['--seed=3']).seedList, [3]);
    const m = parseArgs(['--menu']); assert.deepEqual(m.seedList, [1]); assert.equal(m.wantViews, false); assert.equal(seedLabel(m.seedList), '1');
    assert.deepEqual(parseArgs(['--cam', '0,1,2,0,0']).seedList, [1]); assert.deepEqual(parseArgs(['--menu=start']).seedList, [1]);
    assert.deepEqual(parseArgs(['--cam', '0,1,2,0,0', '--seed=5']).seedList, [5]); assert.deepEqual(parseArgs(['--menu', '--seed', '8']).seedList, [8]);
    assert.equal(seedLabel([]), 'random'); // the label helper still handles an empty list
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
  await t('args: --budget=<ms> parses (default 200, 0 disables, junk throws)', () => {
    assert.equal(parseArgs([]).budget, 200); assert.equal(parseArgs(['--budget=0']).budget, 0); assert.equal(parseArgs(['--budget=75']).budget, 75);
    assert.throws(() => parseArgs(['--budget=abc']), /bad --budget/);
  });
  await t('args: the ready limit is one shared 300 s constant', () => { assert.equal(READY_MS, 300000); });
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
  await t('args: timeoutReport prints the page messages and facts, bounded, never throws', () => {
    const r = timeoutReport(['[warning] Error while parsing WGSL: 12:3 error: unknown identifier', '[pageerror] boom'], { canvas: { w: 1600, h: 900, cw: 1600, ch: 900 }, gpu: true, adapter: 'apple', ms: NaN, ready: false, state: 'complete' }).join('\n');
    assert.ok(r.includes('2 error/warning message(s):') && r.includes('Error while parsing WGSL') && r.includes('canvas 1600x900') && r.includes('navigator.gpu yes') && r.includes('no frames averaged') && r.includes('__ready false'), r);
    assert.ok(timeoutReport([], null).join('\n').includes('0 error/warning message(s)') && timeoutReport(undefined, undefined).join('\n').includes('unreadable'));
    const big = timeoutReport(Array.from({ length: 100 }, (_, i) => 'x'.repeat(2000) + i), { canvas: null, gpu: false }); assert.ok(big.length <= 43 && big.every((l) => l.length < 700) && big.join('\n').includes('NO') && big.join('\n').includes('canvas none'));
  });
  const diag = {
    why: 'reached', frame: 900, tail: [[1, 2]], samples: [[3, 4]], probeErrors: 0, probeError: 0,
    stands: [{ room: 3, pathIdx: 2, frames: 10, ms: 170 }, { room: 4, pathIdx: 3, frames: 87, ms: 1450.5 }, { room: 6, pathIdx: 5, frames: 20, ms: 340 }, { room: 7, pathIdx: 6, frames: 40, ms: 700 }],
    counts: { roomBuilds: 6, cpuPath: [[4, 700, 56, 932]], cancelled: [[4, 812, 56, 'preempt', 'gpu-readback', 'density', 932, 420, 5], [5, 900, 12, 'preempt', 'cpu', 'mesh', 200, 0, 6], [8, 950, 3, 'evicted', 'none', 'commit', 50, 0, -1], [9, 960, 2, 'preempt', 'gpu-fence', 'project', 40, 33, 10], [2, 5, 1]] },
    cpuBuild: { cpuFrameAll: { n: 900, p50: 4.1, p95: 9.2, max: 31 }, cpuFrameCpuBuild: { n: 120, p50: 6.5, p95: 14.4, max: 31 }, pumpAll: { n: 900, p50: 0.2, p95: 3.6, max: 8 }, pumpCpuBuild: { n: 120, p50: 3.5, p95: 3.9, max: 8 } },
    walked: [{ k: 0, id: 0, how: 'gpu', ms: 400, frames: 30, builds: 1, atDoor: null, doorFrame: null, preWalk: 1 }, { k: 1, id: 1, how: 'cpu', ms: 1500, frames: 90, builds: 2, atDoor: 0, doorFrame: 100, preWalk: 0 }, { k: 2, id: 3, how: 'unbuilt', ms: null, frames: null, builds: 0, atDoor: 1, doorFrame: 200, preWalk: null }],
    builtNote: { commitsSinceWalkStart: 6, commitsBeforeWalk: 4, shellBuilds: 9 },
  };
  await t('args: diagLines keeps the old WALKDIAG / .tail / .samples lines and the missing / malformed markers', () => {
    const l = diagLines(diag);
    assert.ok(l[0].startsWith('WALKDIAG {') && !l[0].includes('"tail"') && !l[0].includes('"samples"') && l[0].includes('"why":"reached"'));
    assert.equal(l[1], 'WALKDIAG.tail [[1,2]]'); assert.equal(l[2], 'WALKDIAG.samples [[3,4]]');
    assert.deepEqual(diagLines(null), ['WALKDIAG missing']); assert.deepEqual(diagLines(undefined), ['WALKDIAG missing']);
    assert.match(diagLines('boom')[0], /^WALKDIAG malformed "boom"/);
  });
  await t('args: diagLines states the longest stand at a plug (frames, ms, room), the number of stands, the median and the definition', () => {
    const s = diagLines(diag).filter((x) => x.startsWith('WALKDIAG.stand'));
    assert.ok(s[0].includes('LONGEST STAND AT A PLUG: 87 frames, 1450.5 ms, room 4 (path index 3)') && s[0].includes('stands 4, median 30 frames / 520 ms') && s[0].includes('door waypoint') && s[0].includes('not built'), s[0]);
    assert.equal(s[1], 'WALKDIAG.stands room:frames:ms 3:10:170 4:87:1450.5 6:20:340 7:40:700');
    assert.ok(diagLines({ ...diag, stands: [] }).some((x) => x.includes('LONGEST STAND AT A PLUG: 0 frames, 0 ms, room n/a') && x.includes('stands 0, median n/a')));
  });
  await t('args: diagLines gives each cancelled job its cause (CPU-path job / GPU wait readback or fence), the stage and how long it held the slot, plus a tally', () => {
    const l = diagLines(diag).filter((x) => x.startsWith('WALKDIAG.cancel'));
    assert.ok(l[0].startsWith('WALKDIAG.cancels 5 total:') && l[0].includes('GPU wait (density readback) x1') && l[0].includes('CPU-path job x1') && l[0].includes('GPU wait (fence) x1') && l[0].includes('n/a x1'), l[0]);
    assert.equal(l[1], 'WALKDIAG.cancel room 4 frame 812: preempt, cause GPU wait (density readback), stage density, held the slot 932 ms / 56 frames, waited 420 ms, yielded to room 5');
    assert.ok(l[2].includes('cause CPU-path job') && l[2].includes('held the slot 200 ms') && l[4].includes('cause GPU wait (fence)') && l[3].includes('evicted'));
    assert.ok(l[5].includes('room 2 frame 5: n/a, cause n/a') && l[5].includes('held the slot n/a ms / 1 frames')); // old 3-field entry
  });
  await t('args: diagLines prints cpuFrame and pump for all frames and for frames while a CPU-path job holds the slot', () => {
    const l = diagLines(diag);
    assert.ok(l.includes('WALKDIAG.cpuFrame ms: all frames n 900 p50 4.1 p95 9.2 max 31 | frames while a CPU-path job holds the slot n 120 p50 6.5 p95 14.4 max 31'));
    assert.ok(l.includes('WALKDIAG.pump ms: all frames n 900 p50 0.2 p95 3.6 max 8 | frames while a CPU-path job holds the slot n 120 p50 3.5 p95 3.9 max 8'));
  });
  await t('args: diagLines ends with the legend naming every positional field of cpuPath and cancelled with its unit, and what "built" counts', () => {
    const l = diagLines(diag).filter((x) => x.startsWith('WALKDIAG.legend'));
    assert.equal(l.length, 3);
    assert.ok(l[0].includes('cpuPath') && l[0].includes('wallMs (ms)') && l[0].includes('framesCpuGridTook (frames)') && l[0].includes('room, frameSwitched'));
    for (const k of ['room', 'frame (page frame number)', 'framesHeld (frames', 'tag', 'cause', 'stage', 'heldMs (ms', 'waitMs (ms', 'yieldedToRoom']) assert.ok(l[1].includes(k), k);
    assert.ok(l[2].includes('built') && l[2].includes('before __walk started') && l[2].includes('shells are NOT counted'));
  });
  await t('args: diagLines prints one line per walked room: GPU / CPU path, build time, built-at-door; and what built counts', () => {
    const l = diagLines(diag).filter((x) => x.startsWith('WALKDIAG.walked') || x.startsWith('WALKDIAG.room'));
    assert.ok(l[0].includes('3 rooms') && l[0].includes('6 commits since the walk began') && l[0].includes('4 commits happened before') && l[0].includes('9 shell builds'), l[0]);
    assert.equal(l[1], 'WALKDIAG.room path 0 room 0: built by the GPU path in 400 ms (30 frames, 1 build(s), before the walk began); at its door: n/a (door not reached)');
    assert.equal(l[2], 'WALKDIAG.room path 1 room 1: built by the CPU path in 1500 ms (90 frames, 2 build(s)); at its door: NOT built, walker waited');
    assert.equal(l[3], 'WALKDIAG.room path 2 room 3: never built; at its door: already built');
  });
  await t('args: diagLines on an empty or partial diag prints "n/a" and never throws', () => {
    for (const x of [{}, { why: 'timeout' }, { stands: null, counts: {}, cpuBuild: null, walked: [null, {}] }, { stands: [null], counts: { cancelled: [null, 'x', []] } }, { counts: { cancelled: 5 }, cpuBuild: { cpuFrameAll: 7 } }]) {
      let l; assert.doesNotThrow(() => { l = diagLines(x); }, JSON.stringify(x));
      assert.ok(l.length >= 4 && !l.some((s) => /undefined|NaN|\[object/.test(s)), l.join('\n'));
    }
    const e = diagLines({}).join('\n');
    assert.ok(e.includes('LONGEST STAND AT A PLUG: n/a frames, n/a ms, room n/a') && e.includes('WALKDIAG.cancels n/a') && e.includes('all frames n n/a p50 n/a p95 n/a max n/a') && e.includes('WALKDIAG.walked n/a'), e);
  });
  await t('args: errLines prints an explicit 0 for unhandled rejections and page errors, and the first texts otherwise', () => {
    assert.deepEqual(errLines({ rejections: { count: 0, first: [] }, errors: { count: 0, first: [] } }), ['UNHANDLED REJECTIONS 0', 'PAGE ERRORS 0']);
    const l = errLines({ rejections: { count: 4, first: ['a', 'b', 'c', 'd'] }, errors: { count: 1, first: ['boom'] } });
    assert.equal(l[0], 'UNHANDLED REJECTIONS 4: "a" | "b" | "c"'); assert.equal(l[1], 'PAGE ERRORS 1: "boom"');
    assert.deepEqual(errLines(undefined), ['UNHANDLED REJECTIONS n/a', 'PAGE ERRORS n/a']);
  });
  await t('args: --bench with --measure is refused (message says why and names --starved); --bench or --measure alone and the plain runs pass', () => {
    for (const A of [['--bench', '--measure=2560x1440', '--seed=1'], ['--measure=1600x900', '--bench'], ['--bench', '--measure', '1x1']]) {
      const g = benchMeasureGate(A); assert.equal(g.ok, false, A.join(' '));
      assert.ok(g.message.includes('--starved') && /starve GPU readbacks/.test(g.message) && /artefact/.test(g.message) && g.message.includes('--disable-gpu-vsync') && g.message.includes('Nothing was launched'), g.message);
    }
    assert.equal(EXIT_REFUSED, 4);
    for (const A of [[], ['--bench', '--poses', 'spawn'], ['--measure=2560x1440', '--tier=High'], ['--poses', 'lit', '--cam', '0,1,2,0,0'], ['--bench', '--gov=off']]) assert.deepEqual(benchMeasureGate(A), { ok: true }, A.join(' '));
  });
  await t('args: --starved allows exactly --bench + --measure (with the banner), and is refused without both', () => {
    const g = benchMeasureGate(['--bench', '--gov=off', '--poses', 'spawn', '--measure=2560x1440', '--starved']);
    assert.equal(g.ok, true); assert.equal(g.banner, STARVED_BANNER); assert.ok(/STARVED CONFIGURATION/.test(g.banner) && /ARTEFACT/.test(g.banner));
    for (const A of [['--starved'], ['--bench', '--starved'], ['--measure=2560x1440', '--starved'], ['--poses', 'lit', '--starved']]) {
      const r = benchMeasureGate(A); assert.equal(r.ok, false, A.join(' ')); assert.ok(r.message.includes('--starved') && r.message.includes('both --bench and --measure'), r.message);
    }
  });
  await t('args: run limit = max(READY_MS + SETTLE_MS x views + margin, 120 s + 60 s per page load); SHOTS_TIMEOUT_MS (a positive number) overrides; junk falls back to the formula', () => {
    assert.equal(RUN_FLOOR_MS, READY_MS + SETTLE_MS + RUN_MARGIN_MS); assert.equal(RUN_FLOOR_MS, 405000); assert.ok(RUN_FLOOR_MS > READY_MS, 'one slow ready wait must report before the run limit');
    assert.equal(runLimitMs(0), 405000); assert.equal(runLimitMs(1), 405000); assert.equal(runLimitMs(4), 405000); assert.equal(runLimitMs(5), 420000); assert.equal(runLimitMs(10), 720000);
    assert.equal(runLimitMs(undefined), 405000); assert.equal(runLimitMs(NaN), 405000); assert.equal(runLimitMs(-5), 405000);
    assert.equal(runLimitMs(0, undefined, 3), READY_MS + 3 * SETTLE_MS + RUN_MARGIN_MS); assert.equal(runLimitMs(0, undefined, 3, 0), READY_MS + RUN_MARGIN_MS); assert.equal(runLimitMs(0, undefined, 3, 1000), READY_MS + 3000 + RUN_MARGIN_MS);
    assert.equal(runLimitMs(10, '900000'), 900000); assert.equal(runLimitMs(0, '1000'), 1000); assert.equal(runLimitMs(10, 'abc'), 720000); assert.equal(runLimitMs(10, ''), 720000); assert.equal(runLimitMs(10, '0'), 720000);
    assert.equal(runLimitLine(720000, 10, false), 'run limit 720 s (max(405 s = 300 s ready + 45 s settle x 1 views + 60 s, 120 s + 60 s x 10 page loads))'); assert.equal(runLimitLine(900000, 10, true), 'run limit 900 s (SHOTS_TIMEOUT_MS override)');
  });
  await t('args: --settle=<ms> parses (default SETTLE_MS 45000 next to READY_MS, a value, 0 disables, junk throws)', () => {
    assert.equal(SETTLE_MS, 45000); assert.equal(parseArgs([]).settle, 45000); assert.equal(parseArgs(['--settle=1500']).settle, 1500); assert.equal(parseArgs(['--settle', '2000']).settle, 2000); assert.equal(parseArgs(['--settle=0']).settle, 0);
    for (const bad of ['--settle=abc', '--settle=-1', '--settle=1.5', '--settle=', '--settle=99999999']) assert.throws(() => parseArgs([bad]), /bad --settle/, bad);
  });
  await t('args: canvas reading text and scale (canvas.width / (clientWidth x devicePixelRatio)); unreadable prints n/a', () => {
    assert.equal(canvasScale({ w: 1600, h: 900, cw: 1600, ch: 900, dpr: 1 }), 1); assert.equal(canvasScale({ w: 1600, h: 900, cw: 1600, ch: 900, dpr: 2 }), 0.5);
    assert.equal(canvasText({ w: 800, h: 450, cw: 1600, ch: 900, dpr: 1 }), 'canvas 800x450 (scale 0.50)'); assert.equal(canvasText({ w: 1600, h: 900, cw: 1600, ch: 900, dpr: 1 }), 'canvas 1600x900 (scale 1.00)');
    assert.equal(canvasText(null), 'canvas n/a'); assert.equal(canvasText({ w: 10, h: 10, cw: 0, ch: 0, dpr: 1 }), 'canvas n/a'); assert.ok(Number.isNaN(canvasScale(undefined)));
  });
  await t('args: expected full scale mirrors the page cap (tier scale x min(dpr, 1920 / sqrt(w*h))): High/Medium/Low at dsf 1 and 2, and a viewport above the pixel cap', () => {
    const r = (cw, ch, dpr) => ({ cw, ch, dpr }), near = (a, b) => assert.ok(Math.abs(a - b) < 0.001, `${a} vs ${b}`);
    near(expectedScale(r(1600, 900, 1), 'High'), 1); near(expectedScale(r(1600, 900, 1), 'Medium'), 0.75); near(expectedScale(r(1600, 900, 1), 'Low'), 0.5);
    near(expectedScale(r(1600, 900, 2), 'High'), 0.8); near(expectedScale(r(1600, 900, 2), 'Medium'), 0.6); near(expectedScale(r(1600, 900, 2), 'Low'), 0.4);
    near(expectedScale(r(3840, 2160, 1), 'High'), 2 / 3); near(expectedScale(r(3840, 2160, 2), 'High'), 1 / 3);
    assert.ok(Number.isNaN(expectedScale(null, 'High'))); assert.ok(Number.isNaN(expectedScale(r(0, 0, 1), 'High'))); assert.ok(Number.isNaN(expectedScale(r(1600, 900, 1), 'Nope')));
    assert.equal(expectedText(1), ''); assert.equal(expectedText(NaN), ''); assert.equal(expectedText(0.8), ' (expected 0.80)');
    assert.equal(tierOf('Low', 8), 'Low'); assert.equal(tierOf(null, 8), 'High'); assert.equal(tierOf(null, undefined), 'High'); assert.equal(tierOf(null, 4), 'Medium'); assert.equal(tierOf(null, 2), 'Low'); assert.equal(tierOf('junk', 8), 'High');
  });
  await t('args: settle decision with an expected scale below 1: settles at 0.999 of it, a plain 1 target would never settle', () => {
    assert.equal(settleDecision([{ t: 0, scale: 0.8 }], 45000, 0.8).settled, true); assert.equal(settleDecision([{ t: 0, scale: 0.7995 }], 45000, 0.8).settled, true);
    assert.equal(settleDecision([{ t: 0, scale: 0.6 }], 45000, 0.8).done, false); assert.equal(settleDecision([{ t: 45000, scale: 0.8 }], 45000).settled, false);
    assert.equal(settleDecision([{ t: 0, scale: 0.9 }], 45000, 0.5).settled, true); assert.equal(settleDecision([{ t: 0, scale: 1 }], 45000, NaN).settled, true); assert.equal(settleDecision([{ t: 0, scale: 0.5 }], 45000, NaN).done, false);
  });
  await t('args: settle decision from a sequence of readings: settled at full size, not settled at the limit, keep polling in between, 0 disables', () => {
    const full = settleDecision([{ t: 0, scale: 1 }], 45000); assert.deepEqual(full, { done: true, settled: true, ms: 0, scale: 1 }); assert.equal(settleText(full), 'settled in 0 ms');
    const rd = [{ t: 0, scale: 0.5 }, { t: 250, scale: 0.75 }]; assert.equal(settleDecision(rd, 45000).done, false);
    rd.push({ t: 1250.4, scale: 0.9995 }); const ok = settleDecision(rd, 45000); assert.equal(ok.settled, true); assert.equal(ok.ms, 1250); assert.equal(settleText(ok), 'settled in 1250 ms');
    assert.equal(settleDecision([{ t: 0, scale: 0.998 }], 45000).done, false, '0.998 is not full size');
    const no = settleDecision([{ t: 0, scale: 0.5 }, { t: 45010, scale: 0.55 }], 45000); assert.equal(no.done, true); assert.equal(no.settled, false); assert.equal(settleText(no), 'NOT SETTLED (scale 0.55 after 45010 ms)');
    const off = settleDecision([{ t: 0, scale: 0.5 }], 0); assert.deepEqual([off.done, off.settled], [true, null]); assert.equal(settleText(off), '');
    assert.equal(settleDecision([{ t: 0, scale: NaN }], 1000).done, false); assert.equal(settleText(settleDecision([{ t: 1000, scale: NaN }], 1000)), 'NOT SETTLED (scale n/a after 1000 ms)');
  });
  await t('args: frame-average catch-up: recovered at or below 50 ms/frame, not recovered after MS_SETTLE_MS, polling in between', () => {
    assert.equal(MS_SETTLE_MS, 5000);
    assert.deepEqual(msDecision([{ t: 0, ms: 20 }]), { done: true, recovered: true, ms: 0, value: 20 }); assert.equal(msDecision([{ t: 0, ms: 50 }]).recovered, true);
    const rd = [{ t: 0, ms: 130 }, { t: 250, ms: 90 }]; assert.equal(msDecision(rd).done, false);
    rd.push({ t: 1500.2, ms: 30 }); const ok = msDecision(rd); assert.equal(ok.recovered, true); assert.equal(ok.ms, 1500); assert.equal(msText(ok), '');
    const no = msDecision([{ t: 0, ms: 130 }, { t: 5000, ms: 120 }]); assert.deepEqual([no.done, no.recovered], [true, false]); assert.equal(msText(no), 'ms/frame not recovered after 5000 ms');
    assert.equal(msDecision([{ t: 4999, ms: 120 }]).done, false); assert.equal(msDecision([{ t: 0, ms: NaN }]).done, false); assert.equal(msDecision([{ t: 9, ms: 500 }], 9).recovered, false);
    assert.equal(msText(msDecision([{ t: 0, ms: 130 }])), '', 'no text while still polling');
  });
  await t('args: overload tag above 50 ms/frame only', () => {
    assert.equal(overloadTag(50), ''); assert.equal(overloadTag(50.1), 'OVERLOADED'); assert.equal(overloadTag(1000), 'OVERLOADED'); assert.equal(overloadTag(16.7), ''); assert.equal(overloadTag(NaN), ''); assert.equal(overloadTag(undefined), '');
  });
  await t('args: ready time formatting: whole ms, n/a for a missing or non-finite value, never undefined', () => {
    assert.equal(readyText(1234.6), '1235 ms'); assert.equal(readyText(0), '0 ms');
    for (const v of [undefined, null, NaN, Infinity, -1]) assert.equal(readyText(v), 'n/a');
    assert.equal(readyLine('measure seed 1 2560x1440@1', 10432.2), 'READY measure seed 1 2560x1440@1: 10432 ms (navigation -> window.__ready)'); assert.ok(readyLine('x', undefined).includes('n/a'));
  });
  await t('args: errTally counts one rejection once even when both listeners see it; distinct events and repeats still count', () => {
    const e = errTally(); assert.deepEqual(e.snapshot(), { rejections: { count: 0, first: [] }, errors: { count: 0, first: [] } });
    e.note('rej', 'Error: boom\n    at f (x.js:1:1)'); e.note('err', 'Uncaught (in promise) Error: boom'); // the same rejection through both listeners
    let s = e.snapshot(); assert.equal(s.rejections.count, 1); assert.equal(s.errors.count, 0);
    e.note('err', 'TypeError: real page error'); e.note('err', 'Error: boom'); // a pageerror alone, and a second pageerror of the same text with no rejection twin
    s = e.snapshot(); assert.equal(s.rejections.count, 1); assert.equal(s.errors.count, 2); assert.deepEqual(s.errors.first, ['Uncaught (in promise) Error: boom', 'TypeError: real page error']);
    e.note('rej', 'Error: boom'); e.note('rej', 'Error: boom'); // two more rejections: the earlier pageerror twin now pairs up with one of them
    s = e.snapshot(); assert.equal(s.rejections.count, 3); assert.equal(s.errors.count, 1); // 3 rejections 'boom', 2 pageerrors 'boom' -> paired away; only the TypeError remains
    assert.equal(errKey('Uncaught (in promise) Error: x\nat y'), 'Error: x'); assert.equal(errKey('Uncaught TypeError: z'), 'TypeError: z');
    assert.deepEqual(errLines(e.snapshot()), ['UNHANDLED REJECTIONS 3: "Error: boom\\n    at f (x.js:1:1)"', 'PAGE ERRORS 1: "TypeError: real page error"']);
  });
  await t('args: --giant takes t, t,x,y,z or the two-phase t1,x1,y1,z1,t2,x2,y2,z2 (t2 >= t1); anything else is refused; the page call is the 8 numbers as given, or the camera feet for the bare t', () => {
    const p = (v) => parseArgs(['--poses', 'lit', '--giant=' + v]).giant;
    assert.deepEqual(p('5'), [5]); assert.deepEqual(p('5,1,2,3'), [5, 1, 2, 3]); assert.deepEqual(p('80,195.4,6.05,13.7,85,201.8,6.05,15.2'), [80, 195.4, 6.05, 13.7, 85, 201.8, 6.05, 15.2]);
    for (const bad of ['5,1', '5,1,2,3,4', '5,1,2,3,6,1,2', '5,1,2,3,6,1,2,3,4', '80,1,2,3,79,1,2,3', '80,1,2,3,x,1,2,3']) assert.throws(() => p(bad), /--giant takes/, bad);
    assert.deepEqual(giantCall([80, 1, 2, 3, 85, 4, 5, 6], [9, 9, 9]), [80, 1, 2, 3, 85, 4, 5, 6]); assert.deepEqual(giantCall([5], [10, 7.75, 20]), [5, 10, 6, 20]);
  });
};
export default run;
if (process.argv[1] && process.argv[1].endsWith('args.test.mjs')) {
  let p = 0, f = 0;
  await run(async (n, fn) => { try { await fn(); p++; console.log('ok', n.slice(0, 90)); } catch (x) { f++; console.log('FAIL', n.slice(0, 90), x.message.slice(0, 400)); } });
  console.log(`${p} passed, ${f} failed`); process.exit(f || !p ? 1 : 0);
}
