export const VIEWER_SCENE_GRID_PARAMS = {
  highSpanMeters: 240,
  lowSpanMeters: 180,
  spacingMeters: 0.25,
  planeZMeters: 0,
  highOpacity: 0.58,
  lowOpacity: 0.48,
  minorLineColor: "#6f6f6f",
  renderOrder: -10,
} as const;

export const VIEWER_SCENE_FLOOR_PARAMS = {
  sizeMeters: 20,
  opacity: 0.035,
  renderOrder: -15,
  rotationRad: [-Math.PI / 2, 0, 0] as const,
  position: [0, 0, 0] as const,
} as const;

export const STUDIO_ORBIT_SETTINGS = {
  enablePan: true,
  enableRotate: true,
  enableZoom: true,
  screenSpacePanning: true,
  enableDamping: false,
  panSpeed: 1,
  rotateSpeed: 1,
  zoomSpeed: 1,
} as const;
