import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rng } from '../src/util.js';

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fail++; console.log('FAIL ' + name + '\n' + e.message); }
};
const build = (...x) => spawnSync(process.execPath, ['build.mjs', '--out', 'dist/.check.html', ...x], { encoding: 'utf8' });

await t('util.rng is deterministic per seed', () => {
  const a = rng(42), b = rng(42), c = rng(43);
  const sa = Array.from({ length: 8 }, a), sb = Array.from({ length: 8 }, b);
  assert.deepEqual(sa, sb);
  assert.notDeepEqual(sa, Array.from({ length: 8 }, c));
  assert.ok(sa.every((x) => x >= 0 && x < 1));
});
await t('size gate fails when padded over budget', () => {
  const r = build('--pad', '100000');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /SIZE GATE FAILED/);
});
await t('normal build passes the gate', () => {
  const r = build();
  assert.equal(r.status, 0, r.stderr);
});
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail || !pass ? 1 : 0);
