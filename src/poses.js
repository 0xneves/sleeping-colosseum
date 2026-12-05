import { SECTORS } from './quality.js';
// Named camera poses for the test hall (pure, no DOM). yaw 0 looks +x, +yaw turns toward +z.
export const POSES = SECTORS.flatMap((s) => s.poses); // the sector table owns the data
// By name ('nave'), by 1-based index ('1'..'5' or number); anything else falls back to the first pose.
export const getPose = (q) => {
  const i = typeof q === 'number' || /^\d+$/.test(q) ? Number(q) - 1 : POSES.findIndex((p) => p.name === q);
  return POSES[i] || POSES[0];
};
