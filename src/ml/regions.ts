/**
 * The kinds of region automatic detection can suggest, and how they map from
 * the 150 ADE20K classes the SegFormer model was trained on.
 */

/**
 * Bumped when detection improves; unused suggestions from an older version
 * are re-detected automatically. 2: edge-aware smoothing, straight edges,
 * tile/glass/wood excluded. 3: pixel-accurate edges, fuller ceiling, walls
 * seen in mirrors. 4: Segment Anything outlines named by SegFormer-B5, with
 * pieces kept for tap-to-fix.
 */
export const DETECTION_VERSION = 4

export type RegionKind = 'walls' | 'ceiling' | 'door' | 'trim' | 'floor' | 'window' | 'cabinets'

/** Order matters: it is the group index in probability maps (OTHER comes last). */
export const REGION_KINDS: RegionKind[] = ['walls', 'ceiling', 'door', 'floor', 'window', 'cabinets', 'trim']
/** Groups the model predicts directly (trim is derived afterwards). */
export const MODEL_GROUPS: RegionKind[] = ['walls', 'ceiling', 'door', 'floor', 'window', 'cabinets']
export const G = {
  walls: 0, ceiling: 1, door: 2, floor: 3, window: 4, cabinets: 5, other: 6, trim: 7,
} as const

/** ADE20K class ids (see the model's config.json id2label) for each group. */
export const ADE_CLASSES: Record<Exclude<RegionKind, 'trim'>, number[]> = {
  walls: [0], // wall
  ceiling: [5], // ceiling
  door: [14, 58], // door, screen door
  floor: [3, 28], // floor, rug
  window: [8, 63], // windowpane, blind
  cabinets: [10, 35, 44, 73], // cabinet, wardrobe, chest of drawers, kitchen island
}

export const REGION_LABELS: Record<RegionKind, string> = {
  walls: 'Walls',
  ceiling: 'Ceiling',
  door: 'Doors',
  trim: 'Trim',
  floor: 'Floor',
  window: 'Windows',
  cabinets: 'Cabinets',
}

/** Tints for showing suggestions over the photo: distinct from each other in light and dark themes. */
export const REGION_TINTS: Record<RegionKind, [number, number, number]> = {
  walls: [0, 114, 178],
  ceiling: [230, 159, 0],
  door: [148, 103, 189],
  trim: [213, 62, 120],
  floor: [139, 98, 57],
  window: [86, 180, 233],
  cabinets: [0, 158, 115],
}

/** Which kinds are painted by default (the rest are offered but start as "Don't paint"). */
export const PAINTED_BY_DEFAULT: RegionKind[] = ['walls', 'ceiling', 'door', 'trim']

/** Group index for each of the 150 classes (OTHER when not listed). */
export function classToGroup(numClasses = 150): Uint8Array {
  const map = new Uint8Array(numClasses).fill(G.other)
  for (const kind of MODEL_GROUPS) for (const c of ADE_CLASSES[kind as Exclude<RegionKind, 'trim'>]) if (c < numClasses) map[c] = G[kind]
  return map
}
