/**
 * Snapping for Shape corners, so neighbouring surfaces meet without gaps or
 * overlaps: a corner placed near where another surface's area ends jumps onto
 * that edge (or onto its corner, or the photo's edge, or another corner of the
 * shape being drawn). Two corners snapped onto the same straight edge make the
 * new shape share that edge exactly.
 */
import type { Mask } from './mask'
import type { Pt } from './polygon'

export type SnapKind = 'point' | 'corner' | 'edge'
export interface Snap { pt: Pt; kind: SnapKind }

const ON = 128
/** Half-size of the window used to tell a corner of an area from a straight edge. */
const CORNER_WIN = 3

const inside = (m: Mask, x: number, y: number) => x >= 0 && y >= 0 && x < m.width && y < m.height && m.data[y * m.width + x] >= ON

/**
 * A boundary pixel of `m` is inside with a 4-neighbour outside (the photo's own
 * border doesn't count). Returns 0 if not boundary, 1 if the outside is to the
 * left/right only (a vertical edge), 2 if above/below only (horizontal), 3 for both.
 */
function boundary(m: Mask, x: number, y: number): number {
  if (!inside(m, x, y)) return 0
  const out = (nx: number, ny: number) => nx >= 0 && ny >= 0 && nx < m.width && ny < m.height && m.data[ny * m.width + nx] < ON
  return (out(x - 1, y) || out(x + 1, y) ? 1 : 0) | (out(x, y - 1) || out(x, y + 1) ? 2 : 0)
}

/** Share of the window around (x, y) inside the area: about ½ on a straight edge, well off ½ at a corner. */
function fill(m: Mask, x: number, y: number): number {
  let n = 0, tot = 0
  for (let dy = -CORNER_WIN; dy <= CORNER_WIN; dy++) {
    for (let dx = -CORNER_WIN; dx <= CORNER_WIN; dx++) {
      const nx = x + dx, ny = y + dy
      if (nx < 0 || ny < 0 || nx >= m.width || ny >= m.height) continue
      tot++
      if (m.data[ny * m.width + nx] >= ON) n++
    }
  }
  return tot ? n / tot : 0.5
}

/**
 * Where a corner at `p` should go, or null to leave it. `radius` is in image
 * pixels. `points` are other corners to snap onto (they win when in reach).
 * Corners of areas are preferred over plain edges when nearly as close.
 */
export function snapCorner(p: Pt, radius: number, masks: Mask[], points: Pt[] = [], size?: { width: number; height: number }): Snap | null {
  let best: Snap | null = null, bestD = radius
  for (const q of points) {
    const d = Math.hypot(q.x - p.x, q.y - p.y)
    if (d <= bestD) { best = { pt: { x: q.x, y: q.y }, kind: 'point' }; bestD = d }
  }
  if (best) return best

  let edge: Pt | null = null, edgeD = radius
  let corner: Pt | null = null, cornerD = radius
  const consider = (pt: Pt, isCorner: boolean, d = Math.hypot(pt.x - p.x, pt.y - p.y)) => {
    if (isCorner) { if (d < cornerD) { corner = pt; cornerD = d } }
    else if (d < edgeD) { edge = pt; edgeD = d }
  }

  for (const m of masks) {
    const r = Math.ceil(radius)
    const cx = Math.round(p.x), cy = Math.round(p.y)
    const x0 = Math.max(0, cx - r), x1 = Math.min(m.width - 1, cx + r)
    const y0 = Math.max(0, cy - r), y1 = Math.min(m.height - 1, cy + r)
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const b = boundary(m, x, y)
        if (!b) continue
        const f = fill(m, x, y)
        const isCorner = f < 0.36 || f > 0.64
        const d = Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y)
        if (d > radius) continue
        // On a straight edge, slide straight onto it (keep the position along the edge, within this pixel).
        const along = (v: number, lo: number) => Math.min(lo + 1, Math.max(lo, v))
        const pt = isCorner || b === 3 ? { x: x + 0.5, y: y + 0.5 }
          : b === 1 ? { x: x + 0.5, y: along(p.y, y) } : { x: along(p.x, x), y: y + 0.5 }
        consider(pt, isCorner, d)
      }
    }
  }

  // The photo's own edges and corners.
  if (size) {
    const nearL = p.x <= radius, nearR = size.width - p.x <= radius
    const nearT = p.y <= radius, nearB = size.height - p.y <= radius
    const ex = nearL ? 0 : nearR ? size.width : null
    const ey = nearT ? 0 : nearB ? size.height : null
    if (ex !== null && ey !== null) consider({ x: ex, y: ey }, true)
    if (ex !== null) consider({ x: ex, y: p.y }, false)
    if (ey !== null) consider({ x: p.x, y: ey }, false)
  }

  const c = corner as Pt | null, e = edge as Pt | null
  if (c && (!e || cornerD <= edgeD + radius * 0.5)) return { pt: c, kind: 'corner' }
  if (e) return { pt: e, kind: 'edge' }
  return null
}
