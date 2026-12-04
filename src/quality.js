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
