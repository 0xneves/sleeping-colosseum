import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { pngStats, isBlank } from '../tools/pngstats.mjs';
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
  await t('tools.shots giant set: timeline comes from TL (shared with the preview), 25 captures, strip cameras are computed once (fixed), no tremor', async () => {
    const { readFileSync } = await import('node:fs'), sh = readFileSync(new URL('../tools/shots.mjs', import.meta.url), 'utf8'), pv = readFileSync(new URL('../tools/giant-preview.mjs', import.meta.url), 'utf8');
    assert.ok(/import \{ TL \} from '\.\/giant-preview\.mjs'/.test(sh) && /export const TL = \{ dormant: 0, rise: 8\.7, stand: 17\.4, stride: 22\.9, hold: 46, rise0: 0\.5, rise1: 15\.8, gait0: 19\.6, gaitLen: 8\.5 \}/.test(pv), 'TL is exported by the preview and imported by the harness');
    for (const k of ['TL[n]', 'TL.hold', 'TL.rise0', 'TL.rise1', 'TL.gait0', 'TL.gaitLen']) assert.ok(sh.includes(k), k);
    assert.ok(!/\b(19\.5|6\.67|12\.5|20\.2)\b/.test(sh), 'no timeline numbers of the old design');
    assert.ok(/rc = aim\(/.test(sh) && /cam: rc \}/.test(sh) && /cam: gc \}/.test(sh) && !/cam: aim\(/.test(sh.slice(sh.indexOf('for (let k = 0; k < 6; k++) { const t = +(TL.rise0'))), 'strips reuse one fixed camera each');
    assert.ok(/'toptier'/.test(sh) && /still-\$\{n\}-\$\{dn\}/.test(sh) && /hold-eye/.test(sh) && !/tremor/.test(sh), 'stills, hold-eye, no tremor in the harness');
  });
};
