// Math aliases (shared by the modules: byte golf, every use saves 5 bytes).
export const F32 = Float32Array; // alias: every use saves 10 bytes
export const { min: mmin, max: mmax, hypot: mhypot, abs: mabs, floor: mfloor, ceil: mceil, round: mround, sin: msin, cos: mcos } = Math;
// Quality tiers: one table, every knob monotonic Low < Medium < High; High is the unmodified look. All knobs apply at load (a tier change reloads the page once).
export const TIERS = ['Low', 'Medium', 'High'];
const KEY = '97.q';
const PX = KEY.slice(0, -1); // flag keys share the tier key's prefix: PX + 'b' (view bob), PX + 'f' (fps)
const ls = () => { try { return localStorage; } catch { return null; } };
// Stored tier if valid, else a device guess (Chrome caps deviceMemory at 8, so desktops get High; unknown memory gets High, as Safari and Firefox expose none). `s` = storage (injectable for tests).
export function getTier(s = ls(), m = typeof navigator !== 'undefined' && navigator.deviceMemory) {
  let v; try { v = s.getItem(KEY); } catch {}
  return TIERS.includes(v) ? v : m && m < 4 ? 'Low' : m && m < 8 ? 'Medium' : 'High';
}
export function setTier(t, s = ls()) { try { s.setItem(KEY, t); } catch {} }
// Field grid (S1+). Density samples sit at origin + (i,j,k) * VOX; negative = air.
export const VOX = 0.25;
export const S1_DIMS = [232, 96, 112]; // 58 x 24 x 28 m hall grid (2.5 M samples, 10 MB)
export const S1_ORIGIN = [-30.13, -2.13, -14.13]; // off-lattice: flat layout faces never lie on a sample plane
// The arena's seating, locked by scripts/arena.test.mjs (M2 spike): 0.5 m voxels with 0.40 m risers x 1.00 m treads (10 tiers) climb and descend reliably; 0.25 m voxels would stall from a 0.40 m riser, 0.5 m risers stall with 0.75 m treads. aisle = width of a stair aisle through tall seat blocks, ramp = vomitory slope in degrees (any of 15-25 passes).
export const ARENA = { vox: 0.5, rise: 0.4, tread: 1, aisle: 1.2, ramp: 20 };
export const OPEN_STEP = 0.5; // metres per cell of the baked light texture (hall: 116 x 48 x 56 rgba8: zenith cone, moon cone, teal glow, violet glow); a sector may bake coarser (its `os`)
export const WORLD_DIMS = [320, 64, 320]; // full world (S3+), 160 x 32 x 160 m
// Sector table: every area is one grid on the shared lattice (origin = S1_ORIGIN + whole cells * VOX, so neighbours' overlapping samples are bit-identical). sec(cell offset, dims, content): box = [lo, hi] of the grid (unrounded).
// Content: spawn [x,y,z,yaw]; poses (cameras, also the flora/decor clearings); clear = [x0,x1,z0,z1] boxes with no collision boulders (doorway, dais approach, portal overlaps); share = fraction of the flora cap; core = [[i0,j0,k0],[i1,j1,k1]] half-open sample-edge range this sector meshes (default all; neighbours that overlap on the lattice declare complementary ranges, mesh.js); c = scatter centre [x,z], d/ds = decor reject/scree half extents, f/fs = flora reject/scatter half extents.
export const sec = (k, dims, p) => { const origin = S1_ORIGIN.map((v, a) => v + k[a] * VOX), v = p.vox || VOX; return { origin, dims, vox: v, os: OPEN_STEP, box: [origin, origin.map((o, a) => o + dims[a] * v)], ...p }; }; // p.vox: this sector's own voxel size (a whole multiple of VOX keeps its samples on the shared lattice; k stays in cells of VOX)
export const SECTORS = [sec([0, 0, 0], S1_DIMS, {
  h: 1, core: [[1, 0, 0], S1_DIMS], share: 1, c: [0, 0], d: [22.5, 11.3], ds: [22, 11], f: [22.3, 10.8], fs: [22, 10.5],
  clear: [[11.5, 1e9, -5.5, 5.5], [-1e9, -20, -3, 3]],
  poses: [
    { name: 'nave', position: [-19, 1.5, -3], yaw: 0.1, pitch: 0.3, fov: 0.75 },
    { name: 'column', position: [-9.5, 1.6, 1], yaw: 0.75, pitch: 0.3, fov: 0.8 },
    { name: 'breach', position: [-3, 1.8, -3.6], yaw: 0.42, pitch: 0.6, fov: 0.85 },
    { name: 'arcade', position: [-21, 2, 9.6], yaw: -0.07, pitch: 0.1, fov: 0.7 },
    { name: 'dais', position: [21.5, 3.9, -4.2], yaw: Math.PI - 0.22, pitch: 0.3, fov: 0.8 },
  ],
}), sec([-133, 0, 40], [136, 48, 52], { // entry corridor E: 28 x 12 x 13 m, its last 3 sample columns are the hall's first 3 (x -30.13 .. -29.63, inside the vestibule); lift = ambient floor of the area (cinema-night rule: form reads in the darkest corner), rv = ceiling scan of the hanging growth [x0, x1, z0, z1, min ceiling y, sites, vines per site, vine scale, ceiling scan top, rim radius]
  spawn: [-57.9, -0.75, 0.3, 3.1416], sg: [-58.65, -1.24], share: 0.12, lift: 1, c: [-44.5, 0], d: [12.4, 2.1], ds: [12, 1.9], f: [12.2, 2], fs: [11.9, 1.9], m: 0.4, y: [2.2, 1], rv: [-61.5, -55, -2, 2, 2.2, 9, 18, 1.6, 4.2, 0.7],
  core: [[0, 0, 0], [134, 48, 52]],
  poses: [
    { name: 'corridor', position: [-54, 0.9, 0.6], yaw: 3, pitch: 0.2, fov: 0.6 },
    { name: 'threshold', position: [-37, 1.4, 0.3], yaw: 0, pitch: 0.03, fov: 0.5 },
    { name: 'doorback', position: [-17.5, 1.7, 0.3], yaw: 2.94, pitch: 0.06, fov: 0.6 },
    { name: 'sigil', position: [-57.5, 0.5, 0.9], yaw: -2.06, pitch: -0.15, fov: 0.3 }, // stands in the hall: listed here so the hall's own flora and decor clearings (and their random streams) stay exactly as they were
  ],
}), sec([368, 17, -104], [190, 40, 162], { // arena A: 95 x 20 x 81 m at 0.5 m (x 61.87 .. 156.87); rs = respawn inside it, at the vomitorium mouth; own growth (wild: moonlit tiers are planted too; the hall keeps its lit floor bare) from its own 0.3 share over the whole bowl; os = its light bake at 1 m (a quarter of the cells of the hall's 0.5 m grid would be 8x the work); y = scan start above the top tier. Listed BEFORE U: where they overlap (the ramp, x 61.87 .. 63.62) the walker reads A, whose coarse samples are all repaired; U's last sample column is only half shared with A, and a boundary column is never repaired
  vox: 0.5, os: 1, core: [[1, 0, 0], [190, 40, 162]], rs: [84.4, 5.8, -6.3], wild: 1, share: 0.3, sz: 0.42, y: [16.5, 2.5], c: [108, 0], d: [44, 34], ds: [40, 31], f: [43, 33], fs: [42, 32],
  poses: [
    { name: 'rampmouth', position: [69.3, 7.2, -6.3], yaw: 0.15, pitch: 0.22, fov: 0.65 },
    { name: 'arenafloor', position: [100, 7.5, -2], yaw: 0.115, pitch: 0.22, fov: 0.6 },
    { name: 'toptier', position: [66.4, 12.4, 5.7], yaw: 0.06, pitch: 0.12, fov: 0.65 },
  ],
}), sec([229, 10, 8], [146, 34, 96], { // undercroft U: 36.5 x 8.5 x 24 m at 0.25 m, its first 3 sample columns are the hall's last 3 (x 27.12 .. 27.62); its core runs one coarse cell (0.5 m) past the cut at x 62.37 so the mixed-resolution seam in the ramp is covered twice; lift .45 = ambient floor under the vaults (below .5: the corridor's masonry scale stays off); own sparse damp growth (0.1 share) around the barrels
  core: [[2, 0, 0], [143, 34, 96]], lift: 0.45, share: 0.1, sz: 0.55, y: [3.2, 1.5], c: [45, 0], d: [18, 8], ds: [17, 7.5], f: [19, 8], fs: [18.5, 7.5],
  poses: [{ name: 'undercroft', position: [31.6, 3.2, -1.1], yaw: 0.5, pitch: 0.1, fov: 0.65 }],
})];
// Per-sector shader uniform (the `sg` struct of shaders.js, 12 f32): grid origin + first ZONE record, box size in metres + record count, half a density texel in uv units, the sector's ambient lift.
export const sgData = ({ origin, dims, vox, lift = 0 }, z0, n) => new F32([...origin, z0, ...dims.map((d) => d * vox), n, ...dims.map((d) => 0.5 / d), lift]);
export const NFF = 260, NMT = 3600; // fireflies, dust motes (render.js splits both caps over the stream slots; the WGSL `vq` reads the per-slot counts from RP[0])
// scale: canvas backing-store scale; sm: moon shadow map size (one sliding window); steps: moon-shaft march steps; nmt: dust motes drawn; flora: plant instance cap factor.
export const Q = { Low: { scale: 0.5, steps: 12, nmt: 1200, flora: 0.4, sm: 1024 }, Medium: { scale: 0.75, steps: 16, nmt: 2400, flora: 0.7, sm: 2048 }, High: { scale: 1, steps: 24, nmt: NMT, flora: 1, sm: 2048 } };
// Boolean setting `n` ('1' / '0'); anything else, a missing key or blocked storage gives d.
export function getFlag(n, d, s = ls()) { try { const v = s.getItem(PX + n); return v == '1' ? 1 : v == '0' ? 0 : d; } catch { return d; } }
export function setFlag(n, v, s = ls()) { try { s.setItem(PX + n, +v); } catch {} }
// Backing-store size from the CSS size w x h, device ratio d, tier scale s and governor scale g: the pixel budget is 3686400 x s^2 (2560x1440 on High), so the ratio is capped at s * 1920 / sqrt(w * h); never upscaled.
export const fit = (w, h, d, s, g = 1) => { const r = s * mmin(d, 1920 / (w * h) ** 0.5) * g; return [w, h].map((v) => mmax(1, mround(v * r))); };
// Dynamic-resolution governor, a pure step: s = state, ms = frame cost (GPU ms, or the rAF stand-in of rafMs), now = ms clock (> 0), returns the new state. ms null = no new sample (state kept); outside play or a gap (0 / >= 100) restarts the run. n = scale in steps of 0.05 (10 .. 20; the render scale is n / 20, linear, on the capped size); every change restarts the smoothing and drops the next k samples, so changes are >= 1 s apart. Lower: smoothed ms (e) > 13.6 for 1 s (the GPU query reads ~1 ms under wall time, so this holds p95 <= 16 ms wall at 60 Hz). Raise: < 11 for 3 s (a raise cannot trigger a lower by itself: 11 x (0.55 / 0.5)^2 = 13.3 < 13.6); a lower within 8 s of a raise (r) backs the next raise off (w = earliest time, 120 s). d / a = direction of the current run (1 slow, -1 fast, 0 between) and its start.
export const GOV0 = { n: 20, k: 4 }; // the rest (e, d, a, r, w) starts undefined: falsy / NaN comparisons behave as 0 / never
export function gov(s, ms, now) {
  s = { ...s };
  if (ms == null) return s;
  if (!(ms > 0 && ms < 100)) s.e = s.d = 0;
  else if (s.k) s.k--;
  else {
    const e = s.e ? s.e + (ms - s.e) * 0.1 : ms, d = e > 13.6 ? 1 : e < 11 ? -1 : 0, n = s.n - d;
    if (d != s.d) s.a = now;
    s.d = d; s.e = e;
    if (d && now - s.a >= 1e3 + 2e3 * (d < 0) && n >= 10 && n <= 20 && (d > 0 || !(now < s.w))) {
      if (d > 0) s.w = now + 12e4 * (now - s.r < 8e3); else s.r = now;
      s.n = n; s.e = s.d = 0; s.k = 4;
    }
  }
  return s;
}
// rAF fallback (no timestamp-query): a vsync-locked display reports its period (16.7 ms) even when the GPU needs 5, so a frame counts as slow only when it overran the learned display period p by 30% (p falls fast to shorter deltas, creeps up over ~30 s so a 120 -> 60 Hz display move recovers but a constant heavy load is not learned as the period within the time the governor needs to cut it; fed on every frame, menus included); on time = 9 ms (below the 11 ms raise trigger, so raise-eligible, so the scale is probed upward under the back-off above). Returns [p, ms].
export const rafMs = (p, d) => { p = p ? p + (d - p) * (d < p ? 0.1 : 5e-4) : d; return [p, d > p * 1.3 ? d : 9]; };
