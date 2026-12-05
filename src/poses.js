// Named camera poses for the test hall (pure, no DOM). yaw 0 looks +x, +yaw turns toward +z.
export const POSES = [
  { name: 'nave', position: [-20, 2.4, 0.4], yaw: 0, pitch: 0.12, fov: 0.62 },
  { name: 'column', position: [-2.2, 1.3, 1.6], yaw: -2.1, pitch: 0.3, fov: 0.7 },
  { name: 'breach', position: [-3, 1.8, -3.6], yaw: 0.42, pitch: 0.6, fov: 0.85 },
  { name: 'arcade', position: [-3.5, 2.2, 11.3], yaw: -1.5708, pitch: 0.15, fov: 0.62 },
  { name: 'dais', position: [21.5, 3.9, 0.5], yaw: Math.PI, pitch: 0.2, fov: 0.8 },
];
// By name ('nave'), by 1-based index ('1'..'5' or number); anything else falls back to the first pose.
export const getPose = (q) => {
  const i = typeof q === 'number' || /^\d+$/.test(q) ? Number(q) - 1 : POSES.findIndex((p) => p.name === q);
  return POSES[i] || POSES[0];
};
