// Tier stub; full table lands in S9.
export const TIERS = ['Low', 'Med', 'High'];
export const FOG = [0x0d / 255, 0x14 / 255, 0x18 / 255, 1]; // deep fog #0d1418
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
export const VOX = 0.5;
export const S1_DIMS = [96, 48, 64]; // 48 x 24 x 32 m test grid around the hall
export const S1_ORIGIN = [-24.13, -4.13, -16.13]; // off-lattice: flat layout faces never lie on a sample plane
export const WORLD_DIMS = [320, 64, 320]; // full world (S3+), 160 x 32 x 160 m
