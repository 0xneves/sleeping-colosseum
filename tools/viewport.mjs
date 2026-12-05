// Pure helpers for the shots harness viewport option (no browser, no fs).
export const DEFAULT_VIEWPORT = [1600, 900];
// "1600x900,390x844" -> [[1600,900],[390,844]]; throws on anything else (sizes 1..8192, duplicates dropped).
export function parseViewports(s) {
  const out = [];
  for (const p of String(s).split(',')) {
    const m = /^(\d{1,4})x(\d{1,4})$/i.exec(p.trim());
    if (!m || +m[1] < 1 || +m[2] < 1 || +m[1] > 8192 || +m[2] > 8192) throw new Error(`bad --viewport entry "${p}" (want WxH[,WxH...])`);
    if (!out.some((v) => v[0] == +m[1] && v[1] == +m[2])) out.push([+m[1], +m[2]]);
  }
  return out;
}
// --viewport=WxH,... or --viewport WxH,... from argv; undefined when absent.
export const viewportArg = (A) => { const e = A.find((a) => a.startsWith('--viewport=')); if (e) return e.slice(11); const i = A.indexOf('--viewport'); return i >= 0 ? A[i + 1] : undefined; };
// File-name suffix: '' only for the exact default single size (old names unchanged), else '-WxH' so sizes never overwrite each other.
export const sizeSuffix = (list, [w, h]) => (list.length == 1 && w == DEFAULT_VIEWPORT[0] && h == DEFAULT_VIEWPORT[1] ? '' : `-${w}x${h}`);
