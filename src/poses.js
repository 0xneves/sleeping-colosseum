// Named camera poses for the test hall (pure, no DOM). yaw 0 looks +x, +yaw turns toward +z.
export const POSES = [
  { name: 'nave', position: [-13, 1.7, 0], yaw: 0, pitch: 0.04, fov: 0.6 },
  { name: 'columns', position: [-6.5, 1.6, -5.5], yaw: 0.55, pitch: 0.06, fov: 0.6 },
  { name: 'breach', position: [0.5, 1.7, -3], yaw: 0.35, pitch: 0.95, fov: 0.6 },
  { name: 'stairs', position: [2, 1.7, -0.5], yaw: -0.17, pitch: 0.15, fov: 0.6 },
  { name: 'door', position: [10, 1.7, 0.5], yaw: Math.PI, pitch: 0, fov: 0.6 },
];
// By name ('nave'), by 1-based index ('1'..'5' or number); anything else falls back to the first pose.
export const getPose = (q) => {
  const i = typeof q === 'number' || /^\d+$/.test(q) ? Number(q) - 1 : POSES.findIndex((p) => p.name === q);
  return POSES[i] || POSES[0];
};
