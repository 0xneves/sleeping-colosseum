// npm run shots:quiet-test: one full shots run, proven invisible and clean, independent of what the harness claims.
import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromeTree, psRows, frontPid } from './procs.mjs';
import { pngStats, isBlank } from './pngstats.mjs';
import { POSES } from '../src/poses.js';
import { stampPath, writeStamp, clearStamp } from './stamp.mjs';

const root = new URL('.', import.meta.url).pathname;
const mark = `quiet${process.pid}x${Date.now().toString(36)}-`, label = 'quiet-test';
const marker = `--user-data-dir=${join(tmpdir(), '97kb-' + mark)}`;
const extra = process.argv.slice(2), giant = extra.includes('--giant'), hardMs = +(process.env.SHOTS_TIMEOUT_MS || (giant ? 540000 : 300000)); // --giant: the quiet proof runs the whole giant set (release real input + dev shots, no bench)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

clearStamp(stampPath(resolve(root, '..'))); // any earlier pass is void until this run passes
rmSync(resolve(root, '..', 'shots', label), { recursive: true, force: true }); // no stale PNGs
const startFront = frontPid(), mains = new Set(), seen = new Set(); let polls = 0; const violations = [];
const poll = () => {
  const t = chromeTree(psRows(), marker); polls++;
  t.main.forEach((p) => mains.add(p)); t.tree.forEach((p) => seen.add(p));
  const f = frontPid();
  if (f && t.tree.includes(f)) violations.push(f);
};
const timer = setInterval(poll, 250);
const child = spawn(process.execPath, [join(root, 'shots.mjs'), '--label', label, ...extra], { cwd: resolve(root, '..'), env: { ...process.env, SHOTS_MARK: mark, SHOTS_QUIET_CHILD: mark }, stdio: ['ignore', 'pipe', 'pipe'] });
let sig = '';
for (const sg of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sg, async () => { // terminate harness, then sweep anything carrying this run's marker
  if (sig) return; sig = sg; clearInterval(timer);
  try { child.kill('SIGTERM'); } catch {}
  await Promise.race([new Promise((r) => child.on('exit', r)), sleep(8000)]);
  try { child.kill('SIGKILL'); } catch {}
  for (const p of chromeTree(psRows(), marker).tree) { try { process.kill(p, 'SIGKILL'); } catch {} }
  rmSync(join(tmpdir(), '97kb-' + mark), { recursive: true, force: true });
  console.error(`quiet-test: ${sg}, cleaned up`); process.exit(130);
});
let out = ''; child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (out += d));
const t0 = Date.now();
const killer = setTimeout(() => { out += '\nquiet-test: hard timeout, killing harness\n'; child.kill('SIGTERM'); }, hardMs + 20000);
const status = await new Promise((r) => child.on('exit', (c, s) => r(c ?? s)));
clearTimeout(killer); poll();
const secs = ((Date.now() - t0) / 1000).toFixed(1);
let survivors = chromeTree(psRows(), marker).tree;
for (let i = 0; i < 20 && survivors.length; i++) { await sleep(250); poll(); survivors = chromeTree(psRows(), marker).tree; } // grace 5 s
clearInterval(timer);
for (const p of survivors) { try { process.kill(p, 'SIGKILL'); } catch {} } // only this test's marker

const dir = resolve(root, '..', 'shots', label), shots = [];
let names = POSES.map((p) => ({ name: p.name + '.png', size: [1600, 900] }));
if (giant) { try { names = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')).shots.map((s) => ({ name: s.name, size: s.viewport })); } catch (e) { names = []; shots.push({ name: 'manifest.json', err: e.message, blank: true }); } } // the giant set: every PNG its manifest lists must exist, be the size it says and not be blank (night scenes are dark: looser mean / std limits)
for (const { name, size } of names) {
  try { const s = pngStats(readFileSync(join(dir, name))); shots.push({ name, ...s, blank: isBlank(s, giant ? { minStd: 3, minMean: 2 } : undefined) || s.width !== size[0] || s.height !== size[1] }); } catch (e) { shots.push({ name, err: e.message, blank: true }); }
}
const fails = [];
if (status !== 0) fails.push(`shots exit ${status}`);
if (violations.length) fails.push(`frontmost was harness pid(s) ${[...new Set(violations)]}`);
if (mains.size !== 1) fails.push(`${mains.size} Chrome launches (want 1)`);
if (survivors.length) fails.push(`${survivors.length} survivor(s) ${survivors}`);
if (shots.some((s) => s.blank)) fails.push('blank/missing PNG');
console.log(out.trim().split('\n').slice(giant ? -26 : -14).join('\n'));
console.log(`\nquiet-test: launches ${mains.size} | tree pids seen ${seen.size} | polls ${polls} (250 ms) | frontmost violations ${violations.length} | survivors ${survivors.length} | ${secs}s`);
for (const s of shots) console.log(`  ${s.name}: ${s.err || `${s.width}x${s.height} mean ${s.mean.toFixed(1)} std ${s.std.toFixed(1)}`}${s.blank ? ' BLANK' : ''}`);
if (!fails.length) writeStamp(stampPath(resolve(root, '..')), root); // pass stamp (hash of tools/ now)
console.log(fails.length ? `FAIL: ${fails.join('; ')}` : 'PASS (stamp written, valid 12 h)');
process.exit(fails.length ? 1 : 0);
