import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

// WGSL minifier: strips comments, collapses whitespace, drops spaces around safe punctuation. No renaming.
export const minifyWGSL = (s) => s
  .replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ')
  .replace(/\s+/g, ' ').replace(/ ?([{}()[\];,:=<>*/@]) ?/g, '$1').trim();
// esbuild plugin: minify every template literal in src/shaders.js and src/giantsh.js (WGSL only lives there; no ${} allowed).
const wgslPlugin = {
  name: 'wgsl-min',
  setup: (b) => b.onLoad({ filter: /src[\\/](shaders|giantsh)\.js$/ }, (o) => ({ contents: readFileSync(o.path, 'utf8').replace(/`([^`]*)`/g, (_, w) => '`' + minifyWGSL(w) + '`'), loader: 'js' })),
};

const SOFT = 160000; // soft size target: the release build warns above it, never fails
const a = process.argv.slice(2);
const arg = (k) => { const i = a.indexOf(k); return i < 0 ? null : a[i + 1]; };
const dev = a.includes('--dev');
const pad = +(arg('--pad') || 0);
const out = arg('--out') || 'dist/index.html';

async function run() {
const r = await build({
  entryPoints: ['src/main.js'], bundle: true, plugins: [wgslPlugin], format: 'iife', write: false, metafile: true,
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
console.log(`total ${out}: ${size} bytes (${dev ? 'dev, not gated' : `release, soft target ${SOFT}`})`);
if (!dev && size > SOFT) console.warn(`WARNING: ${size} bytes is over the ${SOFT} B soft target (+${size - SOFT})`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
