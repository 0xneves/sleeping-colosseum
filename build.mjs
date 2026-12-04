import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const LIMIT = 97000;
const a = process.argv.slice(2);
const arg = (k) => { const i = a.indexOf(k); return i < 0 ? null : a[i + 1]; };
const dev = a.includes('--dev');
const pad = +(arg('--pad') || 0);
const out = arg('--out') || 'dist/index.html';

// S1: WGSL minification of shader strings plugs in here (esbuild onLoad plugin).
const r = await build({
  entryPoints: ['src/main.js'], bundle: true, format: 'iife', write: false, metafile: true,
  minify: !dev, target: 'es2022', outfile: 'bundle.js', legalComments: 'none',
  define: { DEV: String(dev) },
});
const js = r.outputFiles[0].text;
console.log('bytes per module:');
for (const [, o] of Object.entries(r.metafile.outputs))
  for (const [f, v] of Object.entries(o.inputs)) console.log(`  ${f}: ${v.bytesInOutput}`);
let html = readFileSync('template.html', 'utf8').replace('/*__SCRIPT__*/', () => js.replace(/<\/script/gi, '<\\/script'));
if (pad) html += '<!--' + 'x'.repeat(pad) + '-->';
const size = Buffer.byteLength(html);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`total ${out}: ${size} bytes (limit ${LIMIT}, ${dev ? 'dev' : 'release'})`);
if (size > LIMIT) { console.error(`SIZE GATE FAILED: ${size} > ${LIMIT}`); process.exit(1); }
