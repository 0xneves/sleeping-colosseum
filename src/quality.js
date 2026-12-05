// Tier stub; full table lands in S9.
export const TIERS = ['Low', 'Med', 'High'];
const KEY = 'hypogeum.q';
const ls = () => { try { return localStorage; } catch { return null; } };
export function getTier() {
  const s = ls();
  const v = s && s.getItem(KEY);
  if (TIERS.includes(v)) return v;
  const m = typeof navigator !== 'undefined' && navigator.deviceMemory;
  const t = m >= 8 ? 'High' : m >= 4 || !m ? 'Med' : 'Low';
  if (s) try { s.setItem(KEY, t); } catch {}
  return t;
}
// Field grid (S1+). Density samples sit at origin + (i,j,k) * VOX; negative = air.
export const VOX = 0.25;
export const S1_DIMS = [232, 96, 112]; // 58 x 24 x 28 m hall grid (2.5 M samples, 10 MB)
export const S1_ORIGIN = [-30.13, -2.13, -14.13]; // off-lattice: flat layout faces never lie on a sample plane
export const WORLD_DIMS = [320, 64, 320]; // full world (S3+), 160 x 32 x 160 m
export const OPEN_STEP = 0.5; // metres per cell of the baked light texture (116 x 48 x 56 rgba8: zenith cone, moon cone, teal glow, violet glow)
export const NFF = 260, NMT = 3600; // fireflies, dust motes (the WGSL `vq` shader mirrors NFF as 260u)
