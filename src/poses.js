import { SECTORS } from './quality.js';
// Named camera poses for the test hall (pure, no DOM). yaw 0 looks +x, +yaw turns toward +z.
export const POSES = SECTORS.flatMap((s) => s.poses); // the sector table owns the data
// By name ('nave'), by 1-based index ('1'..'5' or number); anything else falls back to the first pose.
export const getPose = (q) => {
  return POSES[/^\d+$/.test(q) ? q - 1 : POSES.findIndex((p) => p.name === q)] || POSES[0];
};
// The start screen's camera, composed for the title lockup: the shaft and arch sit in the upper/middle frame, moonlit floor below.
export const TITLE_POSE = { position: [-19, 1.5, -3], yaw: 0.1, pitch: 0.1, fov: 0.75 };
