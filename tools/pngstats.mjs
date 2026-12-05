// Pure PNG luminance stats (8-bit, non-interlaced, color types 0/2/4/6) with zlib only: { width, height, mean, std }.
import { inflateSync } from 'node:zlib';

export function pngStats(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let p = 8, w = 0, h = 0, depth = 0, ct = 0, il = 0; const idat = [];
  while (p + 8 <= buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('latin1', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; ct = d[9]; il = d[12]; }
    else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[ct];
  if (depth !== 8 || !ch || il) throw new Error(`unsupported PNG (depth ${depth}, colour type ${ct}, interlace ${il})`);
  const raw = inflateSync(Buffer.concat(idat)), stride = w * ch, cur = new Uint8Array(stride), prev = new Uint8Array(stride);
  let sum = 0, sum2 = 0, o = 0;
  for (let y = 0; y < h; y++) {
    const f = raw[o++];
    for (let i = 0; i < stride; i++) {
      const x = raw[o++], a = i >= ch ? cur[i - ch] : 0, b = prev[i], c = i >= ch ? prev[i - ch] : 0;
      let v;
      if (f === 0) v = x; else if (f === 1) v = x + a; else if (f === 2) v = x + b; else if (f === 3) v = x + ((a + b) >> 1);
      else { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
      cur[i] = v & 255;
    }
    for (let i = 0; i < stride; i += ch) {
      const l = ch < 3 ? cur[i] : 0.2126 * cur[i] + 0.7152 * cur[i + 1] + 0.0722 * cur[i + 2];
      sum += l; sum2 += l * l;
    }
    prev.set(cur);
  }
  const n = w * h, mean = sum / n;
  return { width: w, height: h, mean, std: Math.sqrt(Math.max(0, sum2 / n - mean * mean)) };
}
// Blank = near black, near white, or near uniform.
export const isBlank = (s, { minStd = 6, minMean = 8, maxMean = 247 } = {}) => s.std < minStd || s.mean < minMean || s.mean > maxMean;
