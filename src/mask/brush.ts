/**
 * Round brush and eraser for masks. A stroke is a series of overlapping
 * round stamps with a one-pixel anti-aliased rim, so edges are smooth without
 * being blurry.
 */
import type { Mask, Rect } from './mask'

export type BrushMode = 'add' | 'erase'

/**
 * Stamp one disc of `radius` image pixels at (cx, cy). Adding never lowers a
 * pixel and erasing never raises one, so overlapping stamps don't build up.
 * Returns the touched rectangle.
 */
export function stampDisc(m: Mask, cx: number, cy: number, radius: number, mode: BrushMode): Rect {
  const r = Math.max(0.5, radius)
  const x0 = Math.max(0, Math.floor(cx - r - 1)), x1 = Math.min(m.width, Math.ceil(cx + r + 1))
  const y0 = Math.max(0, Math.floor(cy - r - 1)), y1 = Math.min(m.height, Math.ceil(cy + r + 1))
  const d = m.data
  for (let y = y0; y < y1; y++) {
    const dy = y + 0.5 - cy
    const row = y * m.width
    for (let x = x0; x < x1; x++) {
      const dx = x + 0.5 - cx
      const cover = r + 0.5 - Math.sqrt(dx * dx + dy * dy)
      if (cover <= 0) continue
      const v = cover >= 1 ? 255 : Math.round(cover * 255)
      const i = row + x
      if (mode === 'add') {
        if (v > d[i]) d[i] = v
      } else {
        const keep = 255 - v
        if (keep < d[i]) d[i] = keep
      }
    }
  }
  return { x0, y0, x1, y1 }
}

export interface StrokePoint {
  x: number
  y: number
  /** Brush radius at this point (image px), e.g. size × pencil pressure. */
  r: number
}

/**
 * Stamp along the segment a→b, spacing stamps a fraction of the radius apart
 * and interpolating the radius (for pressure). `a` itself is not stamped
 * (the previous segment already did), so call `stampDisc` for the first point.
 */
export function stampSegment(m: Mask, a: StrokePoint, b: StrokePoint, mode: BrushMode): Rect {
  const dist = Math.hypot(b.x - a.x, b.y - a.y)
  const spacing = Math.max(0.5, Math.min(a.r, b.r) * 0.25)
  const steps = Math.max(1, Math.ceil(dist / spacing))
  let rect: Rect = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    const s = stampDisc(m, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.r + (b.r - a.r) * t, mode)
    rect = { x0: Math.min(rect.x0, s.x0), y0: Math.min(rect.y0, s.y0), x1: Math.max(rect.x1, s.x1), y1: Math.max(rect.y1, s.y1) }
  }
  return rect
}

/**
 * Brush radius for a pointer. Apple Pencil (pointerType "pen") reports real
 * pressure 0..1; fingers and mice report 0 or a constant 0.5, so they get the
 * full size. Pressure maps to 35–100 % of the size so light strokes still show.
 */
export function pressureRadius(size: number, pointerType: string, pressure: number): number {
  if (pointerType !== 'pen' || !(pressure > 0)) return size
  return size * (0.35 + 0.65 * Math.min(1, pressure))
}
