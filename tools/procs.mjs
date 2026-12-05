// Process / focus helpers for the quiet screenshot harness (macOS). Parsers are pure; the probes shell out to ps and lsappinfo only.
import { spawnSync } from 'node:child_process';

export function parsePs(text) {
  return text.split('\n').map((l) => l.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean).map((m) => ({ pid: +m[1], ppid: +m[2], cmd: m[3] }));
}
// main = real Chrome main processes: carry the marker, are not --type= helpers and are not the short-lived `open` launcher (whose argv also carries the marker); tree = every process carrying the marker plus all descendants of those.
export function chromeTree(rows, marker) {
  const hit = rows.filter((r) => r.cmd.includes(marker));
  const tree = new Set(hit.map((r) => r.pid));
  for (let grew = true; grew;) { grew = false; for (const r of rows) if (!tree.has(r.pid) && tree.has(r.ppid)) { tree.add(r.pid); grew = true; } }
  const launcher = (c) => /^(\/usr\/bin\/)?open\s/.test(c);
  return { main: hit.filter((r) => !/--type=/.test(r.cmd) && !launcher(r.cmd)).map((r) => r.pid), tree: [...tree] };
}
export const parseFrontPid = (s) => { const m = String(s).match(/"?pid"?\s*=\s*(\d+)/); return m ? +m[1] : 0; };

export const psRows = () => parsePs(spawnSync('ps', ['-axww', '-o', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout || '');
export function frontPid() {
  const a = spawnSync('lsappinfo', ['front'], { encoding: 'utf8' }).stdout.trim();
  return a ? parseFrontPid(spawnSync('lsappinfo', ['info', '-only', 'pid', a], { encoding: 'utf8' }).stdout) : 0;
}
