// Surface nets over a density grid (negative = air). Pure; no DOM.
// Returns {vbuf: ArrayBuffer (16 B/vertex: f32x3 pos, snorm8x4 normal), vcount, idx: Uint32Array (tris, culled order),
//   cells: [{first, count, min:[x,y,z], max:[x,y,z]}] (index ranges per XZ cull cell, empty cells omitted)}.
// Positions here are the raw cell vertices; the GPU `proj` pass (field.js projectMesh) snaps them to the analytic surface.
// Triangles wind counter-clockwise seen from the air side.
// core = [[i0,j0,k0],[i1,j1,k1]]: only the sample EDGES whose origin sample lies in the half-open range are meshed (default: the whole grid), and only the cells those edges touch get a vertex. Two sectors that overlap on the lattice give complementary ranges, so every edge is meshed once and the overlap is not drawn twice.
import { mceil, mfloor, mhypot, mmax, mmin, mround, F32 } from './quality.js';
export function* surfaceNetsG(D, [nx, ny, nz], [ox, oy, oz], vox, cull = 8, [c0, c1] = [[0, 0, 0], [nx, ny, nz]]) {
  const cx = nx - 1, cy = ny - 1, cz = nz - 1, ci = new Int32Array(cx * cy * cz).fill(-1);
  const pos = [], nor = [], v = new F32(8);
  const E = [];
  for (let b = 0; b < 8; b++) for (const m of [1, 2, 4]) if (!(b & m)) E.push([b, b | m]);
  const at = (i, j, k) => D[mmin(mmax(i, 0), nx - 1) + nx * (mmin(mmax(j, 0), ny - 1) + ny * mmin(mmax(k, 0), nz - 1))];
  const grad = (i, j, k) => [at(i + 1, j, k) - at(i - 1, j, k), at(i, j + 1, k) - at(i, j - 1, k), at(i, j, k + 1) - at(i, j, k - 1)];
  const rg = (a, n) => [mmax(c0[a] - 1, 0), mmin(c1[a], n)], [i0, i1] = rg(0, cx), [j0, j1] = rg(1, cy), [k0, k1] = rg(2, cz);
  for (let k = k0; k < k1; k++, yield) for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
    let m = 0;
    for (let b = 0; b < 8; b++) { v[b] = D[i + (b & 1) + nx * (j + ((b >> 1) & 1) + ny * (k + (b >> 2)))]; if (v[b] < 0) m |= 1 << b; }
    if (!m || m === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [a, b] of E) if (((m >> a) ^ (m >> b)) & 1) {
      const t = v[a] / (v[a] - v[b]);
      sx += (a & 1) + ((b & 1) - (a & 1)) * t; sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t; sz += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
      n++;
    }
    sx /= n; sy /= n; sz /= n;
    let gx = 0, gy = 0, gz = 0;
    for (let b = 0; b < 8; b++) {
      const bx = b & 1, by = (b >> 1) & 1, bz = b >> 2, w = (bx ? sx : 1 - sx) * (by ? sy : 1 - sy) * (bz ? sz : 1 - sz), g = grad(i + bx, j + by, k + bz);
      gx += w * g[0]; gy += w * g[1]; gz += w * g[2];
    }
    const l = mhypot(gx, gy, gz) || 1;
    ci[i + cx * (j + cy * k)] = pos.length / 3;
    pos.push(ox + (i + sx) * vox, oy + (j + sy) * vox, oz + (k + sz) * vox);
    nor.push(-gx / l, -gy / l, -gz / l); // toward air
  }
  const tri = [], cs = [1, cx, cx * cy], N = [nx, ny, nz], st = [1, nx, nx * ny];
  for (let k = mmax(1, c0[2]); k < mmin(nz - 1, c1[2]); k++, yield) for (let j = mmax(1, c0[1]); j < mmin(ny - 1, c1[1]); j++) for (let i = mmax(0, c0[0]); i < mmin(nx - 1, c1[0]); i++) {
    const p = [i, j, k], s0 = D[i + nx * (j + ny * k)];
    for (let a = 0; a < 3; a++) {
      const u = (a + 1) % 3, w = (a + 2) % 3;
      if (p[a] >= N[a] - 1 || p[u] < 1 || p[u] > N[u] - 2 || p[w] < 1 || p[w] > N[w] - 2) continue;
      const q = i + nx * (j + ny * k), s1 = D[q + st[a]];
      if ((s0 < 0) === (s1 < 0)) continue;
      const c = i * cs[0] + j * cs[1] + k * cs[2], A = ci[c - cs[u] - cs[w]], B = ci[c - cs[w]], C = ci[c], Dd = ci[c - cs[u]];
      if (s0 < 0) tri.push(A, C, B, A, Dd, C); else tri.push(A, B, C, A, C, Dd);
    }
  }
  const nt = tri.length / 3, nv = pos.length / 3, vbuf = new ArrayBuffer(nv * 16), fv = new F32(vbuf), iv = new Int8Array(vbuf);
  for (let n = 0; n < nv; n++) {
    fv.set(pos.slice(n * 3, n * 3 + 3), n * 4);
    for (let c = 0; c < 3; c++) iv[n * 16 + 12 + c] = mround(nor[n * 3 + c] * 127);
    iv[n * 16 + 15] = mround(vox * 100); // voxel size in cm: `proj` caps a vertex's travel at 0.65 voxel, so no projected edge can exceed 3 voxels (1.66 raw + 2 x 0.65)
  }
  // cull grid: bucket triangles by centroid into XZ cells
  const gw = mceil(nx * vox / cull), gd = mceil(nz * vox / cull), cnt = new Uint32Array(gw * gd + 1), cell = new Uint32Array(nt);
  for (let t = 0; t < nt; t++) {
    const a = tri[t * 3] * 3, b = tri[t * 3 + 1] * 3, c = tri[t * 3 + 2] * 3;
    const X = (pos[a] + pos[b] + pos[c]) / 3 - ox, Z = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3 - oz;
    cnt[(cell[t] = mmin(gd - 1, mmax(0, mfloor(Z / cull))) * gw + mmin(gw - 1, mmax(0, mfloor(X / cull)))) + 1]++;
  }
  for (let c = 0; c < gw * gd; c++) cnt[c + 1] += cnt[c];
  const fill = cnt.slice(), idx = new Uint32Array(nt * 3), bb = [];
  for (let t = 0; t < nt; t++) {
    const c = cell[t], o = fill[c]++ * 3, B = bb[c] || (bb[c] = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]);
    for (let e = 0; e < 3; e++) {
      const vi = tri[t * 3 + e]; idx[o + e] = vi;
      for (let d = 0; d < 3; d++) { const x = pos[vi * 3 + d]; if (x < B[d]) B[d] = x; if (x > B[d + 3]) B[d + 3] = x; }
    }
  }
  const cells = [];
  for (let c = 0; c < gw * gd; c++) if (cnt[c + 1] > cnt[c]) cells.push({ first: cnt[c] * 3, count: (cnt[c + 1] - cnt[c]) * 3, min: bb[c].slice(0, 3).map((x) => x - vox), max: bb[c].slice(3).map((x) => x + vox) }); // padded: GPU projection moves vertices <= 0.3 m
  return { vbuf, vcount: nv, idx, cells };
}
// Same result in one go (a generator that yields once per z slab: the streamer pumps it a few ms per frame).
export const surfaceNets = (...a) => { const g = surfaceNetsG(...a); let r; while (!(r = g.next()).done); return r.value; };
