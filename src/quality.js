// Quality tiers: one table, every knob monotonic Low < Medium < High; High is the unmodified look. All knobs apply at load (a tier change reloads the page once).
export const TIERS = ['Low', 'Medium', 'High'];
const KEY = 'hypogeum.q';
const PX = KEY.slice(0, -1); // flag keys share the tier key's prefix: PX + 'b' (view bob), PX + 'f' (fps)
const ls = () => { try { return localStorage; } catch { return null; } };
// Stored tier if valid, else a device guess (Chrome caps deviceMemory at 8, so desktops get High; unknown memory gets Medium). `s` = storage (injectable for tests).
export function getTier(s = ls(), m = typeof navigator !== 'undefined' && navigator.deviceMemory) {
  let v; try { v = s.getItem(KEY); } catch {}
  return TIERS.includes(v) ? v : m >= 8 ? 'High' : m && m < 4 ? 'Low' : 'Medium';
}
export function setTier(t, s = ls()) { try { s.setItem(KEY, t); } catch {} }
// Field grid (S1+). Density samples sit at origin + (i,j,k) * VOX; negative = air.
export const VOX = 0.25;
export const S1_DIMS = [232, 96, 112]; // 58 x 24 x 28 m hall grid (2.5 M samples, 10 MB)
export const S1_ORIGIN = [-30.13, -2.13, -14.13]; // off-lattice: flat layout faces never lie on a sample plane
export const WORLD_DIMS = [320, 64, 320]; // full world (S3+), 160 x 32 x 160 m
export const OPEN_STEP = 0.5; // metres per cell of the baked light texture (116 x 48 x 56 rgba8: zenith cone, moon cone, teal glow, violet glow)
export const NFF = 260, NMT = 3600; // fireflies, dust motes (the WGSL `vq` shader mirrors NFF as 260u)
// scale: canvas backing-store scale; steps: moon-shaft march steps; nmt: dust motes drawn; flora: plant instance cap factor.
export const Q = { Low: { scale: 0.5, steps: 12, nmt: 1200, flora: 0.4 }, Medium: { scale: 0.75, steps: 16, nmt: 2400, flora: 0.7 }, High: { scale: 1, steps: 24, nmt: NMT, flora: 1 } };
// Boolean setting `n` ('1' / '0'); anything else, a missing key or blocked storage gives d.
export function getFlag(n, d, s = ls()) { try { const v = s.getItem(PX + n); return v == '1' ? 1 : v == '0' ? 0 : d; } catch { return d; } }
export function setFlag(n, v, s = ls()) { try { s.setItem(PX + n, +v); } catch {} }
