import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
// Boot guard: every identifier a src module references must be declared or imported in that module, a JS/browser global or the build-time DEV.
// (Per-module on purpose: a bundle would resolve a missing import to another module's top-level name and hide the bug that once shipped a dead page.)
const rq = createRequire(import.meta.url), esprima = rq('esprima'), { transformSync } = rq('esbuild');
const G = new Set([...Object.getOwnPropertyNames(globalThis), 'DEV', 'window', 'document', 'navigator', 'location', 'performance', 'crypto', 'GPUTextureUsage', 'GPUBufferUsage', 'GPUShaderStage', 'GPUMapMode', 'requestAnimationFrame', 'addEventListener', 'devicePixelRatio', 'localStorage', 'Float16Array', 'arguments', 'AudioContext']);
export const undeclared = (src) => {
  const ast = esprima.parseModule(transformSync(src, { target: 'es2017', format: 'esm' }).code), decl = new Set(), bad = new Map();
  const pat = (p) => { if (!p) return; if (p.type == 'Identifier') decl.add(p.name); else if (p.type == 'ObjectPattern') p.properties.forEach((q) => pat(q.value || q.argument)); else if (p.type == 'ArrayPattern') p.elements.forEach(pat); else if (p.type == 'AssignmentPattern') pat(p.left); else if (p.type == 'RestElement') pat(p.argument); };
  const walk = (n, f, p) => { if (!n || typeof n.type != 'string') return; f(n, p); for (const k in n) { const c = n[k]; if (Array.isArray(c)) c.forEach((x) => walk(x, f, n)); else if (c && typeof c == 'object') walk(c, f, n); } };
  walk(ast, (n) => {
    if (n.type == 'VariableDeclarator') pat(n.id);
    if (/Function/.test(n.type)) { n.params.forEach(pat); if (n.id) decl.add(n.id.name); }
    if (n.type == 'ClassDeclaration' && n.id) decl.add(n.id.name);
    if (n.type == 'CatchClause') pat(n.param);
    if (/^Import.*Specifier$/.test(n.type)) decl.add(n.local.name);
  });
  walk(ast, (n, p) => {
    if (n.type != 'Identifier') return;
    if (p.type == 'MemberExpression' && p.property == n && !p.computed) return;
    if (p.type == 'Property' && p.key == n && !p.computed && p.value != n) return;
    if (p.type == 'MethodDefinition' && p.key == n) return;
    if (/^(Labeled|Break|Continue)Statement$|^Import|^Export.*Specifier/.test(p.type)) return;
    if (!decl.has(n.name) && !G.has(n.name)) bad.set(n.name, (bad.get(n.name) || 0) + 1);
  });
  return [...bad.keys()];
};
export default async (t) => {
  const files = readdirSync(new URL('../src/', import.meta.url)).filter((f) => f.endsWith('.js'));
  await t(`boot guard: no undeclared identifier in any of ${files.length} src modules`, () => {
    assert.ok(files.length > 15);
    for (const f of files) assert.deepEqual(undeclared(readFileSync(new URL('../src/' + f, import.meta.url), 'utf8')), [], f);
  });
  await t('boot guard negative control: the old bug (TOP used, not imported) is caught', () => {
    const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    assert.ok(/\bTOP\b/.test(main), 'main.js still uses TOP');
    const broken = main.replace(/import \{([^}]*)\bTOP\b,?([^}]*)\} from/, 'import {$1$2} from');
    assert.notEqual(broken, main, 'import of TOP removed');
    assert.ok(undeclared(broken).includes('TOP'));
    assert.ok(undeclared('const a = 1; export const b = a + nope;').includes('nope'));
  });
};
