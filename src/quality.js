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
export const OPEN_STEP = 0.5; // metres per cell of the baked light texture (rgba8 over a room box: zenith cone, moon cone, teal glow, violet glow)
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
