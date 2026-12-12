export const ATLAS_FRAMES = [
  { x: 88, y: 14, w: 311, h: 481, anchorX: 256 },
  { x: 533, y: 18, w: 484, h: 477, anchorX: 768 },
  { x: 1129, y: 8, w: 298, h: 487, anchorX: 1280 },
  { x: 93, y: 527, w: 298, h: 486, anchorX: 256 },
  { x: 554, y: 526, w: 470, h: 490, anchorX: 768 },
  { x: 1143, y: 520, w: 298, h: 497, anchorX: 1280 },
];
// Upper-body centers relative to each foot anchor, measured in atlas pixels.
// Align these during a blend so the head moves instead of becoming two heads.
export const POSE_BODY_X = [-24, -50, 1, -19, -53, 0] as const;
// Racket-face centers in the two strike poses, in source-atlas pixels.
export const RACKET_CONTACTS = {
  player: { frame: 1, x: 969, y: 140, height: 4.8, feetZ: 12.8, modelZ: 12.2 },
  opponent: { frame: 4, x: 978, y: 666, height: 3, feetZ: -10.1, modelZ: -10 },
} as const;
