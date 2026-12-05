// Named camera poses for the test hall (pure, no DOM). yaw 0 looks +x, +yaw turns toward +z.
export const POSES = [
  { name: 'nave', position: [-19, 1.5, -3], yaw: 0.1, pitch: 0.3, fov: 0.75 },
  { name: 'column', position: [-9.5, 1.6, 1], yaw: 0.75, pitch: 0.3, fov: 0.8 },
  { name: 'breach', position: [-3, 1.8, -3.6], yaw: 0.42, pitch: 0.6, fov: 0.85 },
  { name: 'arcade', position: [-21, 2, 9.6], yaw: -0.07, pitch: 0.1, fov: 0.7 },
  { name: 'dais', position: [21.5, 3.9, -4.2], yaw: Math.PI - 0.22, pitch: 0.3, fov: 0.8 },
];
// By name ('nave'), by 1-based index ('1'..'5' or number); anything else falls back to the first pose.
export const getPose = (q) => {
  return POSES[/^\d+$/.test(q) ? q - 1 : POSES.findIndex((p) => p.name === q)] || POSES[0];
};
// The start screen's camera, composed for the title lockup: the shaft and arch sit in the upper/middle frame, moonlit floor below.
export const TITLE_POSE = { position: [-19, 1.5, -3], yaw: 0.1, pitch: 0.1, fov: 0.75 };
