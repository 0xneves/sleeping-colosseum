// Quiet-test pass stamp (pure logic; no browser). `npm run shots:quiet-test` writes shots/.quiet-stamp.json only when ALL its checks pass;
// `npm run shots` refuses to run (exit 3, nothing built or launched) unless the stamp exists, is <= 12 h old and its hash matches tools/.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync, rmSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const MAX_AGE_MS = 12 * 3600 * 1000, FUTURE_TOL_MS = 5 * 60 * 1000, REMEDY = 'npm run shots:quiet-test', EXIT_NO_STAMP = 3;
export const stampPath = (root) => join(root, 'shots', '.quiet-stamp.json');
export const harnessFiles = (dir) => readdirSync(dir).filter((f) => statSync(join(dir, f)).isFile()).sort(); // every file in tools/, sorted: stable list
export const harnessHash = (dir) => {
  const h = createHash('sha256');
  for (const f of harnessFiles(dir)) h.update(f + '\0').update(readFileSync(join(dir, f))).update('\0');
  return h.digest('hex');
};
export const makeStamp = (dir, now = Date.now()) => ({ iso: new Date(now).toISOString(), epochMs: now, hash: harnessHash(dir), files: harnessFiles(dir) });
export const writeStamp = (file, dir, now) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(makeStamp(dir, now), null, 2) + '\n'); };
export const clearStamp = (file) => rmSync(file, { force: true });
// text: stamp file contents or null when missing. Returns { ok, reason, message }.
export function checkStamp(text, dir, now = Date.now()) {
  const no = (reason, why) => ({ ok: false, reason, message: `shots: refusing to launch anything: ${why}.\nRun \`${REMEDY}\` first (it must PASS; it writes the stamp), then repeat this command.` });
  if (text == null) return no('missing', 'no quiet-test pass stamp (shots/.quiet-stamp.json missing)');
  let s; try { s = JSON.parse(text); } catch { return no('malformed', 'quiet-test stamp is malformed (not valid JSON)'); }
  if (!s || typeof s !== 'object' || !Number.isFinite(s.epochMs) || typeof s.hash !== 'string') return no('malformed', 'quiet-test stamp is malformed (missing epochMs/hash)');
  if (s.epochMs > now + FUTURE_TOL_MS) return no('future', 'quiet-test stamp is dated in the future');
  if (now - s.epochMs > MAX_AGE_MS) return no('expired', `quiet-test stamp is expired (${((now - s.epochMs) / 3600000).toFixed(1)} h old, max 12 h)`);
  if (s.hash !== harnessHash(dir)) return no('changed', 'harness files under tools/ changed since the last quiet-test pass');
  return { ok: true, reason: 'ok', message: '' };
}
export function gate(root, env = process.env, now = Date.now()) {
  // INTERNAL: quiet-test.mjs gives its child SHOTS_QUIET_CHILD equal to SHOTS_MARK (a "quiet..." token); only then is the stamp skipped.
  if (env.SHOTS_MARK && env.SHOTS_MARK.startsWith('quiet') && env.SHOTS_QUIET_CHILD === env.SHOTS_MARK) return { ok: true, reason: 'quiet-test child', message: '' };
  let text = null; try { text = readFileSync(stampPath(root), 'utf8'); } catch {}
  return checkStamp(text, join(root, 'tools'), now);
}
